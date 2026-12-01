create table circuito.account_roles (
  account_id uuid primary key references auth.users on delete cascade,
  role text not null check (role in ('vendor','admin','consumer'))
);
alter table circuito.account_roles enable row level security;
revoke all on circuito.account_roles from public,anon,authenticated;

create function circuito.active_role() returns text
language sql stable set search_path='' as $$
  select role from circuito.account_roles where account_id=auth.uid()
$$;

create function circuito.require_role(expected text) returns uuid
language plpgsql stable set search_path='' as $$
declare account uuid:=circuito.actor();
begin
  if expected is null or circuito.active_role() is distinct from expected then raise exception 'role_required'; end if;
  return account;
end $$;

create function public.circuito_account_role() returns text
language plpgsql stable security definer set search_path='' as $$
begin
  perform circuito.actor();
  return circuito.active_role();
end $$;

create function public.circuito_select_role(p_role text) returns void
language plpgsql security definer set search_path='' as $$
begin
  if p_role is null or p_role not in ('vendor','admin','consumer') then raise exception 'role_required'; end if;
  insert into circuito.account_roles(account_id,role) values(circuito.actor(),p_role)
  on conflict(account_id) do update set role=excluded.role;
end $$;

revoke all on function public.circuito_account_role(), public.circuito_select_role(text) from public,anon,authenticated;
grant execute on function public.circuito_account_role(), public.circuito_select_role(text) to authenticated;

create or replace function public.circuito_save_schedule(p_market uuid,p_days integer[],p_first date,p_last date,p_start time,p_end time)
returns void language plpgsql security definer set search_path='' as $$
declare m circuito.markets; date_cursor date;
begin
  select * into m from circuito.markets where id=p_market and owner_id=circuito.require_role('admin') for update;
  if not found then raise exception 'profile_unavailable'; end if;
  if p_days is null or cardinality(p_days) not between 1 and 7 or exists(select 1 from unnest(p_days) d where d is null or d not between 0 and 6)
    or p_first is null or p_last is null or p_last<circuito.today(m.city_id) or (p_first<circuito.today(m.city_id)
      and not exists(select 1 from circuito.schedules s where s.market_id=m.id and s.first_day=p_first)) or p_last not between p_first and p_first+365
    or p_start is null or p_end is null or p_start>=p_end then raise exception 'invalid_schedule'; end if;
  insert into circuito.schedules values (p_market,p_days,p_first,p_last,p_start,p_end)
  on conflict(market_id) do update set weekdays=excluded.weekdays,first_day=excluded.first_day,last_day=excluded.last_day,
    starts=excluded.starts,ends=excluded.ends;
  delete from circuito.occurrences d where d.market_id=p_market and d.generated and d.day>=circuito.today(m.city_id)
    and not circuito.ended(d.day,d.starts,m.city_id)
    and not exists(select 1 from circuito.openings o where o.occurrence_id=d.id);
  for date_cursor in select p_first+i from generate_series(0,p_last-p_first) i
    where extract(dow from p_first+i)::integer=any(p_days) loop
    if date_cursor>=circuito.today(m.city_id) and not circuito.ended(date_cursor,p_end,m.city_id) then
      insert into circuito.occurrences(market_id,day,starts,ends,generated)
      values(p_market,date_cursor,p_start,p_end,true) on conflict(market_id,day) do nothing;
    end if;
  end loop;
end $$;

create or replace function public.circuito_save_date(p_market uuid,p_id uuid,p_day date,p_start time,p_end time,p_cancel boolean default false)
returns uuid language plpgsql security definer set search_path='' as $$
declare m circuito.markets; d circuito.occurrences; result uuid;
begin
  select * into m from circuito.markets where id=p_market and owner_id=circuito.require_role('admin') for update;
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

create or replace function public.circuito_save_opening(p_date uuid,p_id uuid,p_category text,p_spots integer,p_fee integer,p_deadline date,p_note text,p_closed boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare d circuito.occurrences; m circuito.markets; result uuid;
begin
  select x.* into d from circuito.occurrences x join circuito.markets y on y.id=x.market_id
  where x.id=p_date and y.owner_id=circuito.require_role('admin') for update of x;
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

create or replace function public.circuito_save_store_opening(p_date uuid,p_id uuid,p_category text,p_fee integer,
  p_deadline date,p_note text,p_closed boolean,p_recurring boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare id_saved uuid; current_opening circuito.openings;
begin
  if p_id is not null then
    -- Match the lock order used when an application is submitted or decided.
    perform 1 from circuito.occurrences d join circuito.markets m on m.id=d.market_id
      where d.id=p_date and m.owner_id=circuito.require_role('admin') for update of d;
    select o.* into current_opening from circuito.openings o join circuito.occurrences d on d.id=o.occurrence_id
    join circuito.markets m on m.id=d.market_id
    where o.id=p_id and d.id=p_date and m.owner_id=circuito.require_role('admin') and o.series_opening_id is null;
    if not found then raise exception 'opening_unavailable'; end if;
    if current_opening.spots<>1 and not exists(
      select 1 from circuito.participations where opening_id=p_id and status in ('applied','invited','confirmed')
    ) then current_opening.spots:=1; end if;
    if p_recurring and current_opening.spots<>1 then raise exception 'legacy_opening_has_participants'; end if;
    if current_opening.recurring is distinct from p_recurring and exists(
      select 1 from circuito.participations where opening_id=p_id and status in ('applied','invited','confirmed')
    ) then raise exception 'opening_scope_locked'; end if;
  end if;
  id_saved:=public.circuito_save_opening(p_date,p_id,p_category,coalesce(current_opening.spots,1),p_fee,p_deadline,p_note,p_closed);
  update circuito.openings set recurring=coalesce(p_recurring,false) where id=id_saved;
  return id_saved;
end $$;

create or replace function public.circuito_save_dated_opening(p_date uuid,p_id uuid,p_category text,p_fee integer,
  p_note text,p_closed boolean,p_recurring boolean,p_dates uuid[])
returns uuid language plpgsql security definer set search_path='' as $$
declare anchor circuito.occurrences; market_city integer; dates uuid[]; saved uuid; old_dates uuid[]; old_spots integer; has_participants boolean;
begin
  select d.* into anchor from circuito.occurrences d join circuito.markets m on m.id=d.market_id
    where d.id=p_date and m.owner_id=circuito.require_role('admin') for update of d;
  if not found or p_recurring is null then raise exception 'opening_unavailable'; end if;
  select city_id into market_city from circuito.markets where id=anchor.market_id;
  if not p_recurring then
    select array_agg(d.id order by d.day) into dates from circuito.occurrences d
    where d.id=any(p_dates) and d.market_id=anchor.market_id and d.day>=anchor.day
      and not d.canceled and not circuito.ended(d.day,d.ends,market_city);
    if dates is null or dates[1]<>p_date or cardinality(dates)<>cardinality(p_dates)
      then raise exception 'invalid_opening_dates'; end if;
  elsif p_dates is not null then
    raise exception 'invalid_opening_dates';
  end if;
  if p_id is not null then
    select selected_dates,spots into old_dates,old_spots from circuito.openings where id=p_id and occurrence_id=p_date;
    select exists(select 1 from circuito.participations where opening_id=p_id and status in ('applied','invited','confirmed'))
      into has_participants;
    if old_spots>1 and cardinality(dates)>1 and has_participants
      then raise exception 'legacy_opening_has_participants'; end if;
    if coalesce(old_dates,array[p_date]) is distinct from coalesce(dates,array[p_date]) and has_participants
      then raise exception 'opening_scope_locked'; end if;
  end if;
  saved:=public.circuito_save_store_opening(p_date,p_id,p_category,p_fee,null,p_note,p_closed,p_recurring);
  update circuito.openings set selected_dates=dates where id=saved;
  return saved;
end $$;

create or replace function public.circuito_remove_market_vendor(p_date uuid,p_vendor uuid,p_all boolean)
returns void language plpgsql security definer set search_path='' as $$
declare market uuid; market_city integer;
begin
  select m.id,m.city_id into market,market_city from circuito.markets m join circuito.occurrences d on d.market_id=m.id
  where d.id=p_date and m.owner_id=circuito.require_role('admin');
  if not found or p_all is null then raise exception 'participation_unavailable'; end if;
  perform 1 from circuito.occurrences d where d.market_id=market and (p_all or d.id=p_date)
    and not circuito.ended(d.day,d.ends,market_city) order by d.day for update;
  update circuito.participations p set status='canceled',updated_at=now()
    from circuito.openings o join circuito.occurrences d on d.id=o.occurrence_id
    where p.opening_id=o.id and p.vendor_id=p_vendor and p.status='confirmed' and d.market_id=market
      and (p_all or d.id=p_date) and not circuito.ended(d.day,d.ends,market_city);
  if not found then raise exception 'participation_unavailable'; end if;
end $$;

create or replace function public.circuito_set_opening_state(p_id uuid,p_action text) returns void
language plpgsql security definer set search_path='' as $$
declare item record;
begin
  select o.spots,o.closed,d.canceled,d.day,d.ends,m.city_id into item
  from circuito.openings o join circuito.occurrences d on d.id=o.occurrence_id
  join circuito.markets m on m.id=d.market_id
  where o.id=p_id and not o.removed and o.series_opening_id is null and m.owner_id=circuito.require_role('admin')
  for update of d,o;
  if not found or p_action is null or p_action not in ('open','close','remove')
    or circuito.opening_filled(p_id,item.spots)
    or (p_action='open' and (item.canceled or circuito.ended(item.day,item.ends,item.city_id)))
    then raise exception 'opening_state_unavailable'; end if;
  update circuito.openings set closed=p_action<>'open',removed=p_action='remove' where id=p_id;
  if p_action='remove' then
    update circuito.participations set status='canceled',updated_at=now()
      where opening_id=p_id and status in ('applied','invited');
  end if;
end $$;

create or replace function public.circuito_vendor_directory(p_date uuid,p_category text default null,p_city integer default null,p_search text default '')
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare event_day date;
begin
  select d.day into event_day from circuito.occurrences d join circuito.markets m on m.id=d.market_id
    where d.id=p_date and m.owner_id=circuito.require_role('admin') and not d.canceled;
  if not found then raise exception 'profile_unavailable'; end if;
  return coalesce((select jsonb_agg(circuito.vendor_json(v) order by v.name,v.id) from (
    select x.* from circuito.vendors x where x.published and circuito.vendor_matches_category(x.categories,p_category)
      and (p_city is null or x.city_id=p_city) and x.name ilike '%'||coalesce(p_search,'')||'%'
      and (x.available_from is null or x.available_from<=event_day) and (x.available_until is null or x.available_until>=event_day)
    order by x.name,x.id limit 60
  ) v),'[]');
end $$;

create or replace function public.circuito_delete_vendor(p_id uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
  delete from circuito.vendors where id=p_id and owner_id=circuito.require_role('vendor');
  if not found then raise exception 'profile_unavailable'; end if;
end $$;

create or replace function public.circuito_save_profile(p_kind text,p_id uuid,p_data jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare actor uuid:=circuito.require_role(case p_kind when 'market' then 'admin' when 'vendor' then 'vendor' end); result uuid; pics text[]:=circuito.photos(p_data->'photos'); selected_categories text[]; city integer:=(p_data->>'city_id')::integer;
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

create or replace function circuito.market_json(m circuito.markets, private boolean default false) returns jsonb
language sql stable set search_path='' as $$
  select (to_jsonb(m)-'owner_id'-'phone'-'photos') ||
    jsonb_build_object('owned',m.owner_id=auth.uid() and circuito.active_role()='admin', 'cover',m.photos[1],
      'city',(select jsonb_build_object('id',c.id,'name',c.name,'state',c.state) from public.municipalities c where c.id=m.city_id),
      'rating',(select jsonb_build_object('average',round(avg(stars),1),'count',count(*),'mine',max(stars) filter(where reviewer=auth.uid()))
        from circuito.market_ratings where target=m.id))
    || case when private and m.owner_id=auth.uid() and circuito.active_role()='admin' then jsonb_build_object('phone',m.phone,'photos',m.photos) else '{}'::jsonb end
$$;

create or replace function circuito.vendor_json(v circuito.vendors, private boolean default false) returns jsonb
language sql stable set search_path='' as $$
  select (to_jsonb(v)-'owner_id'-'phone'-'photos'-'available_from'-'available_until'-'avatar'-'instagram') ||
    jsonb_build_object('owned',v.owner_id=auth.uid() and circuito.active_role()='vendor','cover',v.avatar,
      'city',(select jsonb_build_object('id',c.id,'name',c.name,'state',c.state) from public.municipalities c where c.id=v.city_id),
      'rating',(select jsonb_build_object('average',round(avg(stars),1),'count',count(*),'mine',max(stars) filter(where reviewer=auth.uid()))
        from circuito.vendor_ratings where target=v.id))
    || case when auth.uid() is not null then jsonb_build_object('instagram',v.instagram) else '{}'::jsonb end
    || case when private and v.owner_id=auth.uid() and circuito.active_role()='vendor' then
      jsonb_build_object('phone',v.phone,'photos',v.photos,'available_from',v.available_from,'available_until',v.available_until)
      else '{}'::jsonb end
$$;

create or replace function public.circuito_market(p_id uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select circuito.market_json(m,true) || jsonb_build_object(
    'photos',m.photos,
    'can_view_openings',coalesce((circuito.active_role()='admin' and m.owner_id=auth.uid()) or (circuito.active_role()='vendor' and exists(select 1 from circuito.vendors v where v.owner_id=auth.uid())),false),
    'schedule',case when m.owner_id=auth.uid() and circuito.active_role()='admin' then (select to_jsonb(s) from circuito.schedules s where s.market_id=m.id) end,
    'dates',coalesce((select jsonb_agg(to_jsonb(d)||jsonb_build_object('lineup', coalesce((
      select jsonb_agg(circuito.vendor_json(v) order by r.average desc nulls last,v.created_at,v.id)
      from circuito.vendors v cross join lateral (select round(avg(stars),1) average from circuito.vendor_ratings where target=v.id) r where v.published and not d.canceled and exists (
        select 1 from circuito.openings o join circuito.participations p on p.opening_id=o.id
        where o.occurrence_id=d.id and p.vendor_id=v.id and p.status='confirmed'
      )
    ),'[]')) order by d.day)
      from circuito.occurrences d where d.market_id=m.id and d.day>=circuito.today(m.city_id)), '[]')
  ) from circuito.markets m where m.id=p_id and (m.published or (m.owner_id=auth.uid() and circuito.active_role()='admin'))
$$;

create or replace function public.circuito_vendor(p_id uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select circuito.vendor_json(v,true)||jsonb_build_object('photos',v.photos,
    'appearances',coalesce((select jsonb_agg(jsonb_build_object('market_id',m.id,'market',m.name,'day',d.day,'starts',d.starts,'ends',d.ends) order by d.day)
      from circuito.occurrences d join circuito.markets m on m.id=d.market_id
      where m.published and not d.canceled and not circuito.ended(d.day,d.ends,m.city_id) and exists (
        select 1 from circuito.openings o join circuito.participations p on p.opening_id=o.id
        where o.occurrence_id=d.id and p.vendor_id=v.id and p.status='confirmed'
      )),'[]')
  ) from circuito.vendors v where v.id=p_id and ((v.owner_id=auth.uid() and circuito.active_role()='vendor') or circuito.vendor_public(v.id))
$$;

create or replace function public.circuito_mine() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid := circuito.actor();
begin
  return jsonb_build_object(
    'markets',coalesce((select jsonb_agg(circuito.market_json(m,true) order by name,id) from circuito.markets m where owner_id=actor and circuito.active_role()='admin'),'[]'),
    'vendors',coalesce((select jsonb_agg(circuito.vendor_json(v,true) order by name,id) from circuito.vendors v where owner_id=actor and circuito.active_role()='vendor'),'[]')
  );
end $$;

create or replace function public.circuito_participation_send(p_openings uuid[],p_vendor uuid,p_invite boolean,p_note text)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=circuito.actor(); item record; v circuito.vendors; inserted_count integer:=0;
begin
  if p_invite is null or p_openings is null or cardinality(p_openings) not between 1 and 30 or cardinality(p_openings)<>(select count(distinct x) from unnest(p_openings) x) then
    raise exception 'invalid_selection';
  end if;
  perform circuito.require_role(case when p_invite then 'admin' else 'vendor' end);
  select * into v from circuito.vendors where id=p_vendor and published for update;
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
    if not p_invite and exists(select 1 from circuito.participations p join circuito.vendors existing on existing.id=p.vendor_id
      where p.opening_id=item.id and p.status='applied' and existing.owner_id=actor) then
      raise exception 'participation_exists';
    end if;
    if not p_invite and exists (
      select 1 from circuito.participations p join circuito.openings booked on booked.id=p.opening_id
      where p.vendor_id=v.id and p.status='confirmed' and circuito.opening_conflicts_with_date(item.id,booked.occurrence_id)
    ) then raise exception 'vendor_already_booked'; end if;
    insert into circuito.participations(opening_id,vendor_id,status,note)
    values(item.id,v.id,case when p_invite then 'invited' else 'applied' end,coalesce(p_note,''))
    on conflict(opening_id,vendor_id) do update set status=excluded.status,note=excluded.note,decision_note='',date_change=null,updated_at=now()
    where circuito.participations.status in ('canceled','withdrawn');
    if not found then raise exception 'participation_exists'; end if;
    inserted_count:=inserted_count+1;
  end loop;
  if inserted_count<>cardinality(p_openings) then raise exception 'opening_unavailable'; end if;
end $$;

create or replace function public.circuito_participation_decide(p_id uuid,p_action text,p_note text default '')
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=circuito.actor(); x record; target text; selected_role text:=circuito.active_role();
begin
  if p_action='confirm' then
    -- A store can only confirm one booking at a time, even across different markets.
    perform 1 from circuito.vendors store join circuito.participations p on p.vendor_id=store.id
    join circuito.openings o on o.id=p.opening_id join circuito.occurrences d on d.id=o.occurrence_id
    join circuito.markets m on m.id=d.market_id
    where p.id=p_id and ((selected_role='admin' and actor=m.owner_id) or (selected_role='vendor' and actor=store.owner_id)) for update of store;
  end if;
  select p.status,p.date_change,o.id as opening_id,o.closed,o.spots,d.canceled,d.day,d.ends,m.city_id,m.published,
    m.owner_id market_owner,v.owner_id vendor_owner,v.published vendor_visible into x
  from circuito.participations p join circuito.openings o on o.id=p.opening_id
  join circuito.occurrences d on d.id=o.occurrence_id join circuito.markets m on m.id=d.market_id
  join circuito.vendors v on v.id=p.vendor_id where p.id=p_id and ((selected_role='admin' and actor=m.owner_id) or (selected_role='vendor' and actor=v.owner_id))
  for update of d,o,p;
  if not found or x.canceled or circuito.ended(x.day,x.ends,x.city_id) then raise exception 'participation_unavailable'; end if;
  if p_action='confirm' and ((x.status='applied' and (selected_role='admin' and actor=x.market_owner)) or (x.status='invited' and (selected_role='vendor' and actor=x.vendor_owner))) then
    if (x.closed and x.date_change is null) or not x.published or not x.vendor_visible then raise exception 'opening_unavailable'; end if;
    if (x.date_change is null and circuito.opening_filled(x.opening_id,x.spots)) or (x.date_change is not null and (select count(*) from circuito.participations where opening_id=x.opening_id and status='confirmed')>=x.spots) then raise exception 'opening_full'; end if;
    target:='confirmed';
  elsif p_action='decline' and ((x.status='applied' and (selected_role='admin' and actor=x.market_owner)) or (x.status='invited' and (selected_role='vendor' and actor=x.vendor_owner))) then
    target:='declined';
  elsif p_action='withdraw' and ((x.status='applied' and (selected_role='vendor' and actor=x.vendor_owner)) or (x.status='invited' and (selected_role='admin' and actor=x.market_owner))
    or x.status='confirmed') then
    target:=case when x.status='confirmed' then 'canceled' else 'withdrawn' end;
  else raise exception 'participation_unavailable'; end if;
  update circuito.participations set status=target,decision_note=coalesce(p_note,''),updated_at=now() where id=p_id;
end $$;

create or replace function public.circuito_dashboard(p_offset integer default 0,p_market uuid default null,
p_entry_status text default null,p_opening uuid default null,p_opening_status text default 'open') returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=circuito.actor(); selected_role text:=circuito.active_role();
begin
  return jsonb_build_object(
    'can_manage_openings',selected_role='admin' and exists(select 1 from circuito.markets where owner_id=actor and (p_market is null or id=p_market)),
    'can_view_openings',(selected_role='vendor' and exists(select 1 from circuito.vendors where owner_id=actor)) or
      (selected_role='admin' and exists(select 1 from circuito.markets where owner_id=actor and (p_market is null or id=p_market))),
    'openings',coalesce((
      select jsonb_agg(to_jsonb(x) order by x.day,x.id) from (
        select o.*, array(select scoped.day from circuito.occurrences scoped where scoped.id=any(o.selected_dates) and not scoped.canceled order by scoped.day) as selected_days, d.market_id,d.day,d.starts,d.ends,d.canceled,listing.state,
          cardinality(eligible.vendor_ids)>0 as can_apply,eligible.vendor_ids as eligible_vendor_ids,
          exists(select 1 from circuito.participations p join circuito.vendors applied on applied.id=p.vendor_id
            where p.opening_id=o.id and p.status='applied' and applied.owner_id=actor) as application_pending,m.name market,m.city_id,
          (selected_role='admin' and m.owner_id=actor) as owned, (select count(*) from circuito.participations p where p.opening_id=o.id and p.status='confirmed') as confirmed
        from circuito.openings o join circuito.occurrences d on d.id=o.occurrence_id
        join circuito.markets m on m.id=d.market_id
        cross join lateral (select case when d.canceled or o.closed then 'closed'
          when circuito.opening_filled(o.id,o.spots) then 'filled' else 'open' end state) listing
        cross join lateral (select array(
          select v.id from circuito.vendors v where selected_role='vendor' and listing.state='open' and m.published
            and v.owner_id=actor and v.published and circuito.vendor_matches_category(v.categories,o.category)
            and (v.available_from is null or v.available_from<=d.day)
            and (v.available_until is null or v.available_until>=d.day)
            and not exists(select 1 from circuito.participations p join circuito.openings booked on booked.id=p.opening_id
              where p.vendor_id=v.id and p.status='confirmed' and circuito.opening_conflicts_with_date(o.id,booked.occurrence_id))
        ) as vendor_ids) eligible
        where not o.removed and o.series_opening_id is null and listing.state=p_opening_status
          and listing.state<>'filled'
          and (p_market is null or m.id=p_market) and not circuito.ended(d.day,d.ends,m.city_id)
          and ((selected_role='admin' and m.owner_id=actor) or (selected_role='vendor' and listing.state='open' and m.published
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
        where (p_market is null or m.id=p_market) and ((selected_role='admin' and m.owner_id=actor) or (selected_role='vendor' and v.owner_id=actor))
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
          (selected_role='admin' and m.owner_id=actor) as organizer,(selected_role='vendor' and v.owner_id=actor) as applicant,
          case when selected_role='admin' then v.phone else m.phone end contact_phone,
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
