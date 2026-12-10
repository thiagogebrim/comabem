alter table circuito.schedules add column generated_through date;

create table circuito.schedule_skipped_days (
  market_id uuid references circuito.markets on delete cascade,
  day date,
  primary key (market_id,day)
);

create table circuito.recurring_roster (
  series_id uuid references circuito.openings on delete cascade,
  vendor_id uuid references circuito.vendors on delete cascade,
  confirmed_at timestamptz not null,
  stopped_at timestamptz,
  primary key (series_id,vendor_id)
);

revoke all on circuito.schedule_skipped_days,circuito.recurring_roster from public,anon,authenticated;

create function circuito.market_schedule_horizon(p_city integer,p_now timestamptz default now()) returns date
language sql stable set search_path='' as $$
  select (((p_now at time zone circuito.zone(p_city))::date)+interval '3 months')::date
$$;

-- Existing dates and their IDs stay in place. Start adding dates at the end of the prepared window.
update circuito.schedules s set generated_through=least(circuito.market_schedule_horizon(m.city_id),(
  select max(d.day) from circuito.occurrences d where d.market_id=m.id and d.generated and d.day>=s.first_day
)) from circuito.markets m where m.id=s.market_id
  and exists(select 1 from circuito.occurrences d where d.market_id=m.id and d.generated and d.day>=s.first_day);

-- Seed legacy series commitments conservatively, including audited full-roster removals.
with confirmed as (
  select root.id series_id,p.vendor_id,d.market_id,max(p.updated_at) confirmed_at,max(d.day) last_confirmed
  from circuito.participations p join circuito.openings slot on slot.id=p.opening_id
  join circuito.openings root on root.id=coalesce(slot.series_opening_id,slot.id)
  join circuito.occurrences d on d.id=slot.occurrence_id
  where root.recurring and not p.date_selected and p.status='confirmed' and not d.canceled
  group by root.id,p.vendor_id,d.market_id
)
insert into circuito.recurring_roster(series_id,vendor_id,confirmed_at,stopped_at)
select c.series_id,c.vendor_id,c.confirmed_at,
  case when exists (
    select 1 from circuito.notifications n where n.kind='organizer_booking_canceled' and n.all_bookings
      and n.market_id=c.market_id and n.vendor_id=c.vendor_id and n.created_at>c.confirmed_at
  ) or exists (
    select 1 from circuito.participations p join circuito.openings o on o.id=p.opening_id
    join circuito.occurrences d on d.id=o.occurrence_id join circuito.markets m on m.id=d.market_id
    where coalesce(o.series_opening_id,o.id)=c.series_id and p.vendor_id=c.vendor_id and not p.date_selected
      and not d.canceled and p.status in ('canceled','withdrawn') and p.updated_at>=c.confirmed_at
      and (p.decision_note='Todas as participações canceladas.'
        or (d.day>c.last_confirmed and c.last_confirmed<circuito.today(m.city_id)))
  ) then now() end
from confirmed c;

create function circuito.track_recurring_roster() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.status='confirmed' and (tg_op='INSERT' or old.status<>'confirmed') and not new.date_selected and new.date_change is null
    and exists(select 1 from circuito.openings o where o.id=new.opening_id and o.recurring and o.series_opening_id is null) then
    insert into circuito.recurring_roster(series_id,vendor_id,confirmed_at)
    values(new.opening_id,new.vendor_id,now())
    on conflict(series_id,vendor_id) do update set confirmed_at=excluded.confirmed_at,stopped_at=null;
  end if;
  return new;
end $$;

create trigger track_recurring_roster after insert or update of status on circuito.participations
for each row execute function circuito.track_recurring_roster();

create function circuito.lock_booking_vendor() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.status='confirmed' and (tg_op='INSERT' or old.status is distinct from new.status) then
    perform pg_advisory_xact_lock(hashtextextended('booking/' || new.vendor_id::text,0));
  end if;
  return new;
end $$;

create trigger lock_booking_vendor before insert or update of status on circuito.participations
for each row execute function circuito.lock_booking_vendor();

create function circuito.confirm_rolling_roster(target circuito.occurrences) returns void
language plpgsql set search_path='' as $$
declare member record; slot uuid;
begin
  for member in
    select root.id series_id,root.category,root.spots,root.fee_cents,root.fee_frequency,root.note,r.vendor_id
    from circuito.recurring_roster r
    join circuito.openings root on root.id=r.series_id
    join circuito.occurrences anchor on anchor.id=root.occurrence_id
    join circuito.markets m on m.id=anchor.market_id
    join circuito.vendors v on v.id=r.vendor_id
    where anchor.market_id=target.market_id and anchor.day<target.day and not target.canceled
      and root.recurring and not root.closed and not root.removed and r.stopped_at is null
      and m.published and v.published and target.day between coalesce(v.available_from,target.day) and coalesce(v.available_until,target.day)
      and circuito.vendor_matches_opening_category(v.categories,root.category)
      and not exists(select 1 from circuito.suspended_accounts a where a.user_id in (m.owner_id,v.owner_id))
      and not exists(select 1 from circuito.profile_blocks b where (b.viewer,b.profile_owner) in ((m.owner_id,v.owner_id),(v.owner_id,m.owner_id)))
    order by root.id,r.confirmed_at,r.vendor_id
  loop
    perform pg_advisory_xact_lock(hashtextextended('booking/' || member.vendor_id::text,0));
    if circuito.vendor_conflicts_with_occurrence(member.vendor_id,target.id)
      or circuito.series_date_filled(member.series_id,target.id,member.spots) then continue; end if;
    slot:=null;
    insert into circuito.openings(occurrence_id,category,spots,fee_cents,fee_frequency,note,closed,series_opening_id)
    values(target.id,member.category,1,member.fee_cents,member.fee_frequency,member.note,true,member.series_id)
    on conflict(series_opening_id,occurrence_id) do nothing returning id into slot;
    if slot is null then
      select id into slot from circuito.openings where occurrence_id=target.id and series_opening_id=member.series_id;
    end if;
    insert into circuito.participations(opening_id,vendor_id,status)
    values(slot,member.vendor_id,'confirmed') on conflict(opening_id,vendor_id) do nothing;
  end loop;
end $$;

create function circuito.extend_market_schedule(p_market uuid,p_now timestamptz,p_confirm_roster boolean) returns void
language plpgsql set search_path='' as $$
declare m circuito.markets; s circuito.schedules; local_day date; first_day date; through_day date;
  date_cursor date; occurrence circuito.occurrences;
begin
  select * into m from circuito.markets where id=p_market for update;
  select * into s from circuito.schedules where market_id=p_market;
  if not found then return; end if;
  local_day:=(p_now at time zone circuito.zone(m.city_id))::date;
  first_day:=greatest(local_day,s.first_day,s.generated_through+1);
  through_day:=least(circuito.market_schedule_horizon(m.city_id,p_now),s.last_day);
  if through_day<first_day then return; end if;
  for date_cursor in
    select first_day+i from generate_series(0,through_day-first_day) i
    where extract(dow from first_day+i)::integer=any(s.weekdays) order by i
  loop
    if ((date_cursor+s.ends) at time zone circuito.zone(m.city_id))<=p_now
      or exists(select 1 from circuito.schedule_skipped_days where market_id=p_market and day=date_cursor) then continue; end if;
    insert into circuito.occurrences(market_id,day,starts,ends,generated)
    values(p_market,date_cursor,s.starts,s.ends,true)
    on conflict(market_id,day) do nothing returning * into occurrence;
    if found then
      if p_confirm_roster then perform circuito.confirm_rolling_roster(occurrence);
      else perform circuito.invite_recurring_vendors(occurrence);
      end if;
    end if;
  end loop;
  update circuito.schedules set generated_through=through_day where market_id=p_market;
end $$;

create function circuito.extend_market_schedules() returns void
language plpgsql security definer set search_path='' as $$
declare schedule_market uuid;
begin
  for schedule_market in
    select s.market_id from circuito.schedules s join circuito.markets m on m.id=s.market_id
    where coalesce(s.generated_through,s.first_day-1)<least(circuito.market_schedule_horizon(m.city_id),s.last_day)
      and s.first_day<=circuito.market_schedule_horizon(m.city_id)
    order by s.market_id
  loop
    perform circuito.extend_market_schedule(schedule_market,now(),true);
  end loop;
end $$;

create or replace function public.circuito_save_schedule(p_market uuid,p_days integer[],p_first date,p_last date,p_start time,p_end time)
returns void language plpgsql security definer set search_path='' as $$
declare m circuito.markets; previous circuito.schedules; local_day date; times_changed boolean; reset_window boolean;
begin
  select * into m from circuito.markets where id=p_market and owner_id=circuito.require_role('admin') for update;
  if not found then raise exception 'profile_unavailable'; end if;
  select * into previous from circuito.schedules where market_id=p_market;
  local_day:=circuito.today(m.city_id);
  if p_days is null or cardinality(p_days) not between 1 and 7 or exists(select 1 from unnest(p_days) d where d is null or d not between 0 and 6)
    or p_first is null or (p_last is not null and (p_last<local_day or p_last not between p_first and p_first+365
      or not exists(select 1 from generate_series(0,least(6,p_last-p_first)) i where extract(dow from p_first+i)::integer=any(p_days))))
    or (p_first<local_day and p_first is distinct from previous.first_day)
    or p_start is null or p_end is null or p_start>=p_end then raise exception 'invalid_schedule'; end if;
  p_days:=array(select distinct d from unnest(p_days) d order by d);
  times_changed:=previous.market_id is not null
    and (array(select distinct d from unnest(previous.weekdays) d order by d),previous.starts,previous.ends)
      is distinct from (p_days,p_start,p_end);
  reset_window:=times_changed or (previous.first_day,previous.last_day) is distinct from (p_first,p_last);
  insert into circuito.schedules(market_id,weekdays,first_day,last_day,starts,ends) values(p_market,p_days,p_first,p_last,p_start,p_end)
  on conflict(market_id) do update set weekdays=excluded.weekdays,first_day=excluded.first_day,last_day=excluded.last_day,
    starts=excluded.starts,ends=excluded.ends,generated_through=case when reset_window then null else circuito.schedules.generated_through end;
  if reset_window then
    delete from circuito.occurrences d where d.market_id=p_market and d.generated and not d.canceled and d.day>=local_day
      and not circuito.ended(d.day,d.starts,m.city_id)
      and (d.day<p_first or d.day>p_last or not (extract(dow from d.day)::integer=any(p_days)) or
        (d.starts,d.ends) is distinct from (p_start,p_end))
      and not exists(select 1 from circuito.openings o where o.occurrence_id=d.id or d.id=any(o.selected_dates))
      and not exists(select 1 from circuito.notifications n where n.occurrence_id=d.id);
  end if;
  perform circuito.extend_market_schedule(p_market,now(),not times_changed);
end $$;

revoke all on function circuito.market_schedule_horizon(integer,timestamptz),circuito.track_recurring_roster(),
  circuito.lock_booking_vendor(),circuito.confirm_rolling_roster(circuito.occurrences),
  circuito.extend_market_schedule(uuid,timestamptz,boolean),circuito.extend_market_schedules() from public,anon,authenticated;

create or replace function circuito.invite_recurring_vendors(target circuito.occurrences) returns void
language plpgsql set search_path='' as $$
declare series record;
begin
  for series in
    select root.id, root.category, root.fee_cents, member.vendor_id
    from circuito.openings root join circuito.occurrences anchor on anchor.id=root.occurrence_id
    join circuito.markets m on m.id=anchor.market_id
    cross join lateral (
      select distinct p.vendor_id
      from circuito.openings slot join circuito.participations p on p.opening_id=slot.id
      join circuito.occurrences d on d.id=slot.occurrence_id join circuito.vendors v on v.id=p.vendor_id
      where (slot.id=root.id or slot.series_opening_id=root.id)
        and not p.date_selected and p.status='confirmed' and not d.canceled and v.published
        and not exists(select 1 from circuito.recurring_roster r
          where r.series_id=root.id and r.vendor_id=p.vendor_id and r.stopped_at is not null)
        and (not circuito.ended(d.day,d.ends,m.city_id) or not exists (
          select 1 from circuito.openings later_slot join circuito.participations later on later.opening_id=later_slot.id
          join circuito.occurrences later_date on later_date.id=later_slot.occurrence_id
          where (later_slot.id=root.id or later_slot.series_opening_id=root.id) and later.vendor_id=p.vendor_id
            and later.status='canceled' and later_date.day>d.day
        ))
    ) member
    where anchor.market_id=target.market_id and anchor.day<target.day and root.recurring
      and not root.closed and not root.removed and m.published
      and not exists(select 1 from circuito.openings slot
        where slot.series_opening_id=root.id and slot.occurrence_id=target.id)
  loop
    insert into circuito.openings(occurrence_id,category,spots,fee_cents,closed,series_opening_id)
    values(target.id,series.category,1,series.fee_cents,true,series.id)
    on conflict(series_opening_id,occurrence_id) do nothing;

    insert into circuito.participations(opening_id,vendor_id,status,note,date_change)
    select id,series.vendor_id,'invited','A feira adicionou uma data. Aceite o convite para incluÃ­-la no seu calendÃ¡rio.','added'
    from circuito.openings where occurrence_id=target.id and series_opening_id=series.id
    on conflict(opening_id,vendor_id) do nothing;
  end loop;
end $$;

create or replace function circuito.invite_vendors_for_market_date() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.canceled then return new; end if;
  if tg_op='UPDATE' then
    if (old.day,old.starts,old.ends) is distinct from (new.day,new.starts,new.ends) then
      update circuito.participations p set status='invited', date_change='updated', updated_at=now(),
        note='A feira alterou o horário ou a data. Confira a nova programação.'
      from circuito.openings o where p.opening_id=o.id and o.occurrence_id=new.id
        and p.status in ('confirmed','invited') and (p.status='confirmed' or p.date_change is not null);
    end if;
    return new;
  end if;

  if not new.generated then perform circuito.invite_recurring_vendors(new); end if;
  return new;
end $$;

create or replace function public.circuito_register_market(p_data jsonb,p_dates jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare market uuid; day_value text;
begin
 perform circuito.require_role('admin');
 if p_dates is null or p_dates->>'mode' is null or p_dates->>'mode' not in ('weekly','custom') then raise exception 'invalid_schedule'; end if;
 market:=public.circuito_save_profile('market',null,p_data);
 if p_dates->>'mode'='weekly' then
  perform public.circuito_save_schedule(market,
   array(select value::integer from jsonb_array_elements_text(p_dates->'weekdays')),
   (p_dates->>'first_day')::date,(p_dates->>'last_day')::date,(p_dates->>'starts')::time,(p_dates->>'ends')::time);
 else
  if jsonb_typeof(p_dates->'days') is distinct from 'array' or jsonb_array_length(p_dates->'days') not between 1 and 60 then raise exception 'invalid_schedule'; end if;
  for day_value in select value from jsonb_array_elements_text(p_dates->'days') loop
   perform public.circuito_save_date(market,null,day_value::date,(p_dates->>'starts')::time,(p_dates->>'ends')::time,false);
  end loop;
 end if;
 if p_dates->>'mode'='custom' and not exists(select 1 from circuito.occurrences where market_id=market) then raise exception 'invalid_schedule'; end if;
 return market;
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
    if p_day<>d.day and exists (
      select 1 from circuito.schedules s where s.market_id=m.id
        and d.day>=s.first_day and (s.last_day is null or d.day<=s.last_day)
        and extract(dow from d.day)::integer=any(s.weekdays)
    ) then
      insert into circuito.schedule_skipped_days(market_id,day) values(m.id,d.day) on conflict do nothing;
    end if;
    update circuito.occurrences set day=p_day,starts=p_start,ends=p_end,generated=false where id=p_id returning id into result;
  end if;
  return result;
end $$;

create or replace function public.circuito_remove_market_vendor(p_date uuid,p_vendor uuid,p_all boolean)
returns void language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=circuito.require_role('admin');
  market circuito.markets;
  affected_days date[];
begin
  select m.* into market from circuito.markets m join circuito.occurrences d on d.market_id=m.id
  where d.id=p_date and m.owner_id=actor for update of m;
  if not found or p_all is null then raise exception 'participation_unavailable'; end if;

  perform 1 from circuito.occurrences d where d.market_id=market.id and (p_all or d.id=p_date)
    and not circuito.ended(d.day,d.ends,market.city_id) order by d.day,d.id for update;

  with canceled as (
    update circuito.participations p set status='canceled',updated_at=now()
    from circuito.openings o join circuito.occurrences d on d.id=o.occurrence_id
    where p.opening_id=o.id and p.vendor_id=p_vendor and p.status='confirmed' and d.market_id=market.id
      and (p_all or d.id=p_date) and not circuito.ended(d.day,d.ends,market.city_id)
    returning d.day
  )
  select array_agg(distinct day order by day) into affected_days from canceled;
  if affected_days is null then raise exception 'participation_unavailable'; end if;

  if p_all then
    update circuito.recurring_roster r set stopped_at=now()
    from circuito.openings root join circuito.occurrences anchor on anchor.id=root.occurrence_id
    where r.series_id=root.id and anchor.market_id=market.id and r.vendor_id=p_vendor and r.stopped_at is null;
  end if;

  insert into circuito.notifications(recipient_id,sender_id,kind,market_id,market_name,vendor_id,vendor_name,
    event_days,all_bookings,event_transaction)
  select v.owner_id,actor,'organizer_booking_canceled',market.id,market.name,v.id,v.name,
    affected_days,p_all,pg_current_xact_id()::text
  from circuito.vendors v where v.id=p_vendor and v.owner_id<>actor;
end $$;

create or replace function public.circuito_cancel_series(p_series uuid,p_vendor uuid) returns void
language plpgsql security definer set search_path='' as $$
declare item record; actor uuid:=circuito.actor();
begin
 perform 1 from circuito.openings o join circuito.occurrences d on d.id=o.occurrence_id
 join circuito.markets m on m.id=d.market_id join circuito.vendors v on v.id=p_vendor
 where o.id=p_series and ((circuito.active_role()='admin' and m.owner_id=actor)
  or (circuito.active_role()='vendor' and v.owner_id=actor))
 for update of m;
 if not found then return; end if;
 update circuito.recurring_roster set stopped_at=now()
 where series_id=p_series and vendor_id=p_vendor and stopped_at is null;
 for item in select p.id from circuito.participations p join circuito.openings o on o.id=p.opening_id
 join circuito.occurrences d on d.id=o.occurrence_id join circuito.markets m on m.id=d.market_id
 join circuito.vendors v on v.id=p.vendor_id
 where coalesce(o.series_opening_id,o.id)=p_series and p.vendor_id=p_vendor and p.status='confirmed'
 and not d.canceled and not circuito.ended(d.day,d.ends,m.city_id)
 and ((circuito.active_role()='admin' and m.owner_id=actor) or (circuito.active_role()='vendor' and v.owner_id=actor))
 order by d.day loop
 perform public.circuito_participation_decide(item.id,'withdraw','Todas as participações canceladas.');
 end loop;
end $$;

create or replace function public.circuito_market_page(p_id uuid,p_header_only boolean default false)
returns jsonb language sql stable security definer set search_path='' as $$
  select circuito.market_card(m,auth.uid(),m.owner_id=auth.uid() and circuito.active_role()='admin') ||
    jsonb_build_object('hero_photos',case when cardinality(m.hero_photos)>0
      then m.hero_photos[1:case when p_header_only then 1 else 3 end]
      when p_header_only then '{}'::text[]
      else array_remove(array[coalesce(m.avatar,m.photos[1])] || m.photos[1:3],null) end) ||
    case when p_header_only then '{}'::jsonb else jsonb_build_object(
      'photos_deferred',true,'lineups_deferred',true,
      'dates_through',circuito.market_schedule_horizon(m.city_id),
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

create or replace function public.circuito_market_management(p_id uuid,p_edit boolean default false)
returns jsonb language sql stable security definer set search_path='' as $$
  select case when p_edit then circuito.market_json(m,true)
    else jsonb_build_object(
      'id',m.id,'name',m.name,'description',m.description,'category',m.category,'categories',m.categories,
      'owned',true,'published',m.published,'review_ticket',m.review_ticket,'review_rejected',m.review_rejected,
      'address',m.address,'lat',m.lat,'lng',m.lng,'cover',null,
      'city',circuito.city_with_df_region(m.city_id,m.df_region_id),
      'rating',(select jsonb_build_object('average',round(avg(stars),1),'count',count(*),'mine',null)
        from circuito.market_ratings where target=m.id),
      'dates_through',circuito.market_schedule_horizon(m.city_id),
      'schedule',(select to_jsonb(s) from circuito.schedules s where s.market_id=m.id),
      'dates',coalesce((select jsonb_agg(to_jsonb(d)||jsonb_build_object(
        'ended',circuito.ended(d.day,d.ends,m.city_id),'lineup','[]'::jsonb) order by d.day)
        from circuito.occurrences d where d.market_id=m.id and d.day>=circuito.today(m.city_id)),'[]')
    ) end
  from circuito.markets m where m.id=p_id and m.owner_id=circuito.require_role('admin')
    and circuito.can_view_owner(m.owner_id)
$$;

create or replace function public.circuito_organizer_events(p_offset integer default 0,p_limit integer default 10)
returns jsonb language sql stable security definer set search_path='' as $$
  with viewer as materialized (select circuito.require_role('admin') id),
  page_size as (select greatest(1,least(coalesce(p_limit,10),30)) size),
  upcoming as materialized (
    select d.*
    from viewer a join circuito.markets m on m.owner_id=a.id
    join circuito.occurrences d on d.market_id=m.id
    where not d.canceled and d.day between circuito.today(m.city_id) and circuito.market_schedule_horizon(m.city_id) and not circuito.ended(d.day,d.ends,m.city_id)
    order by d.day,d.starts,d.id
    offset greatest(coalesce(p_offset,0),0) limit (select size+1 from page_size)
  ), page as materialized (
    select * from upcoming order by day,starts,id limit (select size from page_size)
  )
  select jsonb_build_object(
    'dates',coalesce((select jsonb_agg(to_jsonb(d)||jsonb_build_object('lineup','[]'::jsonb,'ended',false)
      order by d.day,d.starts,d.id) from page d),'[]'),
    'markets',coalesce((select jsonb_object_agg(m.id,circuito.market_card(m,auth.uid(),true))
      from circuito.markets m where m.id in (select market_id from page)),'{}'),
    'more',(select count(*) from upcoming)>(select size from page_size)
  )
$$;

-- Keep in-memory SQL tests usable on databases without the scheduler extension.
do $$
begin
  if exists(select 1 from pg_available_extensions where name='pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('comabem-rolling-market-schedules','15 * * * *','select circuito.extend_market_schedules()');
  end if;
end $$;
