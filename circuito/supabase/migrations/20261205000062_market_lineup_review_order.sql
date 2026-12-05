-- Rank the entire lineup before paginating so the first page contains the most reviewed vendors.
create or replace function public.circuito_market_lineup(p_date uuid,p_offset integer default 0)
returns jsonb language sql stable security definer set search_path='' as $$
  with confirmed as materialized (
    select distinct p.vendor_id
    from circuito.occurrences d join circuito.markets m on m.id=d.market_id
    join circuito.openings o on o.occurrence_id=d.id
    join circuito.participations p on p.opening_id=o.id and p.status='confirmed'
    where d.id=p_date and not d.canceled and d.day>=circuito.today(m.city_id) and circuito.can_read_market(m)
  ), ranked as materialized (
    select v.id,v.created_at,ratings.review_count,ratings.score
    from confirmed c join circuito.vendors v on v.id=c.vendor_id
    cross join lateral (
      select count(*) as review_count,round(avg(r.stars),1) as score
      from circuito.vendor_ratings r where r.target=v.id
    ) ratings
    where v.published and circuito.can_view_owner(v.owner_id)
    order by ratings.review_count desc,ratings.score desc nulls last,v.created_at,v.id
    offset greatest(0,coalesce(p_offset,0)) limit 7
  ), page as (
    select * from ranked order by review_count desc,score desc nulls last,created_at,id limit 6
  )
  select jsonb_build_object('items',coalesce(jsonb_agg(
    circuito.listing_vendor_profile(v,auth.uid(),v.owner_id=auth.uid() and circuito.active_role()='vendor')
      || jsonb_build_object('photos',case
        when cardinality(v.categories)=1 then array_remove(array[coalesce(v.photos[1],v.hero_photos[1])],null)
        else array(select photo from unnest(v.photos||v.hero_photos) with ordinality images(photo,position)
          where photo is not null and photo<>''
          group by photo order by min(position) limit cardinality(v.categories))
      end)
    order by p.review_count desc,p.score desc nulls last,p.created_at,p.id),'[]'),'more',(select count(*)>6 from ranked))
  from page p join circuito.vendors v on v.id=p.id
$$;
