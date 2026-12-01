alter table marketplace.profiles add column requested_service_names text[] not null default '{}'
  check (cardinality(requested_service_names) <= 10);
alter table marketplace.profiles add column biography text check (char_length(biography) <= 1000);

create or replace function marketplace.profile_json(profile marketplace.profiles) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', profile.id, 'kind', profile.kind, 'name', profile.name, 'phone', profile.phone,
    'instagram', profile.instagram, 'contactEmail', profile.contact_email, 'category', profile.category, 'venue', coalesce(nullif(profile.address, ''), profile.venue),
    'point', case when profile.latitude is not null then jsonb_build_object('lat', profile.latitude, 'lng', profile.longitude) end,
    'subcategory', marketplace.effective_subcategory(profile.category, profile.subcategory),
    'avatar', replace(encode(profile.avatar_data, 'base64'), chr(10), ''), 'avatarSource', profile.avatar_source,
    'services', profile.service_names, 'serviceIntent', profile.service_intent,
    'requestedServices', profile.requested_service_names, 'biography', profile.biography,
    'photoCount', (select count(*) from marketplace.profile_photos ph where ph.profile_id = profile.id),
    'location', case when coalesce(profile.location_city_id, profile.city_ids[1]) is not null
      and (profile.address <> '' or profile.venue <> '' or profile.latitude is not null) then jsonb_build_object(
      'cityId', coalesce(profile.location_city_id, profile.city_ids[1]), 'address', coalesce(nullif(profile.address, ''), profile.venue),
      'point', case when profile.latitude is not null then jsonb_build_object('lat', profile.latitude, 'lng', profile.longitude) end
    ) end,
    'cities', (select jsonb_agg(jsonb_build_object('id', city.id, 'name', city.name, 'state', city.state) order by items.position)
      from unnest(profile.city_ids) with ordinality items(id, position) join public.municipalities city on city.id = items.id)
  )
$$;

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
    'activeFrom', ad.opens_at, 'activeUntil', ad.closes_at,
    'status', case
      when ad.status in ('published','review') and ad.closes_at <= now() then 'expired'
      when ad.status = 'published' and ad.opens_at > now() then 'scheduled'
      else ad.status end,
    'createdAt', ad.created_at, 'isOwner', viewer.registered and coalesce(auth.uid() = ad.owner_id, false),
    'instagram', case when viewer.registered then ad.instagram end,
    'contactEmail', case when viewer.registered then ad.contact_email end,
    'businessId', case when viewer.registered then ad.business_profile_id end,
    'point', case when viewer.registered and ad.latitude is not null then jsonb_build_object('lat', ad.latitude, 'lng', ad.longitude) end,
    'subcategory', marketplace.effective_subcategory(ad.category, ad.subcategory),
    'location', case when viewer.registered and coalesce(ad.location_city_id, place.city_id) is not null
      and (ad.address <> '' or ad.venue <> '' or ad.latitude is not null) then jsonb_build_object(
        'cityId', coalesce(ad.location_city_id, place.city_id), 'address', coalesce(nullif(ad.address, ''), ad.venue),
        'point', case when viewer.registered and ad.latitude is not null then jsonb_build_object('lat', ad.latitude, 'lng', ad.longitude) end
    ) end,
    'avatar', case when viewer.registered then replace(encode(ad.avatar_data, 'base64'), chr(10), '') end, 'priceCents', ad.price_cents, 'priceRate', ad.price_rate,
    'photoCount', case when viewer.registered then (select count(*) from marketplace.listing_photos where listing_id = ad.id) else 0 end,
    'cities', (
      select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name, 'state', m.state)
        order by m.state, m.name), '[]'::jsonb)
      from marketplace.listing_cities c join public.municipalities m on m.id = c.city_id
      where c.listing_id = ad.id
    )
  ) || case when include_private and viewer.registered and auth.uid() = ad.owner_id then jsonb_build_object(
    'scheduleZone', ad.schedule_zone,
    'phone', (select phone from marketplace.contacts where listing_id = ad.id))
    else '{}'::jsonb end
  from (select min(city_id) as city_id from marketplace.listing_cities where listing_id = ad.id) place
  cross join (select marketplace.is_active_user(auth.uid()) as registered) viewer
$$;

create function public.save_business_profile_full(
  p_id uuid, p_kind text, p_name text, p_phone text, p_instagram text, p_category text, p_subcategory text,
  p_city_ids integer[], p_location_city integer, p_address text, p_lat double precision, p_lng double precision,
  p_photos text[], p_avatar text, p_avatar_source text, p_services text[], p_contact_email text,
  p_service_intent text, p_requested_services text[], p_biography text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  profile_id uuid;
  names text[];
begin
  if not marketplace.is_active_user(auth.uid()) then raise exception 'account_unavailable'; end if;
  if p_requested_services is null or cardinality(p_requested_services) > 10 or exists (
    select 1 from unnest(p_requested_services) as items(name)
    where name is null or char_length(btrim(name)) not between 1 and 80 or name ~ '[[:cntrl:]]'
  ) then raise exception 'invalid_services'; end if;
  select coalesce(array_agg(btrim(name) order by position), '{}'::text[])
    into names from unnest(p_requested_services) with ordinality as items(name, position);
  if (select count(distinct lower(name)) from unnest(names) as items(name)) <> cardinality(names) then
    raise exception 'duplicate_services';
  end if;
  if char_length(btrim(p_biography)) > 1000 then raise exception 'invalid_biography'; end if;
  profile_id := (public.save_business_profile_intent(p_id, p_kind, p_name, p_phone, p_instagram, p_category, p_subcategory,
    p_city_ids, p_location_city, p_address, p_lat, p_lng, p_photos, p_avatar, p_avatar_source,
    p_services, p_contact_email, p_service_intent)->>'id')::uuid;
  update marketplace.profiles set requested_service_names = names, biography = nullif(btrim(p_biography), '')
    where id = profile_id;
  return (select marketplace.profile_json(p) from marketplace.profiles p where p.id = profile_id);
end
$$;

create function marketplace.can_visit_business(p_owner uuid, p_viewer uuid) returns boolean
language sql stable set search_path = '' as $$
  select marketplace.is_active_user(p_viewer) and marketplace.is_active_user(p_owner)
    and not exists (
      select 1 from marketplace.blocks
      where (blocker_id = p_viewer and blocked_id = p_owner)
        or (blocker_id = p_owner and blocked_id = p_viewer)
    )
$$;

create index if not exists business_active_listings_idx on marketplace.listings
  (business_profile_id, kind, created_at desc, id desc) where status = 'published';

create function public.business_profile(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select (marketplace.profile_json(p) - array['phone','location','venue','point','avatarSource','serviceIntent'])
    || jsonb_build_object('listings', coalesce((
      select jsonb_agg(marketplace.listing_json(latest.item) order by (latest.item).created_at desc, (latest.item).id desc)
      from (values ('opening'), ('offer')) as kinds(kind)
      cross join lateral (
        select item from marketplace.listings item
        where item.business_profile_id = p.id and item.owner_id = p.owner_id
          and item.kind = kinds.kind and item.status = 'published' and marketplace.is_visible(item, auth.uid())
        order by item.created_at desc, item.id desc limit 20
      ) latest
    ), '[]'::jsonb))
  from marketplace.profiles p
  where p.id = p_id and marketplace.can_visit_business(p.owner_id, auth.uid())
$$;

create function public.business_profile_photos(p_id uuid) returns setof text
language sql stable security definer set search_path = '' as $$
  select replace(encode(ph.photo, 'base64'), chr(10), '')
  from marketplace.profile_photos ph join marketplace.profiles p on p.id = ph.profile_id
  where p.id = p_id and marketplace.can_visit_business(p.owner_id, auth.uid())
  order by ph.position
$$;

revoke all on function
  marketplace.can_visit_business(uuid,uuid),
  public.save_business_profile_full(uuid,text,text,text,text,text,text,integer[],integer,text,double precision,double precision,text[],text,text,text[],text,text,text[],text),
  public.business_profile(uuid), public.business_profile_photos(uuid)
  from public, anon, authenticated;
grant execute on function
  public.save_business_profile_full(uuid,text,text,text,text,text,text,integer[],integer,text,double precision,double precision,text[],text,text,text[],text,text,text[],text),
  public.business_profile(uuid), public.business_profile_photos(uuid) to authenticated;
