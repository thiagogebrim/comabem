-- Retain the organizer's selected mode and event date when they reopen schedule setup.
alter table circuito.schedules drop constraint schedule_frequency_days,
  add constraint schedule_frequency_days check (
    (frequency='weekly' and cardinality(weekdays) between 1 and 7 and cardinality(month_days)=0)
    or (frequency='monthly' and cardinality(weekdays)=0 and cardinality(month_days) between 1 and 31)
    or (frequency='once' and cardinality(weekdays)=0 and cardinality(month_days)=0 and last_day is not null and last_day=first_day)
  );

create function circuito.track_one_time_event() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.canceled then
    delete from circuito.schedules where market_id=old.market_id and frequency='once' and first_day=old.day;
  elsif (new.day,new.starts,new.ends) is distinct from (old.day,old.starts,old.ends) then
    update circuito.schedules set first_day=new.day,last_day=new.day,starts=new.starts,ends=new.ends,generated_through=new.day
    where market_id=old.market_id and frequency='once' and first_day=old.day;
  end if;
  return new;
end $$;

create trigger track_one_time_event after update of day,starts,ends,canceled on circuito.occurrences
for each row execute function circuito.track_one_time_event();
revoke all on function circuito.track_one_time_event() from public,anon,authenticated;

create or replace function public.circuito_set_market_schedule(p_market uuid,p_dates jsonb)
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
  select d.id into existing_date from circuito.schedules s
  join circuito.occurrences d on d.market_id=s.market_id and d.day=s.first_day
  where s.market_id=m.id and s.frequency='once' and not d.canceled
    and not circuito.ended(d.day,d.ends,m.city_id);
  if existing_date is null then
    select id into existing_date from circuito.occurrences where market_id=m.id and day=event_day;
  end if;
  perform public.circuito_save_date(m.id,existing_date,event_day,starts,ends,false);
  insert into circuito.schedules(market_id,frequency,weekdays,month_days,first_day,last_day,starts,ends,generated_through)
  values(m.id,'once','{}','{}',event_day,event_day,starts,ends,event_day)
  on conflict(market_id) do update set frequency=excluded.frequency,weekdays=excluded.weekdays,month_days=excluded.month_days,
    first_day=excluded.first_day,last_day=excluded.last_day,starts=excluded.starts,ends=excluded.ends,
    generated_through=excluded.generated_through;
  perform circuito.prune_market_schedule_dates(m.id,m.city_id,null::circuito.schedules);
end $$;
