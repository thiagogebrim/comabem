-- Custom schedules are a fixed set of selected occurrences. The rolling worker has no dates to add.
alter table circuito.occurrences add column custom_selected boolean not null default false;

alter table circuito.schedules drop constraint schedule_frequency_days,
  add constraint schedule_frequency_days check (
    (frequency='weekly' and cardinality(weekdays) between 1 and 7 and cardinality(month_days)=0)
    or (frequency='monthly' and cardinality(weekdays)=0 and cardinality(month_days) between 1 and 31)
    or (frequency='once' and cardinality(weekdays)=0 and cardinality(month_days)=0 and last_day is not null and last_day=first_day)
    or (frequency='custom' and cardinality(weekdays)=0 and cardinality(month_days)=0 and last_day is not null
      and generated_through is not distinct from last_day)
  ),
  drop constraint schedules_check,
  add constraint schedules_date_range check (
    starts < ends and (last_day is null or (last_day>=first_day and (frequency='custom' or last_day<=first_day+365)))
  );

create or replace function circuito.prune_market_schedule_dates(p_market uuid,p_city integer,p_keep circuito.schedules)
returns void language sql set search_path='' as $$
  delete from circuito.occurrences d
  where d.market_id=p_market and d.generated and not d.canceled and d.day>=circuito.today(p_city)
    and not circuito.ended(d.day,d.starts,p_city)
    and (case when p_keep.frequency='custom' then not d.custom_selected
      else p_keep.first_day is null or d.day<p_keep.first_day or d.day>p_keep.last_day
        or not circuito.market_schedule_matches(p_keep.frequency,p_keep.weekdays,p_keep.month_days,d.day)
        or (d.starts,d.ends) is distinct from (p_keep.starts,p_keep.ends)
      end)
    and not exists(select 1 from circuito.openings o where o.occurrence_id=d.id or d.id=any(o.selected_dates))
    and not exists(select 1 from circuito.notifications n where n.occurrence_id=d.id);

  update circuito.occurrences set custom_selected=false
  where market_id=p_market and custom_selected and p_keep.frequency is distinct from 'custom';
$$;

create function public.circuito_save_custom_schedule(p_market uuid,p_days date[],p_start time,p_end time)
returns void language plpgsql security definer set search_path='' as $$
declare m circuito.markets; saved circuito.schedules; first_date date; last_date date;
begin
  select * into m from circuito.markets where id=p_market and owner_id=circuito.require_role('admin') for update;
  if not found then raise exception 'profile_unavailable'; end if;
  if p_days is null or cardinality(p_days) not between 1 and 60
    or p_start is null or p_end is null or p_start>=p_end
    or exists(select 1 from unnest(p_days) day
      where day is null or not isfinite(day) or circuito.ended(day,p_end,m.city_id))
    or exists(select 1 from circuito.occurrences d where d.market_id=m.id and d.day=any(p_days)
      and (d.canceled or circuito.ended(d.day,d.ends,m.city_id))) then
    raise exception 'invalid_schedule';
  end if;

  select min(day),max(day) into first_date,last_date from unnest(p_days) day;
  insert into circuito.schedules(market_id,frequency,weekdays,month_days,first_day,last_day,starts,ends,generated_through)
  values(m.id,'custom','{}','{}',first_date,last_date,p_start,p_end,last_date)
  on conflict(market_id) do update set frequency=excluded.frequency,weekdays=excluded.weekdays,month_days=excluded.month_days,
    first_day=excluded.first_day,last_day=excluded.last_day,starts=excluded.starts,ends=excluded.ends,generated_through=excluded.generated_through
  returning * into saved;

  insert into circuito.occurrences(market_id,day,starts,ends,generated,custom_selected)
  select distinct m.id,day,p_start,p_end,true,true from unnest(p_days) day
  on conflict(market_id,day) do update set custom_selected=true;

  update circuito.occurrences d set starts=p_start,ends=p_end
  where d.market_id=m.id and d.custom_selected and d.day=any(p_days) and d.generated
    and (d.starts,d.ends) is distinct from (p_start,p_end) and not circuito.ended(d.day,d.starts,m.city_id)
    and not exists(select 1 from circuito.openings o where o.occurrence_id=d.id or d.id=any(o.selected_dates))
    and not exists(select 1 from circuito.notifications n where n.occurrence_id=d.id);

  update circuito.occurrences set custom_selected=false
  where market_id=m.id and custom_selected and not (day=any(p_days));
  perform circuito.prune_market_schedule_dates(m.id,m.city_id,saved);
end $$;

revoke all on function public.circuito_save_custom_schedule(uuid,date[],time,time) from public,anon,authenticated;
grant execute on function public.circuito_save_custom_schedule(uuid,date[],time,time) to authenticated;

create or replace function public.circuito_register_market(p_data jsonb,p_dates jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare market uuid; mode text:=p_dates->>'mode';
begin
  perform circuito.require_role('admin');
  if mode is null or mode not in ('weekly','monthly','once','custom') then raise exception 'invalid_schedule'; end if;
  market:=public.circuito_save_profile('market',null,p_data);
  if mode='custom' then
    if jsonb_typeof(p_dates->'days') is distinct from 'array' then raise exception 'invalid_schedule'; end if;
    perform public.circuito_save_custom_schedule(market,
      array(select value::date from jsonb_array_elements_text(p_dates->'days')),
      (p_dates->>'starts')::time,(p_dates->>'ends')::time);
  else
    perform public.circuito_set_market_schedule(market,p_dates);
  end if;
  return market;
end $$;
