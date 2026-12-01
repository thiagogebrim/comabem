alter table circuito.openings add column title text
  check (title is null or char_length(btrim(title)) between 2 and 100);

create function public.circuito_save_titled_opening(p_date uuid,p_id uuid,p_title text,p_category text,p_fee integer,
  p_note text,p_closed boolean,p_recurring boolean,p_dates uuid[])
returns uuid language plpgsql security definer set search_path='' as $$
declare saved uuid;
begin
  perform circuito.require_role('admin');
  if p_title is null or char_length(btrim(p_title)) not between 2 and 100 then
    raise exception 'invalid_opening_title';
  end if;
  saved:=public.circuito_save_dated_opening(p_date,p_id,p_category,p_fee,p_note,p_closed,p_recurring,p_dates);
  update circuito.openings set title=btrim(p_title) where id=saved;
  return saved;
end $$;

revoke all on function public.circuito_save_titled_opening(uuid,uuid,text,text,integer,text,boolean,boolean,uuid[]) from public,anon,authenticated;
grant execute on function public.circuito_save_titled_opening(uuid,uuid,text,text,integer,text,boolean,boolean,uuid[]) to authenticated;

create or replace function public.circuito_date_roster(p_date uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare selected circuito.occurrences; city integer;
begin
  select d.* into selected from circuito.occurrences d join circuito.markets m on m.id=d.market_id
    where d.id=p_date and m.owner_id=circuito.require_role('admin');
  if not found then raise exception 'profile_unavailable'; end if;
  select city_id into city from circuito.markets where id=selected.market_id;

  return coalesce((
    with listings as (
      select o.*,anchor.canceled as anchor_canceled,circuito.ended(anchor.day,anchor.ends,city) as anchor_ended
      from circuito.openings o join circuito.occurrences anchor on anchor.id=o.occurrence_id
      where o.series_opening_id is null and anchor.market_id=selected.market_id and
        (anchor.id=p_date or (o.recurring and anchor.day<=selected.day) or p_date=any(o.selected_dates))
    ), booked as (
      select p.id,coalesce(o.series_opening_id,o.id) as opening_id,o.category,o.fee_cents,p.status,p.decision_note,circuito.vendor_json(v) as vendor,
        (select round(avg(stars),1) from circuito.vendor_ratings where target=v.id) as score,v.created_at
      from circuito.openings o join circuito.participations p on p.opening_id=o.id
      join circuito.vendors v on v.id=p.vendor_id
      where (p.status in ('confirmed','canceled','withdrawn') and o.occurrence_id=p_date)
        or (p.status='applied' and not selected.canceled and
          (o.occurrence_id=p_date or (p.date_change is null and exists(select 1 from listings where id=o.id))))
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
      select id,opening_id,category,fee_cents,case status when 'confirmed' then 'confirmed' when 'applied' then 'applied' else 'canceled' end,
        case status when 'confirmed' then 'Confirmada' when 'withdrawn' then 'Inscrição retirada' when 'applied' then 'Aguardando aprovação' else 'Cancelada' end,
        decision_note,vendor,score,created_at
      from booked
    )
    select jsonb_agg((to_jsonb(rows)-'score'-'created_at') || jsonb_build_object('title',root.title,'pending_approvals',
      (select count(*) from circuito.participations p where p.opening_id=rows.opening_id and p.status='applied')) order by score desc nulls last,rows.created_at,rows.category,rows.id) from rows join circuito.openings root on root.id=rows.opening_id
  ),'[]');
end $$;

revoke all on function public.circuito_date_roster(uuid) from public,anon,authenticated;
grant execute on function public.circuito_date_roster(uuid) to authenticated;



create or replace function public.circuito_dashboard(p_offset integer default 0,p_market uuid default null,
p_entry_status text default null,p_opening uuid default null,p_opening_status text default 'open',p_opening_day date default null,p_opening_end date default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=circuito.actor(); selected_role text:=circuito.active_role();
begin
  return jsonb_build_object(
    'can_manage_openings',selected_role='admin' and exists(select 1 from circuito.markets where owner_id=actor and (p_market is null or id=p_market)),
    'can_view_openings',(selected_role='vendor' and exists(select 1 from circuito.vendors where owner_id=actor)) or
      (selected_role='admin' and exists(select 1 from circuito.markets where owner_id=actor and (p_market is null or id=p_market))),
    'openings',coalesce((
      select jsonb_agg(to_jsonb(x) order by coalesce(x.matched_day,x.day),x.id) from (
        select o.*, array(select scoped.day from circuito.occurrences scoped where scoped.id=any(o.selected_dates) and not scoped.canceled order by scoped.day) as selected_days, d.market_id,d.day,d.starts,d.ends,d.canceled,circuito.ended(d.day,d.ends,m.city_id) as ended,listing.state,matched.day as matched_day,matched.starts as matched_starts,matched.ends as matched_ends,
          cardinality(eligible.vendor_ids)>0 as can_apply,eligible.vendor_ids as eligible_vendor_ids,
          exists(select 1 from circuito.participations p join circuito.vendors applied on applied.id=p.vendor_id
            where p.opening_id=o.id and p.status='applied' and applied.owner_id=actor) as application_pending,m.name market,m.city_id,
          case when selected_role='admin' and m.owner_id=actor then (select count(*) from circuito.participations p where p.opening_id=o.id and p.status='applied') else 0 end as pending_approvals,
          (selected_role='admin' and m.owner_id=actor) as owned, (select count(*) from circuito.participations p where p.opening_id=o.id and p.status='confirmed') as confirmed
        from circuito.openings o join circuito.occurrences d on d.id=o.occurrence_id
        join circuito.markets m on m.id=d.market_id
        cross join lateral (select case when d.canceled or o.closed then 'closed'
          when circuito.opening_filled(o.id,o.spots) then 'filled' else 'open' end state) listing
        left join lateral (
          select event.id,event.day,event.starts,event.ends
          from circuito.occurrences event
          where event.market_id=m.id and event.day between p_opening_day and coalesce(p_opening_end,p_opening_day)
            and (event.id=d.id or (o.recurring and event.day>=d.day) or event.id=any(o.selected_dates))
            and (listing.state<>'open' or (not event.canceled and not circuito.ended(event.day,event.ends,m.city_id)))
          order by event.day limit 1
        ) matched on true
        cross join lateral (select array(
          select v.id from circuito.vendors v where selected_role='vendor' and listing.state='open' and m.published
            and v.owner_id=actor and v.published and circuito.vendor_matches_category(v.categories,o.category)
            and (v.available_from is null or v.available_from<=d.day)
            and (v.available_until is null or v.available_until>=d.day)
            and not exists(select 1 from circuito.participations p join circuito.openings booked on booked.id=p.opening_id
              where p.vendor_id=v.id and p.status='confirmed' and circuito.opening_conflicts_with_date(o.id,booked.occurrence_id))
        ) as vendor_ids) eligible
        where o.series_opening_id is null and (p_market is null or m.id=p_market) and (
          (p_opening=o.id and selected_role='admin' and m.owner_id=actor) or
          (p_opening is null and not o.removed and listing.state=p_opening_status
          and listing.state<>'filled'
          and (p_opening_day is null or matched.id is not null)
          and (p_market is null or m.id=p_market) and not circuito.ended(d.day,d.ends,m.city_id)
          and ((selected_role='admin' and m.owner_id=actor) or (selected_role='vendor' and listing.state='open' and m.published
            and exists(select 1 from circuito.vendors v where v.owner_id=actor))))
        )
        order by coalesce(matched.day,d.day),o.id limit 60 offset case when p_opening is null then greatest(coalesce(p_offset,0),0) else 0 end
      ) x
    ),'[]'),
    'entries',coalesce((
      with eligible as (
        select p.id,p.vendor_id,p.updated_at,coalesce(o.series_opening_id,o.id) as series_id
        from circuito.participations p join circuito.vendors v on v.id=p.vendor_id
        join circuito.openings o on o.id=p.opening_id join circuito.occurrences d on d.id=o.occurrence_id
        join circuito.markets m on m.id=d.market_id
        where (p_market is null or m.id=p_market) and ((selected_role='admin' and m.owner_id=actor) or (selected_role='vendor' and v.owner_id=actor))
          and (p_opening is null or p.opening_id=p_opening or o.series_opening_id=p_opening)
          and (p_entry_status is null
            or (p_entry_status='open' and p.status in ('applied','invited','confirmed') and not d.canceled
              and not circuito.ended(d.day,d.ends,m.city_id))
            or (p_entry_status='roster' and p.status='confirmed' and not d.canceled and not circuito.ended(d.day,d.ends,m.city_id))
            or (p_entry_status='canceled' and p.status in ('canceled','withdrawn')))
      ), page as (
        select series_id,vendor_id,max(updated_at) as latest from eligible
        group by series_id,vendor_id order by latest desc,series_id,vendor_id
        limit 60 offset greatest(coalesce(p_offset,0),0)
      )
      select jsonb_agg(to_jsonb(x)-'group_updated_at' order by x.group_updated_at desc,x.series_id,x.vendor_id,x.day,x.id) from (
        select p.*, root.title as opening_title,root.recurring,grouped.series_id,grouped.latest as group_updated_at,o.category,o.fee_cents,
          d.day,d.starts,d.ends,d.canceled,m.id market_id,m.name market,v.name vendor,circuito.vendor_json(v) vendor_profile,
          (selected_role='admin' and m.owner_id=actor) as organizer,(selected_role='vendor' and v.owner_id=actor) as applicant,
          case when selected_role='admin' then v.phone else m.phone end contact_phone,
          circuito.ended(d.day,d.ends,m.city_id) as ended,
          case when p.status in ('applied','invited') and p.date_change is null and (root.recurring or root.selected_dates is not null)
            then array(select sd.day from circuito.occurrences sd where sd.market_id=m.id and not sd.canceled
              and ((root.recurring and sd.day>=d.day) or sd.id=any(root.selected_dates)) order by sd.day)
            else array[]::date[] end as scope_days
        from eligible e join page grouped using(series_id,vendor_id)
        join circuito.participations p on p.id=e.id join circuito.vendors v on v.id=p.vendor_id
        join circuito.openings o on o.id=p.opening_id join circuito.openings root on root.id=grouped.series_id
        join circuito.occurrences d on d.id=o.occurrence_id join circuito.markets m on m.id=d.market_id
      ) x
    ),'[]')
  );
end $$;


revoke all on function public.circuito_dashboard(integer,uuid,text,uuid,text,date,date) from public,anon,authenticated;
grant execute on function public.circuito_dashboard(integer,uuid,text,uuid,text,date,date) to authenticated;




