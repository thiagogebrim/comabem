create or replace function marketplace.listing_json(ad marketplace.listings, include_private boolean default false) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', ad.id, 'kind', ad.kind,
    'restricted', not viewer.registered,
    'title', case when viewer.registered then ad.title else '' end,
    'name', case when viewer.registered then ad.name else '' end,
    'category', ad.category, 'description', case when viewer.registered then ad.description else '' end,
    'venue', case when viewer.registered then coalesce(nullif(ad.address, ''), ad.venue) else '' end,
    'startDate', ad.start_date, 'endDate', ad.end_date,
    'status', case when ad.status = 'published' and ad.closes_at <= now() then 'expired' else ad.status end,
    'createdAt', ad.created_at, 'isOwner', viewer.registered and coalesce(auth.uid() = ad.owner_id, false),
    'instagram', case when viewer.registered then ad.instagram end,
    'point', case when viewer.registered and ad.latitude is not null then jsonb_build_object('lat', ad.latitude, 'lng', ad.longitude) end,
    'subcategory', marketplace.effective_subcategory(ad.category, ad.subcategory),
    'location', case when viewer.registered and coalesce(ad.location_city_id, place.city_id) is not null
      and (ad.address <> '' or ad.venue <> '' or ad.latitude is not null) then jsonb_build_object(
        'cityId', coalesce(ad.location_city_id, place.city_id), 'address', coalesce(nullif(ad.address, ''), ad.venue),
        'point', case when viewer.registered and ad.latitude is not null then jsonb_build_object('lat', ad.latitude, 'lng', ad.longitude) end
    ) end,
    'avatar', case when viewer.registered then replace(encode(ad.avatar_data, 'base64'), chr(10), '') end, 'priceCents', ad.price_cents,
    'photoCount', case when viewer.registered then (select count(*) from marketplace.listing_photos where listing_id = ad.id) else 0 end,
    'cities', (
      select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name, 'state', m.state)
        order by m.state, m.name), '[]'::jsonb)
      from marketplace.listing_cities c join public.municipalities m on m.id = c.city_id
      where c.listing_id = ad.id
    )
  ) || case when include_private and viewer.registered and auth.uid() = ad.owner_id then jsonb_build_object(
    'businessId', ad.business_profile_id,
    'phone', (select phone from marketplace.contacts where listing_id = ad.id))
    else '{}'::jsonb end
  from (select min(city_id) as city_id from marketplace.listing_cities where listing_id = ad.id) place
  cross join (select marketplace.is_active_user(auth.uid()) as registered) viewer
$$;

create or replace function public.listing_photos(p_id uuid) returns setof text
language sql stable security definer set search_path = '' as $$
  select replace(encode(photo.photo, 'base64'), chr(10), '')
  from marketplace.listing_photos photo
  join marketplace.listings ad on ad.id = photo.listing_id
  where ad.id = p_id and marketplace.is_active_user(auth.uid())
    and (ad.owner_id = auth.uid() or marketplace.is_visible(ad, auth.uid()))
  order by photo.position
$$;
revoke execute on function public.listing_photos(uuid) from public, anon;

create function marketplace.distance_km(a_lat double precision, a_lng double precision, b_lat double precision, b_lng double precision)
returns double precision language sql immutable strict set search_path = '' as $$
  select 12742.0 * asin(sqrt(least(1.0, sin(radians(b_lat - a_lat) / 2) ^ 2 +
    cos(radians(a_lat)) * cos(radians(b_lat)) * sin(radians(b_lng - a_lng) / 2) ^ 2)))
$$;

create function public.browse_nearby_listings(
  p_kind text, p_category text default null, p_subcategory text default null,
  p_city_ids integer[] default '{}', p_states text[] default '{}', p_radius_km integer default 0,
  p_before timestamptz default null, p_before_id uuid default null
) returns setof jsonb
language sql stable security definer set search_path = '' as $$
  with criteria as (
    select coalesce(p_city_ids, '{}'::integer[]) as city_ids, coalesce(p_states, '{}'::text[]) as states,
      greatest(0, least(200, coalesce(p_radius_km, 0))) as radius,
      marketplace.is_active_user(auth.uid()) as registered
  ), saved_centers as (
    select distinct profile.location_city_id as city_id, profile.latitude as lat, profile.longitude as lng
    from marketplace.profiles profile cross join criteria
    where criteria.radius > 0 and profile.owner_id = auth.uid() and criteria.registered
      and profile.location_city_id = any(criteria.city_ids) and profile.latitude is not null
  ), centers as (
    select lat, lng from saved_centers
    union
    select m.center_lat, m.center_lng from public.municipalities m cross join criteria
    where criteria.radius > 0 and m.id = any(criteria.city_ids) and m.center_lat is not null
      and not exists (select 1 from saved_centers where city_id = m.id)
  )
  select marketplace.listing_json(ad)
  from marketplace.listings ad cross join criteria
  where ad.kind = p_kind and ad.status = 'published' and marketplace.is_visible(ad, auth.uid())
    and cardinality(criteria.city_ids) <= 400 and cardinality(criteria.states) <= 27
    and (p_category is null or marketplace.standard_category(ad.category) = p_category)
    and (p_subcategory is null or marketplace.effective_subcategory(ad.category, ad.subcategory) = p_subcategory)
    and ((p_before is null and p_before_id is null) or (ad.created_at, ad.id) < (p_before, p_before_id))
    and ((cardinality(criteria.city_ids) = 0 and cardinality(criteria.states) = 0) or exists (
      select 1 from marketplace.listing_cities c join public.municipalities m on m.id = c.city_id
      cross join lateral (select
        case when criteria.registered and ad.location_city_id = m.id and ad.latitude is not null then ad.latitude else m.center_lat end as lat,
        case when criteria.registered and ad.location_city_id = m.id and ad.longitude is not null then ad.longitude else m.center_lng end as lng
      ) place
      where c.listing_id = ad.id and (m.id = any(criteria.city_ids) or m.state = any(criteria.states) or (
        criteria.radius > 0 and exists (
          select 1 from centers
          where abs(centers.lat - place.lat) <= criteria.radius / 110.0
            and abs(centers.lng - place.lng) <= criteria.radius / 90.0
            and marketplace.distance_km(centers.lat, centers.lng, place.lat, place.lng) <= criteria.radius
        )
      ))
    ))
  order by ad.created_at desc, ad.id desc limit 20
$$;
revoke all on function public.browse_nearby_listings(text,text,text,integer[],text[],integer,timestamptz,uuid) from public, anon, authenticated;
grant execute on function public.browse_nearby_listings(text,text,text,integer[],text[],integer,timestamptz,uuid) to anon, authenticated;

