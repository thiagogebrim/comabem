alter table circuito.schedules alter column last_day drop not null;

create or replace function public.circuito_save_schedule(p_market uuid,p_days integer[],p_first date,p_last date,p_start time,p_end time)
returns void language plpgsql security definer set search_path='' as $$
declare m circuito.markets; date_cursor date; through_day date;
begin
  select * into m from circuito.markets where id=p_market and owner_id=circuito.require_role('admin') for update;
  if not found then raise exception 'profile_unavailable'; end if;
  if p_days is null or cardinality(p_days) not between 1 and 7 or exists(select 1 from unnest(p_days) d where d is null or d not between 0 and 6)
    or p_first is null or (p_last is not null and (p_last<circuito.today(m.city_id) or p_last not between p_first and p_first+365))
    or (p_first<circuito.today(m.city_id) and not exists(select 1 from circuito.schedules s where s.market_id=m.id and s.first_day=p_first))
    or p_start is null or p_end is null or p_start>=p_end then raise exception 'invalid_schedule'; end if;
  through_day:=coalesce(p_last,greatest(p_first,circuito.today(m.city_id))+365);
  insert into circuito.schedules(market_id,weekdays,first_day,last_day,starts,ends) values(p_market,p_days,p_first,p_last,p_start,p_end)
  on conflict(market_id) do update set weekdays=excluded.weekdays,first_day=excluded.first_day,last_day=excluded.last_day,starts=excluded.starts,ends=excluded.ends;
  delete from circuito.occurrences d where d.market_id=p_market and d.generated and d.day>=circuito.today(m.city_id)
    and not circuito.ended(d.day,d.starts,m.city_id) and not exists(select 1 from circuito.openings o where o.occurrence_id=d.id);
  for date_cursor in select p_first+i from generate_series(0,through_day-p_first) i
    where extract(dow from p_first+i)::integer=any(p_days) loop
    if date_cursor>=circuito.today(m.city_id) and not circuito.ended(date_cursor,p_end,m.city_id) then
      insert into circuito.occurrences(market_id,day,starts,ends,generated) values(p_market,date_cursor,p_start,p_end,true)
      on conflict(market_id,day) do nothing;
    end if;
  end loop;
end $$;
