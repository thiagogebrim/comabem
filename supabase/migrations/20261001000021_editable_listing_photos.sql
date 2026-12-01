create or replace function public.save_service_ad(
  p_id uuid, p_business_id uuid, p_kind text, p_category text, p_subcategory text, p_title text, p_description text,
  p_start_date date, p_end_date date, p_cities integer[], p_phone text, p_accept_rules boolean, p_instagram text,
  p_location_city integer, p_address text, p_lat double precision, p_lng double precision, p_photos text[]
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  business marketplace.profiles;
  business_category text;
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
  ad_id := (public.save_listing_form(p_id, p_kind, p_category, p_subcategory, p_title, business.name, p_description,
    p_start_date, p_end_date, p_cities, p_phone, p_accept_rules, p_instagram, p_location_city, p_address, p_lat, p_lng,
    p_photos)->>'id')::uuid;
  update marketplace.listings set business_profile_id = p_business_id where id = ad_id;
  return (select marketplace.listing_json(ad, true) from marketplace.listings ad where id = ad_id);
end
$$;
