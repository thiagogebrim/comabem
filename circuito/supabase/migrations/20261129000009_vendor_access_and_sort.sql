alter table circuito.vendors add column created_at timestamptz;
update circuito.vendors v set created_at=coalesce(u.created_at,now())
from auth.users u where u.id=v.owner_id;
alter table circuito.vendors alter column created_at set default now(), alter column created_at set not null;

create or replace function public.circuito_market(p_id uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select circuito.market_json(m,true) || jsonb_build_object(
    'photos',m.photos,
    'can_view_openings',auth.uid() is not null and (m.owner_id=auth.uid() or exists(select 1 from circuito.vendors v where v.owner_id=auth.uid())),
    'schedule',case when m.owner_id=auth.uid() then (select to_jsonb(s) from circuito.schedules s where s.market_id=m.id) end,
    'dates',coalesce((select jsonb_agg(to_jsonb(d)||jsonb_build_object('lineup', coalesce((
      select jsonb_agg(circuito.vendor_json(v) order by r.average desc nulls last,v.created_at,v.id)
      from circuito.vendors v cross join lateral (select round(avg(stars),1) average from circuito.vendor_ratings where target=v.id) r where v.published and not d.canceled and exists (
        select 1 from circuito.openings o join circuito.participations p on p.opening_id=o.id
        where o.occurrence_id=d.id and p.vendor_id=v.id and p.status='confirmed'
      )
    ),'[]')) order by d.day)
      from circuito.occurrences d where d.market_id=m.id and d.day>=circuito.today(m.city_id)), '[]')
  ) from circuito.markets m where m.id=p_id and (m.published or m.owner_id=auth.uid())
$$;

create or replace function public.circuito_dashboard(p_offset integer default 0,p_market uuid default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=circuito.actor();
begin
  return jsonb_build_object(
    'can_view_openings',exists(select 1 from circuito.vendors where owner_id=actor) or
      exists(select 1 from circuito.markets where owner_id=actor and (p_market is null or id=p_market)),
    'openings',coalesce((
      select jsonb_agg(to_jsonb(x) order by x.day,x.id) from (
        select o.*, array(select scoped.day from circuito.occurrences scoped where scoped.id=any(o.selected_dates) and not scoped.canceled order by scoped.day) as selected_days, d.market_id,d.day,d.starts,d.ends,d.canceled,m.name market,m.city_id,
          m.owner_id=actor as owned, (select count(*) from circuito.participations p where p.opening_id=o.id and p.status='confirmed') as confirmed
        from circuito.openings o join circuito.occurrences d on d.id=o.occurrence_id
        join circuito.markets m on m.id=d.market_id
        where o.series_opening_id is null and (select count(*) from circuito.participations p where p.opening_id=o.id and p.status='confirmed')<o.spots and (p_market is null or m.id=p_market) and not circuito.ended(d.day,d.ends,m.city_id) and (m.owner_id=actor or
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
        select p.*,o.recurring,o.series_opening_id,o.category,o.fee_cents,d.day,d.starts,d.ends,d.canceled,m.id market_id,m.name market,v.name vendor,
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




