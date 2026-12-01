alter table circuito.vendors add column categories text[];
update circuito.vendors set categories=array[category];
alter table circuito.vendors alter column categories set not null,
  add constraint vendor_categories_check check (
    cardinality(categories) between 1 and 6 and array_position(categories,null) is null
    and categories <@ array['food','retail','entertainment','music','crafts','other']
    and category=categories[1]
  );

alter table circuito.openings drop constraint openings_category_check,
  add constraint openings_category_check check (category in ('any','food','retail','entertainment','music','crafts','other'));

create function circuito.vendor_matches_category(p_categories text[],p_category text) returns boolean
language sql immutable set search_path='' as $$
  select p_category is null or p_category='any' or p_category=any(p_categories)
$$;

create or replace function public.circuito_save_profile(p_kind text,p_id uuid,p_data jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare actor uuid:=circuito.actor(); result uuid; pics text[]:=circuito.photos(p_data->'photos'); selected_categories text[]; city integer:=(p_data->>'city_id')::integer;
begin
  if p_kind='market' then
    if p_id is null then
      insert into circuito.markets(owner_id,name,description,category,city_id,address,lat,lng,phone,photos,published)
      values(actor,trim(p_data->>'name'),trim(coalesce(p_data->>'description','')),p_data->>'category',city,
        trim(p_data->>'address'),(p_data->>'lat')::double precision,(p_data->>'lng')::double precision,p_data->>'phone',pics,
        coalesce((p_data->>'published')::boolean,false)) returning id into result;
    else
      update circuito.markets set name=trim(p_data->>'name'),description=trim(coalesce(p_data->>'description','')),category=p_data->>'category',
        city_id=city,address=trim(p_data->>'address'),lat=(p_data->>'lat')::double precision,lng=(p_data->>'lng')::double precision,
        phone=p_data->>'phone',photos=pics,published=coalesce((p_data->>'published')::boolean,false)
      where id=p_id and owner_id=actor returning id into result;
    end if;
  elsif p_kind='vendor' then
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
    if selected_categories is null or cardinality(selected_categories) not between 1 and 6
      or array_position(selected_categories,null) is not null
      or not (selected_categories <@ array['food','retail','entertainment','music','crafts','other'])
      then raise exception 'invalid_vendor_categories'; end if;
    if p_data ? 'avatar' then
      perform circuito.photos(case when p_data->>'avatar' is null then '[]'::jsonb else jsonb_build_array(p_data->>'avatar') end);
    end if;
    if p_data->>'instagram' is not null and (p_data->>'instagram') !~ '^[A-Za-z0-9_.]{1,30}$' then raise exception 'invalid_instagram'; end if;
    if p_id is null then
      insert into circuito.vendors(owner_id,name,description,category,city_id,phone,photos,published,available_from,available_until,avatar,instagram,categories)
      values(actor,trim(p_data->>'name'),trim(coalesce(p_data->>'description','')),selected_categories[1],city,p_data->>'phone',pics,
        coalesce((p_data->>'published')::boolean,false),(p_data->>'available_from')::date,(p_data->>'available_until')::date,coalesce(p_data->>'avatar',case when not (p_data ? 'avatar') then pics[1] end),lower(p_data->>'instagram'),selected_categories) returning id into result;
    else
      update circuito.vendors set name=trim(p_data->>'name'),description=trim(coalesce(p_data->>'description','')),category=selected_categories[1],categories=selected_categories,
        city_id=city,phone=p_data->>'phone',photos=pics,published=coalesce((p_data->>'published')::boolean,false),
        available_from=(p_data->>'available_from')::date,available_until=(p_data->>'available_until')::date,
        avatar=case when p_data ? 'avatar' then p_data->>'avatar' else avatar end,
        instagram=case when p_data ? 'instagram' then lower(p_data->>'instagram') else instagram end
      where id=p_id and owner_id=actor returning id into result;
    end if;
  end if;
  if result is null then raise exception 'profile_unavailable'; end if;
  return result;
end $$;




create or replace function public.circuito_vendor_directory(p_date uuid,p_category text default null,p_city integer default null,p_search text default '')
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare event_day date;
begin
  select d.day into event_day from circuito.occurrences d join circuito.markets m on m.id=d.market_id
    where d.id=p_date and m.owner_id=circuito.actor() and not d.canceled;
  if not found then raise exception 'profile_unavailable'; end if;
  return coalesce((select jsonb_agg(circuito.vendor_json(v) order by v.name,v.id) from (
    select x.* from circuito.vendors x where x.published and circuito.vendor_matches_category(x.categories,p_category)
      and (p_city is null or x.city_id=p_city) and x.name ilike '%'||coalesce(p_search,'')||'%'
      and (x.available_from is null or x.available_from<=event_day) and (x.available_until is null or x.available_until>=event_day)
    order by x.name,x.id limit 60
  ) v),'[]');
end $$;



create or replace function public.circuito_participation_send(p_openings uuid[],p_vendor uuid,p_invite boolean,p_note text)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=circuito.actor(); item record; v circuito.vendors; inserted_count integer:=0;
begin
  if p_invite is null or p_openings is null or cardinality(p_openings) not between 1 and 30 or cardinality(p_openings)<>(select count(distinct x) from unnest(p_openings) x) then
    raise exception 'invalid_selection';
  end if;
  select * into v from circuito.vendors where id=p_vendor and published;
  if not found or (not p_invite and v.owner_id<>actor) then raise exception 'profile_unavailable'; end if;
  for item in select o.id,o.category,o.deadline,o.closed,o.spots,d.day,d.ends,d.canceled,m.city_id,m.published,m.owner_id
    from circuito.openings o join circuito.occurrences d on d.id=o.occurrence_id join circuito.markets m on m.id=d.market_id
    where o.id=any(p_openings) order by d.day,d.id,o.id for update of d,o
  loop
    if (p_invite and item.owner_id<>actor) or item.closed or item.canceled or not item.published
      or circuito.ended(item.day,item.ends,item.city_id)
      or (item.deadline is not null and item.deadline<circuito.today(item.city_id))
      or not circuito.vendor_matches_category(v.categories,item.category) or (v.available_from is not null and v.available_from>item.day)
      or (v.available_until is not null and v.available_until<item.day)
      then raise exception 'opening_unavailable'; end if;
    if circuito.opening_filled(item.id,item.spots)
      then raise exception 'opening_full'; end if;
    insert into circuito.participations(opening_id,vendor_id,status,note)
    values(item.id,v.id,case when p_invite then 'invited' else 'applied' end,coalesce(p_note,''))
    on conflict(opening_id,vendor_id) do update set status=excluded.status,note=excluded.note,decision_note='',date_change=null,updated_at=now()
    where circuito.participations.status in ('canceled','withdrawn');
    if not found then raise exception 'participation_exists'; end if;
    inserted_count:=inserted_count+1;
  end loop;
  if inserted_count<>cardinality(p_openings) then raise exception 'opening_unavailable'; end if;
end $$;





create or replace function public.circuito_markets(p_city integer default null,p_lat double precision default null,p_lng double precision default null,
  p_radius integer default 50,p_day date default null,p_category text default null,p_offset integer default 0)
returns jsonb language sql stable security definer set search_path='' as $$
  with center as (
    select coalesce(p_lat,c.center_lat) lat,coalesce(p_lng,c.center_lng) lng
    from (select 1) seed left join public.municipalities c on c.id=p_city
  ), results as (
    select m, d.day, d.starts, d.ends, coalesce(m.lat,c.center_lat) pin_lat, coalesce(m.lng,c.center_lng) pin_lng,
      circuito.distance(center.lat,center.lng,coalesce(m.lat,c.center_lat),coalesce(m.lng,c.center_lng)) km
    from circuito.markets m join public.municipalities c on c.id=m.city_id cross join center
    cross join lateral (
      select x.day,x.starts,x.ends from circuito.occurrences x
      where x.market_id=m.id and not x.canceled and not circuito.ended(x.day,x.ends,m.city_id) and (p_day is null or x.day=p_day)
    and (p_category is null or m.category=p_category or exists (
      select 1 from circuito.occurrences dx join circuito.openings o on o.occurrence_id=dx.id
      where dx.market_id=m.id and dx.day=x.day and o.category=p_category
    ) or exists (
      select 1 from circuito.occurrences dx join circuito.openings o on o.occurrence_id=dx.id
      join circuito.participations p on p.opening_id=o.id join circuito.vendors v on v.id=p.vendor_id
      where dx.market_id=m.id and dx.day=x.day and p.status='confirmed' and v.published and p_category=any(v.categories)
    ))
      order by x.day limit 1
    ) d
    where m.published
  ), page as (
    select * from results
    where (p_city is null and p_lat is null and p_lng is null)
      or km<=greatest(1,least(200,coalesce(p_radius,50)))
      or (km is null and (m).city_id=p_city)
    order by km nulls last, day, (m).id
    offset greatest(coalesce(p_offset,0),0) limit 30
  )
  select coalesce(jsonb_agg(circuito.market_json(m)||jsonb_build_object(
    'next_day',day,'starts',starts,'ends',ends,'pin_lat',pin_lat,'pin_lng',pin_lng,'distance',round(km::numeric,1)
  ) order by km nulls last,day,(m).id),'[]') from page
$$;


create or replace function public.circuito_dashboard(p_offset integer default 0,p_market uuid default null,
p_entry_status text default null,p_opening uuid default null,p_opening_status text default 'open') returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=circuito.actor();
begin
  return jsonb_build_object(
    'can_manage_openings',exists(select 1 from circuito.markets where owner_id=actor and (p_market is null or id=p_market)),
    'can_view_openings',exists(select 1 from circuito.vendors where owner_id=actor) or
      exists(select 1 from circuito.markets where owner_id=actor and (p_market is null or id=p_market)),
    'openings',coalesce((
      select jsonb_agg(to_jsonb(x) order by x.day,x.id) from (
        select o.*, array(select scoped.day from circuito.occurrences scoped where scoped.id=any(o.selected_dates) and not scoped.canceled order by scoped.day) as selected_days, d.market_id,d.day,d.starts,d.ends,d.canceled,listing.state,eligible.can_apply,m.name market,m.city_id,
          m.owner_id=actor as owned, (select count(*) from circuito.participations p where p.opening_id=o.id and p.status='confirmed') as confirmed
        from circuito.openings o join circuito.occurrences d on d.id=o.occurrence_id
        join circuito.markets m on m.id=d.market_id
        cross join lateral (select case when d.canceled or o.closed then 'closed'
          when circuito.opening_filled(o.id,o.spots) then 'filled' else 'open' end state) listing
        cross join lateral (select listing.state='open' and m.published and exists(
          select 1 from circuito.vendors v where v.owner_id=actor and v.published and circuito.vendor_matches_category(v.categories,o.category)
            and (v.available_from is null or v.available_from<=d.day)
            and (v.available_until is null or v.available_until>=d.day)
        ) as can_apply) eligible
        where not o.removed and o.series_opening_id is null and listing.state=p_opening_status
          and listing.state<>'filled'
          and (p_market is null or m.id=p_market) and not circuito.ended(d.day,d.ends,m.city_id)
          and (m.owner_id=actor or (listing.state='open' and m.published
            and exists(select 1 from circuito.vendors v where v.owner_id=actor)))
        order by d.day,o.id limit 60 offset greatest(coalesce(p_offset,0),0)
      ) x
    ),'[]'),
    'entries',coalesce((
      with eligible as (
        select p.id,p.vendor_id,p.updated_at,coalesce(o.series_opening_id,o.id) as series_id
        from circuito.participations p join circuito.vendors v on v.id=p.vendor_id
        join circuito.openings o on o.id=p.opening_id join circuito.occurrences d on d.id=o.occurrence_id
        join circuito.markets m on m.id=d.market_id
        where (p_market is null or m.id=p_market) and (m.owner_id=actor or v.owner_id=actor)
          and (p_opening is null or p.opening_id=p_opening or o.series_opening_id=p_opening)
          and (p_entry_status is null
            or (p_entry_status='open' and p.status in ('applied','invited','confirmed') and not d.canceled
              and not circuito.ended(d.day,d.ends,m.city_id))
            or (p_entry_status='roster' and p.status='confirmed' and not d.canceled and not circuito.ended(d.day,d.ends,m.city_id))
            or (p_entry_status='canceled' and p.status in ('canceled','withdrawn')))
      ), page as (
        select series_id,vendor_id,max(updated_at) as latest from eligible
        group by series_id,vendor_id order by latest desc,series_id,vendor_id
        limit 60 offset greatest(coalesce(p_offset,0),0)
      )
      select jsonb_agg(to_jsonb(x)-'group_updated_at' order by x.group_updated_at desc,x.series_id,x.vendor_id,x.day,x.id) from (
        select p.*, root.recurring,grouped.series_id,grouped.latest as group_updated_at,o.category,o.fee_cents,
          d.day,d.starts,d.ends,d.canceled,m.id market_id,m.name market,v.name vendor,circuito.vendor_json(v) vendor_profile,
          m.owner_id=actor as organizer,v.owner_id=actor as applicant,
          case when m.owner_id=actor then v.phone else m.phone end contact_phone,
          circuito.ended(d.day,d.ends,m.city_id) as ended,
          case when p.status in ('applied','invited') and p.date_change is null and (root.recurring or root.selected_dates is not null)
            then array(select sd.day from circuito.occurrences sd where sd.market_id=m.id and not sd.canceled
              and ((root.recurring and sd.day>=d.day) or sd.id=any(root.selected_dates)) order by sd.day)
            else array[]::date[] end as scope_days
        from eligible e join page grouped using(series_id,vendor_id)
        join circuito.participations p on p.id=e.id join circuito.vendors v on v.id=p.vendor_id
        join circuito.openings o on o.id=p.opening_id join circuito.openings root on root.id=grouped.series_id
        join circuito.occurrences d on d.id=o.occurrence_id join circuito.markets m on m.id=d.market_id
      ) x
    ),'[]')
  );
end $$;

revoke all on function public.circuito_dashboard(integer,uuid,text,uuid,text) from public, anon, authenticated;
grant execute on function public.circuito_dashboard(integer,uuid,text,uuid,text) to authenticated;












