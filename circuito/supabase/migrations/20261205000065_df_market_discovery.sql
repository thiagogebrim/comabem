create function circuito.search_markets(p_city_only boolean,p_categories text[],p_city integer,
  p_lat double precision,p_lng double precision,p_radius integer,p_day date,p_offset integer)
returns jsonb language sql stable set search_path='' as $$
  with center as (
    select case when p_city_only then p_lat else coalesce(p_lat,c.center_lat) end lat,
      case when p_city_only then p_lng else coalesce(p_lng,c.center_lng) end lng
    from (select 1) seed left join public.municipalities c on c.id=p_city
  ), pins as (
    select m.id,m.city_id,m.category,m.categories,
      case when p_city_only then m.lat else coalesce(m.lat,c.center_lat) end pin_lat,
      case when p_city_only then m.lng else coalesce(m.lng,c.center_lng) end pin_lng
    from circuito.markets m join public.municipalities c on c.id=m.city_id
    where m.published and circuito.can_view_owner(m.owner_id)
      and (not p_city_only or m.city_id=p_city)
  ), located as materialized (
    select pins.*,circuito.distance(center.lat,center.lng,pin_lat,pin_lng) km
    from pins cross join center
  ), nearby as materialized (
    select * from located
    where (p_lat is null and p_lng is null and (p_city is null or p_city_only))
       or km<=greatest(1,least(200,coalesce(p_radius,50)))
       or (not p_city_only and km is null and city_id=p_city)
  ), page as (
    select m.id,d.id occurrence_id,d.day,d.starts,d.ends,m.pin_lat,m.pin_lng,m.km
    from nearby m cross join lateral (
      select x.id,x.day,x.starts,x.ends from circuito.occurrences x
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
      'distance',round(p.km::numeric,1),'vendor_photo_date_id',case when exists (
        select 1 from circuito.openings o join circuito.participations e on e.opening_id=o.id and e.status='confirmed'
        join circuito.vendors v on v.id=e.vendor_id
        where o.occurrence_id=p.occurrence_id and v.published and circuito.can_view_owner(v.owner_id)
          and (v.avatar is not null or cardinality(v.photos)>0 or cardinality(v.hero_photos)>0)
      ) then p.occurrence_id end) order by p.km nulls last,p.day,p.id),'[]')
  from page p join circuito.markets m on m.id=p.id
$$;

revoke all on function circuito.search_markets(boolean,text[],integer,double precision,double precision,integer,date,integer)
  from public,anon,authenticated;

create or replace function public.circuito_markets_by_categories(p_categories text[],p_city integer default null,
  p_lat double precision default null,p_lng double precision default null,p_radius integer default 50,
  p_day date default null,p_offset integer default 0)
returns jsonb language sql stable security definer set search_path='' as $$
  select circuito.search_markets(false,p_categories,p_city,p_lat,p_lng,p_radius,p_day,p_offset)
$$;

create function public.circuito_markets_for_city(p_categories text[],p_city integer,
  p_lat double precision default null,p_lng double precision default null,p_radius integer default 50,
  p_day date default null,p_offset integer default 0)
returns jsonb language sql stable security definer set search_path='' as $$
  select circuito.search_markets(true,p_categories,p_city,p_lat,p_lng,p_radius,p_day,p_offset)
$$;

revoke all on function public.circuito_markets_for_city(text[],integer,double precision,double precision,integer,date,integer)
  from public;
grant execute on function public.circuito_markets_for_city(text[],integer,double precision,double precision,integer,date,integer)
  to anon,authenticated;
