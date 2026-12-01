alter table circuito.openings add column selected_dates uuid[];
update circuito.openings set deadline=null where deadline is not null;

create function public.circuito_save_dated_opening(p_date uuid,p_id uuid,p_category text,p_fee integer,
  p_note text,p_closed boolean,p_recurring boolean,p_dates uuid[])
returns uuid language plpgsql security definer set search_path='' as $$
declare anchor circuito.occurrences; market_city integer; dates uuid[]; saved uuid; old_dates uuid[];
begin
  select d.* into anchor from circuito.occurrences d join circuito.markets m on m.id=d.market_id
    where d.id=p_date and m.owner_id=circuito.actor() for update of d;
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
    select selected_dates into old_dates from circuito.openings where id=p_id and occurrence_id=p_date;
    if coalesce(old_dates,array[p_date]) is distinct from coalesce(dates,array[p_date]) and exists(
      select 1 from circuito.participations where opening_id=p_id
    ) then raise exception 'opening_scope_locked'; end if;
  end if;
  saved:=public.circuito_save_store_opening(p_date,p_id,p_category,p_fee,null,p_note,p_closed,p_recurring);
  update circuito.openings set selected_dates=dates where id=saved;
  return saved;
end $$;

revoke all on function public.circuito_save_dated_opening(uuid,uuid,text,integer,text,boolean,boolean,uuid[]) from public,anon,authenticated;
grant execute on function public.circuito_save_dated_opening(uuid,uuid,text,integer,text,boolean,boolean,uuid[]) to authenticated;

create function public.circuito_remove_market_vendor(p_date uuid,p_vendor uuid,p_all boolean)
returns void language plpgsql security definer set search_path='' as $$
declare market uuid; market_city integer;
begin
  select m.id,m.city_id into market,market_city from circuito.markets m join circuito.occurrences d on d.market_id=m.id
  where d.id=p_date and m.owner_id=circuito.actor();
  if not found or p_all is null then raise exception 'participation_unavailable'; end if;
  perform 1 from circuito.occurrences d where d.market_id=market and (p_all or d.id=p_date)
    and not circuito.ended(d.day,d.ends,market_city) order by d.day for update;
  update circuito.participations p set status='canceled',updated_at=now()
    from circuito.openings o join circuito.occurrences d on d.id=o.occurrence_id
    where p.opening_id=o.id and p.vendor_id=p_vendor and p.status='confirmed' and d.market_id=market
      and (p_all or d.id=p_date) and not circuito.ended(d.day,d.ends,market_city);
  if not found then raise exception 'participation_unavailable'; end if;
end $$;

revoke all on function public.circuito_remove_market_vendor(uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.circuito_remove_market_vendor(uuid,uuid,boolean) to authenticated;

create or replace function circuito.confirm_recurring_store() returns trigger
language plpgsql set search_path='' as $$
declare advert circuito.openings; anchor circuito.occurrences; store circuito.vendors;
begin
  if old.status='confirmed' and new.status='canceled' then
    update circuito.openings set closed=true where id=new.opening_id and spots=1;
    return new;
  end if;
  if new.status<>'confirmed' or old.status='confirmed' then return new; end if;
  select * into advert from circuito.openings where id=new.opening_id and (recurring or selected_dates is not null);
  if not found then return new; end if;
  select * into anchor from circuito.occurrences where id=advert.occurrence_id;
  select * into store from circuito.vendors where id=new.vendor_id;
  perform 1 from circuito.occurrences d where d.market_id=anchor.market_id and d.day>anchor.day
    and not d.canceled and (advert.recurring or d.id=any(advert.selected_dates))
    order by d.day for update;
  if exists(select 1 from circuito.occurrences d where d.market_id=anchor.market_id and d.day>=anchor.day
    and not d.canceled and (advert.recurring or d.id=any(advert.selected_dates)) and (d.day<store.available_from or d.day>store.available_until))
    then raise exception 'recurring_store_unavailable'; end if;

  with dates as (
    insert into circuito.openings (occurrence_id,category,spots,fee_cents,note,closed,series_opening_id)
    select d.id,advert.category,1,advert.fee_cents,advert.note,true,advert.id
    from circuito.occurrences d where d.market_id=anchor.market_id and d.day>anchor.day and not d.canceled and (advert.recurring or d.id=any(advert.selected_dates))
    order by d.day
    on conflict(series_opening_id,occurrence_id) do update set fee_cents=excluded.fee_cents
    returning id
  )
  insert into circuito.participations (opening_id,vendor_id,status,note,decision_note)
  select id,new.vendor_id,'confirmed',new.note,new.decision_note from dates
  on conflict(opening_id,vendor_id) do nothing;
  return new;
end $$;


create or replace function public.circuito_dashboard(p_offset integer default 0,p_market uuid default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=circuito.actor();
begin
  return jsonb_build_object(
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



create or replace function public.circuito_participation_send(p_openings uuid[],p_vendor uuid,p_invite boolean,p_note text)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=circuito.actor(); item record; v circuito.vendors; inserted_count integer:=0;
begin
  if p_invite is null or p_openings is null or cardinality(p_openings) not between 1 and 30 or cardinality(p_openings)<>(select count(distinct x) from unnest(p_openings) x) then
    raise exception 'invalid_selection';
  end if;
  select * into v from circuito.vendors where id=p_vendor and published;
  if not found or (not p_invite and v.owner_id<>actor) then raise exception 'profile_unavailable'; end if;
  for item in select o.id,o.category,o.deadline,o.closed,o.spots,d.day,d.ends,d.canceled,m.city_id,m.published,m.owner_id
    from circuito.openings o join circuito.occurrences d on d.id=o.occurrence_id join circuito.markets m on m.id=d.market_id
    where o.id=any(p_openings) order by d.day,d.id,o.id for update of d,o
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


