alter table marketplace.listings drop constraint listings_service_dates;
alter table marketplace.listings
  add column opens_at timestamptz,
  add column schedule_zone text;

with zones as (
  select ad.id, coalesce(marketplace.event_zone(city.id, city.state), 'America/Sao_Paulo') as zone
  from marketplace.listings ad
  left join lateral (
    select m.id, m.state from marketplace.listing_cities c
    join public.municipalities m on m.id = c.city_id
    where c.listing_id = ad.id order by m.id limit 1
  ) city on true
), starts as (
  select ad.id, zones.zone, coalesce(ad.start_date, (ad.created_at at time zone zones.zone)::date) as starts,
    ad.end_date as old_end
  from marketplace.listings ad join zones on zones.id = ad.id
), windows as (
  select id, zone, starts, greatest(starts, least(coalesce(old_end, starts + 6), starts + 6)) as ends from starts
)
update marketplace.listings ad set start_date = windows.starts, end_date = windows.ends,
  opens_at = windows.starts::timestamp at time zone windows.zone,
  closes_at = (windows.ends + 1)::timestamp at time zone windows.zone, schedule_zone = windows.zone
from windows where ad.id = windows.id;

alter table marketplace.listings
  alter column start_date set not null,
  alter column end_date set not null,
  alter column opens_at set not null,
  alter column closes_at set not null,
  alter column schedule_zone set not null,
  add constraint listings_active_window check (
    end_date between start_date and start_date + 6 and closes_at > opens_at
  );

create or replace function marketplace.is_visible(ad marketplace.listings, viewer uuid) returns boolean
language sql stable set search_path = '' as $$
  select ad.status = 'published' and ad.opens_at <= now() and ad.closes_at > now()
    and not exists (select 1 from marketplace.suspensions where user_id = ad.owner_id)
    and not exists (
      select 1 from marketplace.blocks
      where (blocker_id = viewer and blocked_id = ad.owner_id)
        or (blocker_id = ad.owner_id and blocked_id = viewer)
    )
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
  old_opens timestamptz;
  old_closes timestamptz;
  zone text;
  event_open timestamptz;
  local_today date;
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
  if public_text ~ '(\m(cassino|aposta[s]?|pornografi[[:alpha:]]*|[[:digit:]]{2}% garantido|dinheiro f[aá]cil)\M|\m(pague antecipadamente|venda de armas|[aá]lbum pornogr[aá]fico)\M)' then
    flag := 'Texto potencialmente proibido ou spam';
  end if;
  next_status := case when flag is null then 'published' else 'review' end;

  if ad_id is null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(actor::text, 0));
    if (select count(*) from marketplace.listings where owner_id = actor and created_at > now() - interval '1 day') >= 20 then
      raise exception 'posting_limit';
    end if;
    insert into marketplace.listings (owner_id, kind, category, title, name, description, venue, start_date, end_date, opens_at, closes_at, schedule_zone, status, review_reason)
    values (actor, p_kind, p_category, p_title, p_name, p_description, p_venue, p_start_date, p_end_date, event_open, event_close, zone, next_status, flag)
    returning id into ad_id;
  else
    update marketplace.listings set kind = p_kind, category = p_category, title = p_title, name = p_name,
      description = p_description, venue = p_venue, start_date = p_start_date, end_date = p_end_date,
      opens_at = event_open, closes_at = event_close, schedule_zone = zone, status = next_status, review_reason = flag, updated_at = now()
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
    'avatar', case when viewer.registered then replace(encode(ad.avatar_data, 'base64'), chr(10), '') end, 'priceCents', ad.price_cents,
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

