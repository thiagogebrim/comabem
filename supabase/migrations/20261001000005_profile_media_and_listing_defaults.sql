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
  if p_instagram is null and cardinality(images) = 0 then raise exception 'profile_media_required'; end if;
  new_id := (public.save_profile(p_id, p_kind, p_name, p_phone, p_instagram, p_category, '',
    p_city_ids, p_lat, p_lng)->>'id')::uuid;
  update marketplace.profiles set address = p_address, location_city_id = p_location_city, subcategory = p_subcategory where id = new_id;
  delete from marketplace.profile_photos where profile_id = new_id;
  insert into marketplace.profile_photos (profile_id, position, photo)
    select new_id, items.position, items.photo from unnest(images) with ordinality items(photo, position);
  return (select marketplace.profile_json(p) from marketplace.profiles p where p.id = new_id);
end
$$;

create or replace function public.save_service_ad(
  p_id uuid, p_business_id uuid, p_kind text, p_category text, p_subcategory text, p_title text, p_description text,
  p_start_date date, p_end_date date, p_cities integer[], p_phone text, p_accept_rules boolean, p_instagram text,
  p_location_city integer, p_address text, p_lat double precision, p_lng double precision, p_photos text[]
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  business marketplace.profiles;
  business_category text;
  business_photos text[];
  ad_id uuid;
begin
  if not marketplace.is_active_user(auth.uid()) then raise exception 'account_unavailable'; end if;
  select profile.* into business from marketplace.profiles profile
  where profile.id = p_business_id and profile.owner_id = auth.uid() for share;
  if not found then raise exception 'business_required'; end if;
  if business.category is not null then
    business_category := marketplace.standard_category(business.category);
    p_subcategory := coalesce(marketplace.effective_subcategory(business.category, business.subcategory),
      case when p_category = business_category then p_subcategory end);
    p_category := business_category;
  end if;
  p_phone := business.phone;
  p_instagram := coalesce(business.instagram, p_instagram);
  if p_kind = 'offer' then
    select array_agg(replace(encode(photo, 'base64'), chr(10), '') order by position)
      into business_photos from marketplace.profile_photos where profile_id = p_business_id;
    p_photos := coalesce(business_photos, p_photos);
  end if;
  ad_id := (public.save_listing_form(p_id, p_kind, p_category, p_subcategory, p_title, business.name, p_description,
    p_start_date, p_end_date, p_cities, p_phone, p_accept_rules, p_instagram, p_location_city, p_address, p_lat, p_lng,
    p_photos)->>'id')::uuid;
  update marketplace.listings set business_profile_id = p_business_id where id = ad_id;
  return (select marketplace.listing_json(ad, true) from marketplace.listings ad where id = ad_id);
end
$$;

-- Keep the older write functions available only to the owner and the canonical security-definer APIs.
revoke execute on function public.save_profile(uuid,text,text,text,text,text,text,integer[],double precision,double precision),
  public.save_listing(uuid,text,text,text,text,text,text,date,date,integer[],text,boolean),
  public.save_listing_details(uuid,text,text,text,text,text,text,date,date,integer[],text,boolean,text,double precision,double precision,text[]),
  public.save_listing_form(uuid,text,text,text,text,text,text,date,date,integer[],text,boolean,text,integer,text,double precision,double precision,text[])
  from public, anon, authenticated;
