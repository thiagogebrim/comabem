create table marketplace.business_ratings (
  profile_id uuid not null references marketplace.profiles(id) on delete cascade,
  reviewer_id uuid not null references auth.users(id) on delete cascade,
  stars smallint not null check (stars between 1 and 5),
  created_at timestamptz not null default now(),
  primary key (profile_id, reviewer_id)
);
alter table marketplace.business_ratings enable row level security;
create index business_ratings_reviewer_idx on marketplace.business_ratings (reviewer_id);

create function marketplace.business_rating_summary(p_id uuid, p_owner_id uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'average', round(avg(stars), 1), 'count', count(*),
    'myRating', max(stars) filter (where reviewer_id = auth.uid()),
    'canRate', coalesce(p_owner_id <> auth.uid(), false)
      and marketplace.can_visit_business(p_owner_id, auth.uid())
      and count(*) filter (where reviewer_id = auth.uid()) = 0
  ) from marketplace.business_ratings where profile_id = p_id
$$;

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
    'rating', marketplace.business_rating_summary(profile.id, profile.owner_id),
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

create function public.rate_business(p_id uuid, p_stars integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  owner_id uuid;
begin
  if not marketplace.is_active_user(actor) then raise exception 'account_unavailable'; end if;
  if p_stars is null or p_stars not between 1 and 5 then raise exception 'invalid_rating'; end if;
  select p.owner_id into owner_id from marketplace.profiles p where p.id = p_id for key share;
  if not found or not marketplace.can_visit_business(owner_id, actor) then raise exception 'profile_unavailable'; end if;
  if actor = owner_id then raise exception 'own_rating'; end if;
  insert into marketplace.business_ratings (profile_id, reviewer_id, stars) values (p_id, actor, p_stars)
    on conflict do nothing;
  if not found then raise exception 'rating_exists'; end if;
  return marketplace.business_rating_summary(p_id, owner_id);
end
$$;

revoke all on function marketplace.business_rating_summary(uuid,uuid), public.rate_business(uuid,integer)
  from public, anon, authenticated;
grant execute on function public.rate_business(uuid,integer) to authenticated;
