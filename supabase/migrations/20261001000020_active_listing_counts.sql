create function marketplace.nearby_active_listings(
  p_category text, p_subcategory text, p_city_ids integer[], p_states text[], p_radius_km integer
) returns setof marketplace.listings
language sql stable set search_path = '' as $$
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
  select ad.*
  from marketplace.listings ad cross join criteria
  where ad.status = 'published' and marketplace.is_visible(ad, auth.uid())
    and cardinality(criteria.city_ids) <= 400 and cardinality(criteria.states) <= 27
    and (p_category is null or marketplace.standard_category(ad.category) = p_category)
    and (p_subcategory is null or marketplace.effective_subcategory(ad.category, ad.subcategory) = p_subcategory)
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
$$;

revoke all on function marketplace.nearby_active_listings(text,text,integer[],text[],integer) from public, anon, authenticated;

create or replace function public.browse_nearby_listings(
  p_kind text, p_category text default null, p_subcategory text default null,
  p_city_ids integer[] default '{}', p_states text[] default '{}', p_radius_km integer default 0,
  p_before timestamptz default null, p_before_id uuid default null
) returns setof jsonb
language sql stable security definer set search_path = '' as $$
  select marketplace.listing_json(ad)
  from marketplace.nearby_active_listings(p_category, p_subcategory, p_city_ids, p_states, p_radius_km) ad
  where ad.kind = p_kind
    and ((p_before is null and p_before_id is null) or (ad.created_at, ad.id) < (p_before, p_before_id))
  order by ad.created_at desc, ad.id desc limit 20
$$;

create function public.active_listing_counts(
  p_category text default null, p_subcategory text default null,
  p_city_ids integer[] default '{}', p_states text[] default '{}', p_radius_km integer default 0
) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'opening', count(*) filter (where ad.kind = 'opening'),
    'offer', count(*) filter (where ad.kind = 'offer')
  )
  from marketplace.nearby_active_listings(p_category, p_subcategory, p_city_ids, p_states, p_radius_km) ad
$$;

revoke all on function public.active_listing_counts(text,text,integer[],text[],integer) from public, anon, authenticated;
grant execute on function public.active_listing_counts(text,text,integer[],text[],integer) to anon, authenticated;
