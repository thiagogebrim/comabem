create function circuito.profile_categories() returns text[]
language sql immutable set search_path='' as $$
  select array['food','retail','crafts','music','entertainment','clothing','other']
$$;

alter table circuito.markets drop constraint markets_category_check,
  add constraint markets_category_check check (category=any(circuito.profile_categories()));
alter table circuito.vendors drop constraint vendors_category_check, drop constraint vendor_categories_check,
  add constraint vendors_category_check check (category=any(circuito.profile_categories())),
  add constraint vendor_categories_check check (
    cardinality(categories) between 1 and cardinality(circuito.profile_categories())
    and array_position(categories,null) is null
    and categories <@ circuito.profile_categories()
    and category=categories[1]
  );
alter table circuito.openings drop constraint openings_category_check,
  add constraint openings_category_check check (category='any' or category=any(circuito.profile_categories()));

-- The existing public save function still applies product descriptions and cover photos.
create or replace function public.circuito_save_profile_base(p_kind text,p_id uuid,p_data jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=circuito.require_role(case p_kind when 'market' then 'admin' when 'vendor' then 'vendor' end);
  result uuid;
  pics text[]:=circuito.photos(p_data->'photos');
  allowed_categories text[]:=circuito.profile_categories();
  selected_categories text[];
  registered_owner text;
  city integer:=(p_data->>'city_id')::integer;
begin
  if p_kind='market' then
    if p_data ? 'categories' then
      select array_agg(distinct x) into selected_categories from jsonb_array_elements_text(p_data->'categories') x;
      if selected_categories is null or cardinality(selected_categories)=0 or not (selected_categories <@ allowed_categories) then
        raise exception 'invalid_vendor_categories';
      end if;
    else selected_categories:=array[p_data->>'category']; end if;
    if p_id is null then
      insert into circuito.markets(owner_id,name,description,category,city_id,address,lat,lng,phone,photos,published,avatar,categories)
      values(actor,trim(p_data->>'name'),trim(coalesce(p_data->>'description','')),p_data->>'category',city,
        trim(p_data->>'address'),(p_data->>'lat')::double precision,(p_data->>'lng')::double precision,p_data->>'phone',pics,
        coalesce((p_data->>'published')::boolean,false),p_data->>'avatar',selected_categories) returning id into result;
    else
      update circuito.markets set categories=selected_categories,name=trim(p_data->>'name'),description=trim(coalesce(p_data->>'description','')),category=p_data->>'category',
        city_id=city,address=trim(p_data->>'address'),lat=(p_data->>'lat')::double precision,lng=(p_data->>'lng')::double precision,
        avatar=case when p_data ? 'avatar' then p_data->>'avatar' else avatar end,phone=p_data->>'phone',photos=pics,published=coalesce((p_data->>'published')::boolean,false)
      where id=p_id and owner_id=actor returning id into result;
    end if;
  elsif p_kind='vendor' then
    registered_owner:=btrim(coalesce(p_data->>'owner_name',''));
    if char_length(registered_owner) not between 2 and 100 then raise exception 'invalid_owner_name'; end if;
    if p_data ? 'categories' then
      if jsonb_typeof(p_data->'categories') is distinct from 'array' then raise exception 'invalid_vendor_categories'; end if;
      select array_agg(value order by position) into selected_categories from (
        select value,min(position) position from jsonb_array_elements_text(p_data->'categories') with ordinality as items(value,position)
        group by value
      ) unique_categories;
    else
      select categories into selected_categories from circuito.vendors
      where id=p_id and owner_id=actor and category=p_data->>'category';
      selected_categories:=coalesce(selected_categories,array[p_data->>'category']);
    end if;
    if selected_categories is null or cardinality(selected_categories) not between 1 and cardinality(allowed_categories)
      or array_position(selected_categories,null) is not null or not (selected_categories <@ allowed_categories) then
      raise exception 'invalid_vendor_categories';
    end if;
    if p_data ? 'avatar' then
      perform circuito.photos(case when p_data->>'avatar' is null then '[]'::jsonb else jsonb_build_array(p_data->>'avatar') end);
    end if;
    if p_data->>'instagram' is not null and (p_data->>'instagram') !~ '^[A-Za-z0-9_.]{1,30}$' then raise exception 'invalid_instagram'; end if;
    if p_id is null then
      insert into circuito.vendors(owner_id,name,description,category,city_id,phone,photos,published,available_from,available_until,avatar,instagram,categories,owner_name)
      values(actor,trim(p_data->>'name'),trim(coalesce(p_data->>'description','')),selected_categories[1],city,p_data->>'phone',pics,
        coalesce((p_data->>'published')::boolean,false),(p_data->>'available_from')::date,(p_data->>'available_until')::date,coalesce(p_data->>'avatar',case when not (p_data ? 'avatar') then pics[1] end),lower(p_data->>'instagram'),selected_categories,registered_owner) returning id into result;
    else
      update circuito.vendors set name=trim(p_data->>'name'),description=trim(coalesce(p_data->>'description','')),category=selected_categories[1],categories=selected_categories,
        city_id=city,phone=p_data->>'phone',photos=pics,published=coalesce((p_data->>'published')::boolean,false),
        available_from=(p_data->>'available_from')::date,available_until=(p_data->>'available_until')::date,
        avatar=case when p_data ? 'avatar' then p_data->>'avatar' else avatar end,
        instagram=case when p_data ? 'instagram' then lower(p_data->>'instagram') else instagram end,
        owner_name=registered_owner
      where id=p_id and owner_id=actor returning id into result;
    end if;
  end if;
  if result is null then raise exception 'profile_unavailable'; end if;
  return result;
end $$;

-- Discovery matches every category of a market, including its primary category.
create or replace function public.circuito_markets(p_city integer default null,p_lat double precision default null,p_lng double precision default null,
  p_radius integer default 50,p_day date default null,p_category text default null,p_offset integer default 0)
returns jsonb language sql stable security definer set search_path='' as $$
  with center as (
    select coalesce(p_lat,c.center_lat) lat,coalesce(p_lng,c.center_lng) lng
    from (select 1) seed left join public.municipalities c on c.id=p_city
  ), located as materialized (
    select m.id,m.city_id,m.category,m.categories,coalesce(m.lat,c.center_lat) pin_lat,coalesce(m.lng,c.center_lng) pin_lng,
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
        and (p_category is null or m.category=p_category or p_category=any(m.categories) or exists(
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

-- Send up to one distinct photo per category without fetching complete albums.
create or replace function public.circuito_market_lineup(p_date uuid,p_offset integer default 0)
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
      || jsonb_build_object('photos',case
        when cardinality(v.categories)=1 then array_remove(array[coalesce(v.photos[1],v.hero_photos[1])],null)
        else array(select photo from unnest(v.photos||v.hero_photos) with ordinality images(photo,position)
          where photo is not null and photo<>''
          group by photo order by min(position) limit cardinality(v.categories))
      end)
    order by p.score desc nulls last,p.created_at,p.id),'[]'),'more',(select count(*)>6 from ranked))
  from page p join circuito.vendors v on v.id=p.id
$$;
