create schema marketplace;
revoke all on schema marketplace from public, anon, authenticated;

create table public.municipalities (
  id integer primary key,
  name text not null,
  state text not null check (state ~ '^[A-Z]{2}$')
);
create index municipalities_state on public.municipalities (state, name);
alter table public.municipalities enable row level security;
revoke all on public.municipalities from anon, authenticated;
grant select on public.municipalities to anon, authenticated;
create policy municipalities_read on public.municipalities for select using (true);

create table marketplace.listings (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('opening', 'offer')),
  category text not null check (category in ('burger', 'hotdog', 'food', 'retail', 'music', 'entertainment', 'comedy', 'other')),
  title text not null check (char_length(title) between 3 and 80),
  name text not null check (char_length(name) between 2 and 80),
  description text not null check (char_length(description) between 15 and 1500),
  venue text not null default '' check (char_length(venue) <= 120),
  start_date date,
  end_date date,
  closes_at timestamptz,
  status text not null default 'published' check (status in ('published', 'review', 'hidden', 'closed')),
  review_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (kind = 'opening' and start_date is not null and end_date is not null and end_date >= start_date and closes_at is not null)
    or (kind = 'offer' and start_date is null and end_date is null and closes_at is null and venue = '')
  )
);
create index listings_feed on marketplace.listings (kind, created_at desc, id desc) where status = 'published';
create index listings_owner on marketplace.listings (owner_id, created_at desc);
create table marketplace.listing_cities (
  listing_id uuid not null references marketplace.listings(id) on delete cascade,
  city_id integer not null references public.municipalities(id),
  primary key (listing_id, city_id)
);
create index listing_cities_city on marketplace.listing_cities (city_id, listing_id);

create table marketplace.contacts (
  listing_id uuid primary key references marketplace.listings(id) on delete cascade,
  phone text not null check (phone ~ '^55[1-9][0-9]([2-5][0-9]{7}|9[0-9]{8})$')
);
create table marketplace.blocks (
  blocker_id uuid not null references auth.users(id) on delete cascade,
  blocked_id uuid not null references auth.users(id) on delete cascade,
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);
create table marketplace.suspensions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  reason text not null,
  created_at timestamptz not null default now()
);
create table marketplace.reports (
  listing_id uuid not null references marketplace.listings(id) on delete cascade,
  reporter_id uuid not null references auth.users(id) on delete cascade,
  target text not null check (target in ('listing', 'account')),
  reason text not null check (reason in ('spam', 'offensive', 'fraud', 'other')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  primary key (listing_id, reporter_id, target)
);
create table marketplace.contact_requests (
  user_id uuid not null references auth.users(id) on delete cascade,
  hour timestamptz not null,
  count integer not null check (count between 1 and 30),
  primary key (user_id, hour)
);
alter table marketplace.listings enable row level security;
alter table marketplace.listing_cities enable row level security;
alter table marketplace.contacts enable row level security;
alter table marketplace.blocks enable row level security;
alter table marketplace.suspensions enable row level security;
alter table marketplace.reports enable row level security;
alter table marketplace.contact_requests enable row level security;

create function marketplace.is_active_user(p_user uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists (select 1 from auth.users where id = p_user and email_confirmed_at is not null)
    and not exists (select 1 from marketplace.suspensions where user_id = p_user)
$$;

create function marketplace.is_visible(ad marketplace.listings, viewer uuid) returns boolean
language sql stable set search_path = '' as $$
  select ad.status = 'published' and (ad.closes_at is null or ad.closes_at > now())
    and not exists (select 1 from marketplace.suspensions where user_id = ad.owner_id)
    and not exists (
      select 1 from marketplace.blocks
      where (blocker_id = viewer and blocked_id = ad.owner_id)
        or (blocker_id = ad.owner_id and blocked_id = viewer)
    )
$$;

create function marketplace.listing_json(ad marketplace.listings, include_private boolean default false) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', ad.id, 'kind', ad.kind, 'title', ad.title, 'name', ad.name,
    'category', ad.category, 'description', ad.description, 'venue', ad.venue,
    'startDate', ad.start_date, 'endDate', ad.end_date,
    'status', case when ad.status = 'published' and ad.closes_at <= now() then 'expired' else ad.status end,
    'createdAt', ad.created_at, 'isOwner', coalesce(auth.uid() = ad.owner_id, false),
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

create function public.browse_listings(
  p_kind text, p_category text default null, p_state text default null, p_city integer default null,
  p_before timestamptz default null, p_before_id uuid default null
) returns setof jsonb
language sql stable security definer set search_path = '' as $$
  select marketplace.listing_json(ad)
  from marketplace.listings ad
  where ad.kind = p_kind and ad.status = 'published' and marketplace.is_visible(ad, auth.uid())
    and (p_category is null or ad.category = p_category)
    and ((p_before is null and p_before_id is null) or (ad.created_at, ad.id) < (p_before, p_before_id))
    and ((p_state is null and p_city is null) or exists (
      select 1 from marketplace.listing_cities c join public.municipalities m on m.id = c.city_id
      where c.listing_id = ad.id and (p_state is null or m.state = p_state) and (p_city is null or m.id = p_city)
    ))
  order by ad.created_at desc, ad.id desc limit 20
$$;

create function public.listing_detail(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select marketplace.listing_json(ad) from marketplace.listings ad
  where ad.id = p_id and (ad.owner_id = auth.uid() or marketplace.is_visible(ad, auth.uid()))
$$;

create function public.my_listings(p_before timestamptz default null, p_before_id uuid default null)
returns setof jsonb language sql stable security definer set search_path = '' as $$
  select marketplace.listing_json(ad, true) from marketplace.listings ad
  where ad.owner_id = auth.uid()
    and ((p_before is null and p_before_id is null) or (ad.created_at, ad.id) < (p_before, p_before_id))
  order by ad.created_at desc, ad.id desc limit 20
$$;

create function marketplace.event_zone(p_city integer, p_state text) returns text
language sql immutable set search_path = '' as $$
  select case
    when p_state = 'AC' then 'America/Rio_Branco'
    when p_city in (1300060, 1300201, 1300607, 1301407, 1301506, 1301654, 1301803, 1301951, 1302306, 1303908, 1304062) then 'America/Eirunepe'
    when p_city = 2605459 then 'America/Noronha'
    when p_state in ('AM','RR') then 'America/Manaus'
    when p_state = 'RO' then 'America/Porto_Velho'
    when p_state = 'MT' then 'America/Cuiaba'
    when p_state = 'MS' then 'America/Campo_Grande'
    else 'America/Sao_Paulo'
  end
$$;

create function public.save_listing(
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
  if p_category is null or p_category not in ('burger','hotdog','food','retail','music','entertainment','comedy','other') then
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
  if p_kind = 'opening' then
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

create function public.close_listing(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update marketplace.listings set status = 'closed', updated_at = now()
    where id = p_id and owner_id = auth.uid() and status in ('published', 'review');
  if not found then raise exception 'listing_unavailable'; end if;
end
$$;

create function public.contact_listing(p_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  phone_number text;
begin
  if not marketplace.is_active_user(actor) then raise exception 'account_unavailable'; end if;
  select c.phone into phone_number from marketplace.listings ad join marketplace.contacts c on c.listing_id = ad.id
  where ad.id = p_id and ad.owner_id <> actor and marketplace.is_visible(ad, actor);
  if not found then raise exception 'listing_unavailable'; end if;
  delete from marketplace.contact_requests where user_id = actor and hour < date_trunc('hour', now()) - interval '1 day';
  insert into marketplace.contact_requests as attempts (user_id, hour, count)
    values (actor, date_trunc('hour', now()), 1)
    on conflict (user_id, hour) do update set count = attempts.count + 1 where attempts.count < 30;
  if not found then raise exception 'contact_limit'; end if;
  return phone_number;
end
$$;

create function public.report_listing(p_id uuid, p_target text, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid();
begin
  if not marketplace.is_active_user(actor) then raise exception 'account_unavailable'; end if;
  if not exists (select 1 from marketplace.listings ad
    where ad.id = p_id and ad.owner_id <> actor and marketplace.is_visible(ad, actor)) then
    raise exception 'listing_unavailable';
  end if;
  insert into marketplace.reports (listing_id, reporter_id, target, reason) values (p_id, actor, p_target, p_reason)
    on conflict (listing_id, reporter_id, target) do nothing;
end
$$;

create function public.block_advertiser(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  advertiser uuid;
begin
  if not marketplace.is_active_user(actor) then raise exception 'account_unavailable'; end if;
  select owner_id into advertiser from marketplace.listings ad
    where ad.id = p_id and ad.owner_id <> actor and marketplace.is_visible(ad, actor);
  if not found then raise exception 'listing_unavailable'; end if;
  insert into marketplace.blocks (blocker_id, blocked_id) values (actor, advertiser) on conflict do nothing;
end
$$;

revoke all on function public.browse_listings(text,text,text,integer,timestamptz,uuid), public.listing_detail(uuid)
  from public, anon, authenticated;
grant execute on function public.browse_listings(text,text,text,integer,timestamptz,uuid), public.listing_detail(uuid)
  to anon, authenticated;

revoke all on function public.my_listings(timestamptz,uuid),
  public.save_listing(uuid,text,text,text,text,text,text,date,date,integer[],text,boolean), public.close_listing(uuid),
  public.contact_listing(uuid), public.report_listing(uuid,text,text), public.block_advertiser(uuid)
  from public, anon, authenticated;
grant execute on function public.my_listings(timestamptz,uuid),
  public.save_listing(uuid,text,text,text,text,text,text,date,date,integer[],text,boolean), public.close_listing(uuid),
  public.contact_listing(uuid), public.report_listing(uuid,text,text), public.block_advertiser(uuid)
  to authenticated;


