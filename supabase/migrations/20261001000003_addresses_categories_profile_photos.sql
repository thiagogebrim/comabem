alter table marketplace.listings
  add column address text not null default '' check (char_length(address) <= 160),
  add column location_city_id integer references public.municipalities(id),
  add column subcategory text;
alter table marketplace.profiles
  add column address text not null default '' check (char_length(address) <= 160),
  add column location_city_id integer references public.municipalities(id),
  add column subcategory text;

update marketplace.listings ad set address = ad.venue, location_city_id = (
  select min(city_id) from marketplace.listing_cities where listing_id = ad.id
) where ad.venue <> '' or ad.latitude is not null;
update marketplace.profiles set address = venue, location_city_id = city_ids[1]
where venue <> '' or latitude is not null;

create table marketplace.profile_photos (
  profile_id uuid not null references marketplace.profiles(id) on delete cascade,
  position smallint not null check (position between 1 and 3),
  photo bytea not null check (octet_length(photo) between 5 and 393216),
  primary key (profile_id, position)
);
alter table marketplace.profile_photos enable row level security;

create function marketplace.standard_category(category text) returns text
language sql immutable set search_path = '' as $$
  select case when category in ('burger','hotdog') then 'food'
    when category in ('music','comedy') then 'entertainment' else category end
$$;

create function marketplace.effective_subcategory(category text, subcategory text) returns text
language sql immutable set search_path = '' as $$
  select coalesce(subcategory, case when category <> marketplace.standard_category(category) then category end)
$$;

create function marketplace.check_form_details(
  category text, subcategory text, city_ids integer[], location_city integer, address text,
  latitude double precision, longitude double precision
) returns void language plpgsql set search_path = '' as $$
begin
  if subcategory is not null and not coalesce(subcategory = any(case category
    when 'food' then array['burger','hotdog','pizza','barbecue','snacks','sweets','drinks','meals','coffee','other_food']
    when 'retail' then array['crafts','fashion','decor','beauty','other_retail']
    when 'entertainment' then array['music','comedy','dj','children','circus','dance','theater','other_entertainment']
    when 'other' then array['services','other_service']
    end), false) then raise exception 'invalid_subcategory'; end if;
  if address is null or char_length(address) > 160
    or regexp_replace(lower(address), '\m[0-9]{5}-?[0-9]{3}\M', '', 'g') ~ '(https?://|www\.|wa\.me/|[[:alnum:]._%+-]+@[[:alnum:].-]+\.[[:alpha:]]{2,}|[0-9]([[:space:]().+-]*[0-9]){9,})'
    then raise exception 'invalid_address'; end if;
  if location_city is not null and not coalesce(location_city = any(city_ids), false) then
    raise exception 'invalid_cities';
  end if;
  if (address <> '' or latitude is not null or longitude is not null) is distinct from (location_city is not null) then
    raise exception 'invalid_point';
  end if;
end
$$;

create function marketplace.decode_profile_photos(photos text[]) returns bytea[]
language plpgsql immutable set search_path = '' as $$
declare
  raw text;
  image bytea;
  images bytea[] := '{}';
begin
  if photos is null or cardinality(photos) > 3 then raise exception 'invalid_photos'; end if;
  foreach raw in array photos loop
    if raw is null or length(raw) > 524288 or raw !~ '^[A-Za-z0-9+/]+={0,2}$' or length(raw) % 4 <> 0
      then raise exception 'invalid_photos'; end if;
    image := decode(raw, 'base64');
    if octet_length(image) not between 5 and 393216 or substring(image from 1 for 3) <> decode('ffd8ff', 'hex')
      or substring(image from octet_length(image) - 1) <> decode('ffd9', 'hex') then raise exception 'invalid_photos'; end if;
    images := array_append(images, image);
  end loop;
  return images;
end
$$;

create or replace function marketplace.profile_json(profile marketplace.profiles) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', profile.id, 'kind', profile.kind, 'name', profile.name, 'phone', profile.phone,
    'instagram', profile.instagram, 'category', profile.category, 'venue', coalesce(nullif(profile.address, ''), profile.venue),
    'point', case when profile.latitude is not null then jsonb_build_object('lat', profile.latitude, 'lng', profile.longitude) end,
    'subcategory', marketplace.effective_subcategory(profile.category, profile.subcategory),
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
  from (select min(city_id) as city_id from marketplace.listing_cities where listing_id = ad.id) place
$$;

create function public.profile_photos(p_id uuid) returns setof text
language sql stable security definer set search_path = '' as $$
  select replace(encode(ph.photo, 'base64'), chr(10), '')
  from marketplace.profile_photos ph join marketplace.profiles p on p.id = ph.profile_id
  where p.id = p_id and p.owner_id = auth.uid() and marketplace.is_active_user(auth.uid())
  order by ph.position
$$;

create function public.save_profile_form(
  p_id uuid, p_kind text, p_name text, p_phone text, p_instagram text, p_category text, p_subcategory text,
  p_city_ids integer[], p_location_city integer, p_address text, p_lat double precision, p_lng double precision, p_photos text[]
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  new_id uuid;
  images bytea[];
begin
  if not marketplace.is_active_user(auth.uid()) then raise exception 'account_unavailable'; end if;
  p_address := btrim(p_address);
  perform marketplace.check_form_details(p_category, p_subcategory, p_city_ids, p_location_city, p_address, p_lat, p_lng);
  images := marketplace.decode_profile_photos(p_photos);
  new_id := (public.save_profile(p_id, p_kind, p_name, p_phone, p_instagram, p_category, '',
    p_city_ids, p_lat, p_lng)->>'id')::uuid;
  update marketplace.profiles set address = p_address, location_city_id = p_location_city, subcategory = p_subcategory where id = new_id;
  delete from marketplace.profile_photos where profile_id = new_id;
  insert into marketplace.profile_photos (profile_id, position, photo)
    select new_id, items.position, items.photo from unnest(images) with ordinality items(photo, position);
  return (select marketplace.profile_json(p) from marketplace.profiles p where p.id = new_id);
end
$$;

create function public.save_listing_form(
  p_id uuid, p_kind text, p_category text, p_subcategory text, p_title text, p_name text, p_description text,
  p_start_date date, p_end_date date, p_cities integer[], p_phone text, p_accept_rules boolean, p_instagram text,
  p_location_city integer, p_address text, p_lat double precision, p_lng double precision, p_photos text[]
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  ad_id uuid;
begin
  if not marketplace.is_active_user(auth.uid()) then raise exception 'account_unavailable'; end if;
  p_address := btrim(p_address);
  perform marketplace.check_form_details(p_category, p_subcategory, p_cities, p_location_city, p_address, p_lat, p_lng);
  ad_id := (public.save_listing_details(p_id, p_kind, p_category, p_title, p_name, p_description, '', p_start_date,
    p_end_date, p_cities, p_phone, p_accept_rules, p_instagram, p_lat, p_lng, p_photos)->>'id')::uuid;
  update marketplace.listings set address = p_address, location_city_id = p_location_city, subcategory = p_subcategory where id = ad_id;
  return (select marketplace.listing_json(ad, true) from marketplace.listings ad where id = ad_id);
end
$$;

create function public.browse_listing_categories(
  p_kind text, p_category text default null, p_subcategory text default null,
  p_state text default null, p_city integer default null,
  p_before timestamptz default null, p_before_id uuid default null
) returns setof jsonb
language sql stable security definer set search_path = '' as $$
  select marketplace.listing_json(ad)
  from marketplace.listings ad
  where ad.kind = p_kind and ad.status = 'published' and marketplace.is_visible(ad, auth.uid())
    and (p_category is null or marketplace.standard_category(ad.category) = p_category)
    and (p_subcategory is null or marketplace.effective_subcategory(ad.category, ad.subcategory) = p_subcategory)
    and ((p_before is null and p_before_id is null) or (ad.created_at, ad.id) < (p_before, p_before_id))
    and ((p_state is null and p_city is null) or exists (
      select 1 from marketplace.listing_cities c join public.municipalities m on m.id = c.city_id
      where c.listing_id = ad.id and (p_state is null or m.state = p_state) and (p_city is null or m.id = p_city)
    ))
  order by ad.created_at desc, ad.id desc limit 20
$$;

revoke all on function public.save_profile_form(uuid,text,text,text,text,text,text,integer[],integer,text,double precision,double precision,text[]),
  public.profile_photos(uuid), public.save_listing_form(uuid,text,text,text,text,text,text,date,date,integer[],text,boolean,text,integer,text,double precision,double precision,text[])
  from public, anon, authenticated;
grant execute on function public.save_profile_form(uuid,text,text,text,text,text,text,integer[],integer,text,double precision,double precision,text[]),
  public.profile_photos(uuid), public.save_listing_form(uuid,text,text,text,text,text,text,date,date,integer[],text,boolean,text,integer,text,double precision,double precision,text[])
  to authenticated;
revoke all on function public.browse_listing_categories(text,text,text,text,integer,timestamptz,uuid) from public, anon, authenticated;
grant execute on function public.browse_listing_categories(text,text,text,text,integer,timestamptz,uuid) to anon, authenticated;

