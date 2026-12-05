create function public.circuito_markets_by_categories(p_categories text[],p_city integer default null,
  p_lat double precision default null,p_lng double precision default null,p_radius integer default 50,
  p_day date default null,p_offset integer default 0)
returns jsonb language sql stable security definer set search_path='' as $$
  with center as (
    select coalesce(p_lat,c.center_lat) lat,coalesce(p_lng,c.center_lng) lng
    from (select 1) seed left join public.municipalities c on c.id=p_city
  ), located as materialized (
    select m.id,m.city_id,m.category,m.categories,coalesce(m.lat,c.center_lat) pin_lat,coalesce(m.lng,c.center_lng) pin_lng,
      circuito.distance(center.lat,center.lng,coalesce(m.lat,c.center_lat),coalesce(m.lng,c.center_lng)) km
    from circuito.markets m join public.municipalities c on c.id=m.city_id cross join center
    where m.published and circuito.can_view_owner(m.owner_id)
  ), nearby as materialized (
    select * from located
    where (p_city is null and p_lat is null and p_lng is null)
       or km<=greatest(1,least(200,coalesce(p_radius,50)))
       or (km is null and city_id=p_city)
  ), page as (
    select m.id,d.day,d.starts,d.ends,m.pin_lat,m.pin_lng,m.km
    from nearby m cross join lateral (
      select x.day,x.starts,x.ends from circuito.occurrences x
      where x.market_id=m.id and not x.canceled and x.day>=circuito.today(m.city_id)
        and not circuito.ended(x.day,x.ends,m.city_id) and (p_day is null or x.day=p_day)
        and (coalesce(cardinality(p_categories),0)=0 or m.category=any(p_categories) or m.categories && p_categories or exists(
          select 1 from circuito.openings o where o.occurrence_id=x.id and o.category=any(p_categories)
        ) or exists(
          select 1 from circuito.openings o join circuito.participations p on p.opening_id=o.id
          join circuito.vendors v on v.id=p.vendor_id
          where o.occurrence_id=x.id and p.status='confirmed' and v.published
            and v.categories && p_categories and circuito.can_view_owner(v.owner_id)
        ))
      order by x.day limit 1
    ) d
    order by m.km nulls last,d.day,m.id
    offset greatest(coalesce(p_offset,0),0) limit 30
  )
  select coalesce(jsonb_agg(circuito.market_card(m,auth.uid(),m.owner_id=auth.uid() and circuito.active_role()='admin')
    || jsonb_build_object('next_day',p.day,'starts',p.starts,'ends',p.ends,'pin_lat',p.pin_lat,'pin_lng',p.pin_lng,
      'distance',round(p.km::numeric,1)) order by p.km nulls last,p.day,p.id),'[]')
  from page p join circuito.markets m on m.id=p.id
$$;

revoke all on function public.circuito_markets_by_categories(text[],integer,double precision,double precision,integer,date,integer)
  from public;
grant execute on function public.circuito_markets_by_categories(text[],integer,double precision,double precision,integer,date,integer)
  to anon,authenticated;

-- Retain the single-category API for existing app versions.
create or replace function public.circuito_markets(p_city integer default null,p_lat double precision default null,p_lng double precision default null,
  p_radius integer default 50,p_day date default null,p_category text default null,p_offset integer default 0)
returns jsonb language sql stable security definer set search_path='' as $$
  select public.circuito_markets_by_categories(
    case when p_category is null then null else array[p_category] end,p_city,p_lat,p_lng,p_radius,p_day,p_offset
  )
$$;
