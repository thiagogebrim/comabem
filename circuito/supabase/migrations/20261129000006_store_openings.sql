alter table circuito.openings
  add column recurring boolean not null default false,
  add column series_opening_id uuid references circuito.openings on delete cascade,
  add constraint circuito_opening_series_date unique(series_opening_id,occurrence_id);

create function circuito.single_store_opening() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.spots<>1 and (tg_op='INSERT' or new.spots<>old.spots) then
    raise exception 'single_store_opening';
  end if;
  return new;
end $$;
create trigger single_store_opening before insert or update of spots on circuito.openings
for each row execute function circuito.single_store_opening();

create function public.circuito_save_store_opening(p_date uuid,p_id uuid,p_category text,p_fee integer,
  p_deadline date,p_note text,p_closed boolean,p_recurring boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare id_saved uuid; current_opening circuito.openings;
begin
  if p_id is not null then
    -- Match the lock order used when an application is submitted or decided.
    perform 1 from circuito.occurrences d join circuito.markets m on m.id=d.market_id
      where d.id=p_date and m.owner_id=circuito.actor() for update of d;
    select o.* into current_opening from circuito.openings o join circuito.occurrences d on d.id=o.occurrence_id
    join circuito.markets m on m.id=d.market_id
    where o.id=p_id and d.id=p_date and m.owner_id=circuito.actor() and o.series_opening_id is null;
    if not found then raise exception 'opening_unavailable'; end if;
    if p_recurring and current_opening.spots<>1 then raise exception 'single_store_opening'; end if;
    if current_opening.recurring is distinct from p_recurring and exists(
      select 1 from circuito.participations where opening_id=p_id
    ) then raise exception 'opening_scope_locked'; end if;
  end if;
  id_saved:=public.circuito_save_opening(p_date,p_id,p_category,coalesce(current_opening.spots,1),p_fee,p_deadline,p_note,p_closed);
  update circuito.openings set recurring=coalesce(p_recurring,false) where id=id_saved;
  return id_saved;
end $$;

revoke all on function public.circuito_save_store_opening(uuid,uuid,text,integer,date,text,boolean,boolean) from public,anon,authenticated;
grant execute on function public.circuito_save_store_opening(uuid,uuid,text,integer,date,text,boolean,boolean) to authenticated;

create function circuito.confirm_recurring_store() returns trigger
language plpgsql set search_path='' as $$
declare advert circuito.openings; anchor circuito.occurrences; store circuito.vendors;
begin
  if old.status='confirmed' and new.status='canceled' then
    update circuito.openings set closed=true where id=new.opening_id and spots=1;
    return new;
  end if;
  if new.status<>'confirmed' or old.status='confirmed' then return new; end if;
  select * into advert from circuito.openings where id=new.opening_id and recurring;
  if not found then return new; end if;
  select * into anchor from circuito.occurrences where id=advert.occurrence_id;
  select * into store from circuito.vendors where id=new.vendor_id;
  if exists(select 1 from circuito.occurrences d where d.market_id=anchor.market_id and d.day>=anchor.day
    and not d.canceled and (d.day<store.available_from or d.day>store.available_until))
    then raise exception 'recurring_store_unavailable'; end if;

  with dates as (
    insert into circuito.openings (occurrence_id,category,spots,fee_cents,note,closed,series_opening_id)
    select d.id,advert.category,1,advert.fee_cents,advert.note,true,advert.id
    from circuito.occurrences d where d.market_id=anchor.market_id and d.day>anchor.day and not d.canceled
    order by d.day
    on conflict(series_opening_id,occurrence_id) do update set fee_cents=excluded.fee_cents
    returning id
  )
  insert into circuito.participations (opening_id,vendor_id,status,note,decision_note)
  select id,new.vendor_id,'confirmed',new.note,new.decision_note from dates
  on conflict(opening_id,vendor_id) do nothing;
  return new;
end $$;
create trigger confirm_recurring_store after update of status on circuito.participations
for each row execute function circuito.confirm_recurring_store();

create or replace function public.circuito_dashboard(p_offset integer default 0,p_market uuid default null) returns jsonb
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


