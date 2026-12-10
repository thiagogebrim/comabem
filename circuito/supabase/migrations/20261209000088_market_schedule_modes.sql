alter table circuito.schedules
  add column frequency text not null default 'weekly',
  add column month_days integer[] not null default '{}',
  add constraint schedule_frequency_days check (
    (frequency='weekly' and cardinality(weekdays) between 1 and 7 and cardinality(month_days)=0)
    or (frequency='monthly' and cardinality(weekdays)=0 and cardinality(month_days) between 1 and 31)
  );

create function circuito.market_schedule_matches(p_frequency text,p_weekdays integer[],p_month_days integer[],p_day date)
returns boolean language sql immutable set search_path='' as $$
  select case p_frequency
    when 'weekly' then extract(dow from p_day)::integer=any(p_weekdays)
    when 'monthly' then extract(day from p_day)::integer=any(p_month_days)
    else false
  end
$$;

create or replace function circuito.extend_market_schedule(p_market uuid,p_now timestamptz,p_confirm_roster boolean) returns void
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
    where circuito.market_schedule_matches(s.frequency,s.weekdays,s.month_days,first_day+i) order by i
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

create or replace function circuito.track_schedule_cadence() returns trigger
language plpgsql set search_path='' as $$
begin
  if tg_op='INSERT' then
    if exists (
      select 1 from circuito.recurring_roster r join circuito.openings root on root.id=r.series_id
      join circuito.occurrences d on d.id=root.occurrence_id
      where d.market_id=new.market_id and r.stopped_at is null
    ) then new.cadence_changed_at:=now(); end if;
  elsif (old.frequency,array(select distinct d from unnest(old.weekdays) d order by d),old.month_days,old.starts,old.ends)
    is distinct from (new.frequency,array(select distinct d from unnest(new.weekdays) d order by d),new.month_days,new.starts,new.ends) then
    new.cadence_changed_at:=now();
  end if;
  return new;
end $$;

drop trigger track_schedule_cadence on circuito.schedules;
create trigger track_schedule_cadence before insert or update of frequency,weekdays,month_days,starts,ends on circuito.schedules
for each row execute function circuito.track_schedule_cadence();

-- A null schedule removes only untouched future dates. Keep manual edits, cancellations and all references.
create function circuito.prune_market_schedule_dates(p_market uuid,p_city integer,p_keep circuito.schedules)
returns void language sql set search_path='' as $$
  delete from circuito.occurrences d
  where d.market_id=p_market and d.generated and not d.canceled and d.day>=circuito.today(p_city)
    and not circuito.ended(d.day,d.starts,p_city)
    and (p_keep.first_day is null or d.day<p_keep.first_day or d.day>p_keep.last_day
      or not circuito.market_schedule_matches(p_keep.frequency,p_keep.weekdays,p_keep.month_days,d.day)
      or (d.starts,d.ends) is distinct from (p_keep.starts,p_keep.ends))
    and not exists(select 1 from circuito.openings o where o.occurrence_id=d.id or d.id=any(o.selected_dates))
    and not exists(select 1 from circuito.notifications n where n.occurrence_id=d.id)
$$;

create function circuito.save_market_recurrence(p_market uuid,p_frequency text,p_weekdays integer[],p_month_days integer[],
  p_first date,p_last date,p_start time,p_end time)
returns void language plpgsql set search_path='' as $$
declare m circuito.markets; previous circuito.schedules; saved circuito.schedules;
  local_day date; cadence_changed boolean; reset_window boolean;
begin
  select * into m from circuito.markets where id=p_market and owner_id=circuito.require_role('admin') for update;
  if not found then raise exception 'profile_unavailable'; end if;
  select * into previous from circuito.schedules where market_id=p_market;
  local_day:=circuito.today(m.city_id);
  if p_frequency is null or p_frequency not in ('weekly','monthly')
    or p_weekdays is null or p_month_days is null
    or (p_frequency='weekly' and (cardinality(p_weekdays) not between 1 and 7 or cardinality(p_month_days)<>0))
    or (p_frequency='monthly' and (cardinality(p_month_days) not between 1 and 31 or cardinality(p_weekdays)<>0))
    or exists(select 1 from unnest(p_weekdays) d where d is null or d not between 0 and 6)
    or exists(select 1 from unnest(p_month_days) d where d is null or d not between 1 and 31)
    or p_first is null or (p_first<local_day and p_first is distinct from previous.first_day)
    or p_start is null or p_end is null or p_start>=p_end
    or (p_last is not null and (p_last<local_day or p_last not between p_first and p_first+365)) then
    raise exception 'invalid_schedule';
  end if;
  if p_last is not null and not exists (
    select 1 from generate_series(0,p_last-p_first) i
    where circuito.market_schedule_matches(p_frequency,p_weekdays,p_month_days,p_first+i)
  ) then raise exception 'invalid_schedule'; end if;

  p_weekdays:=array(select distinct d from unnest(p_weekdays) d order by d);
  p_month_days:=array(select distinct d from unnest(p_month_days) d order by d);
  cadence_changed:=previous.market_id is not null
    and (previous.frequency,array(select distinct d from unnest(previous.weekdays) d order by d),
      previous.month_days,previous.starts,previous.ends) is distinct from (p_frequency,p_weekdays,p_month_days,p_start,p_end);
  reset_window:=cadence_changed or (previous.first_day,previous.last_day) is distinct from (p_first,p_last);
  insert into circuito.schedules(market_id,frequency,weekdays,month_days,first_day,last_day,starts,ends)
  values(p_market,p_frequency,p_weekdays,p_month_days,p_first,p_last,p_start,p_end)
  on conflict(market_id) do update set frequency=excluded.frequency,weekdays=excluded.weekdays,month_days=excluded.month_days,
    first_day=excluded.first_day,last_day=excluded.last_day,starts=excluded.starts,ends=excluded.ends,
    generated_through=case when reset_window then null else circuito.schedules.generated_through end
  returning * into saved;
  if reset_window then perform circuito.prune_market_schedule_dates(p_market,m.city_id,saved); end if;
  perform circuito.extend_market_schedule(p_market,now(),not cadence_changed);
end $$;

-- Keep the weekly RPC used by existing builds.
create or replace function public.circuito_save_schedule(p_market uuid,p_days integer[],p_first date,p_last date,p_start time,p_end time)
returns void language sql security definer set search_path='' as $$
  select circuito.save_market_recurrence(p_market,'weekly',p_days,'{}',p_first,p_last,p_start,p_end)
$$;

create function public.circuito_set_market_schedule(p_market uuid,p_dates jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare m circuito.markets; mode text:=p_dates->>'mode'; event_day date; existing_date uuid;
  starts time:=(p_dates->>'starts')::time; ends time:=(p_dates->>'ends')::time;
begin
  if mode is null or mode not in ('weekly','monthly','once') then raise exception 'invalid_schedule'; end if;
  if mode in ('weekly','monthly') then
    if (mode='weekly' and jsonb_typeof(p_dates->'weekdays') is distinct from 'array')
      or (mode='monthly' and jsonb_typeof(p_dates->'month_days') is distinct from 'array') then
      raise exception 'invalid_schedule';
    end if;
    perform circuito.save_market_recurrence(p_market,mode,
      case when mode='weekly' then array(select value::integer from jsonb_array_elements_text(p_dates->'weekdays')) else '{}' end,
      case when mode='monthly' then array(select value::integer from jsonb_array_elements_text(p_dates->'month_days')) else '{}' end,
      (p_dates->>'first_day')::date,(p_dates->>'last_day')::date,starts,ends);
    return;
  end if;

  select * into m from circuito.markets where id=p_market and owner_id=circuito.require_role('admin') for update;
  if not found then raise exception 'profile_unavailable'; end if;
  event_day:=(p_dates->>'day')::date;
  select id into existing_date from circuito.occurrences where market_id=m.id and day=event_day;
  perform public.circuito_save_date(m.id,existing_date,event_day,starts,ends,false);
  delete from circuito.schedules where market_id=m.id;
  perform circuito.prune_market_schedule_dates(m.id,m.city_id,null::circuito.schedules);
end $$;

create or replace function public.circuito_register_market(p_data jsonb,p_dates jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare market uuid; mode text:=p_dates->>'mode'; day_value text;
begin
  perform circuito.require_role('admin');
  if mode is null or mode not in ('weekly','monthly','once','custom') then raise exception 'invalid_schedule'; end if;
  market:=public.circuito_save_profile('market',null,p_data);
  if mode='custom' then
    -- Older clients can still register several specific dates.
    if jsonb_typeof(p_dates->'days') is distinct from 'array' or jsonb_array_length(p_dates->'days') not between 1 and 60 then
      raise exception 'invalid_schedule';
    end if;
    for day_value in select value from jsonb_array_elements_text(p_dates->'days') loop
      perform public.circuito_save_date(market,null,day_value::date,(p_dates->>'starts')::time,(p_dates->>'ends')::time,false);
    end loop;
    if not exists(select 1 from circuito.occurrences where market_id=market) then raise exception 'invalid_schedule'; end if;
  else
    perform public.circuito_set_market_schedule(market,p_dates);
  end if;
  return market;
end $$;

revoke all on function circuito.market_schedule_matches(text,integer[],integer[],date),
  circuito.prune_market_schedule_dates(uuid,integer,circuito.schedules),
  circuito.save_market_recurrence(uuid,text,integer[],integer[],date,date,time,time),
  public.circuito_set_market_schedule(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.circuito_set_market_schedule(uuid,jsonb) to authenticated;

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
        and circuito.market_schedule_matches(s.frequency,s.weekdays,s.month_days,d.day)
    ) then
      insert into circuito.schedule_skipped_days(market_id,day) values(m.id,d.day) on conflict do nothing;
    end if;
    update circuito.occurrences set day=p_day,starts=p_start,ends=p_end,generated=false where id=p_id returning id into result;
  end if;
  return result;
end $$;
