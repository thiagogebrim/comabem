alter table marketplace.listings
  add column business_profile_id uuid references marketplace.profiles(id) on delete set null;

alter table marketplace.listings drop constraint listings_check;
alter table marketplace.listings add constraint listings_service_dates check (
  (start_date is null and end_date is null and closes_at is null)
  or (kind = 'opening' and start_date is not null and end_date is not null and end_date >= start_date and closes_at is not null)
);
alter table marketplace.listings drop constraint listings_category_check;
alter table marketplace.listings add constraint listings_category_check check (category in
  ('burger','hotdog','food','retail','music','entertainment','comedy','other','home','technology','professional','beauty'));
alter table marketplace.profiles drop constraint profiles_category_check;
alter table marketplace.profiles add constraint profiles_category_check check (category in
  ('burger','hotdog','food','retail','music','entertainment','comedy','other','home','technology','professional','beauty'));

update marketplace.listings ad
set business_profile_id = (
  select id from marketplace.profiles profile
  where profile.owner_id = ad.owner_id and profile.name = ad.name
  order by profile.updated_at desc, profile.id desc limit 1
);

create function marketplace.require_registered_business() returns trigger
language plpgsql set search_path = '' as $$
begin
  select profile.id into new.business_profile_id
  from marketplace.profiles profile where profile.owner_id = new.owner_id and profile.name = new.name
  order by profile.updated_at desc, profile.id desc limit 1 for key share;
  if not found then raise exception 'business_required'; end if;
  return new;
end
$$;
create trigger require_registered_business before insert on marketplace.listings
  for each row execute function marketplace.require_registered_business();

create or replace function marketplace.check_form_details(
  category text, subcategory text, city_ids integer[], location_city integer, address text,
  latitude double precision, longitude double precision
) returns void language plpgsql set search_path = '' as $$
begin
  if subcategory is not null and not coalesce(subcategory = any(case category
    when 'food' then array['burger','hotdog','pizza','barbecue','snacks','sweets','drinks','meals','coffee','other_food']
    when 'retail' then array['crafts','fashion','decor','beauty','other_retail']
    when 'entertainment' then array['music','comedy','dj','children','circus','dance','theater','other_entertainment']
    when 'home' then array['cleaning','electrical','plumbing','painting','repairs','gardening']
    when 'technology' then array['it_support','web_design','software','device_repair']
    when 'professional' then array['consulting','accounting','translation','design','photography','transport']
    when 'beauty' then array['hair','nails','makeup','wellness']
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

create or replace function public.save_listing(
  p_id uuid, p_kind text, p_category text, p_title text, p_name text, p_description text,
  p_venue text, p_start_date date, p_end_date date, p_cities integer[], p_phone text, p_accept_rules boolean
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  ad_id uuid := p_id;
  current_status text;
  original_start date;
  state_code text;
  event_close timestamptz;
  public_text text;
  flag text;
  next_status text;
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
    select status, start_date into current_status, original_start
      from marketplace.listings where id = ad_id and owner_id = actor for update;
    if not found or current_status in ('closed', 'hidden') then raise exception 'listing_unavailable'; end if;
  end if;
  if p_kind = 'opening' and (p_start_date is not null or p_end_date is not null) then
    select state into state_code from public.municipalities where id = p_cities[1];
    if p_start_date is null or p_end_date is null or p_start_date > p_end_date
       or p_end_date < (now() at time zone marketplace.event_zone(p_cities[1], state_code))::date
       or (p_start_date is distinct from original_start
         and p_start_date < (now() at time zone marketplace.event_zone(p_cities[1], state_code))::date)
       or p_end_date > current_date + interval '5 years' then raise exception 'invalid_dates'; end if;
    event_close := (p_end_date + 1)::timestamp at time zone marketplace.event_zone(p_cities[1], state_code);
  else
    p_start_date := null;
    p_end_date := null;
    p_venue := '';
  end if;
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
  if public_text ~ '(\m(cassino|aposta[s]?|pornografi[[:alpha:]]*|[[:digit:]]{2}% garantido|dinheiro f[aá]cil)\M|\m(pague antecipadamente|venda de armas|[aá]lbum pornogr[aá]fico)\M)' then
    flag := 'Texto potencialmente proibido ou spam';
  end if;
  next_status := case when flag is null then 'published' else 'review' end;

  if ad_id is null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(actor::text, 0));
    if (select count(*) from marketplace.listings where owner_id = actor and created_at > now() - interval '1 day') >= 20 then
      raise exception 'posting_limit';
    end if;
    insert into marketplace.listings (owner_id, kind, category, title, name, description, venue, start_date, end_date, closes_at, status, review_reason)
    values (actor, p_kind, p_category, p_title, p_name, p_description, p_venue, p_start_date, p_end_date, event_close, next_status, flag)
    returning id into ad_id;
  else
    update marketplace.listings set kind = p_kind, category = p_category, title = p_title, name = p_name,
      description = p_description, venue = p_venue, start_date = p_start_date, end_date = p_end_date,
      closes_at = event_close, status = next_status, review_reason = flag, updated_at = now()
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
    'businessId', ad.business_profile_id,
    'phone', (select phone from marketplace.contacts where listing_id = ad.id))
    else '{}'::jsonb end
  from (select min(city_id) as city_id from marketplace.listing_cities where listing_id = ad.id) place
$$;

create function public.save_service_ad(
  p_id uuid, p_business_id uuid, p_kind text, p_category text, p_subcategory text, p_title text, p_description text,
  p_start_date date, p_end_date date, p_cities integer[], p_phone text, p_accept_rules boolean, p_instagram text,
  p_location_city integer, p_address text, p_lat double precision, p_lng double precision, p_photos text[]
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  business_name text;
  ad_id uuid;
begin
  if not marketplace.is_active_user(auth.uid()) then raise exception 'account_unavailable'; end if;
  select name into business_name from marketplace.profiles
  where id = p_business_id and owner_id = auth.uid() for key share;
  if not found then raise exception 'business_required'; end if;
  ad_id := (public.save_listing_form(p_id, p_kind, p_category, p_subcategory, p_title, business_name, p_description,
    p_start_date, p_end_date, p_cities, p_phone, p_accept_rules, p_instagram, p_location_city, p_address, p_lat, p_lng,
    p_photos)->>'id')::uuid;
  update marketplace.listings set business_profile_id = p_business_id where id = ad_id;
  return (select marketplace.listing_json(ad, true) from marketplace.listings ad where id = ad_id);
end
$$;
revoke all on function public.save_service_ad(uuid,uuid,text,text,text,text,text,date,date,integer[],text,boolean,text,integer,text,double precision,double precision,text[])
  from public, anon, authenticated;
grant execute on function public.save_service_ad(uuid,uuid,text,text,text,text,text,date,date,integer[],text,boolean,text,integer,text,double precision,double precision,text[])
  to authenticated;

