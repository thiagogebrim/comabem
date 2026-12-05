-- Public lineup cards follow the same contact visibility as vendor profiles.
create or replace function circuito.listing_vendor_profile(v circuito.vendors, viewer uuid, is_owner boolean)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object(
    'id',v.id,'name',v.name,'description',v.description,'category',v.category,'categories',v.categories,
    'published',v.published,'owned',is_owner,'cover',v.avatar,
    'city',(select jsonb_build_object('id',c.id,'name',c.name,'state',c.state) from public.municipalities c where c.id=v.city_id),
    'rating',(select jsonb_build_object('average',round(avg(r.stars),1),'count',count(*),'mine',max(r.stars) filter(where r.reviewer=viewer))
      from circuito.vendor_ratings r where r.target=v.id)
  ) || case when viewer is not null then jsonb_build_object('instagram',v.instagram) else '{}'::jsonb end
$$;

-- Reuse one card per exhibitor across all the dates in the legacy market response.
create or replace function public.circuito_market(p_id uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  with market as materialized (
    select m.* from circuito.markets m
    where m.id=p_id and circuito.can_view_owner(m.owner_id)
      and (m.published or (m.owner_id=auth.uid() and circuito.active_role()='admin'))
  ), dates as materialized (
    select d.*,circuito.ended(d.day,d.ends,m.city_id) as ended
    from market m join circuito.occurrences d on d.market_id=m.id
    where d.day>=circuito.today(m.city_id)
  ), confirmed as materialized (
    select distinct d.id as date_id,p.vendor_id
    from dates d join circuito.openings o on o.occurrence_id=d.id
    join circuito.participations p on p.opening_id=o.id and p.status='confirmed'
    where not d.canceled
  ), vendors as materialized (
    select v.id,v.created_at,
      circuito.listing_vendor_profile(v,auth.uid(),v.owner_id=auth.uid() and circuito.active_role()='vendor') as card
    from circuito.vendors v
    where v.id in (select vendor_id from confirmed) and v.published and circuito.can_view_owner(v.owner_id)
  ), lineups as (
    select c.date_id,jsonb_agg(v.card order by (v.card->'rating'->>'average')::numeric desc nulls last,v.created_at,v.id) as lineup
    from confirmed c join vendors v on v.id=c.vendor_id group by c.date_id
  )
  select circuito.market_json(m,true) || jsonb_build_object(
    'photos',m.photos,
    'can_view_openings',coalesce((circuito.active_role()='admin' and m.owner_id=auth.uid()) or
      (circuito.active_role()='vendor' and exists(select 1 from circuito.vendors v where v.owner_id=auth.uid())),false),
    'schedule',case when m.owner_id=auth.uid() and circuito.active_role()='admin' then
      (select to_jsonb(s) from circuito.schedules s where s.market_id=m.id) end,
    'dates',coalesce((select jsonb_agg(to_jsonb(d)||jsonb_build_object('lineup',coalesce(l.lineup,'[]')) order by d.day)
      from dates d left join lineups l on l.date_id=d.id),'[]')
  ) from market m
$$;

-- Management uses the calendar and its metadata. The edit form requests the gallery on demand.
create function public.circuito_market_management(p_id uuid,p_edit boolean default false)
returns jsonb language sql stable security definer set search_path='' as $$
  select case when p_edit then circuito.market_json(m,true)
    else jsonb_build_object(
      'id',m.id,'name',m.name,'description',m.description,'category',m.category,'categories',m.categories,
      'owned',true,'published',m.published,'review_ticket',m.review_ticket,'review_rejected',m.review_rejected,
      'address',m.address,'lat',m.lat,'lng',m.lng,'cover',null,
      'city',(select jsonb_build_object('id',c.id,'name',c.name,'state',c.state) from public.municipalities c where c.id=m.city_id),
      'rating',(select jsonb_build_object('average',round(avg(stars),1),'count',count(*),'mine',null)
        from circuito.market_ratings where target=m.id),
      'schedule',(select to_jsonb(s) from circuito.schedules s where s.market_id=m.id),
      'dates',coalesce((select jsonb_agg(to_jsonb(d)||jsonb_build_object(
        'ended',circuito.ended(d.day,d.ends,m.city_id),'lineup','[]'::jsonb) order by d.day)
        from circuito.occurrences d where d.market_id=m.id and d.day>=circuito.today(m.city_id)),'[]')
    ) end
  from circuito.markets m where m.id=p_id and m.owner_id=circuito.require_role('admin')
    and circuito.can_view_owner(m.owner_id)
$$;

revoke all on function public.circuito_market_management(uuid,boolean) from public,anon,authenticated;
grant execute on function public.circuito_market_management(uuid,boolean) to authenticated;

create function circuito.market_date_roster(p_date uuid,p_include_profiles boolean) returns jsonb
language plpgsql stable set search_path='' as $$
declare selected circuito.occurrences; city integer;
begin
  select d.* into selected from circuito.occurrences d join circuito.markets m on m.id=d.market_id
    where d.id=p_date and m.owner_id=circuito.require_role('admin');
  if not found then raise exception 'profile_unavailable'; end if;
  select city_id into city from circuito.markets where id=selected.market_id;

  return coalesce((
    with listings as materialized (
      select o.id,o.category,o.fee_cents,o.spots,o.closed,o.removed,o.note,
        anchor.canceled as anchor_canceled,circuito.ended(anchor.day,anchor.ends,city) as anchor_ended
      from circuito.openings o join circuito.occurrences anchor on anchor.id=o.occurrence_id
      where o.series_opening_id is null and anchor.market_id=selected.market_id and
        (anchor.id=p_date or (o.recurring and anchor.day<=selected.day) or p_date=any(o.selected_dates))
    ), booked as materialized (
      select p.id,coalesce(o.series_opening_id,o.id) as opening_id,o.category,o.fee_cents,p.status,p.decision_note,p.vendor_id
      from circuito.openings o join circuito.participations p on p.opening_id=o.id
      where (p.status in ('confirmed','canceled','withdrawn') and o.occurrence_id=p_date)
        or (p.status='applied' and not selected.canceled and
          (o.occurrence_id=p_date or (p.date_change is null and exists(select 1 from listings where id=o.id))))
    ), vendors as materialized (
      select v.id,v.created_at,circuito.listing_vendor_profile(v,auth.uid(),false) as profile
      from circuito.vendors v where p_include_profiles and v.id in (select vendor_id from booked)
    ), rows as (
      select id,id as opening_id,category,fee_cents,'open' as status,'Aberta' as label,note,null::jsonb as vendor,
        null::numeric as score,null::timestamptz as created_at
      from listings where not closed and not removed and not anchor_canceled and not selected.canceled
        and not anchor_ended and not circuito.ended(selected.day,selected.ends,city) and not circuito.opening_filled(id,spots)
      union all
      select id,id as opening_id,category,fee_cents,'canceled',case when removed then 'Vaga removida'
        when selected.canceled or anchor_canceled then 'Data cancelada' else 'Vaga fechada' end,
        note,null::jsonb,null::numeric,null::timestamptz
      from listings where closed or removed or anchor_canceled or selected.canceled
      union all
      select b.id,b.opening_id,b.category,b.fee_cents,case b.status when 'confirmed' then 'confirmed' when 'applied' then 'applied' else 'canceled' end,
        case b.status when 'confirmed' then 'Confirmada' when 'withdrawn' then 'Inscrição retirada' when 'applied' then 'Aguardando aprovação' else 'Cancelada' end,
        b.decision_note,v.profile,(v.profile->'rating'->>'average')::numeric,v.created_at
      from booked b left join vendors v on v.id=b.vendor_id
    )
    select jsonb_agg((to_jsonb(rows)-'score'-'created_at') || jsonb_build_object('title',root.title,'pending_approvals',
      (select count(*) from circuito.participations p where p.opening_id=rows.opening_id and p.status='applied'))
      order by rows.score desc nulls last,rows.created_at,rows.category,rows.id)
    from rows join circuito.openings root on root.id=rows.opening_id
  ),'[]');
end $$;

revoke all on function circuito.market_date_roster(uuid,boolean) from public,anon,authenticated;

create or replace function public.circuito_date_roster(p_date uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select circuito.market_date_roster(p_date,true)
$$;

create function public.circuito_date_roster_overview(p_date uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select circuito.market_date_roster(p_date,false)
$$;

revoke all on function public.circuito_date_roster_overview(uuid) from public,anon,authenticated;
grant execute on function public.circuito_date_roster_overview(uuid) to authenticated;

