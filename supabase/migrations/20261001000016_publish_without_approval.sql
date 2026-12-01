drop trigger keep_photo_review on marketplace.listings;
drop function marketplace.keep_photo_review();

create or replace function public.save_listing(
  p_id uuid, p_kind text, p_category text, p_title text, p_name text, p_description text,
  p_venue text, p_start_date date, p_end_date date, p_cities integer[], p_phone text, p_accept_rules boolean
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  ad_id uuid := p_id;
  current_status text;
  original_start date;
  old_opens timestamptz;
  old_closes timestamptz;
  zone text;
  event_open timestamptz;
  local_today date;
  event_close timestamptz;
  public_text text;
begin
  if not marketplace.is_active_user(actor) then raise exception 'account_unavailable'; end if;
  if p_accept_rules is distinct from true then raise exception 'rules_required'; end if;
  if p_kind is null or p_kind not in ('opening','offer') then raise exception 'invalid_kind'; end if;
  if p_category is null or p_category not in ('burger','hotdog','food','retail','music','entertainment','comedy','other','home','technology','professional','beauty') then
    raise exception 'invalid_category';
  end if;
  if p_phone is null or p_phone !~ '^55[1-9][0-9]([2-5][0-9]{7}|9[0-9]{8})$' then raise exception 'invalid_phone'; end if;
  if p_cities is null or cardinality(p_cities) not between 1 and 20
    or (select count(*) from public.municipalities where id = any(p_cities)) <> cardinality(p_cities)
    or (p_kind = 'opening' and cardinality(p_cities) <> 1) then raise exception 'invalid_cities'; end if;
  if ad_id is not null then
    select status, start_date, opens_at, closes_at, schedule_zone
      into current_status, original_start, old_opens, old_closes, zone
      from marketplace.listings where id = ad_id and owner_id = actor for update;
    if not found or current_status in ('closed', 'hidden') or old_closes <= now() then
      raise exception 'listing_unavailable';
    end if;
  end if;
  if p_start_date is null then raise exception 'start_date_required'; end if;
  if old_opens <= now() and p_start_date is distinct from original_start then
    raise exception 'listing_start_locked';
  end if;
  if old_opens is null or old_opens > now() then
    select marketplace.event_zone(m.id, m.state) into zone
      from public.municipalities m where m.id = any(p_cities) order by m.id limit 1;
  end if;
  local_today := (now() at time zone zone)::date;
  p_end_date := coalesce(p_end_date, p_start_date + 6);
  if p_end_date < p_start_date or p_end_date > p_start_date + 6 then
    raise exception 'listing_duration';
  end if;
  if p_end_date < local_today or (p_start_date < local_today and old_opens is distinct from
      (p_start_date::timestamp at time zone zone))
      or p_end_date > local_today + interval '5 years' then raise exception 'invalid_dates'; end if;
  event_open := p_start_date::timestamp at time zone zone;
  event_close := (p_end_date + 1)::timestamp at time zone zone;
  if p_kind = 'offer' then p_venue := ''; end if;
  p_title := btrim(p_title);
  p_name := btrim(p_name);
  p_description := btrim(p_description);
  p_venue := coalesce(btrim(p_venue), '');
  if p_title is null or char_length(p_title) not between 3 and 80
    or p_name is null or char_length(p_name) not between 2 and 80
    or p_description is null or char_length(p_description) not between 15 and 1500
    or char_length(p_venue) > 120 then raise exception 'invalid_text'; end if;

  public_text := lower(concat_ws(' ', p_title, p_name, p_description, p_venue));
  if public_text ~ '(https?://|www\.|wa\.me/|[[:alnum:]._%+-]+@[[:alnum:].-]+\.[[:alpha:]]{2,}|[0-9]([[:space:]().+-]*[0-9]){7,})'
    or regexp_replace(public_text, '[^0-9]', '', 'g') like '%' || right(p_phone, 8) || '%' then
    raise exception 'public_contact';
  end if;

  if ad_id is null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(actor::text, 0));
    if (select count(*) from marketplace.listings where owner_id = actor and created_at > now() - interval '1 day') >= 20 then
      raise exception 'posting_limit';
    end if;
    insert into marketplace.listings (owner_id, kind, category, title, name, description, venue, start_date, end_date, opens_at, closes_at, schedule_zone, status)
    values (actor, p_kind, p_category, p_title, p_name, p_description, p_venue, p_start_date, p_end_date, event_open, event_close, zone, 'published')
    returning id into ad_id;
  else
    update marketplace.listings set kind = p_kind, category = p_category, title = p_title, name = p_name,
      description = p_description, venue = p_venue, start_date = p_start_date, end_date = p_end_date,
      opens_at = event_open, closes_at = event_close, schedule_zone = zone, status = 'published', review_reason = null, updated_at = now()
    where id = ad_id;
    delete from marketplace.listing_cities where listing_id = ad_id;
  end if;
  insert into marketplace.listing_cities (listing_id, city_id)
    select ad_id, cities.city_id from unnest(p_cities) as cities(city_id);
  insert into marketplace.contacts (listing_id, phone) values (ad_id, p_phone)
    on conflict (listing_id) do update set phone = excluded.phone;
  return (select marketplace.listing_json(ad, true) from marketplace.listings ad where id = ad_id);
end
$$;

create or replace function public.save_listing_details(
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
  end if;
  update marketplace.listings set instagram = p_instagram, latitude = p_lat, longitude = p_lng where id = ad_id;
  return (select marketplace.listing_json(ad, true) from marketplace.listings ad where ad.id = ad_id);
end
$$;

create or replace function public.save_priced_service_ad(
  p_id uuid, p_business_id uuid, p_kind text, p_category text, p_subcategory text, p_title text, p_description text,
  p_start_date date, p_end_date date, p_cities integer[], p_phone text, p_accept_rules boolean, p_instagram text,
  p_location_city integer, p_address text, p_lat double precision, p_lng double precision, p_photos text[], p_price_cents integer
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  ad_id uuid;
  avatar bytea;
  email text;
begin
  if not marketplace.is_active_user(auth.uid()) then raise exception 'account_unavailable'; end if;
  if p_price_cents is not null and p_price_cents not between 0 and 999999999 then raise exception 'invalid_price'; end if;
  select profile.avatar_data, profile.contact_email into avatar, email from marketplace.profiles profile
    where profile.id = p_business_id and profile.owner_id = auth.uid() for share;
  if not found then raise exception 'business_required'; end if;
  ad_id := (public.save_service_ad(p_id, p_business_id, p_kind, p_category, p_subcategory, p_title, p_description,
    p_start_date, p_end_date, p_cities, p_phone, p_accept_rules, p_instagram, p_location_city, p_address, p_lat, p_lng,
    p_photos)->>'id')::uuid;
  update marketplace.listings set avatar_data = avatar, price_cents = p_price_cents, price_rate = case when p_price_cents is not null then price_rate end, contact_email = email where id = ad_id;
  return (select marketplace.listing_json(ad, true) from marketplace.listings ad where ad.id = ad_id);
end
$$;

update marketplace.listings set status = 'published', review_reason = null where status = 'review';
