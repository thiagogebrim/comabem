create or replace function public.circuito_save_opening(p_date uuid,p_id uuid,p_category text,p_spots integer,p_fee integer,p_deadline date,p_note text,p_closed boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare d circuito.occurrences; m circuito.markets; result uuid;
begin
  select x.* into d from circuito.occurrences x join circuito.markets y on y.id=x.market_id
  where x.id=p_date and y.owner_id=circuito.require_role('admin') for update of x;
  if not found or d.canceled then raise exception 'opening_unavailable'; end if;
  select * into m from circuito.markets where id=d.market_id;
  if circuito.ended(d.day,d.ends,m.city_id) then raise exception 'opening_date_ended'; end if;
  if (p_deadline is not null and p_deadline>d.day)
    or p_spots not between 1 and 200 then raise exception 'invalid_opening'; end if;
  if p_id is null then
    insert into circuito.openings(occurrence_id,category,spots,fee_cents,deadline,note,closed)
      values(d.id,p_category,p_spots,p_fee,p_deadline,coalesce(p_note,''),p_closed) returning id into result;
  else
    if p_spots<(select count(*) from circuito.participations where opening_id=p_id and status='confirmed')
      then raise exception 'opening_full'; end if;
    update circuito.openings set category=p_category,spots=p_spots,fee_cents=p_fee,deadline=p_deadline,
      note=coalesce(p_note,''),closed=p_closed where id=p_id and occurrence_id=d.id returning id into result;
  end if;
  if result is null then raise exception 'opening_unavailable'; end if;
  return result;
end $$;

create or replace function public.circuito_market(p_id uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select circuito.market_json(m,true) || jsonb_build_object(
    'photos',m.photos,
    'can_view_openings',coalesce((circuito.active_role()='admin' and m.owner_id=auth.uid()) or (circuito.active_role()='vendor' and exists(select 1 from circuito.vendors v where v.owner_id=auth.uid())),false),
    'schedule',case when m.owner_id=auth.uid() and circuito.active_role()='admin' then (select to_jsonb(s) from circuito.schedules s where s.market_id=m.id) end,
    'dates',coalesce((select jsonb_agg(to_jsonb(d)||jsonb_build_object('ended',circuito.ended(d.day,d.ends,m.city_id), 'lineup', coalesce((
      select jsonb_agg(circuito.vendor_json(v) order by r.average desc nulls last,v.created_at,v.id)
      from circuito.vendors v cross join lateral (select round(avg(stars),1) average from circuito.vendor_ratings where target=v.id) r where v.published and not d.canceled and exists (
        select 1 from circuito.openings o join circuito.participations p on p.opening_id=o.id
        where o.occurrence_id=d.id and p.vendor_id=v.id and p.status='confirmed'
      )
    ),'[]')) order by d.day)
      from circuito.occurrences d where d.market_id=m.id and d.day>=circuito.today(m.city_id)), '[]')
  ) from circuito.markets m where m.id=p_id and (m.published or (m.owner_id=auth.uid() and circuito.active_role()='admin'))
$$;
