create schema circuito;
create table circuito.markets (
  id uuid primary key default gen_random_uuid(), owner_id uuid not null references auth.users on delete cascade,
  name text not null check (char_length(name) between 2 and 80), description text not null default '' check(char_length(description)<=1500),
  category text not null check(category in ('food','retail','entertainment','music','crafts','other')),
  city_id integer not null references public.municipalities, address text not null check(char_length(address) between 2 and 160),
  lat double precision check(lat between -35 and 6), lng double precision check(lng between -75 and -28),
  phone text not null check(phone ~ '^55[1-9][0-9]([2-5][0-9]{7}|9[0-9]{8})$'),
  published boolean not null default false, photos text[] not null default '{}',
  check ((lat is null) = (lng is null))
);
create table circuito.vendors (
  id uuid primary key default gen_random_uuid(), owner_id uuid not null references auth.users on delete cascade,
  name text not null check(char_length(name) between 2 and 80), description text not null default '' check(char_length(description)<=1500),
  category text not null check(category in ('food','retail','entertainment','music','crafts','other')),
  city_id integer not null references public.municipalities, phone text not null check(phone ~ '^55[1-9][0-9]([2-5][0-9]{7}|9[0-9]{8})$'),
  available_from date, available_until date,
  check (available_from is null or available_until is null or available_from <= available_until),
  photos text[] not null default '{}', published boolean not null default false
);
create table circuito.schedules (
  market_id uuid primary key references circuito.markets on delete cascade,
  weekdays integer[] not null, first_day date not null, last_day date not null,
  starts time not null, ends time not null,
  check (last_day between first_day and first_day + 365 and starts < ends)
);
create table circuito.occurrences (
  id uuid primary key default gen_random_uuid(), market_id uuid not null references circuito.markets on delete cascade,
  day date not null, starts time not null, ends time not null, canceled boolean not null default false,
  generated boolean not null default false,
  unique (market_id, day), check(starts < ends)
);
create index circuito_occurrence_dates on circuito.occurrences(day,market_id) where not canceled;
create table circuito.openings (
  id uuid primary key default gen_random_uuid(), occurrence_id uuid not null references circuito.occurrences on delete cascade,
  category text not null check(category in ('food','retail','entertainment','music','crafts','other')),
  spots integer not null check(spots between 1 and 200), fee_cents integer check(fee_cents between 0 and 999999999),
  deadline date, note text not null default '' check(char_length(note)<=600), closed boolean not null default false
);
create index circuito_opening_occurrence on circuito.openings(occurrence_id);
create table circuito.participations (
  id uuid primary key default gen_random_uuid(), opening_id uuid not null references circuito.openings on delete cascade,
  vendor_id uuid not null references circuito.vendors on delete cascade,
  status text not null check(status in ('applied','invited','confirmed','declined','withdrawn','canceled')),
  note text not null default '' check(char_length(note)<=600), decision_note text not null default '' check(char_length(decision_note)<=600),
  updated_at timestamptz not null default now(), unique(opening_id,vendor_id)
);
create index circuito_participation_vendor on circuito.participations(vendor_id);
create table circuito.market_ratings (
  target uuid not null references circuito.markets on delete cascade, reviewer uuid not null references auth.users on delete cascade,
  stars integer not null check(stars between 1 and 5), primary key(target,reviewer)
);
create table circuito.vendor_ratings (
  target uuid not null references circuito.vendors on delete cascade, reviewer uuid not null references auth.users on delete cascade,
  stars integer not null check(stars between 1 and 5), primary key(target,reviewer)
);
create table circuito.reports (
  id bigint generated always as identity primary key, reporter uuid references auth.users on delete set null,
  market_id uuid references circuito.markets on delete cascade, vendor_id uuid references circuito.vendors on delete cascade,
  check ((market_id is null) <> (vendor_id is null)),
  reason text not null check(char_length(reason) between 5 and 600), created_at timestamptz not null default now(), resolved_at timestamptz
);

create function circuito.actor() returns uuid language plpgsql stable set search_path='' as $$
begin
  if not exists(select 1 from auth.users where id=auth.uid() and email_confirmed_at is not null) then
    raise exception 'account_unavailable';
  end if;
  return auth.uid();
end $$;

create function circuito.zone(city integer) returns text language sql stable set search_path='' as $$
  select case
    when id=2605459 then 'America/Noronha'
    when id in (1300060,1300201,1300607,1301407,1301506,1301650,1301803,1301951,1302306,1303908,1304062) then 'America/Eirunepe'
    when state='AC' then 'America/Rio_Branco' when state='AM' then 'America/Manaus'
    when state='RR' then 'America/Boa_Vista' when state='RO' then 'America/Porto_Velho'
    when state='MT' then 'America/Cuiaba' when state='MS' then 'America/Campo_Grande'
    else 'America/Sao_Paulo' end
  from public.municipalities where id=city
$$;
create function circuito.today(city integer) returns date language sql stable set search_path='' as $$
  select (now() at time zone circuito.zone(city))::date
$$;
create function circuito.ended(d date, t time, city integer) returns boolean language sql stable set search_path='' as $$
  select (d+t) at time zone circuito.zone(city) <= now()
$$;
create function circuito.distance(a double precision,b double precision,c double precision,d double precision)
returns double precision language sql immutable strict set search_path='' as $$
  select 12742 * asin(sqrt(least(1.0, sin(radians(c-a)/2)^2+cos(radians(a))*cos(radians(c))*sin(radians(d-b)/2)^2)))
$$;

create function circuito.photos(data jsonb) returns text[] language plpgsql immutable set search_path='' as $$
declare source text; photos text[] := '{}'; bytes bytea;
begin
  if data is null then return photos; end if;
  if jsonb_typeof(data)<>'array' then raise exception 'invalid_photos'; end if;
  if jsonb_array_length(data)>3 then raise exception 'invalid_photos'; end if;
  for source in select jsonb_array_elements_text(data) loop
    if source is null or length(source)>524288 or length(source)%4<>0 or source !~ '^[A-Za-z0-9+/]+={0,2}$' then raise exception 'invalid_photos'; end if;
    bytes := decode(source,'base64');
    if length(bytes)<5 or substring(bytes from 1 for 3)<>decode('ffd8ff','hex') or substring(bytes from length(bytes)-1)<>decode('ffd9','hex') then
      raise exception 'invalid_photos';
    end if;
    photos := array_append(photos, source);
  end loop;
  return photos;
end $$;

create function circuito.market_json(m circuito.markets, private boolean default false) returns jsonb
language sql stable set search_path='' as $$
  select (to_jsonb(m)-'owner_id'-'phone'-'photos') ||
    jsonb_build_object('owned',m.owner_id=auth.uid(), 'cover',m.photos[1],
      'city',(select jsonb_build_object('id',c.id,'name',c.name,'state',c.state) from public.municipalities c where c.id=m.city_id),
      'rating',(select jsonb_build_object('average',round(avg(stars),1),'count',count(*),'mine',max(stars) filter(where reviewer=auth.uid()))
        from circuito.market_ratings where target=m.id))
    || case when private and m.owner_id=auth.uid() then jsonb_build_object('phone',m.phone,'photos',m.photos) else '{}'::jsonb end
$$;
create function circuito.vendor_public(v uuid) returns boolean language sql stable set search_path='' as $$
  select exists(select 1 from circuito.vendors x join circuito.participations p on p.vendor_id=x.id
    join circuito.openings o on o.id=p.opening_id join circuito.occurrences d on d.id=o.occurrence_id
    join circuito.markets m on m.id=d.market_id
    where x.id=v and x.published and p.status='confirmed' and m.published and not d.canceled)
$$;
create function circuito.vendor_json(v circuito.vendors, private boolean default false) returns jsonb
language sql stable set search_path='' as $$
  select (to_jsonb(v)-'owner_id'-'phone'-'photos'-'available_from'-'available_until') ||
    jsonb_build_object('owned',v.owner_id=auth.uid(),'cover',v.photos[1],
      'city',(select jsonb_build_object('id',c.id,'name',c.name,'state',c.state) from public.municipalities c where c.id=v.city_id),
      'rating',(select jsonb_build_object('average',round(avg(stars),1),'count',count(*),'mine',max(stars) filter(where reviewer=auth.uid()))
        from circuito.vendor_ratings where target=v.id))
    || case when private and v.owner_id=auth.uid() then
      jsonb_build_object('phone',v.phone,'photos',v.photos,'available_from',v.available_from,'available_until',v.available_until)
      else '{}'::jsonb end
$$;

create function public.circuito_markets(p_city integer default null,p_lat double precision default null,p_lng double precision default null,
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
      order by x.day limit 1
    ) d
    where m.published and (p_category is null or m.category=p_category or exists (
      select 1 from circuito.occurrences dx join circuito.openings o on o.occurrence_id=dx.id
      where dx.market_id=m.id and dx.day=d.day and o.category=p_category
    ) or exists (
      select 1 from circuito.occurrences dx join circuito.openings o on o.occurrence_id=dx.id
      join circuito.participations p on p.opening_id=o.id join circuito.vendors v on v.id=p.vendor_id
      where dx.market_id=m.id and dx.day=d.day and p.status='confirmed' and v.published and v.category=p_category
    ))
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

create function public.circuito_market(p_id uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select circuito.market_json(m,true) || jsonb_build_object(
    'photos',m.photos,
    'schedule',case when m.owner_id=auth.uid() then (select to_jsonb(s) from circuito.schedules s where s.market_id=m.id) end,
    'dates',coalesce((select jsonb_agg(to_jsonb(d)||jsonb_build_object('lineup', coalesce((
      select jsonb_agg(circuito.vendor_json(v) order by v.name,v.id)
      from circuito.vendors v where v.published and not d.canceled and exists (
        select 1 from circuito.openings o join circuito.participations p on p.opening_id=o.id
        where o.occurrence_id=d.id and p.vendor_id=v.id and p.status='confirmed'
      )
    ),'[]')) order by d.day)
      from circuito.occurrences d where d.market_id=m.id and d.day>=circuito.today(m.city_id)), '[]')
  ) from circuito.markets m where m.id=p_id and (m.published or m.owner_id=auth.uid())
$$;
create function public.circuito_vendor(p_id uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select circuito.vendor_json(v,true)||jsonb_build_object('photos',v.photos,
    'appearances',coalesce((select jsonb_agg(jsonb_build_object('market_id',m.id,'market',m.name,'day',d.day,'starts',d.starts,'ends',d.ends) order by d.day)
      from circuito.occurrences d join circuito.markets m on m.id=d.market_id
      where m.published and not d.canceled and not circuito.ended(d.day,d.ends,m.city_id) and exists (
        select 1 from circuito.openings o join circuito.participations p on p.opening_id=o.id
        where o.occurrence_id=d.id and p.vendor_id=v.id and p.status='confirmed'
      )),'[]')
  ) from circuito.vendors v where v.id=p_id and (v.owner_id=auth.uid() or circuito.vendor_public(v.id))
$$;
create function public.circuito_mine() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid := circuito.actor();
begin
  return jsonb_build_object(
    'markets',coalesce((select jsonb_agg(circuito.market_json(m,true) order by name,id) from circuito.markets m where owner_id=actor),'[]'),
    'vendors',coalesce((select jsonb_agg(circuito.vendor_json(v,true) order by name,id) from circuito.vendors v where owner_id=actor),'[]')
  );
end $$;

create function public.circuito_save_profile(p_kind text,p_id uuid,p_data jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare actor uuid:=circuito.actor(); result uuid; pics text[]:=circuito.photos(p_data->'photos'); city integer:=(p_data->>'city_id')::integer;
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
    if p_id is null then
      insert into circuito.vendors(owner_id,name,description,category,city_id,phone,photos,published,available_from,available_until)
      values(actor,trim(p_data->>'name'),trim(coalesce(p_data->>'description','')),p_data->>'category',city,p_data->>'phone',pics,
        coalesce((p_data->>'published')::boolean,false),(p_data->>'available_from')::date,(p_data->>'available_until')::date) returning id into result;
    else
      update circuito.vendors set name=trim(p_data->>'name'),description=trim(coalesce(p_data->>'description','')),category=p_data->>'category',
        city_id=city,phone=p_data->>'phone',photos=pics,published=coalesce((p_data->>'published')::boolean,false),
        available_from=(p_data->>'available_from')::date,available_until=(p_data->>'available_until')::date
      where id=p_id and owner_id=actor returning id into result;
    end if;
  end if;
  if result is null then raise exception 'profile_unavailable'; end if;
  return result;
end $$;

create function public.circuito_save_schedule(p_market uuid,p_days integer[],p_first date,p_last date,p_start time,p_end time)
returns void language plpgsql security definer set search_path='' as $$
declare m circuito.markets; date_cursor date;
begin
  select * into m from circuito.markets where id=p_market and owner_id=circuito.actor() for update;
  if not found then raise exception 'profile_unavailable'; end if;
  if p_days is null or cardinality(p_days) not between 1 and 7 or exists(select 1 from unnest(p_days) d where d is null or d not between 0 and 6)
    or p_first is null or p_last is null or p_first<circuito.today(m.city_id) or p_last not between p_first and p_first+365
    or p_start is null or p_end is null or p_start>=p_end then raise exception 'invalid_schedule'; end if;
  insert into circuito.schedules values (p_market,p_days,p_first,p_last,p_start,p_end)
  on conflict(market_id) do update set weekdays=excluded.weekdays,first_day=excluded.first_day,last_day=excluded.last_day,
    starts=excluded.starts,ends=excluded.ends;
  delete from circuito.occurrences d where d.market_id=p_market and d.generated and d.day>=circuito.today(m.city_id)
    and not circuito.ended(d.day,d.starts,m.city_id)
    and not exists(select 1 from circuito.openings o where o.occurrence_id=d.id);
  for date_cursor in select p_first+i from generate_series(0,p_last-p_first) i
    where extract(dow from p_first+i)::integer=any(p_days) loop
    if not circuito.ended(date_cursor,p_start,m.city_id) then
      insert into circuito.occurrences(market_id,day,starts,ends,generated)
      values(p_market,date_cursor,p_start,p_end,true) on conflict(market_id,day) do nothing;
    end if;
  end loop;
end $$;
create function public.circuito_save_date(p_market uuid,p_id uuid,p_day date,p_start time,p_end time,p_cancel boolean default false)
returns uuid language plpgsql security definer set search_path='' as $$
declare m circuito.markets; d circuito.occurrences; result uuid;
begin
  select * into m from circuito.markets where id=p_market and owner_id=circuito.actor() for update;
  if not found then raise exception 'profile_unavailable'; end if;
  if p_id is not null then
    select * into d from circuito.occurrences where id=p_id and market_id=m.id for update;
    if not found or circuito.ended(d.day,d.ends,m.city_id) then raise exception 'invalid_schedule'; end if;
  end if;
  if p_cancel then
    if p_id is null then raise exception 'invalid_schedule'; end if;
    update circuito.occurrences set canceled=true, generated=false where id=p_id;
    update circuito.participations set status='canceled',updated_at=now()
      where opening_id in(select id from circuito.openings where occurrence_id=p_id) and status in ('applied','invited','confirmed');
    return p_id;
  end if;
  if p_day is null or p_start is null or p_end is null or p_start>=p_end
    or circuito.ended(p_day,p_end,m.city_id) or (p_id is not null and d.canceled) then raise exception 'invalid_schedule'; end if;
  if p_id is null then
    insert into circuito.occurrences(market_id,day,starts,ends) values(m.id,p_day,p_start,p_end) returning id into result;
  else
    if p_day<>d.day and exists(select 1 from circuito.openings where occurrence_id=d.id) then raise exception 'date_has_openings'; end if;
    update circuito.occurrences set day=p_day,starts=p_start,ends=p_end,generated=false where id=p_id returning id into result;
  end if;
  return result;
end $$;

create function public.circuito_save_opening(p_date uuid,p_id uuid,p_category text,p_spots integer,p_fee integer,p_deadline date,p_note text,p_closed boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare d circuito.occurrences; m circuito.markets; result uuid;
begin
  select x.* into d from circuito.occurrences x join circuito.markets y on y.id=x.market_id
  where x.id=p_date and y.owner_id=circuito.actor() for update of x;
  if not found or d.canceled then raise exception 'opening_unavailable'; end if;
  select * into m from circuito.markets where id=d.market_id;
  if circuito.ended(d.day,d.ends,m.city_id) or (p_deadline is not null and p_deadline>d.day)
    or p_spots not between 1 and 200 then raise exception 'invalid_opening'; end if;
  if p_id is null then
    insert into circuito.openings(occurrence_id,category,spots,fee_cents,deadline,note,closed)
      values(d.id,p_category,p_spots,p_fee,p_deadline,coalesce(p_note,''),p_closed) returning id into result;
  else
    if p_spots<(select count(*) from circuito.participations where opening_id=p_id and status='confirmed')
      then raise exception 'opening_full'; end if;
    update circuito.openings set category=p_category,spots=p_spots,fee_cents=p_fee,deadline=p_deadline,
      note=coalesce(p_note,''),closed=p_closed where id=p_id and occurrence_id=d.id returning id into result;
  end if;
  if result is null then raise exception 'opening_unavailable'; end if;
  return result;
end $$;

create function public.circuito_vendor_directory(p_date uuid,p_category text default null,p_city integer default null,p_search text default '')
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare event_day date;
begin
  select d.day into event_day from circuito.occurrences d join circuito.markets m on m.id=d.market_id
    where d.id=p_date and m.owner_id=circuito.actor() and not d.canceled;
  if not found then raise exception 'profile_unavailable'; end if;
  return coalesce((select jsonb_agg(circuito.vendor_json(v) order by v.name,v.id) from (
    select x.* from circuito.vendors x where x.published and (p_category is null or x.category=p_category)
      and (p_city is null or x.city_id=p_city) and x.name ilike '%'||coalesce(p_search,'')||'%'
      and (x.available_from is null or x.available_from<=event_day) and (x.available_until is null or x.available_until>=event_day)
    order by x.name,x.id limit 60
  ) v),'[]');
end $$;

create function public.circuito_participation_send(p_openings uuid[],p_vendor uuid,p_invite boolean,p_note text)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=circuito.actor(); item record; v circuito.vendors; inserted_count integer:=0;
begin
  if p_openings is null or cardinality(p_openings) not between 1 and 30 or cardinality(p_openings)<>(select count(distinct x) from unnest(p_openings) x) then
    raise exception 'invalid_selection';
  end if;
  select * into v from circuito.vendors where id=p_vendor and published;
  if not found or (not p_invite and v.owner_id<>actor) then raise exception 'profile_unavailable'; end if;
  for item in select o.id,o.category,o.deadline,o.closed,o.spots,d.day,d.ends,d.canceled,m.city_id,m.published,m.owner_id
    from circuito.openings o join circuito.occurrences d on d.id=o.occurrence_id join circuito.markets m on m.id=d.market_id
    where o.id=any(p_openings) order by d.id,o.id for update of d,o
  loop
    if (p_invite and item.owner_id<>actor) or item.closed or item.canceled or not item.published
      or circuito.ended(item.day,item.ends,item.city_id)
      or (item.deadline is not null and item.deadline<circuito.today(item.city_id))
      or item.category<>v.category or (v.available_from is not null and v.available_from>item.day)
      or (v.available_until is not null and v.available_until<item.day)
      then raise exception 'opening_unavailable'; end if;
    if (select count(*) from circuito.participations where opening_id=item.id and status='confirmed')>=item.spots
      then raise exception 'opening_full'; end if;
    insert into circuito.participations(opening_id,vendor_id,status,note)
    values(item.id,v.id,case when p_invite then 'invited' else 'applied' end,coalesce(p_note,''))
    on conflict(opening_id,vendor_id) do nothing;
    if not found then raise exception 'participation_exists'; end if;
    inserted_count:=inserted_count+1;
  end loop;
  if inserted_count<>cardinality(p_openings) then raise exception 'opening_unavailable'; end if;
end $$;

create function public.circuito_participation_decide(p_id uuid,p_action text,p_note text default '')
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=circuito.actor(); x record; target text;
begin
  select p.status,o.id as opening_id,o.closed,o.spots,d.canceled,d.day,d.ends,m.city_id,m.published,
    m.owner_id market_owner,v.owner_id vendor_owner,v.published vendor_visible into x
  from circuito.participations p join circuito.openings o on o.id=p.opening_id
  join circuito.occurrences d on d.id=o.occurrence_id join circuito.markets m on m.id=d.market_id
  join circuito.vendors v on v.id=p.vendor_id where p.id=p_id and (actor=m.owner_id or actor=v.owner_id)
  for update of d,o,p;
  if not found or x.canceled or circuito.ended(x.day,x.ends,x.city_id) then raise exception 'participation_unavailable'; end if;
  if p_action='confirm' and ((x.status='applied' and actor=x.market_owner) or (x.status='invited' and actor=x.vendor_owner)) then
    if x.closed or not x.published or not x.vendor_visible then raise exception 'opening_unavailable'; end if;
    if (select count(*) from circuito.participations where opening_id=x.opening_id and status='confirmed')>=x.spots then raise exception 'opening_full'; end if;
    target:='confirmed';
  elsif p_action='decline' and ((x.status='applied' and actor=x.market_owner) or (x.status='invited' and actor=x.vendor_owner)) then
    target:='declined';
  elsif p_action='withdraw' and ((x.status='applied' and actor=x.vendor_owner) or (x.status='invited' and actor=x.market_owner)
    or x.status='confirmed') then
    target:=case when x.status='confirmed' then 'canceled' else 'withdrawn' end;
  else raise exception 'participation_unavailable'; end if;
  update circuito.participations set status=target,decision_note=coalesce(p_note,''),updated_at=now() where id=p_id;
end $$;

create function public.circuito_dashboard(p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=circuito.actor();
begin
  return jsonb_build_object(
    'openings',coalesce((
      select jsonb_agg(to_jsonb(x) order by x.day,x.id) from (
        select o.*, d.market_id,d.day,d.starts,d.ends,d.canceled,m.name market,m.city_id,
          m.owner_id=actor as owned, (select count(*) from circuito.participations p where p.opening_id=o.id and p.status='confirmed') as confirmed
        from circuito.openings o join circuito.occurrences d on d.id=o.occurrence_id
        join circuito.markets m on m.id=d.market_id
        where not circuito.ended(d.day,d.ends,m.city_id) and (m.owner_id=actor or
          (m.published and not d.canceled and not o.closed and (o.deadline is null or o.deadline>=circuito.today(m.city_id))
            and (select count(*) from circuito.participations p where p.opening_id=o.id and p.status='confirmed')<o.spots
            and exists(select 1 from circuito.vendors v where v.owner_id=actor and v.published and v.category=o.category
              and (v.available_from is null or v.available_from<=d.day) and (v.available_until is null or v.available_until>=d.day))
          ))
        order by d.day,o.id limit 60 offset greatest(coalesce(p_offset,0),0)
      ) x
    ),'[]'),
    'entries',coalesce((
      select jsonb_agg(to_jsonb(x) order by x.updated_at desc,x.id) from (
        select p.*,o.category,o.fee_cents,d.day,d.starts,d.ends,d.canceled,m.id market_id,m.name market,v.name vendor,
          m.owner_id=actor as organizer,v.owner_id=actor as applicant,
          case when m.owner_id=actor then v.phone else m.phone end contact_phone,
          circuito.ended(d.day,d.ends,m.city_id) as ended
        from circuito.participations p join circuito.vendors v on v.id=p.vendor_id join circuito.openings o on o.id=p.opening_id
        join circuito.occurrences d on d.id=o.occurrence_id join circuito.markets m on m.id=d.market_id
        where m.owner_id=actor or v.owner_id=actor order by p.updated_at desc,p.id limit 60
        offset greatest(coalesce(p_offset,0),0)
      ) x
    ),'[]')
  );
end $$;

create function public.circuito_rate(p_kind text,p_target uuid,p_stars integer) returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid:=circuito.actor(); owner uuid;
begin
  if p_stars is null or p_stars not between 1 and 5 then raise exception 'invalid_rating'; end if;
  if p_kind='market' then
    select owner_id into owner from circuito.markets where id=p_target and published;
    if owner is null then raise exception 'profile_unavailable'; end if;
    if owner=actor then raise exception 'own_rating'; end if;
    insert into circuito.market_ratings values(p_target,actor,p_stars) on conflict do nothing;
  elsif p_kind='vendor' then
    select owner_id into owner from circuito.vendors where id=p_target and circuito.vendor_public(p_target);
    if owner is null then raise exception 'profile_unavailable'; end if;
    if owner=actor then raise exception 'own_rating'; end if;
    insert into circuito.vendor_ratings values(p_target,actor,p_stars) on conflict do nothing;
  else raise exception 'profile_unavailable'; end if;
  if not found then raise exception 'rating_exists'; end if;
end $$;

create function public.circuito_report(p_kind text,p_target uuid,p_reason text) returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid:=circuito.actor();
begin
  if p_kind='market' and exists(select 1 from circuito.markets where id=p_target and published) then
    insert into circuito.reports(reporter,market_id,reason) values(actor,p_target,trim(p_reason));
  elsif p_kind='vendor' and circuito.vendor_public(p_target) then
    insert into circuito.reports(reporter,vendor_id,reason) values(actor,p_target,trim(p_reason));
  else raise exception 'profile_unavailable'; end if;
end $$;

do $$
declare api record;
begin
  for api in
    select p.oid::regprocedure as signature, p.proname from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'circuito\_%'
  loop
    execute format('revoke all on function %s from public, anon, authenticated',api.signature);
    execute format('grant execute on function %s to authenticated',api.signature);
    if api.proname in ('circuito_markets','circuito_market','circuito_vendor') then
      execute format('grant execute on function %s to anon',api.signature);
    end if;
  end loop;
end $$;
