drop function public.circuito_dashboard(integer);

create function public.circuito_dashboard(p_offset integer default 0,p_market uuid default null) returns jsonb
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
        where (p_market is null or m.id=p_market) and not circuito.ended(d.day,d.ends,m.city_id) and (m.owner_id=actor or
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
        where (p_market is null or m.id=p_market) and (m.owner_id=actor or v.owner_id=actor) order by p.updated_at desc,p.id limit 60
        offset greatest(coalesce(p_offset,0),0)
      ) x
    ),'[]')
  );
end $$;

revoke all on function public.circuito_dashboard(integer,uuid) from public, anon, authenticated;
grant execute on function public.circuito_dashboard(integer,uuid) to authenticated;

create or replace function public.circuito_save_schedule(p_market uuid,p_days integer[],p_first date,p_last date,p_start time,p_end time)
returns void language plpgsql security definer set search_path='' as $$
declare m circuito.markets; date_cursor date;
begin
  select * into m from circuito.markets where id=p_market and owner_id=circuito.actor() for update;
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
