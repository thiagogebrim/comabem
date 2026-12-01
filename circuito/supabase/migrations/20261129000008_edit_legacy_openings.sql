create or replace function public.circuito_save_store_opening(p_date uuid,p_id uuid,p_category text,p_fee integer,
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


