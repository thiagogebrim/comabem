create function public.circuito_market_summary_dates(p_market uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare organizer uuid:=circuito.require_role('admin'); city integer;
begin
  select m.city_id into city from circuito.markets m where m.id=p_market and m.owner_id=organizer;
  if not found then raise exception 'profile_unavailable'; end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object('id',d.id,'day',d.day,'starts',d.starts,'ends',d.ends,
      'canceled',d.canceled,'ended',d.ended,'lineup','[]'::jsonb)
      order by d.ended or d.canceled,
        case when not d.ended and not d.canceled then d.day end,
        d.day desc)
    from (
      select id,day,starts,ends,canceled,circuito.ended(day,ends,city) as ended
      from circuito.occurrences where market_id=p_market
    ) d
  ),'[]'::jsonb);
end $$;

create function public.circuito_market_date_summary(p_date uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  organizer uuid:=circuito.require_role('admin');
  event_ended boolean;
  event_canceled boolean;
  booking_counts jsonb;
  ranked_vendors jsonb:='[]';
begin
  select d.canceled,circuito.ended(d.day,d.ends,m.city_id) into event_canceled,event_ended
  from circuito.occurrences d join circuito.markets m on m.id=d.market_id
  where d.id=p_date and m.owner_id=organizer;
  if not found then raise exception 'profile_unavailable'; end if;

  -- Open listings and pending approvals use the same date rules as the roster.
  select jsonb_build_object(
    'confirmed',count(*) filter (where r.status='confirmed'),
    'pending',count(*) filter (where r.status='applied'),
    'open',count(*) filter (where r.status='open'),
    'canceled',(select count(*) from circuito.openings o join circuito.participations p on p.opening_id=o.id
      where o.occurrence_id=p_date and p.status='canceled')
  ) into booking_counts
  from jsonb_to_recordset(circuito.market_date_roster(p_date,false)) r(status text);

  if event_ended and not event_canceled then
    -- Ratings belong to profiles. A vendor confirmed in multiple listings is ranked once.
    with confirmed as (
      select distinct p.vendor_id
      from circuito.openings o join circuito.participations p on p.opening_id=o.id
      where o.occurrence_id=p_date and p.status='confirmed'
    ), ranked as (
      select v.id,v.name,avg(r.stars) as score,count(*) as reviews
      from confirmed c join circuito.vendors v on v.id=c.vendor_id
      join circuito.vendor_ratings r on r.target=v.id
      group by v.id,v.name
      order by score desc,reviews desc,v.name,v.id
      limit 5
    )
    select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'average',round(score,1),'count',reviews)
      order by score desc,reviews desc,name,id),'[]') into ranked_vendors
    from ranked;
  end if;

  return jsonb_build_object('ended',event_ended,'canceled',event_canceled,'counts',booking_counts,'vendors',ranked_vendors);
end $$;

revoke all on function public.circuito_market_summary_dates(uuid),public.circuito_market_date_summary(uuid) from public,anon,authenticated;
grant execute on function public.circuito_market_summary_dates(uuid),public.circuito_market_date_summary(uuid) to authenticated;
