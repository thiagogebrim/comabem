alter table marketplace.profiles add column service_intent text
  check (service_intent in ('seek','offer','both'));
alter table marketplace.listings add column price_rate text
  check (price_rate is null or (price_rate in ('daily','hourly') and price_cents is not null));

create or replace function marketplace.profile_json(profile marketplace.profiles) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', profile.id, 'kind', profile.kind, 'name', profile.name, 'phone', profile.phone,
    'instagram', profile.instagram, 'contactEmail', profile.contact_email, 'category', profile.category, 'venue', coalesce(nullif(profile.address, ''), profile.venue),
    'point', case when profile.latitude is not null then jsonb_build_object('lat', profile.latitude, 'lng', profile.longitude) end,
    'subcategory', marketplace.effective_subcategory(profile.category, profile.subcategory),
    'avatar', replace(encode(profile.avatar_data, 'base64'), chr(10), ''), 'avatarSource', profile.avatar_source,
    'services', profile.service_names, 'serviceIntent', profile.service_intent,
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
    'businessId', ad.business_profile_id, 'scheduleZone', ad.schedule_zone,
    'phone', (select phone from marketplace.contacts where listing_id = ad.id))
    else '{}'::jsonb end
  from (select min(city_id) as city_id from marketplace.listing_cities where listing_id = ad.id) place
  cross join (select marketplace.is_active_user(auth.uid()) as registered) viewer
$$;

create or replace function public.save_priced_service_ad(
  p_id uuid, p_business_id uuid, p_kind text, p_category text, p_subcategory text, p_title text, p_description text,
  p_start_date date, p_end_date date, p_cities integer[], p_phone text, p_accept_rules boolean, p_instagram text,
  p_location_city integer, p_address text, p_lat double precision, p_lng double precision, p_photos text[], p_price_cents integer
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  ad_id uuid;
  avatar bytea;
  old_avatar bytea;
  email text;
begin
  if not marketplace.is_active_user(auth.uid()) then raise exception 'account_unavailable'; end if;
  if p_price_cents is not null and p_price_cents not between 0 and 999999999 then raise exception 'invalid_price'; end if;
  select profile.avatar_data, profile.contact_email into avatar, email from marketplace.profiles profile
    where profile.id = p_business_id and profile.owner_id = auth.uid() for share;
  if not found then raise exception 'business_required'; end if;
  if p_id is not null then
    select ad.avatar_data into old_avatar from marketplace.listings ad where ad.id = p_id and ad.owner_id = auth.uid() for update;
  end if;
  ad_id := (public.save_service_ad(p_id, p_business_id, p_kind, p_category, p_subcategory, p_title, p_description,
    p_start_date, p_end_date, p_cities, p_phone, p_accept_rules, p_instagram, p_location_city, p_address, p_lat, p_lng,
    p_photos)->>'id')::uuid;
  update marketplace.listings set avatar_data = avatar, price_cents = p_price_cents, price_rate = case when p_price_cents is not null then price_rate end, contact_email = email where id = ad_id;
  if avatar is not null and avatar is distinct from old_avatar then
    update marketplace.listings set status = 'review', review_reason = 'Fotos: verificar foto do perfil e texto' where id = ad_id;
  end if;
  return (select marketplace.listing_json(ad, true) from marketplace.listings ad where ad.id = ad_id);
end
$$;

create function public.save_business_profile_intent(
  p_id uuid, p_kind text, p_name text, p_phone text, p_instagram text, p_category text, p_subcategory text,
  p_city_ids integer[], p_location_city integer, p_address text, p_lat double precision, p_lng double precision,
  p_photos text[], p_avatar text, p_avatar_source text, p_services text[], p_contact_email text, p_service_intent text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare profile_id uuid;
begin
  if not marketplace.is_active_user(auth.uid()) then raise exception 'account_unavailable'; end if;
  if p_service_intent is not null and p_service_intent not in ('seek','offer','both') then
    raise exception 'invalid_service_intent';
  end if;
  profile_id := (public.save_business_profile_contact(p_id, p_kind, p_name, p_phone, p_instagram, p_category, p_subcategory,
    p_city_ids, p_location_city, p_address, p_lat, p_lng, p_photos, p_avatar, p_avatar_source, p_services, p_contact_email)->>'id')::uuid;
  update marketplace.profiles set service_intent = p_service_intent where id = profile_id;
  return (select marketplace.profile_json(p) from marketplace.profiles p where p.id = profile_id);
end
$$;

create function public.save_service_ad_rate(
  p_id uuid, p_business_id uuid, p_kind text, p_category text, p_subcategory text, p_title text, p_description text,
  p_start_date date, p_end_date date, p_cities integer[], p_phone text, p_accept_rules boolean, p_instagram text,
  p_location_city integer, p_address text, p_lat double precision, p_lng double precision, p_photos text[],
  p_price_cents integer, p_price_rate text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare ad_id uuid;
begin
  if not marketplace.is_active_user(auth.uid()) then raise exception 'account_unavailable'; end if;
  if p_price_rate is not null and (p_price_rate not in ('daily','hourly') or p_price_cents is null) then
    raise exception 'invalid_price_rate';
  end if;
  ad_id := (public.save_priced_service_ad(p_id, p_business_id, p_kind, p_category, p_subcategory, p_title, p_description,
    p_start_date, p_end_date, p_cities, p_phone, p_accept_rules, p_instagram, p_location_city, p_address,
    p_lat, p_lng, p_photos, p_price_cents)->>'id')::uuid;
  update marketplace.listings set price_rate = p_price_rate where id = ad_id;
  return (select marketplace.listing_json(ad, true) from marketplace.listings ad where ad.id = ad_id);
end
$$;

revoke all on function
  public.save_business_profile_intent(uuid,text,text,text,text,text,text,integer[],integer,text,double precision,double precision,text[],text,text,text[],text,text),
  public.save_service_ad_rate(uuid,uuid,text,text,text,text,text,date,date,integer[],text,boolean,text,integer,text,double precision,double precision,text[],integer,text)
  from public, anon, authenticated;
grant execute on function
  public.save_business_profile_intent(uuid,text,text,text,text,text,text,integer[],integer,text,double precision,double precision,text[],text,text,text[],text,text),
  public.save_service_ad_rate(uuid,uuid,text,text,text,text,text,date,date,integer[],text,boolean,text,integer,text,double precision,double precision,text[],integer,text)
  to authenticated;

