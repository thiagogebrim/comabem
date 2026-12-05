-- Keep discovery and map results small, and filter by distance before looking up dates.
create index circuito_market_owner on circuito.markets(owner_id,name,id);
create index circuito_vendor_owner on circuito.vendors(owner_id,name,id);
create index circuito_pending_opening on circuito.participations(opening_id) where status='applied';

create function circuito.market_card(m circuito.markets, viewer uuid, is_owner boolean)
returns jsonb language sql stable set search_path='' as $$
  select circuito.listing_market_profile(m,viewer,is_owner) || jsonb_build_object(
    'address',m.address,'lat',m.lat,'lng',m.lng,'review_ticket',m.review_ticket,'review_rejected',m.review_rejected)
$$;

create function circuito.can_read_market(m circuito.markets)
returns boolean language sql stable set search_path='' as $$
  select circuito.can_view_owner(m.owner_id)
    and (m.published or (m.owner_id=auth.uid() and circuito.active_role()='admin'))
$$;

create function circuito.can_read_vendor(v circuito.vendors)
returns boolean language sql stable set search_path='' as $$
  select circuito.can_view_owner(v.owner_id) and (
    (v.owner_id=auth.uid() and circuito.active_role()='vendor') or circuito.vendor_public(v.id) or
    (v.review_ticket is null and not v.review_rejected and circuito.active_role()='admin' and exists(
      select 1 from circuito.participations p join circuito.openings o on o.id=p.opening_id
      join circuito.occurrences d on d.id=o.occurrence_id join circuito.markets m on m.id=d.market_id
      where p.vendor_id=v.id and m.owner_id=auth.uid()
    ))
  )
$$;

create or replace function public.circuito_markets(p_city integer default null,p_lat double precision default null,p_lng double precision default null,
  p_radius integer default 50,p_day date default null,p_category text default null,p_offset integer default 0)
returns jsonb language sql stable security definer set search_path='' as $$
  with center as (
    select coalesce(p_lat,c.center_lat) lat,coalesce(p_lng,c.center_lng) lng
    from (select 1) seed left join public.municipalities c on c.id=p_city
  ), located as materialized (
    select m.id,m.city_id,m.category,coalesce(m.lat,c.center_lat) pin_lat,coalesce(m.lng,c.center_lng) pin_lng,
      circuito.distance(center.lat,center.lng,coalesce(m.lat,c.center_lat),coalesce(m.lng,c.center_lng)) km
    from circuito.markets m join public.municipalities c on c.id=m.city_id cross join center
    where m.published and circuito.can_view_owner(m.owner_id)
  ), nearby as materialized (
    select * from located
    where (p_city is null and p_lat is null and p_lng is null)
       or km<=greatest(1,least(200,coalesce(p_radius,50)))
       or (km is null and city_id=p_city)
  ), page as (
    select m.id,d.day,d.starts,d.ends,m.pin_lat,m.pin_lng,m.km
    from nearby m cross join lateral (
      select x.day,x.starts,x.ends from circuito.occurrences x
      where x.market_id=m.id and not x.canceled and x.day>=circuito.today(m.city_id)
        and not circuito.ended(x.day,x.ends,m.city_id) and (p_day is null or x.day=p_day)
        and (p_category is null or m.category=p_category or exists(
          select 1 from circuito.openings o where o.occurrence_id=x.id and o.category=p_category
        ) or exists(
          select 1 from circuito.openings o join circuito.participations p on p.opening_id=o.id
          join circuito.vendors v on v.id=p.vendor_id
          where o.occurrence_id=x.id and p.status='confirmed' and v.published
            and p_category=any(v.categories) and circuito.can_view_owner(v.owner_id)
        ))
      order by x.day limit 1
    ) d
    order by m.km nulls last,d.day,m.id
    offset greatest(coalesce(p_offset,0),0) limit 30
  )
  select coalesce(jsonb_agg(circuito.market_card(m,auth.uid(),m.owner_id=auth.uid() and circuito.active_role()='admin')
    || jsonb_build_object('next_day',p.day,'starts',p.starts,'ends',p.ends,'pin_lat',p.pin_lat,'pin_lng',p.pin_lng,
      'distance',round(p.km::numeric,1)) order by p.km nulls last,p.day,p.id),'[]')
  from page p join circuito.markets m on m.id=p.id
$$;

create function public.circuito_market_page(p_id uuid,p_header_only boolean default false)
returns jsonb language sql stable security definer set search_path='' as $$
  select circuito.market_card(m,auth.uid(),m.owner_id=auth.uid() and circuito.active_role()='admin') ||
    jsonb_build_object('hero_photos',case when cardinality(m.hero_photos)>0
      then m.hero_photos[1:case when p_header_only then 1 else 3 end]
      when p_header_only then '{}'::text[]
      else array_remove(array[coalesce(m.avatar,m.photos[1])] || m.photos[1:3],null) end) ||
    case when p_header_only then '{}'::jsonb else jsonb_build_object(
      'photos_deferred',true,'lineups_deferred',true,
      'can_view_openings',coalesce((circuito.active_role()='admin' and m.owner_id=auth.uid()) or
        (circuito.active_role()='vendor' and exists(select 1 from circuito.vendors v where v.owner_id=auth.uid())),false),
      'schedule',case when m.owner_id=auth.uid() and circuito.active_role()='admin' then
        (select to_jsonb(s) from circuito.schedules s where s.market_id=m.id) end,
      'dates',coalesce((select jsonb_agg(to_jsonb(d)||jsonb_build_object(
        'ended',circuito.ended(d.day,d.ends,m.city_id),'lineup','[]'::jsonb) order by d.day)
        from circuito.occurrences d where d.market_id=m.id and d.day>=circuito.today(m.city_id)),'[]')
    ) end
  from circuito.markets m where m.id=p_id and circuito.can_read_market(m)
$$;

create function public.circuito_market_lineup(p_date uuid,p_offset integer default 0)
returns jsonb language sql stable security definer set search_path='' as $$
  with confirmed as materialized (
    select distinct p.vendor_id
    from circuito.occurrences d join circuito.markets m on m.id=d.market_id
    join circuito.openings o on o.occurrence_id=d.id
    join circuito.participations p on p.opening_id=o.id and p.status='confirmed'
    where d.id=p_date and not d.canceled and d.day>=circuito.today(m.city_id) and circuito.can_read_market(m)
  ), ranked as materialized (
    select v.id,v.created_at,(select round(avg(r.stars),1) from circuito.vendor_ratings r where r.target=v.id) as score
    from confirmed c join circuito.vendors v on v.id=c.vendor_id
    where v.published and circuito.can_view_owner(v.owner_id)
    order by score desc nulls last,v.created_at,v.id
    offset greatest(0,coalesce(p_offset,0)) limit 7
  ), page as (
    select * from ranked order by score desc nulls last,created_at,id limit 6
  )
  select jsonb_build_object('items',coalesce(jsonb_agg(
    circuito.listing_vendor_profile(v,auth.uid(),v.owner_id=auth.uid() and circuito.active_role()='vendor')
      || jsonb_build_object('photos',v.photos[1:1])
    order by p.score desc nulls last,p.created_at,p.id),'[]'),'more',(select count(*)>6 from ranked))
  from page p join circuito.vendors v on v.id=p.id
$$;

-- Walk a vendor's existing bookings via vendor_id instead of scanning the entire calendar.
create function circuito.vendor_appearances(p_id uuid)
returns jsonb language sql stable set search_path='' as $$
  select coalesce(jsonb_agg(to_jsonb(a) order by a.day,a.occurrence_id),'[]')
  from (
    select distinct d.id as occurrence_id,m.id as market_id,m.name as market,d.day,d.starts,d.ends
    from circuito.participations p join circuito.openings o on o.id=p.opening_id
    join circuito.occurrences d on d.id=o.occurrence_id join circuito.markets m on m.id=d.market_id
    where p.vendor_id=p_id and p.status='confirmed' and not d.canceled and m.published
      and not circuito.ended(d.day,d.ends,m.city_id) and circuito.can_view_owner(m.owner_id)
  ) a
$$;

create or replace function public.circuito_vendor(p_id uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select circuito.vendor_json(v,true)||jsonb_build_object('photos',v.photos,'appearances',circuito.vendor_appearances(v.id))
    || case when v.owner_id=auth.uid() and circuito.active_role()='vendor' then jsonb_build_object('product_version',v.xmin::text)
      else '{}'::jsonb end
  from circuito.vendors v where v.id=p_id and circuito.can_read_vendor(v)
$$;

create function public.circuito_vendor_page(p_id uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select circuito.listing_vendor_profile(v,auth.uid(),v.owner_id=auth.uid() and circuito.active_role()='vendor') ||
    jsonb_build_object('hero_photos',v.hero_photos[1:3],'photos_deferred',true,
      'review_ticket',v.review_ticket,'review_rejected',v.review_rejected,'appearances',circuito.vendor_appearances(v.id))
  from circuito.vendors v where v.id=p_id and circuito.can_read_vendor(v)
$$;

-- The public profile displays a few covers. Load the album itself in small pages.
create function public.circuito_profile_photos(p_kind text,p_id uuid,p_album text,p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  hero text[];
  photos text[];
  descriptions text[];
  cover text;
  extra text[]:='{}';
  page_start integer:=greatest(0,least(coalesce(p_offset,0),120))+1;
  photo_count integer;
  items jsonb;
begin
  if p_album is null or p_album not in ('hero','gallery','products') then raise exception 'invalid_selection'; end if;
  if p_kind='market' then
    select m.hero_photos,m.photos,coalesce(m.avatar,m.photos[1]) into hero,photos,cover
    from circuito.markets m where m.id=p_id and circuito.can_read_market(m);
  elsif p_kind='vendor' then
    select v.hero_photos,v.photos,v.product_descriptions,v.avatar into hero,photos,descriptions,cover
    from circuito.vendors v where v.id=p_id and circuito.can_read_vendor(v);
  else
    raise exception 'invalid_selection';
  end if;
  if not found then raise exception 'profile_unavailable'; end if;

  if cardinality(hero)=0 then
    hero:=case when p_kind='market' then array_remove(array[cover]||photos,null) else array_remove(array[cover],null) end;
  end if;
  if p_album='hero' then
    select array(select item from unnest(hero) with ordinality h(item,position) group by item order by min(position)) into photos;
    descriptions:='{}';
  elsif p_album='gallery' then
    select array(select item from unnest(hero) with ordinality h(item,position)
      where not item=any(photos) group by item order by min(position)) into extra;
  end if;

  photo_count:=cardinality(extra)+cardinality(photos);
  select coalesce(jsonb_agg(jsonb_build_object(
    'photo',case when i<=cardinality(extra) then extra[i] else photos[i-cardinality(extra)] end,
    'description',coalesce(descriptions[i-cardinality(extra)],'')
  ) order by i),'[]') into items
  from generate_series(page_start,least(photo_count,page_start+5)) i;

  return jsonb_build_object('items',items,'total',photo_count);
end $$;

revoke all on function circuito.market_card(circuito.markets,uuid,boolean),circuito.can_read_market(circuito.markets),
  circuito.can_read_vendor(circuito.vendors),circuito.vendor_appearances(uuid) from public,anon,authenticated;
revoke all on function public.circuito_market_page(uuid,boolean),public.circuito_market_lineup(uuid,integer),
  public.circuito_vendor_page(uuid),public.circuito_profile_photos(text,uuid,text,integer) from public,anon,authenticated;
grant execute on function public.circuito_market_page(uuid,boolean),public.circuito_market_lineup(uuid,integer),
  public.circuito_vendor_page(uuid),public.circuito_profile_photos(text,uuid,text,integer) to anon,authenticated;

