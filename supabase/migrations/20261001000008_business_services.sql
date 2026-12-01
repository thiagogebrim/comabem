alter table marketplace.profiles add column service_names text[] not null default '{}'
  check (cardinality(service_names) <= 10);

create or replace function marketplace.profile_json(profile marketplace.profiles) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', profile.id, 'kind', profile.kind, 'name', profile.name, 'phone', profile.phone,
    'instagram', profile.instagram, 'category', profile.category, 'venue', coalesce(nullif(profile.address, ''), profile.venue),
    'point', case when profile.latitude is not null then jsonb_build_object('lat', profile.latitude, 'lng', profile.longitude) end,
    'subcategory', marketplace.effective_subcategory(profile.category, profile.subcategory),
    'avatar', replace(encode(profile.avatar_data, 'base64'), chr(10), ''), 'avatarSource', profile.avatar_source,
    'services', profile.service_names,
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

create function public.save_business_profile_services(
  p_id uuid, p_kind text, p_name text, p_phone text, p_instagram text, p_category text, p_subcategory text,
  p_city_ids integer[], p_location_city integer, p_address text, p_lat double precision, p_lng double precision,
  p_photos text[], p_avatar text, p_avatar_source text, p_services text[]
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  profile_id uuid;
  names text[];
begin
  if not marketplace.is_active_user(auth.uid()) then raise exception 'account_unavailable'; end if;
  if p_services is null or cardinality(p_services) > 10 or exists (
    select 1 from unnest(p_services) as items(name)
    where name is null or char_length(btrim(name)) not between 1 and 80 or name ~ '[[:cntrl:]]'
  ) then raise exception 'invalid_services'; end if;
  select coalesce(array_agg(btrim(name) order by position), '{}'::text[])
    into names from unnest(p_services) with ordinality as items(name, position);
  if (select count(distinct lower(name)) from unnest(names) as items(name)) <> cardinality(names) then
    raise exception 'duplicate_services';
  end if;
  profile_id := (public.save_business_profile(p_id, p_kind, p_name, p_phone, p_instagram, p_category, p_subcategory,
    p_city_ids, p_location_city, p_address, p_lat, p_lng, p_photos, p_avatar, p_avatar_source)->>'id')::uuid;
  update marketplace.profiles set service_names = names where id = profile_id;
  return (select marketplace.profile_json(p) from marketplace.profiles p where p.id = profile_id);
end
$$;

revoke all on function public.save_business_profile_services(uuid,text,text,text,text,text,text,integer[],integer,text,double precision,double precision,text[],text,text,text[])
  from public, anon, authenticated;
grant execute on function public.save_business_profile_services(uuid,text,text,text,text,text,text,integer[],integer,text,double precision,double precision,text[],text,text,text[])
  to authenticated;

