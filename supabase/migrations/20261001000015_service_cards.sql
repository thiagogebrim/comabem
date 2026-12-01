alter table marketplace.profiles add column service_cards jsonb not null default '[]';

create or replace function marketplace.profile_json(profile marketplace.profiles) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', profile.id, 'kind', profile.kind, 'name', profile.name, 'phone', profile.phone,
    'instagram', profile.instagram, 'contactEmail', profile.contact_email, 'category', profile.category, 'venue', coalesce(nullif(profile.address, ''), profile.venue),
    'point', case when profile.latitude is not null then jsonb_build_object('lat', profile.latitude, 'lng', profile.longitude) end,
    'subcategory', marketplace.effective_subcategory(profile.category, profile.subcategory),
    'avatar', replace(encode(profile.avatar_data, 'base64'), chr(10), ''), 'avatarSource', profile.avatar_source,
    'services', profile.service_names, 'serviceIntent', profile.service_intent,
    'serviceCards', profile.service_cards, 'requestedServices', profile.requested_service_names, 'biography', profile.biography,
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

create function public.save_business_profile_cards(
  p_id uuid, p_kind text, p_name text, p_phone text, p_instagram text, p_category text, p_subcategory text,
  p_city_ids integer[], p_location_city integer, p_address text, p_lat double precision, p_lng double precision,
  p_photos text[], p_avatar text, p_avatar_source text, p_services text[], p_contact_email text,
  p_service_intent text, p_requested_services text[], p_biography text, p_service_cards jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  profile_id uuid;
  cards jsonb := '[]';
  card jsonb;
  city public.municipalities;
  card_kind text;
  card_name text;
  card_description text;
  card_category text;
  card_subcategory text;
begin
  if not marketplace.is_active_user(auth.uid()) then raise exception 'account_unavailable'; end if;
  if jsonb_typeof(p_service_cards) is distinct from 'array' or jsonb_array_length(p_service_cards) > 20 then
    raise exception 'invalid_service_cards';
  end if;
  for card in select value from jsonb_array_elements(p_service_cards) loop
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
    select * into city from public.municipalities where id = (card#>>'{city,id}')::integer and id = any(p_city_ids);
    if not found then raise exception 'invalid_service_cards'; end if;
    cards := cards || jsonb_build_array(jsonb_build_object(
      'kind', card_kind, 'name', card_name, 'description', card_description, 'category', card_category,
      'subcategory', card_subcategory,
      'city', jsonb_build_object('id', city.id, 'name', city.name, 'state', city.state)
    ));
  end loop;
  profile_id := (public.save_business_profile_full(p_id, p_kind, p_name, p_phone, p_instagram,
    case when cards = '[]' then p_category end, case when cards = '[]' then p_subcategory end,
    p_city_ids, p_location_city, p_address, p_lat, p_lng, p_photos, p_avatar, p_avatar_source,
    p_services, p_contact_email, p_service_intent, p_requested_services, p_biography)->>'id')::uuid;
  update marketplace.profiles set service_cards = cards where id = profile_id;
  return (select marketplace.profile_json(p) from marketplace.profiles p where p.id = profile_id);
end
$$;

revoke all on function public.save_business_profile_cards(uuid,text,text,text,text,text,text,integer[],integer,text,double precision,double precision,text[],text,text,text[],text,text,text[],text,jsonb) from public, anon, authenticated;
grant execute on function public.save_business_profile_cards(uuid,text,text,text,text,text,text,integer[],integer,text,double precision,double precision,text[],text,text,text[],text,text,text[],text,jsonb) to authenticated;
