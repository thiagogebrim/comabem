create function marketplace.normalize_service_card(card jsonb) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  city public.municipalities;
  card_kind text;
  card_name text;
  card_description text;
  card_category text;
  card_subcategory text;
begin
  card_kind := card->>'kind';
  card_name := btrim(card->>'name');
  card_description := coalesce(btrim(card->>'description'), '');
  card_category := card->>'category';
  card_subcategory := nullif(card->>'subcategory', '');
  if card_kind is null or card_kind not in ('opening','offer') or card_name is null
    or char_length(card_name) not between 1 and 80 or card_name ~ '[[:cntrl:]]'
    or char_length(card_description) > 1500
    or card_category is null or card_category not in ('food','home','technology','professional','beauty','entertainment','retail','other')
    or coalesce(card#>>'{city,id}', '') !~ '^[0-9]{7}$' then
    raise exception 'invalid_service_cards';
  end if;
  select * into city from public.municipalities where id = (card#>>'{city,id}')::integer;
  if not found then raise exception 'invalid_service_cards'; end if;
  return jsonb_build_object(
    'kind', card_kind, 'name', card_name, 'description', card_description, 'category', card_category,
    'subcategory', card_subcategory,
    'city', jsonb_build_object('id', city.id, 'name', city.name, 'state', city.state)
  );
end
$$;

revoke all on function marketplace.normalize_service_card(jsonb) from public, anon, authenticated;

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
begin
  if not marketplace.is_active_user(auth.uid()) then raise exception 'account_unavailable'; end if;
  if jsonb_typeof(p_service_cards) is distinct from 'array' or jsonb_array_length(p_service_cards) > 20 then
    raise exception 'invalid_service_cards';
  end if;
  for card in select value from jsonb_array_elements(p_service_cards) loop
    card := marketplace.normalize_service_card(card);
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

create function public.add_business_service(p_id uuid, p_service jsonb) returns jsonb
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
  card := marketplace.normalize_service_card(p_service);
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

revoke all on function public.add_business_service(uuid,jsonb) from public, anon, authenticated;
grant execute on function public.add_business_service(uuid,jsonb) to authenticated;
