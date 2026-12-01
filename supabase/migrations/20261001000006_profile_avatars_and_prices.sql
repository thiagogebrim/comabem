alter table marketplace.profiles
  add column avatar_data bytea check (octet_length(avatar_data) between 5 and 12288),
  add column avatar_source text check (avatar_source in ('photo','instagram')),
  add constraint profile_avatar_source check ((avatar_data is null) = (avatar_source is null));
alter table marketplace.listings
  add column avatar_data bytea check (octet_length(avatar_data) between 5 and 12288),
  add column price_cents integer check (price_cents between 0 and 999999999);

create table marketplace.instagram_import_attempts (
  user_id uuid not null references auth.users(id) on delete cascade,
  hour timestamptz not null,
  count integer not null check (count between 1 and 5),
  primary key (user_id, hour)
);
alter table marketplace.instagram_import_attempts enable row level security;

create function public.claim_instagram_import() returns void
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid();
begin
  if not marketplace.is_active_user(actor) then raise exception 'account_unavailable'; end if;
  delete from marketplace.instagram_import_attempts where user_id = actor and hour < date_trunc('hour', now()) - interval '1 day';
  insert into marketplace.instagram_import_attempts as attempts (user_id, hour, count)
    values (actor, date_trunc('hour', now()), 1)
    on conflict (user_id, hour) do update set count = attempts.count + 1 where attempts.count < 5;
  if not found then raise exception 'instagram_import_limit'; end if;
end
$$;

create or replace function marketplace.profile_json(profile marketplace.profiles) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', profile.id, 'kind', profile.kind, 'name', profile.name, 'phone', profile.phone,
    'instagram', profile.instagram, 'category', profile.category, 'venue', coalesce(nullif(profile.address, ''), profile.venue),
    'point', case when profile.latitude is not null then jsonb_build_object('lat', profile.latitude, 'lng', profile.longitude) end,
    'subcategory', marketplace.effective_subcategory(profile.category, profile.subcategory),
    'avatar', replace(encode(profile.avatar_data, 'base64'), chr(10), ''), 'avatarSource', profile.avatar_source,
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
    'id', ad.id, 'kind', ad.kind, 'title', ad.title, 'name', ad.name,
    'category', ad.category, 'description', ad.description, 'venue', coalesce(nullif(ad.address, ''), ad.venue),
    'startDate', ad.start_date, 'endDate', ad.end_date,
    'status', case when ad.status = 'published' and ad.closes_at <= now() then 'expired' else ad.status end,
    'createdAt', ad.created_at, 'isOwner', coalesce(auth.uid() = ad.owner_id, false),
    'instagram', ad.instagram,
    'point', case when ad.latitude is not null then jsonb_build_object('lat', ad.latitude, 'lng', ad.longitude) end,
    'subcategory', marketplace.effective_subcategory(ad.category, ad.subcategory),
    'location', case when coalesce(ad.location_city_id, place.city_id) is not null
      and (ad.address <> '' or ad.venue <> '' or ad.latitude is not null) then jsonb_build_object(
        'cityId', coalesce(ad.location_city_id, place.city_id), 'address', coalesce(nullif(ad.address, ''), ad.venue),
        'point', case when ad.latitude is not null then jsonb_build_object('lat', ad.latitude, 'lng', ad.longitude) end
    ) end,
    'avatar', replace(encode(ad.avatar_data, 'base64'), chr(10), ''), 'priceCents', ad.price_cents,
    'photoCount', (select count(*) from marketplace.listing_photos where listing_id = ad.id),
    'cities', (
      select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name, 'state', m.state)
        order by m.state, m.name), '[]'::jsonb)
      from marketplace.listing_cities c join public.municipalities m on m.id = c.city_id
      where c.listing_id = ad.id
    )
  ) || case when include_private then jsonb_build_object(
    'businessId', ad.business_profile_id,
    'phone', (select phone from marketplace.contacts where listing_id = ad.id))
    else '{}'::jsonb end
  from (select min(city_id) as city_id from marketplace.listing_cities where listing_id = ad.id) place
$$;

create function public.save_business_profile(
  p_id uuid, p_kind text, p_name text, p_phone text, p_instagram text, p_category text, p_subcategory text,
  p_city_ids integer[], p_location_city integer, p_address text, p_lat double precision, p_lng double precision,
  p_photos text[], p_avatar text, p_avatar_source text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  profile_id uuid;
  avatar bytea;
begin
  if not marketplace.is_active_user(auth.uid()) then raise exception 'account_unavailable'; end if;
  if (p_avatar is null) <> (p_avatar_source is null) then raise exception 'invalid_avatar'; end if;
  if p_avatar is not null then
    if length(p_avatar) > 16384 or p_avatar_source not in ('photo','instagram')
      or (p_avatar_source = 'photo' and coalesce(cardinality(p_photos), 0) = 0)
      or (p_avatar_source = 'instagram' and nullif(btrim(p_instagram), '') is null)
      then raise exception 'invalid_avatar'; end if;
    avatar := (marketplace.decode_profile_photos(array[p_avatar]))[1];
  end if;
  profile_id := (public.save_profile_form(p_id, p_kind, p_name, p_phone, p_instagram, p_category, p_subcategory, p_city_ids,
    p_location_city, p_address, p_lat, p_lng, p_photos)->>'id')::uuid;
  update marketplace.profiles set avatar_data = avatar, avatar_source = p_avatar_source where id = profile_id;
  return (select marketplace.profile_json(p) from marketplace.profiles p where p.id = profile_id);
end
$$;

create function public.save_priced_service_ad(
  p_id uuid, p_business_id uuid, p_kind text, p_category text, p_subcategory text, p_title text, p_description text,
  p_start_date date, p_end_date date, p_cities integer[], p_phone text, p_accept_rules boolean, p_instagram text,
  p_location_city integer, p_address text, p_lat double precision, p_lng double precision, p_photos text[], p_price_cents integer
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  ad_id uuid;
  avatar bytea;
  old_avatar bytea;
begin
  if not marketplace.is_active_user(auth.uid()) then raise exception 'account_unavailable'; end if;
  if p_price_cents is not null and p_price_cents not between 0 and 999999999 then raise exception 'invalid_price'; end if;
  select profile.avatar_data into avatar from marketplace.profiles profile
    where profile.id = p_business_id and profile.owner_id = auth.uid() for share;
  if not found then raise exception 'business_required'; end if;
  if p_id is not null then
    select ad.avatar_data into old_avatar from marketplace.listings ad where ad.id = p_id and ad.owner_id = auth.uid() for update;
  end if;
  ad_id := (public.save_service_ad(p_id, p_business_id, p_kind, p_category, p_subcategory, p_title, p_description,
    p_start_date, p_end_date, p_cities, p_phone, p_accept_rules, p_instagram, p_location_city, p_address, p_lat, p_lng,
    p_photos)->>'id')::uuid;
  update marketplace.listings set avatar_data = avatar, price_cents = p_price_cents where id = ad_id;
  if avatar is not null and avatar is distinct from old_avatar then
    update marketplace.listings set status = 'review', review_reason = 'Fotos: verificar foto do perfil e texto' where id = ad_id;
  end if;
  return (select marketplace.listing_json(ad, true) from marketplace.listings ad where ad.id = ad_id);
end
$$;

revoke execute on function public.save_profile_form(uuid,text,text,text,text,text,text,integer[],integer,text,double precision,double precision,text[]),
  public.save_service_ad(uuid,uuid,text,text,text,text,text,date,date,integer[],text,boolean,text,integer,text,double precision,double precision,text[])
  from public, anon, authenticated;
revoke all on function public.claim_instagram_import(),
  public.save_business_profile(uuid,text,text,text,text,text,text,integer[],integer,text,double precision,double precision,text[],text,text),
  public.save_priced_service_ad(uuid,uuid,text,text,text,text,text,date,date,integer[],text,boolean,text,integer,text,double precision,double precision,text[],integer)
  from public, anon, authenticated;
grant execute on function public.claim_instagram_import(),
  public.save_business_profile(uuid,text,text,text,text,text,text,integer[],integer,text,double precision,double precision,text[],text,text),
  public.save_priced_service_ad(uuid,uuid,text,text,text,text,text,date,date,integer[],text,boolean,text,integer,text,double precision,double precision,text[],integer)
  to authenticated;

