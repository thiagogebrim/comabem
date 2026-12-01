alter table marketplace.listings
  add column instagram text check (instagram is null or instagram ~ '^[A-Za-z0-9._]{1,30}$'),
  add column latitude double precision,
  add column longitude double precision,
  add constraint listing_point check (
    (latitude is null and longitude is null) or
    (latitude is not null and longitude is not null and latitude between -35 and 6 and longitude between -75 and -28)
  );

create table marketplace.listing_photos (
  listing_id uuid not null references marketplace.listings(id) on delete cascade,
  position smallint not null check (position between 1 and 3),
  photo bytea not null check (octet_length(photo) between 4 and 393216),
  primary key (listing_id, position)
);
alter table marketplace.listing_photos enable row level security;

create table marketplace.profiles (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('opening','offer')),
  name text not null check (char_length(name) between 2 and 80),
  phone text not null check (phone ~ '^55[1-9][0-9]([2-5][0-9]{7}|9[0-9]{8})$'),
  instagram text check (instagram is null or instagram ~ '^[A-Za-z0-9._]{1,30}$'),
  category text check (category in ('burger','hotdog','food','retail','music','entertainment','comedy','other')),
  venue text not null check (char_length(venue) <= 120),
  city_ids integer[] not null,
  latitude double precision,
  longitude double precision,
  updated_at timestamptz not null default now(),
  check ((latitude is null and longitude is null) or
    (latitude is not null and longitude is not null and latitude between -35 and 6 and longitude between -75 and -28))
);
create index profiles_owner on marketplace.profiles (owner_id, updated_at desc);
alter table marketplace.profiles enable row level security;

create function marketplace.profile_json(profile marketplace.profiles) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', profile.id, 'kind', profile.kind, 'name', profile.name, 'phone', profile.phone,
    'instagram', profile.instagram, 'category', profile.category, 'venue', profile.venue,
    'point', case when profile.latitude is not null then jsonb_build_object('lat', profile.latitude, 'lng', profile.longitude) end,
    'cities', (select jsonb_agg(jsonb_build_object('id', city.id, 'name', city.name, 'state', city.state) order by items.position)
      from unnest(profile.city_ids) with ordinality items(id, position) join public.municipalities city on city.id = items.id)
  )
$$;

create function public.my_profiles() returns setof jsonb
language sql stable security definer set search_path = '' as $$
  select marketplace.profile_json(p)
  from marketplace.profiles p where owner_id = auth.uid() and marketplace.is_active_user(auth.uid())
  order by updated_at desc, id desc
$$;

create function public.save_profile(
  p_id uuid, p_kind text, p_name text, p_phone text, p_instagram text, p_category text, p_venue text,
  p_city_ids integer[], p_lat double precision, p_lng double precision
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  result marketplace.profiles;
begin
  if not marketplace.is_active_user(actor) then raise exception 'account_unavailable'; end if;
  if p_kind is null or p_kind not in ('opening','offer') or p_name is null or char_length(btrim(p_name)) not between 2 and 80
    or char_length(coalesce(p_venue, '')) > 120 then raise exception 'invalid_profile'; end if;
  if p_phone is null or p_phone !~ '^55[1-9][0-9]([2-5][0-9]{7}|9[0-9]{8})$' then raise exception 'invalid_phone'; end if;
  if p_instagram is not null and p_instagram !~ '^[A-Za-z0-9._]{1,30}$' then raise exception 'invalid_instagram'; end if;
  if p_city_ids is null or cardinality(p_city_ids) not between 1 and 20
    or (p_kind = 'opening' and cardinality(p_city_ids) <> 1)
    or (select count(*) from public.municipalities where id = any(p_city_ids)) <> cardinality(p_city_ids)
    then raise exception 'invalid_cities'; end if;
  if (p_lat is null) <> (p_lng is null) or (p_lat is not null and (p_lat not between -35 and 6 or p_lng not between -75 and -28))
    then raise exception 'invalid_point'; end if;
  if p_id is null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(actor::text, 1));
    if (select count(*) from marketplace.profiles where owner_id = actor) >= 20 then raise exception 'profile_limit'; end if;
    insert into marketplace.profiles (owner_id, kind, name, phone, instagram, category, venue, city_ids, latitude, longitude)
    values (actor, p_kind, btrim(p_name), p_phone, p_instagram, p_category, btrim(coalesce(p_venue, '')), p_city_ids, p_lat, p_lng)
    returning * into result;
  else
    update marketplace.profiles set kind = p_kind, name = btrim(p_name), phone = p_phone, instagram = p_instagram,
      category = p_category, venue = btrim(coalesce(p_venue, '')), city_ids = p_city_ids,
      latitude = p_lat, longitude = p_lng, updated_at = now()
    where id = p_id and owner_id = actor returning * into result;
    if not found then raise exception 'profile_unavailable'; end if;
  end if;
  return marketplace.profile_json(result);
end
$$;

create function public.delete_profile(p_id uuid) returns void
language sql security definer set search_path = '' as $$
  delete from marketplace.profiles where id = p_id and owner_id = auth.uid()
$$;

create or replace function marketplace.listing_json(ad marketplace.listings, include_private boolean default false) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', ad.id, 'kind', ad.kind, 'title', ad.title, 'name', ad.name,
    'category', ad.category, 'description', ad.description, 'venue', ad.venue,
    'startDate', ad.start_date, 'endDate', ad.end_date,
    'status', case when ad.status = 'published' and ad.closes_at <= now() then 'expired' else ad.status end,
    'createdAt', ad.created_at, 'isOwner', coalesce(auth.uid() = ad.owner_id, false),
    'instagram', ad.instagram,
    'point', case when ad.latitude is not null then jsonb_build_object('lat', ad.latitude, 'lng', ad.longitude) end,
    'photoCount', (select count(*) from marketplace.listing_photos where listing_id = ad.id),
    'cities', (
      select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name, 'state', m.state)
        order by m.state, m.name), '[]'::jsonb)
      from marketplace.listing_cities c join public.municipalities m on m.id = c.city_id
      where c.listing_id = ad.id
    )
  ) || case when include_private then jsonb_build_object(
    'phone', (select phone from marketplace.contacts where listing_id = ad.id))
    else '{}'::jsonb end
$$;

create function public.listing_photos(p_id uuid) returns setof text
language sql stable security definer set search_path = '' as $$
  select replace(encode(photo, 'base64'), chr(10), '')
  from marketplace.listing_photos photo
  join marketplace.listings ad on ad.id = photo.listing_id
  where ad.id = p_id and (ad.owner_id = auth.uid() or marketplace.is_visible(ad, auth.uid()))
  order by photo.position
$$;

create function marketplace.keep_photo_review() returns trigger
language plpgsql set search_path = '' as $$
begin
  if auth.uid() is not null and old.status = 'review' and old.review_reason like 'Fotos:%'
    and new.status in ('review', 'published') then
    new.status := 'review';
    new.review_reason := old.review_reason;
  end if;
  return new;
end
$$;
create trigger keep_photo_review before update on marketplace.listings
  for each row execute function marketplace.keep_photo_review();

create function public.save_listing_details(
  p_id uuid, p_kind text, p_category text, p_title text, p_name text, p_description text,
  p_venue text, p_start_date date, p_end_date date, p_cities integer[], p_phone text, p_accept_rules boolean,
  p_instagram text, p_lat double precision, p_lng double precision, p_photos text[]
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  ad_id uuid;
  photo text;
  image bytea;
  images bytea[] := '{}';
  previous bytea[];
begin
  if not marketplace.is_active_user(auth.uid()) then raise exception 'account_unavailable'; end if;
  if p_instagram is not null and p_instagram !~ '^[A-Za-z0-9._]{1,30}$' then raise exception 'invalid_instagram'; end if;
  if (p_lat is null) <> (p_lng is null) or (p_lat is not null and (p_lat not between -35 and 6 or p_lng not between -75 and -28))
    then raise exception 'invalid_point'; end if;
  if p_photos is null or cardinality(p_photos) > 3 then raise exception 'invalid_photos'; end if;
  foreach photo in array p_photos loop
    if photo is null or length(photo) > 524288 or photo !~ '^[A-Za-z0-9+/]+={0,2}$' or length(photo) % 4 <> 0
      then raise exception 'invalid_photos'; end if;
    image := decode(photo, 'base64');
    if octet_length(image) not between 5 and 393216 or substring(image from 1 for 3) <> decode('ffd8ff', 'hex')
      or substring(image from octet_length(image) - 1) <> decode('ffd9', 'hex') then raise exception 'invalid_photos'; end if;
    images := array_append(images, image);
  end loop;

  ad_id := (public.save_listing(p_id, p_kind, p_category, p_title, p_name, p_description, p_venue,
    p_start_date, p_end_date, p_cities, p_phone, p_accept_rules)->>'id')::uuid;
  select coalesce(array_agg(lp.photo order by lp.position), '{}'::bytea[]) into previous
    from marketplace.listing_photos lp where lp.listing_id = ad_id;
  if images <> previous then
    delete from marketplace.listing_photos where listing_id = ad_id;
    insert into marketplace.listing_photos (listing_id, position, photo)
      select ad_id, items.position, items.photo from unnest(images) with ordinality items(photo, position);
    if cardinality(images) > 0 then
      update marketplace.listings set status = 'review', review_reason = 'Fotos: verificar imagens e texto'
      where id = ad_id;
    end if;
  end if;
  update marketplace.listings set instagram = p_instagram, latitude = p_lat, longitude = p_lng where id = ad_id;
  return (select marketplace.listing_json(ad, true) from marketplace.listings ad where ad.id = ad_id);
end
$$;

revoke all on function public.my_profiles(), public.save_profile(uuid,text,text,text,text,text,text,integer[],double precision,double precision),
  public.delete_profile(uuid), public.save_listing_details(uuid,text,text,text,text,text,text,date,date,integer[],text,boolean,text,double precision,double precision,text[])
  from public, anon, authenticated;
grant execute on function public.my_profiles(), public.save_profile(uuid,text,text,text,text,text,text,integer[],double precision,double precision),
  public.delete_profile(uuid), public.save_listing_details(uuid,text,text,text,text,text,text,date,date,integer[],text,boolean,text,double precision,double precision,text[])
  to authenticated;
revoke all on function public.listing_photos(uuid) from public, anon, authenticated;
grant execute on function public.listing_photos(uuid) to anon, authenticated;

