update marketplace.profiles p set service_cards = (
  select jsonb_agg(card || jsonb_build_object('serviceId', gen_random_uuid()) order by position)
  from jsonb_array_elements(p.service_cards) with ordinality items(card, position)
) where jsonb_array_length(p.service_cards) > 0;

alter table marketplace.listings add column service_id uuid;
with matches as (
  select a.id, min(card->>'serviceId')::uuid as service_id
  from marketplace.listings a join marketplace.profiles p on p.id = a.business_profile_id
  cross join lateral jsonb_array_elements(p.service_cards) items(card)
  where card->>'kind' = a.kind and lower(card->>'name') = lower(a.title)
  group by a.id having count(*) = 1
)
update marketplace.listings a set service_id = matches.service_id from matches where a.id = matches.id;

create table marketplace.service_ratings (
  profile_id uuid not null references marketplace.profiles(id) on delete cascade,
  service_id uuid not null,
  reviewer_id uuid not null references auth.users(id) on delete cascade,
  stars smallint not null check (stars between 1 and 5),
  primary key (profile_id, service_id, reviewer_id)
);
alter table marketplace.service_ratings enable row level security;
create index service_ratings_reviewer_idx on marketplace.service_ratings (reviewer_id);

create or replace function public.add_business_service(p_id uuid, p_service jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  business marketplace.profiles;
  card jsonb;
  card_city integer;
  next_city_ids integer[];
  cards jsonb;
  has_offers boolean;
  has_requests boolean;
begin
  if not marketplace.is_active_user(auth.uid()) then raise exception 'account_unavailable'; end if;
  select * into business from marketplace.profiles where id = p_id and owner_id = auth.uid() for update;
  if not found then raise exception 'profile_unavailable'; end if;
  if jsonb_array_length(business.service_cards) + cardinality(business.service_names)
      + cardinality(business.requested_service_names) >= 20 then raise exception 'service_card_limit'; end if;
  card := marketplace.normalize_service_card(p_service) || jsonb_build_object('serviceId', gen_random_uuid());
  card_city := (card#>>'{city,id}')::integer;
  next_city_ids := case when card_city = any(business.city_ids) then business.city_ids
    else array_append(business.city_ids, card_city) end;
  if cardinality(next_city_ids) > 20 then raise exception 'invalid_cities'; end if;
  cards := business.service_cards || jsonb_build_array(card);
  has_offers := cardinality(business.service_names) > 0 or cards @> '[{"kind":"offer"}]';
  has_requests := cardinality(business.requested_service_names) > 0 or cards @> '[{"kind":"opening"}]';
  update marketplace.profiles set
    service_cards = cards, city_ids = next_city_ids, category = null, subcategory = null,
    service_intent = case when has_offers and has_requests then 'both' when has_offers then 'offer' else 'seek' end,
    updated_at = now()
  where id = p_id returning * into business;
  return marketplace.profile_json(business);
end
$$;

create or replace function public.edit_business_service(p_id uuid, p_index integer, p_original jsonb, p_service jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  business marketplace.profiles;
  card jsonb;
  city_id integer;
  has_offers boolean;
  has_requests boolean;
begin
  if not marketplace.is_active_user(auth.uid()) then raise exception 'account_unavailable'; end if;
  select * into business from marketplace.profiles where id = p_id and owner_id = auth.uid() for update;
  if not found then raise exception 'profile_unavailable'; end if;
  card := marketplace.normalize_service_card(p_service);
  if p_index is not null then
    if p_index < 0 or business.service_cards->p_index is distinct from p_original then
      raise exception 'service_unavailable';
    end if;
    business.service_cards := jsonb_set(business.service_cards, array[p_index::text], card || jsonb_build_object('serviceId', business.service_cards->p_index->'serviceId'), false);
  else
    if p_original->>'kind' = 'offer' and (p_original->>'name') = any(business.service_names) then
      business.service_names := array_remove(business.service_names, p_original->>'name');
    elsif p_original->>'kind' = 'opening' and (p_original->>'name') = any(business.requested_service_names) then
      business.requested_service_names := array_remove(business.requested_service_names, p_original->>'name');
    else
      raise exception 'service_unavailable';
    end if;
    business.service_cards := business.service_cards || jsonb_build_array(card || jsonb_build_object('serviceId', gen_random_uuid()));
  end if;
  city_id := (card#>>'{city,id}')::integer;
  if not city_id = any(business.city_ids) then business.city_ids := array_append(business.city_ids, city_id); end if;
  if cardinality(business.city_ids) > 20 then raise exception 'invalid_cities'; end if;
  has_offers := cardinality(business.service_names) > 0 or business.service_cards @> '[{"kind":"offer"}]';
  has_requests := cardinality(business.requested_service_names) > 0 or business.service_cards @> '[{"kind":"opening"}]';
  update marketplace.profiles set service_cards = business.service_cards, service_names = business.service_names,
    requested_service_names = business.requested_service_names, city_ids = business.city_ids, category = null, subcategory = null,
    service_intent = case when has_offers and has_requests then 'both' when has_offers then 'offer' else 'seek' end,
    updated_at = now()
  where id = p_id returning * into business;
  return marketplace.profile_json(business);
end
$$;

create or replace function public.save_business_profile_cards(
  p_id uuid, p_kind text, p_name text, p_phone text, p_instagram text, p_category text, p_subcategory text,
  p_city_ids integer[], p_location_city integer, p_address text, p_lat double precision, p_lng double precision,
  p_photos text[], p_avatar text, p_avatar_source text, p_services text[], p_contact_email text,
  p_service_intent text, p_requested_services text[], p_biography text, p_service_cards jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  profile_id uuid;
  cards jsonb := '[]';
  card jsonb;
  source jsonb;
  original_cards jsonb;
begin
  if not marketplace.is_active_user(auth.uid()) then raise exception 'account_unavailable'; end if;
  if jsonb_typeof(p_service_cards) is distinct from 'array' or jsonb_array_length(p_service_cards) > 20 then
    raise exception 'invalid_service_cards';
  end if;
  if p_id is not null then
    select service_cards into original_cards from marketplace.profiles where id = p_id and owner_id = auth.uid() for update;
  end if;
  for source in select value from jsonb_array_elements(p_service_cards) loop
    card := marketplace.normalize_service_card(source);
    if original_cards @> jsonb_build_array(source) and source ? 'serviceId' then
      card := card || jsonb_build_object('serviceId', source->'serviceId');
      if source ? 'mediaId' then
        card := card || jsonb_build_object('mediaId', source->'mediaId', 'photoCount', source->'photoCount');
      end if;
    else
      card := card || jsonb_build_object('serviceId', gen_random_uuid());
    end if;
    if not coalesce((card#>>'{city,id}')::integer = any(p_city_ids), false) then
      raise exception 'invalid_service_cards';
    end if;
    cards := cards || jsonb_build_array(card);
  end loop;
  profile_id := (public.save_business_profile_full(p_id, p_kind, p_name, p_phone, p_instagram,
    case when cards = '[]' then p_category end, case when cards = '[]' then p_subcategory end,
    p_city_ids, p_location_city, p_address, p_lat, p_lng, p_photos, p_avatar, p_avatar_source,
    p_services, p_contact_email, p_service_intent, p_requested_services, p_biography)->>'id')::uuid;
  update marketplace.profiles set service_cards = cards where id = profile_id;
  return (select marketplace.profile_json(p) from marketplace.profiles p where p.id = profile_id);
end
$$;

create function public.save_rated_service_listing(
  p_id uuid, p_business_id uuid, p_kind text, p_category text, p_subcategory text, p_title text, p_description text,
  p_start_date date, p_end_date date, p_cities integer[], p_phone text, p_accept_rules boolean, p_instagram text,
  p_location_city integer, p_address text, p_lat double precision, p_lng double precision, p_photos text[],
  p_price_cents integer, p_price_rate text, p_service_id uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  ad_id uuid;
  previous_service uuid;
begin
  if not marketplace.is_active_user(auth.uid()) then raise exception 'account_unavailable'; end if;
  if p_service_id is not null then
    perform 1 from marketplace.profiles p where p.id = p_business_id and p.owner_id = auth.uid()
      and p.service_cards @> jsonb_build_array(jsonb_build_object('serviceId', p_service_id, 'kind', p_kind)) for share;
    if not found then raise exception 'service_unavailable'; end if;
  elsif p_id is not null then
    select service_id into previous_service from marketplace.listings a
      where a.id = p_id and a.owner_id = auth.uid() and a.business_profile_id = p_business_id and a.kind = p_kind for update;
  end if;
  ad_id := (public.save_service_ad_rate(p_id, p_business_id, p_kind, p_category, p_subcategory, p_title, p_description,
    p_start_date, p_end_date, p_cities, p_phone, p_accept_rules, p_instagram, p_location_city, p_address,
    p_lat, p_lng, p_photos, p_price_cents, p_price_rate)->>'id')::uuid;
  update marketplace.listings set service_id = coalesce(p_service_id, previous_service) where id = ad_id;
  return (select marketplace.listing_json(a, true) from marketplace.listings a where a.id = ad_id);
end
$$;

create function marketplace.service_rating_target(p_listing_id uuid)
returns table (profile_id uuid, service_id uuid, owner_id uuid, can_rate boolean)
language sql stable set search_path = '' as $$
  select p.id, a.service_id, p.owner_id, p.owner_id <> auth.uid() and marketplace.is_visible(a, auth.uid())
  from marketplace.listings a join marketplace.profiles p on p.id = a.business_profile_id
  where a.id = p_listing_id and a.service_id is not null and a.owner_id = p.owner_id
    and marketplace.can_visit_business(p.owner_id, auth.uid())
    and (a.owner_id = auth.uid() or marketplace.is_visible(a, auth.uid()))
    and p.service_cards @> jsonb_build_array(jsonb_build_object('serviceId', a.service_id))
$$;

create function public.listing_service_rating(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'average', round(avg(r.stars), 1), 'count', count(r.stars),
    'myRating', max(r.stars) filter (where r.reviewer_id = auth.uid()),
    'canRate', t.can_rate and count(r.stars) filter (where r.reviewer_id = auth.uid()) = 0
  ) from marketplace.service_rating_target(p_id) t
  left join marketplace.service_ratings r on r.profile_id = t.profile_id and r.service_id = t.service_id
  group by t.can_rate
$$;

create function public.rate_listing_service(p_id uuid, p_stars integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  target record;
begin
  if not marketplace.is_active_user(auth.uid()) then raise exception 'account_unavailable'; end if;
  if p_stars is null or p_stars not between 1 and 5 then raise exception 'invalid_rating'; end if;
  select * into target from marketplace.service_rating_target(p_id);
  if not found then raise exception 'service_unavailable'; end if;
  if not target.can_rate then raise exception 'own_rating'; end if;
  insert into marketplace.service_ratings (profile_id, service_id, reviewer_id, stars)
    values (target.profile_id, target.service_id, auth.uid(), p_stars) on conflict do nothing;
  if not found then raise exception 'rating_exists'; end if;
  return public.listing_service_rating(p_id);
end
$$;

revoke all on function marketplace.service_rating_target(uuid),
  public.save_rated_service_listing(uuid,uuid,text,text,text,text,text,date,date,integer[],text,boolean,text,integer,text,double precision,double precision,text[],integer,text,uuid),
  public.listing_service_rating(uuid), public.rate_listing_service(uuid,integer) from public, anon, authenticated;
grant execute on function public.save_rated_service_listing(uuid,uuid,text,text,text,text,text,date,date,integer[],text,boolean,text,integer,text,double precision,double precision,text[],integer,text,uuid),
  public.listing_service_rating(uuid), public.rate_listing_service(uuid,integer) to authenticated;
