create or replace function public.circuito_participation_send(p_openings uuid[],p_vendor uuid,p_invite boolean,p_note text)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=circuito.actor(); item record; v circuito.vendors; inserted_count integer:=0;
begin
  if p_invite is null or p_openings is null or cardinality(p_openings) not between 1 and 30 or cardinality(p_openings)<>(select count(distinct x) from unnest(p_openings) x) then
    raise exception 'invalid_selection';
  end if;
  select * into v from circuito.vendors where id=p_vendor and published;
  if not found or (not p_invite and v.owner_id<>actor) then raise exception 'profile_unavailable'; end if;
  for item in select o.id,o.category,o.deadline,o.closed,o.spots,d.day,d.ends,d.canceled,m.city_id,m.published,m.owner_id
    from circuito.openings o join circuito.occurrences d on d.id=o.occurrence_id join circuito.markets m on m.id=d.market_id
    where o.id=any(p_openings) order by d.id,o.id for update of d,o
  loop
    if (p_invite and item.owner_id<>actor) or item.closed or item.canceled or not item.published
      or circuito.ended(item.day,item.ends,item.city_id)
      or (item.deadline is not null and item.deadline<circuito.today(item.city_id))
      or item.category<>v.category or (v.available_from is not null and v.available_from>item.day)
      or (v.available_until is not null and v.available_until<item.day)
      then raise exception 'opening_unavailable'; end if;
    if (select count(*) from circuito.participations where opening_id=item.id and status='confirmed')>=item.spots
      then raise exception 'opening_full'; end if;
    insert into circuito.participations(opening_id,vendor_id,status,note)
    values(item.id,v.id,case when p_invite then 'invited' else 'applied' end,coalesce(p_note,''))
    on conflict(opening_id,vendor_id) do nothing;
    if not found then raise exception 'participation_exists'; end if;
    inserted_count:=inserted_count+1;
  end loop;
  if inserted_count<>cardinality(p_openings) then raise exception 'opening_unavailable'; end if;
end $$;

create or replace function public.circuito_markets(p_city integer default null,p_lat double precision default null,p_lng double precision default null,
  p_radius integer default 50,p_day date default null,p_category text default null,p_offset integer default 0)
returns jsonb language sql stable security definer set search_path='' as $$
  with center as (
    select coalesce(p_lat,c.center_lat) lat,coalesce(p_lng,c.center_lng) lng
    from (select 1) seed left join public.municipalities c on c.id=p_city
  ), results as (
    select m, d.day, d.starts, d.ends, coalesce(m.lat,c.center_lat) pin_lat, coalesce(m.lng,c.center_lng) pin_lng,
      circuito.distance(center.lat,center.lng,coalesce(m.lat,c.center_lat),coalesce(m.lng,c.center_lng)) km
    from circuito.markets m join public.municipalities c on c.id=m.city_id cross join center
    cross join lateral (
      select x.day,x.starts,x.ends from circuito.occurrences x
      where x.market_id=m.id and not x.canceled and not circuito.ended(x.day,x.ends,m.city_id) and (p_day is null or x.day=p_day)
    and (p_category is null or m.category=p_category or exists (
      select 1 from circuito.occurrences dx join circuito.openings o on o.occurrence_id=dx.id
      where dx.market_id=m.id and dx.day=x.day and o.category=p_category
    ) or exists (
      select 1 from circuito.occurrences dx join circuito.openings o on o.occurrence_id=dx.id
      join circuito.participations p on p.opening_id=o.id join circuito.vendors v on v.id=p.vendor_id
      where dx.market_id=m.id and dx.day=x.day and p.status='confirmed' and v.published and v.category=p_category
    ))
      order by x.day limit 1
    ) d
    where m.published
  ), page as (
    select * from results
    where (p_city is null and p_lat is null and p_lng is null)
      or km<=greatest(1,least(200,coalesce(p_radius,50)))
      or (km is null and (m).city_id=p_city)
    order by km nulls last, day, (m).id
    offset greatest(coalesce(p_offset,0),0) limit 30
  )
  select coalesce(jsonb_agg(circuito.market_json(m)||jsonb_build_object(
    'next_day',day,'starts',starts,'ends',ends,'pin_lat',pin_lat,'pin_lng',pin_lng,'distance',round(km::numeric,1)
  ) order by km nulls last,day,(m).id),'[]') from page
$$;
