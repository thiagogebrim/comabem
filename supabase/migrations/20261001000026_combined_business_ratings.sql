create or replace function marketplace.business_rating_summary(p_id uuid, p_owner_id uuid) returns jsonb
language sql stable set search_path = '' as $$
  with ratings as (
    select reviewer_id, stars, true as direct
    from marketplace.business_ratings where profile_id = p_id
    union all
    select reviewer_id, stars, false
    from marketplace.service_ratings where profile_id = p_id
  )
  select jsonb_build_object(
    'average', round(avg(stars), 1), 'count', count(distinct reviewer_id),
    'myRating', max(stars) filter (where direct and reviewer_id = auth.uid()),
    'canRate', coalesce(p_owner_id <> auth.uid(), false)
      and marketplace.can_visit_business(p_owner_id, auth.uid())
      and count(*) filter (where direct and reviewer_id = auth.uid()) = 0
  ) from ratings
$$;
