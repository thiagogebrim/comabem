create table marketplace.service_card_photos (
  profile_id uuid not null references marketplace.profiles(id) on delete cascade,
  media_id uuid not null,
  position integer not null check (position between 1 and 3),
  photo bytea not null,
  primary key (profile_id, media_id, position)
);
alter table marketplace.service_card_photos enable row level security;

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
    if source ? 'mediaId' and original_cards @> jsonb_build_array(source) then
      card := card || jsonb_build_object('mediaId', source->'mediaId', 'photoCount', source->'photoCount');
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

create function marketplace.clean_service_card_photos() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from marketplace.service_card_photos photo
  where photo.profile_id = new.id and not exists (
    select 1 from marketplace.profiles p
    where p.id = photo.profile_id and p.service_cards @> jsonb_build_array(jsonb_build_object('mediaId', photo.media_id))
  );
  return null;
end
$$;

create constraint trigger clean_service_card_photos
after update on marketplace.profiles deferrable initially deferred
for each row when (old.service_cards is distinct from new.service_cards)
execute function marketplace.clean_service_card_photos();

create function public.save_service_card_with_photos(
  p_id uuid, p_index integer, p_original jsonb, p_service jsonb, p_photos text[]
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  images bytea[];
  cards jsonb;
  card_index integer;
  media_id uuid;
begin
  if not marketplace.is_active_user(auth.uid()) then raise exception 'account_unavailable'; end if;
  images := marketplace.decode_profile_photos(p_photos);
  if p_original is null then
    perform public.add_business_service(p_id, p_service);
  else
    perform public.edit_business_service(p_id, p_index, p_original, p_service);
  end if;
  if cardinality(images) > 0 then
    media_id := gen_random_uuid();
    select service_cards into cards from marketplace.profiles where id = p_id and owner_id = auth.uid();
    card_index := coalesce(p_index, jsonb_array_length(cards) - 1);
    insert into marketplace.service_card_photos (profile_id, media_id, position, photo)
      select p_id, media_id, item.position, item.photo from unnest(images) with ordinality item(photo, position);
    update marketplace.profiles set service_cards = jsonb_set(cards, array[card_index::text],
      (cards->card_index) || jsonb_build_object('mediaId', media_id, 'photoCount', cardinality(images)), false)
      where id = p_id and owner_id = auth.uid();
  end if;
  return (select marketplace.profile_json(p) from marketplace.profiles p where p.id = p_id and p.owner_id = auth.uid());
end
$$;

create function public.service_card_photos(p_id uuid, p_media_id uuid) returns setof text
language sql stable security definer set search_path = '' as $$
  select replace(encode(photo.photo, 'base64'), chr(10), '')
  from marketplace.service_card_photos photo join marketplace.profiles p on p.id = photo.profile_id
  where p.id = p_id and photo.media_id = p_media_id and p.owner_id = auth.uid()
    and marketplace.is_active_user(auth.uid())
    and p.service_cards @> jsonb_build_array(jsonb_build_object('mediaId', p_media_id))
  order by photo.position
$$;

revoke all on function marketplace.clean_service_card_photos(),
  public.save_service_card_with_photos(uuid,integer,jsonb,jsonb,text[]),
  public.service_card_photos(uuid,uuid) from public, anon, authenticated;
grant execute on function public.save_service_card_with_photos(uuid,integer,jsonb,jsonb,text[]),
  public.service_card_photos(uuid,uuid) to authenticated;
