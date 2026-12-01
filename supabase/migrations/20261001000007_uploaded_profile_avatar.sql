alter table marketplace.profiles drop constraint profiles_avatar_source_check;
alter table marketplace.profiles add constraint profiles_avatar_source_check check (avatar_source in ('photo','upload','instagram'));

create or replace function public.save_profile_form(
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
  p_instagram := nullif(btrim(p_instagram), '');
  new_id := (public.save_profile(p_id, p_kind, p_name, p_phone, p_instagram, p_category, '',
    p_city_ids, p_lat, p_lng)->>'id')::uuid;
  update marketplace.profiles set address = p_address, location_city_id = p_location_city, subcategory = p_subcategory where id = new_id;
  delete from marketplace.profile_photos where profile_id = new_id;
  insert into marketplace.profile_photos (profile_id, position, photo)
    select new_id, items.position, items.photo from unnest(images) with ordinality items(photo, position);
  return (select marketplace.profile_json(p) from marketplace.profiles p where p.id = new_id);
end
$$;

create or replace function public.save_business_profile(
  p_id uuid, p_kind text, p_name text, p_phone text, p_instagram text, p_category text, p_subcategory text,
  p_city_ids integer[], p_location_city integer, p_address text, p_lat double precision, p_lng double precision,
  p_photos text[], p_avatar text, p_avatar_source text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  profile_id uuid;
  avatar bytea;
begin
  if not marketplace.is_active_user(auth.uid()) then raise exception 'account_unavailable'; end if;
  if nullif(btrim(p_instagram), '') is null and coalesce(cardinality(p_photos), 0) = 0
      and p_avatar is null then raise exception 'profile_media_required'; end if;
  if (p_avatar is null) <> (p_avatar_source is null) then raise exception 'invalid_avatar'; end if;
  if p_avatar is not null then
    if length(p_avatar) > 16384 or p_avatar_source not in ('photo','upload','instagram')
      or (p_avatar_source = 'photo' and coalesce(cardinality(p_photos), 0) = 0)
      or (p_avatar_source = 'instagram' and nullif(btrim(p_instagram), '') is null)
      then raise exception 'invalid_avatar'; end if;
    avatar := (marketplace.decode_profile_photos(array[p_avatar]))[1];
  end if;
  profile_id := (public.save_profile_form(p_id, p_kind, p_name, p_phone, p_instagram, p_category, p_subcategory, p_city_ids,
    p_location_city, p_address, p_lat, p_lng, p_photos)->>'id')::uuid;
  update marketplace.profiles set avatar_data = avatar, avatar_source = p_avatar_source where id = profile_id;
  return (select marketplace.profile_json(p) from marketplace.profiles p where p.id = profile_id);
end
$$;
