alter table circuito.participations add column date_selected boolean not null default false;

-- Recurring capacity belongs to each occurrence, including the original date.
create function circuito.series_date_filled(p_root uuid,p_date uuid,p_spots integer,p_exclude uuid default null)
returns boolean language sql stable set search_path='' as $$
  select count(distinct p.vendor_id)>=p_spots
  from circuito.openings o join circuito.participations p on p.opening_id=o.id
  where (o.id=p_root or o.series_opening_id=p_root) and o.occurrence_id=p_date
    and p.id is distinct from p_exclude
    and (p.status='confirmed' or (p.status='invited' and p.date_change='updated'))
$$;

create function circuito.vendor_conflicts_with_occurrence(p_vendor uuid,p_date uuid)
returns boolean language sql stable set search_path='' as $$
  select exists (
    select 1 from circuito.occurrences candidate join circuito.markets cm on cm.id=candidate.market_id
    join circuito.participations p on p.vendor_id=p_vendor and p.status='confirmed'
    join circuito.openings o on o.id=p.opening_id
    join circuito.occurrences booked on booked.id=o.occurrence_id and booked.day between candidate.day-1 and candidate.day+1
    join circuito.markets bm on bm.id=booked.market_id
    where candidate.id=p_date and candidate.market_id<>booked.market_id and not booked.canceled
      and ((candidate.day+candidate.starts) at time zone circuito.zone(cm.city_id))
        < ((booked.day+booked.ends) at time zone circuito.zone(bm.city_id))
      and ((booked.day+booked.starts) at time zone circuito.zone(bm.city_id))
        < ((candidate.day+candidate.ends) at time zone circuito.zone(cm.city_id))
  )
$$;

create function circuito.series_date_unavailable(root circuito.openings,d circuito.occurrences,m circuito.markets,v circuito.vendors)
returns text language sql stable set search_path='' as $$
  select case
    when d.canceled then 'opening_date_canceled'
    when circuito.ended(d.day,d.ends,m.city_id) then 'opening_date_ended'
    when root.closed or root.removed or not m.published
      or (root.deadline is not null and root.deadline<circuito.today(m.city_id)) then 'opening_unavailable'
    when not circuito.vendor_matches_opening_category(v.categories,root.category) then 'opening_category_mismatch'
    when d.day<v.available_from or d.day>v.available_until then 'opening_unavailable'
    when exists (
      select 1 from circuito.participations p join circuito.openings o on o.id=p.opening_id
      join circuito.vendors existing on existing.id=p.vendor_id
      where (o.id=root.id or o.series_opening_id=root.id) and (
        (o.occurrence_id=d.id and (p.vendor_id=v.id and p.status in ('applied','invited','confirmed')
          or existing.owner_id=v.owner_id and p.status='applied'))
        or (o.id=root.id and p.status='applied' and existing.owner_id=v.owner_id and exists (
          select 1 from circuito.occurrences anchor where anchor.id=o.occurrence_id
            and not anchor.canceled and not circuito.ended(anchor.day,anchor.ends,m.city_id)
        ))
      )
    ) then 'participation_exists'
    when circuito.series_date_filled(root.id,d.id,root.spots) then 'opening_full'
    when circuito.vendor_conflicts_with_occurrence(v.id,d.id) then 'vendor_already_booked'
  end
$$;

create function public.circuito_recurring_opening_dates(p_opening uuid,p_vendor uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=circuito.require_role('vendor'); store_row circuito.vendors;
begin
  select * into store_row from circuito.vendors where id=p_vendor and published and owner_id=actor;
  if not found then raise exception 'profile_unavailable'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id',d.id,'day',d.day,'starts',d.starts,'ends',d.ends,
      'unavailable',circuito.series_date_unavailable(root,d,m,store_row)) order by d.day)
    from circuito.openings root join circuito.occurrences anchor on anchor.id=root.occurrence_id
    join circuito.markets m on m.id=anchor.market_id join circuito.occurrences d on d.market_id=m.id
    where root.id=p_opening and root.series_opening_id is null and root.recurring and not root.removed
      and m.published and circuito.can_view_owner(m.owner_id) and d.day>=anchor.day
      and not circuito.ended(d.day,d.ends,m.city_id)
  ),'[]'::jsonb);
end $$;

create function public.circuito_send_recurring_application(p_opening uuid,p_vendor uuid,p_dates uuid[],p_note text) returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid:=circuito.require_role('vendor'); v circuito.vendors; root circuito.openings;
  anchor circuito.occurrences; m circuito.markets; d circuito.occurrences; slot uuid; reason text; sent integer:=0;
begin
  if p_dates is null or cardinality(p_dates) not between 1 and 30
    or cardinality(p_dates)<>(select count(distinct id) from unnest(p_dates) id)
    or length(coalesce(p_note,''))>600 then raise exception 'invalid_selection'; end if;
  -- Serialize applications for different businesses on the same vendor account.
  perform 1 from auth.users where id=actor for update;
  select * into v from circuito.vendors where id=p_vendor and published and owner_id=actor for update;
  if not found then raise exception 'profile_unavailable'; end if;
  select * into root from circuito.openings where id=p_opening and series_opening_id is null and recurring;
  if not found then raise exception 'opening_unavailable'; end if;
  select * into anchor from circuito.occurrences where id=root.occurrence_id;
  select * into m from circuito.markets where id=anchor.market_id;
  if not m.published or not circuito.can_view_owner(m.owner_id) then raise exception 'opening_unavailable'; end if;
  perform 1 from circuito.occurrences where market_id=m.id and (id=anchor.id or id=any(p_dates)) order by day,id for update;
  select * into root from circuito.openings where id=p_opening and recurring for update;
  if not found or root.occurrence_id<>anchor.id then raise exception 'opening_unavailable'; end if;
  select * into anchor from circuito.occurrences where id=root.occurrence_id;
  for d in select * from circuito.occurrences where market_id=m.id and day>=anchor.day and id=any(p_dates) order by day,id
  loop
    reason:=circuito.series_date_unavailable(root,d,m,v);
    if reason is not null then raise exception '%',reason using detail=root.category; end if;
    insert into circuito.openings(occurrence_id,category,spots,fee_cents,fee_frequency,note,closed,series_opening_id)
    values(d.id,root.category,root.spots,root.fee_cents,root.fee_frequency,root.note,true,root.id)
    on conflict(series_opening_id,occurrence_id) do update set category=excluded.category,spots=excluded.spots,
      fee_cents=excluded.fee_cents,fee_frequency=excluded.fee_frequency
    returning id into slot;
    insert into circuito.participations(opening_id,vendor_id,status,note,date_selected)
    values(slot,v.id,'applied',coalesce(p_note,''),true)
    on conflict(opening_id,vendor_id) do update set status='applied',note=excluded.note,decision_note='',
      date_change=null,date_selected=true,updated_at=now()
    where circuito.participations.status in ('canceled','withdrawn','declined');
    if not found then raise exception 'participation_exists'; end if;
    sent:=sent+1;
  end loop;
  if sent<>cardinality(p_dates) then raise exception 'opening_unavailable'; end if;
end $$;

revoke all on function circuito.series_date_filled(uuid,uuid,integer,uuid),
  circuito.vendor_conflicts_with_occurrence(uuid,uuid),
  circuito.series_date_unavailable(circuito.openings,circuito.occurrences,circuito.markets,circuito.vendors),
  public.circuito_recurring_opening_dates(uuid,uuid),public.circuito_send_recurring_application(uuid,uuid,uuid[],text)
  from public,anon,authenticated;
grant execute on function public.circuito_recurring_opening_dates(uuid,uuid),public.circuito_send_recurring_application(uuid,uuid,uuid[],text)
  to authenticated;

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


create or replace function circuito.confirm_recurring_store() returns trigger
language plpgsql set search_path='' as $$
declare advert circuito.openings; anchor circuito.occurrences; store circuito.vendors;
begin

  if new.status<>'confirmed' or old.status='confirmed' or old.date_change is not null then return new; end if;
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

  if advert.recurring and exists (
    select 1 from circuito.occurrences d where d.market_id=anchor.market_id and d.day>=anchor.day
      and not d.canceled and circuito.series_date_filled(advert.id,d.id,advert.spots,new.id)
  ) then raise exception 'opening_full'; end if;
  if advert.recurring and exists (
    select 1 from circuito.participations p join circuito.openings child on child.id=p.opening_id
    where child.series_opening_id=advert.id and p.vendor_id=new.vendor_id and p.date_selected
      and p.status in ('applied','invited','confirmed')
  ) then raise exception 'participation_exists'; end if;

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
  on conflict(opening_id,vendor_id) do update set status='confirmed',note=excluded.note,decision_note=excluded.decision_note,date_selected=false,updated_at=now();
  return new;
end $$;




create or replace function public.circuito_participation_decide(p_id uuid,p_action text,p_note text default '')
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=circuito.actor(); x record; target text; selected_role text:=circuito.active_role(); root circuito.openings;
begin
  if p_action='confirm' then
    -- A store can only confirm one booking at a time, even across different markets.
    perform 1 from circuito.vendors store join circuito.participations p on p.vendor_id=store.id
    join circuito.openings o on o.id=p.opening_id join circuito.occurrences d on d.id=o.occurrence_id
    join circuito.markets m on m.id=d.market_id
    where p.id=p_id and ((selected_role='admin' and actor=m.owner_id) or (selected_role='vendor' and actor=store.owner_id)) for update of store;
  end if;
  -- Lock the anchor first, then the reviewed occurrence, as in recurring submission.
  if p_action='confirm' then
    perform 1 from circuito.participations p join circuito.openings o on o.id=p.opening_id
      join circuito.openings series on series.id=o.series_opening_id and series.recurring
      join circuito.occurrences anchor on anchor.id=series.occurrence_id
      join circuito.markets m on m.id=anchor.market_id join circuito.vendors v on v.id=p.vendor_id
      where p.id=p_id and ((selected_role='admin' and actor=m.owner_id) or (selected_role='vendor' and actor=v.owner_id))
      for update of anchor;
  end if;
  select p.status,p.date_change,p.date_selected,o.series_opening_id,o.id as opening_id,o.closed,o.spots,d.id as date_id,d.canceled,d.day,d.ends,m.city_id,m.published,
    m.owner_id market_owner,v.owner_id vendor_owner,v.published vendor_visible,v.available_from,v.available_until,v.categories into x
  from circuito.participations p join circuito.openings o on o.id=p.opening_id
  join circuito.occurrences d on d.id=o.occurrence_id join circuito.markets m on m.id=d.market_id
  join circuito.vendors v on v.id=p.vendor_id where p.id=p_id and ((selected_role='admin' and actor=m.owner_id) or (selected_role='vendor' and actor=v.owner_id))
  for update of d,o,p;
  if not found or x.canceled or circuito.ended(x.day,x.ends,x.city_id) then raise exception 'participation_unavailable'; end if;
  if p_action='confirm' and ((x.status='applied' and (selected_role='admin' and actor=x.market_owner)) or (x.status='invited' and (selected_role='vendor' and actor=x.vendor_owner))) then
    if (x.closed and x.date_change is null and not x.date_selected) or not x.published or not x.vendor_visible
      or not circuito.can_view_owner(case when selected_role='admin' then x.vendor_owner else x.market_owner end) then raise exception 'opening_unavailable'; end if;
    if x.series_opening_id is not null then
      select * into root from circuito.openings where id=x.series_opening_id for update;
    end if;
    if x.date_selected and (root.id is null or (x.date_change is null and (root.closed or root.removed or not root.recurring))
      or x.day<x.available_from or x.day>x.available_until) then raise exception 'opening_unavailable'; end if;
    if x.date_selected and x.date_change is null and not circuito.vendor_matches_opening_category(x.categories,root.category)
      then raise exception 'opening_category_mismatch' using detail=root.category; end if;
    if root.recurring then
      if circuito.series_date_filled(root.id,x.date_id,root.spots,p_id) then raise exception 'opening_full'; end if;
    elsif (x.date_change is null and circuito.opening_filled(x.opening_id,x.spots))
      or (x.date_change is not null and (select count(*) from circuito.participations where opening_id=x.opening_id and status='confirmed')>=x.spots)
      then raise exception 'opening_full'; end if;
    target:='confirmed';
  elsif p_action='decline' and ((x.status='applied' and (selected_role='admin' and actor=x.market_owner)) or (x.status='invited' and (selected_role='vendor' and actor=x.vendor_owner))) then
    target:='declined';
  elsif p_action='withdraw' and ((x.status='applied' and (selected_role='vendor' and actor=x.vendor_owner)) or (x.status='invited' and (selected_role='admin' and actor=x.market_owner))
    or x.status='confirmed') then
    target:=case when x.status='confirmed' then 'canceled' else 'withdrawn' end;
  else raise exception 'participation_unavailable'; end if;
  update circuito.participations set status=target,decision_note=coalesce(p_note,''),updated_at=now() where id=p_id;
end $$;

create or replace function public.circuito_participation_send(p_openings uuid[],p_vendor uuid,p_invite boolean,p_note text)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=circuito.actor(); item record; v circuito.vendors; inserted_count integer:=0;
begin
  if p_invite is null or p_openings is null or cardinality(p_openings) not between 1 and 30 or cardinality(p_openings)<>(select count(distinct x) from unnest(p_openings) x) then
    raise exception 'invalid_selection';
  end if;
  if p_invite then raise exception 'manual_invitations_disabled'; end if;
  perform circuito.require_role('vendor');
  perform 1 from auth.users where id=actor for update;
  select * into v from circuito.vendors where id=p_vendor and published for update;
  if not found or (not p_invite and v.owner_id<>actor) then raise exception 'profile_unavailable'; end if;
  for item in select o.id,o.category,o.deadline,o.closed,o.spots,d.day,d.ends,d.canceled,m.city_id,m.published,m.owner_id
    from circuito.openings o join circuito.occurrences d on d.id=o.occurrence_id join circuito.markets m on m.id=d.market_id
    where o.id=any(p_openings) order by d.day,d.id,o.id for update of d,o
  loop
    if (p_invite and item.owner_id<>actor) or item.closed or item.canceled or not item.published or not circuito.can_view_owner(item.owner_id)
      or circuito.ended(item.day,item.ends,item.city_id)
      or (item.deadline is not null and item.deadline<circuito.today(item.city_id))
      or (v.available_from is not null and v.available_from>item.day)
      or (v.available_until is not null and v.available_until<item.day)
      then raise exception 'opening_unavailable'; end if;
    if not circuito.vendor_matches_opening_category(v.categories,item.category) then
      raise exception 'opening_category_mismatch' using detail=item.category;
    end if;
    if circuito.opening_filled(item.id,item.spots)
      then raise exception 'opening_full'; end if;
    if not p_invite and exists(select 1 from circuito.participations p join circuito.vendors existing on existing.id=p.vendor_id
      join circuito.openings related on related.id=p.opening_id
      where existing.owner_id=actor and ((p.opening_id=item.id and p.status='applied')
        or (related.series_opening_id=item.id and p.date_selected and p.status in ('applied','invited','confirmed')))) then
      raise exception 'participation_exists';
    end if;
    if not p_invite and exists (
      select 1 from circuito.participations p join circuito.openings booked on booked.id=p.opening_id
      where p.vendor_id=v.id and p.status='confirmed' and circuito.opening_conflicts_with_date(item.id,booked.occurrence_id)
    ) then raise exception 'vendor_already_booked'; end if;
    insert into circuito.participations(opening_id,vendor_id,status,note)
    values(item.id,v.id,case when p_invite then 'invited' else 'applied' end,coalesce(p_note,''))
    on conflict(opening_id,vendor_id) do update set status=excluded.status,note=excluded.note,decision_note='',date_change=null,updated_at=now()
    where circuito.participations.status in ('canceled','withdrawn','declined');
    if not found then raise exception 'participation_exists'; end if;
    inserted_count:=inserted_count+1;
  end loop;
  if inserted_count<>cardinality(p_openings) then raise exception 'opening_unavailable'; end if;
end $$;

create or replace function circuito.resolve_pending_after_booking() returns trigger
language plpgsql set search_path='' as $$
declare slot circuito.openings; root circuito.openings;
begin
  if new.status<>'confirmed' then return new; end if;
  select * into slot from circuito.openings where id=new.opening_id;
  if exists (
    select 1 from circuito.participations p join circuito.openings booked on booked.id=p.opening_id
    where p.id<>new.id and p.vendor_id=new.vendor_id and p.status='confirmed'
      and circuito.opening_conflicts_with_date(slot.id,booked.occurrence_id)
  ) then raise exception 'vendor_already_booked'; end if;

  select * into root from circuito.openings where id=coalesce(slot.series_opening_id,slot.id);
  update circuito.participations p set status='canceled', updated_at=now(),
    decision_note=case when exists(select 1 from circuito.openings candidate where candidate.id=p.opening_id
      and (candidate.id=root.id or candidate.series_opening_id=root.id)) then 'A vaga foi preenchida.'
      else 'Seu negÃ³cio foi confirmado em outra feira no mesmo horÃ¡rio.' end
  where p.status='applied' and (
    (not root.recurring and p.opening_id=slot.id and circuito.opening_filled(slot.id,slot.spots))
    or (root.recurring and circuito.series_date_filled(root.id,slot.occurrence_id,root.spots) and exists (
      select 1 from circuito.openings candidate
      where candidate.id=p.opening_id and candidate.occurrence_id=slot.occurrence_id
        and (candidate.id=root.id or candidate.series_opening_id=root.id)
    ))
    or (p.vendor_id=new.vendor_id and circuito.opening_conflicts_with_date(p.opening_id,slot.occurrence_id))
  );
  return new;
end $$;


create or replace function circuito.participation_dashboard_page(
  p_offset integer,p_market uuid,p_entry_status text,p_opening uuid,p_opening_status text,
  p_opening_day date,p_opening_end date,p_city integer,p_category text,p_section text,p_compact boolean,p_df_region integer
) returns jsonb language plpgsql stable set search_path='' as $$
declare
  actor uuid:=circuito.actor();
  selected_role text:=circuito.active_role();
  manages_market boolean:=selected_role='admin' and exists(
    select 1 from circuito.markets where owner_id=actor and (p_market is null or id=p_market)
  );
  has_store boolean:=selected_role='vendor' and exists(select 1 from circuito.vendors where owner_id=actor);
  openings jsonb:='[]';
  entries jsonb:='[]';
  markets jsonb:='{}';
  vendors jsonb:='{}';
begin
  if p_section is null or p_section not in ('openings','entries','both') then
    raise exception 'invalid_selection';
  end if;

  if p_section in ('openings','both') and (manages_market or has_store) then
    with market_scope as materialized (
      select m.id,m.name,m.owner_id,m.city_id,m.published,circuito.can_view_owner(m.owner_id) as visible
      from circuito.markets m
      where (p_city is null or m.city_id=p_city) and (p_market is null or m.id=p_market)
        and (p_df_region is null or m.df_region_id=p_df_region)
        and (has_store or m.owner_id=actor)
    ), candidates as materialized (
      select o.*,d.market_id,d.day,d.starts,d.ends,d.canceled,m.name as market,m.city_id,
        (selected_role='admin' and m.owner_id=actor) as owned,
        p_opening is not null and case when o.recurring then not remaining.upcoming
          else circuito.ended(d.day,d.ends,m.city_id) end as ended,
        case when o.closed or (not o.recurring and d.canceled) then 'closed'
          when o.recurring and not remaining.bookable then 'filled'
          when not o.recurring and circuito.opening_filled(o.id,o.spots) then 'filled'
          else 'open' end as state
      from market_scope m join circuito.occurrences d on d.market_id=m.id
      join circuito.openings o on o.occurrence_id=d.id
      cross join lateral (
        select exists(select 1 from circuito.occurrences event
          where o.recurring and event.market_id=m.id and event.day>=d.day
            and not circuito.ended(event.day,event.ends,m.city_id)) as upcoming,
          exists(select 1 from circuito.occurrences event
          where o.recurring and event.market_id=m.id and event.day>=d.day
            and not event.canceled and not circuito.ended(event.day,event.ends,m.city_id)
            and (o.deadline is null or o.deadline>=circuito.today(m.city_id))
            and not circuito.series_date_filled(o.id,event.id,o.spots)) as bookable
      ) remaining
      where o.series_opening_id is null and (p_category is null or o.category=p_category or o.category in ('any','other'))
        and ((p_opening=o.id and (
          selected_role='admin'
          or (p_section='openings' and has_store and m.published and m.visible and not o.removed and not o.closed
            and (o.recurring and remaining.bookable or not o.recurring and not d.canceled
              and not circuito.ended(d.day,d.ends,m.city_id) and not circuito.opening_filled(o.id,o.spots)))
          or exists(
            select 1 from circuito.participations p join circuito.openings related on related.id=p.opening_id
            join circuito.vendors v on v.id=p.vendor_id
            where v.owner_id=actor and (related.id=o.id or related.series_opening_id=o.id)
          ))) or
        (p_opening is null and not o.removed
          and (o.recurring and remaining.upcoming or not o.recurring and not circuito.ended(d.day,d.ends,m.city_id))
          and (selected_role='admin' or (p_opening_status='open' and m.published and m.visible))))
    ), page as materialized (
      select o.*,matched.day as matched_day,matched.starts as matched_starts,matched.ends as matched_ends
      from candidates o
      left join lateral (
        select event.id,event.day,event.starts,event.ends
        from circuito.occurrences event
        where event.market_id=o.market_id
          and (p_opening_day is null and o.recurring or event.day between p_opening_day and coalesce(p_opening_end,p_opening_day))
          and (event.id=o.occurrence_id or (o.recurring and event.day>=o.day) or event.id=any(o.selected_dates))
          and (o.state<>'open' or (not event.canceled and not circuito.ended(event.day,event.ends,o.city_id)))
          and (not o.recurring or (not circuito.ended(event.day,event.ends,o.city_id)
            and (o.state<>'open' or not circuito.series_date_filled(o.id,event.id,o.spots))))
        order by event.day limit 1
      ) matched on true
      where p_opening is not null or (o.state=p_opening_status
        and (p_opening_day is null or matched.id is not null))
      order by coalesce(matched.day,o.day),o.id
      limit 60 offset case when p_opening is null then greatest(coalesce(p_offset,0),0) else 0 end
    ), profiles as materialized (
      select m.id,circuito.listing_market_profile(m,actor,selected_role='admin' and m.owner_id=actor) as profile
      from circuito.markets m where m.id in (select p.market_id from page p)
    ), decorated as (
      select o.*,eligible.vendor_ids as eligible_vendor_ids,cardinality(eligible.vendor_ids)>0 as can_apply,
        eligible.category_mismatch as application_category_mismatch,
        eligible.previously_declined as application_declined,
        exists(select 1 from circuito.participations p join circuito.vendors v on v.id=p.vendor_id
          where p.opening_id=o.id and p.status='applied' and v.owner_id=actor
            and (not o.recurring or not o.canceled and not circuito.ended(o.day,o.ends,o.city_id))) as application_pending,
        case when o.owned then (select count(*) from circuito.participations p
          join circuito.openings slot on slot.id=p.opening_id join circuito.occurrences date on date.id=slot.occurrence_id
          where (slot.id=o.id or slot.series_opening_id=o.id) and p.status='applied' and not date.canceled and not circuito.ended(date.day,date.ends,o.city_id))
          else 0 end as pending_approvals,
        (select count(distinct p.vendor_id) from circuito.participations p join circuito.openings slot on slot.id=p.opening_id
          where (slot.id=o.id or slot.series_opening_id=o.id) and p.status='confirmed') as confirmed,
        array(select d.day from circuito.occurrences d where d.id=any(o.selected_dates) and not d.canceled order by d.day) as selected_days
      from page o join market_scope m on m.id=o.market_id
      join circuito.openings root on root.id=o.id join circuito.markets market_row on market_row.id=o.market_id
      cross join lateral (
        select count(*)>0 and not coalesce(bool_or(matches.category_matches),false) as category_mismatch,
          coalesce(bool_or(existing.status='declined'),false) as previously_declined,
          coalesce(array_agg(v.id) filter (where matches.category_matches
            and (o.recurring and exists (
              select 1 from circuito.occurrences event
              where event.market_id=o.market_id and event.day>=o.day
                and (p_opening_day is null or p_opening is not null or event.day between p_opening_day and coalesce(p_opening_end,p_opening_day))
                and circuito.series_date_unavailable(root,event,market_row,v) is null
            ) or not o.recurring and (
              (existing.id is null or existing.status in ('canceled','withdrawn','declined'))
            and (v.available_from is null or v.available_from<=o.day)
            and (v.available_until is null or v.available_until>=o.day)
            and not exists(select 1 from circuito.participations p join circuito.openings booked on booked.id=p.opening_id
              where p.vendor_id=v.id and p.status='confirmed' and circuito.opening_conflicts_with_date(o.id,booked.occurrence_id))))
          ),'{}'::uuid[]) as vendor_ids
        from circuito.vendors v
        left join circuito.participations existing on existing.opening_id=o.id and existing.vendor_id=v.id
        cross join lateral (select circuito.vendor_matches_opening_category(v.categories,o.category) as category_matches) matches
        where has_store and o.state='open' and m.published and m.visible and v.owner_id=actor and v.published
      ) eligible
    )
    select coalesce(jsonb_agg(to_jsonb(o) || case when p_compact then '{}'::jsonb else jsonb_build_object('market_profile',p.profile) end
      order by coalesce(o.matched_day,o.day),o.id),'[]'),
      case when p_compact then coalesce((select jsonb_object_agg(id,profile) from profiles),'{}') else '{}'::jsonb end
    into openings,markets
    from decorated o join profiles p on p.id=o.market_id;
  end if;

  if p_section in ('entries','both') and (manages_market or has_store) then
    with eligible as materialized (
      select p.id,p.vendor_id,p.updated_at,coalesce(o.series_opening_id,o.id) as series_id
      from circuito.participations p join circuito.vendors v on v.id=p.vendor_id
      join circuito.openings o on o.id=p.opening_id join circuito.occurrences d on d.id=o.occurrence_id
      join circuito.markets m on m.id=d.market_id
      where (p_market is null or m.id=p_market)
        and ((selected_role='admin' and m.owner_id=actor) or (has_store and v.owner_id=actor))
        and (p_opening is null or p.opening_id=p_opening or o.series_opening_id=p_opening)
        and (p_entry_status is null
          or (p_entry_status='open' and p.status in ('applied','invited','confirmed') and not d.canceled
            and not circuito.ended(d.day,d.ends,m.city_id))
          or (p_entry_status='roster' and p.status='confirmed' and not d.canceled and not circuito.ended(d.day,d.ends,m.city_id))
          or (p_entry_status='pending' and p.status in ('applied','invited') and not d.canceled and not circuito.ended(d.day,d.ends,m.city_id))
          or (p_entry_status='rejected' and p.status='declined')
          or (p_entry_status='canceled' and p.status in ('canceled','withdrawn')))
    ), page as materialized (
      select series_id,vendor_id,max(updated_at) as latest from eligible
      group by series_id,vendor_id order by latest desc,series_id,vendor_id
      limit 60 offset greatest(coalesce(p_offset,0),0)
    ), profiles as materialized (
      select v.id,circuito.listing_vendor_profile(v,actor,selected_role='vendor' and v.owner_id=actor) as profile
      from circuito.vendors v where v.id in (select p.vendor_id from page p)
    ), decorated as (
      select p.*,root.title as opening_title,root.recurring,grouped.series_id,grouped.latest as group_updated_at,o.category,o.fee_cents,
        d.day,d.starts,d.ends,d.canceled,m.id market_id,m.name market,v.name vendor,
        (selected_role='admin' and m.owner_id=actor) as organizer,(selected_role='vendor' and v.owner_id=actor) as applicant,
        case when selected_role='admin' and circuito.can_view_owner(v.owner_id) then v.phone
          when selected_role='vendor' and circuito.can_view_owner(m.owner_id) then m.phone end as contact_phone,
        circuito.ended(d.day,d.ends,m.city_id) as ended,
        case when p.status in ('applied','invited') and p.date_change is null and not p.date_selected and (root.recurring or root.selected_dates is not null)
          then array(select sd.day from circuito.occurrences sd where sd.market_id=m.id and not sd.canceled
            and ((root.recurring and sd.day>=d.day) or sd.id=any(root.selected_dates)) order by sd.day)
          else array[]::date[] end as scope_days
      from eligible e join page grouped using(series_id,vendor_id)
      join circuito.participations p on p.id=e.id join circuito.vendors v on v.id=p.vendor_id
      join circuito.openings o on o.id=p.opening_id join circuito.openings root on root.id=grouped.series_id
      join circuito.occurrences d on d.id=o.occurrence_id join circuito.markets m on m.id=d.market_id
    )
    select coalesce(jsonb_agg((to_jsonb(e)-'group_updated_at') ||
      case when p_compact then '{}'::jsonb else jsonb_build_object('vendor_profile',p.profile) end
      order by e.group_updated_at desc,e.series_id,e.vendor_id,e.day,e.id),'[]'),
      case when p_compact then coalesce((select jsonb_object_agg(id,profile) from profiles),'{}') else '{}'::jsonb end
    into entries,vendors
    from decorated e join profiles p on p.id=e.vendor_id;
  end if;

  return jsonb_build_object(
    'can_manage_openings',manages_market,'can_view_openings',manages_market or has_store,
    'openings',openings,'entries',entries
  ) || case when p_compact then jsonb_build_object('market_profiles',markets,'vendor_profiles',vendors) else '{}'::jsonb end;
end $$;


create or replace function public.circuito_organizer_approvals(p_market uuid,p_day date,p_category text default null,p_offset integer default 0)
returns jsonb language sql stable security definer set search_path='' as $$
  with selected as materialized (
    select m.id,m.name,m.city_id,event.id as occurrence_id,event.day
    from circuito.markets m join circuito.occurrences event on event.market_id=m.id
    where m.id=p_market and m.owner_id=circuito.require_role('admin') and event.day=p_day and not event.canceled
  ), matching as materialized (
    select p.*,root.id series_id,root.title opening_title,root.recurring,root.selected_dates,o.category,o.fee_cents,
      d.day,d.starts,d.ends,d.market_id,s.name market
    from selected s join circuito.occurrences d on d.market_id=s.id
    join circuito.openings o on o.occurrence_id=d.id
    join circuito.participations p on p.opening_id=o.id and p.status='applied'
    join circuito.openings root on root.id=coalesce(o.series_opening_id,o.id)
    where not d.canceled and d.day>=circuito.today(s.city_id) and not circuito.ended(d.day,d.ends,s.city_id)
      and (p_category is null or o.category=p_category)
      and (d.id=s.occurrence_id or (p.date_change is null and not p.date_selected and
        ((root.recurring and s.day>=d.day) or s.occurrence_id=any(root.selected_dates))))
    order by p.updated_at desc,root.id,p.vendor_id,d.day,p.id
    offset greatest(coalesce(p_offset,0),0) limit 21
  ), page as materialized (
    select * from matching order by updated_at desc,series_id,vendor_id,day,id limit 20
  ), profiles as materialized (
    select v.id,v.name,v.owner_id,v.phone,circuito.listing_vendor_profile(v,auth.uid(),false) profile
    from circuito.vendors v where v.id in (select vendor_id from page)
  )
  select jsonb_build_object(
    'items',coalesce((select jsonb_agg((to_jsonb(p)-'selected_dates')||jsonb_build_object(
      'vendor',v.name,'vendor_profile',v.profile,'organizer',true,'applicant',false,'ended',false,'canceled',false,
      'contact_phone',case when circuito.can_view_owner(v.owner_id) then v.phone end,
      'scope_days',case when p.date_change is null and not p.date_selected and (p.recurring or p.selected_dates is not null) then
        array(select d.day from circuito.occurrences d where d.market_id=p.market_id and not d.canceled
          and ((p.recurring and d.day>=p.day) or d.id=any(p.selected_dates)) order by d.day) else '{}'::date[] end
      ) order by p.updated_at desc,p.series_id,p.vendor_id,p.day,p.id)
      from page p join profiles v on v.id=p.vendor_id),'[]'),
    'more',(select count(*)>20 from matching)
  )
$$;


create or replace function circuito.market_date_roster(p_date uuid,p_include_profiles boolean) returns jsonb
language plpgsql stable set search_path='' as $$
declare selected circuito.occurrences; city integer;
begin
  select d.* into selected from circuito.occurrences d join circuito.markets m on m.id=d.market_id
    where d.id=p_date and m.owner_id=circuito.require_role('admin');
  if not found then raise exception 'profile_unavailable'; end if;
  select city_id into city from circuito.markets where id=selected.market_id;

  return coalesce((
    with listings as materialized (
      select o.id,o.category,o.fee_cents,o.spots,o.closed,o.removed,o.note,o.recurring,o.deadline,
        anchor.canceled as anchor_canceled,circuito.ended(anchor.day,anchor.ends,city) as anchor_ended
      from circuito.openings o join circuito.occurrences anchor on anchor.id=o.occurrence_id
      where o.series_opening_id is null and anchor.market_id=selected.market_id and
        (anchor.id=p_date or (o.recurring and anchor.day<=selected.day) or p_date=any(o.selected_dates))
    ), booked as materialized (
      select p.id,coalesce(o.series_opening_id,o.id) as opening_id,o.category,o.fee_cents,p.status,p.decision_note,p.vendor_id
      from circuito.openings o join circuito.participations p on p.opening_id=o.id
      where (p.status in ('confirmed','canceled','withdrawn') and o.occurrence_id=p_date)
        or (p.status='applied' and not selected.canceled and
          (o.occurrence_id=p_date or (p.date_change is null and not p.date_selected and exists(select 1 from listings where id=o.id))))
    ), vendors as materialized (
      select v.id,v.created_at,circuito.listing_vendor_profile(v,auth.uid(),false) as profile
      from circuito.vendors v where p_include_profiles and v.id in (select vendor_id from booked)
    ), rows as (
      select id,id as opening_id,category,fee_cents,'open' as status,'Aberta' as label,note,null::jsonb as vendor,
        null::numeric as score,null::timestamptz as created_at
      from listings where not closed and not removed and not selected.canceled
        and not circuito.ended(selected.day,selected.ends,city)
        and (recurring and (deadline is null or deadline>=circuito.today(city))
          and not circuito.series_date_filled(id,p_date,spots)
          or not recurring and not anchor_canceled and not anchor_ended and not circuito.opening_filled(id,spots))
      union all
      select id,id as opening_id,category,fee_cents,'canceled',case when removed then 'Vaga removida'
        when selected.canceled or (not recurring and anchor_canceled) then 'Data cancelada' else 'Vaga fechada' end,
        note,null::jsonb,null::numeric,null::timestamptz
      from listings where closed or removed or (not recurring and anchor_canceled) or selected.canceled
      union all
      select b.id,b.opening_id,b.category,b.fee_cents,case b.status when 'confirmed' then 'confirmed' when 'applied' then 'applied' else 'canceled' end,
        case b.status when 'confirmed' then 'Confirmada' when 'withdrawn' then 'InscriÃ§Ã£o retirada' when 'applied' then 'Aguardando aprovaÃ§Ã£o' else 'Cancelada' end,
        b.decision_note,v.profile,(v.profile->'rating'->>'average')::numeric,v.created_at
      from booked b left join vendors v on v.id=b.vendor_id
    )
    select jsonb_agg((to_jsonb(rows)-'score'-'created_at') || jsonb_build_object('title',root.title,'pending_approvals',
      (select count(*) from booked p where p.opening_id=rows.opening_id and p.status='applied'))
      order by rows.score desc nulls last,rows.created_at,rows.category,rows.id)
    from rows join circuito.openings root on root.id=rows.opening_id
  ),'[]');
end $$;


create or replace function public.circuito_set_opening_state(p_id uuid,p_action text) returns void
language plpgsql security definer set search_path='' as $$
declare item record;
begin
  select o.spots,o.closed,o.recurring,d.canceled,d.day,d.ends,m.city_id,m.id market_id into item
  from circuito.openings o join circuito.occurrences d on d.id=o.occurrence_id
  join circuito.markets m on m.id=d.market_id
  where o.id=p_id and not o.removed and o.series_opening_id is null and m.owner_id=circuito.require_role('admin')
  for update of d,o;
  if not found or p_action is null or p_action not in ('open','close','remove')
    or (not item.recurring and (circuito.opening_filled(p_id,item.spots)
      or (p_action='open' and (item.canceled or circuito.ended(item.day,item.ends,item.city_id)))))
    or (item.recurring and p_action='open' and not exists (
      select 1 from circuito.occurrences d where d.market_id=item.market_id and d.day>=item.day
        and not d.canceled and not circuito.ended(d.day,d.ends,item.city_id)
    ))
    then raise exception 'opening_state_unavailable'; end if;
  update circuito.openings set closed=p_action<>'open',removed=p_action='remove' where id=p_id;
  if p_action='remove' then
    update circuito.participations set status='canceled',updated_at=now()
      where opening_id in (select id from circuito.openings where id=p_id or series_opening_id=p_id)
        and (status='applied' or status='invited' and date_change is distinct from 'updated');
  end if;
end $$;


create or replace function public.circuito_save_store_opening(p_date uuid,p_id uuid,p_category text,p_fee integer,
  p_deadline date,p_note text,p_closed boolean,p_recurring boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare id_saved uuid; current_opening circuito.openings;
begin
  if p_id is not null then
    -- Match the lock order used when an application is submitted or decided.
    perform 1 from circuito.occurrences d join circuito.markets m on m.id=d.market_id
      where d.id=p_date and m.owner_id=circuito.require_role('admin') for update of d;
    select o.* into current_opening from circuito.openings o join circuito.occurrences d on d.id=o.occurrence_id
    join circuito.markets m on m.id=d.market_id
    where o.id=p_id and d.id=p_date and m.owner_id=circuito.require_role('admin') and o.series_opening_id is null;
    if not found then raise exception 'opening_unavailable'; end if;
    if current_opening.spots<>1 and not exists(
      select 1 from circuito.participations where opening_id in (select id from circuito.openings where id=p_id or series_opening_id=p_id)
        and status in ('applied','invited','confirmed')
    ) then current_opening.spots:=1; end if;
    if p_recurring and current_opening.spots<>1 then raise exception 'legacy_opening_has_participants'; end if;
    if current_opening.recurring is distinct from p_recurring and exists(
      select 1 from circuito.participations where opening_id in (select id from circuito.openings where id=p_id or series_opening_id=p_id)
        and status in ('applied','invited','confirmed')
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
    where d.id=p_date and m.owner_id=circuito.require_role('admin') for update of d;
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
    select exists(select 1 from circuito.participations where opening_id in (select id from circuito.openings where id=p_id or series_opening_id=p_id)
        and status in ('applied','invited','confirmed'))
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

