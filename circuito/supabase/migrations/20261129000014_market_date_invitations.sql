alter table circuito.participations add column date_change text check (date_change in ('added','updated'));

create function circuito.invite_recurring_vendors(target circuito.occurrences) returns void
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
        and p.status='confirmed' and not d.canceled and v.published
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
    select id,series.vendor_id,'invited','A feira adicionou uma data. Aceite o convite para incluí-la no seu calendário.','added'
    from circuito.openings where occurrence_id=target.id and series_opening_id=series.id
    on conflict(opening_id,vendor_id) do nothing;
  end loop;
end $$;

revoke all on function circuito.invite_recurring_vendors(circuito.occurrences) from public,anon,authenticated;

create function circuito.invite_vendors_for_market_date() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.canceled then return new; end if;
  if tg_op='UPDATE' then
    if (old.day,old.starts,old.ends) is distinct from (new.day,new.starts,new.ends) then
      update circuito.participations p set status='invited', date_change='updated', updated_at=now(),
        note='A feira alterou o horário ou a data. Confira a nova programação.'
      from circuito.openings o where p.opening_id=o.id and o.occurrence_id=new.id
        and p.status in ('confirmed','invited') and (p.status='confirmed' or p.date_change is not null);
    end if;
    return new;
  end if;

  perform circuito.invite_recurring_vendors(new);
  return new;
end $$;

create trigger invite_vendors_for_market_date after insert or update of day,starts,ends on circuito.occurrences
for each row execute function circuito.invite_vendors_for_market_date();

create or replace function circuito.opening_filled(p_id uuid,p_spots integer) returns boolean
language sql stable set search_path='' as $$
  select (select count(*) from circuito.participations where opening_id=p_id and (status='confirmed' or (status='invited' and date_change='updated')))>=p_spots
    or exists(select 1 from circuito.openings child join circuito.participations p on p.opening_id=child.id
      join circuito.occurrences d on d.id=child.occurrence_id join circuito.markets m on m.id=d.market_id
      where child.series_opening_id=p_id and p.status='confirmed' and not d.canceled
        and not circuito.ended(d.day,d.ends,m.city_id))
$$;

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
  on conflict(opening_id,vendor_id) do update set status='confirmed',note=excluded.note,decision_note=excluded.decision_note,updated_at=now();
  return new;
end $$;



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
    if circuito.opening_filled(item.id,item.spots)
      then raise exception 'opening_full'; end if;
    insert into circuito.participations(opening_id,vendor_id,status,note)
    values(item.id,v.id,case when p_invite then 'invited' else 'applied' end,coalesce(p_note,''))
    on conflict(opening_id,vendor_id) do update set status=excluded.status,note=excluded.note,decision_note='',date_change=null,updated_at=now()
    where circuito.participations.status in ('canceled','withdrawn');
    if not found then raise exception 'participation_exists'; end if;
    inserted_count:=inserted_count+1;
  end loop;
  if inserted_count<>cardinality(p_openings) then raise exception 'opening_unavailable'; end if;
end $$;



create or replace function public.circuito_participation_decide(p_id uuid,p_action text,p_note text default '')
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=circuito.actor(); x record; target text;
begin
  select p.status,p.date_change,o.id as opening_id,o.closed,o.spots,d.canceled,d.day,d.ends,m.city_id,m.published,
    m.owner_id market_owner,v.owner_id vendor_owner,v.published vendor_visible into x
  from circuito.participations p join circuito.openings o on o.id=p.opening_id
  join circuito.occurrences d on d.id=o.occurrence_id join circuito.markets m on m.id=d.market_id
  join circuito.vendors v on v.id=p.vendor_id where p.id=p_id and (actor=m.owner_id or actor=v.owner_id)
  for update of d,o,p;
  if not found or x.canceled or circuito.ended(x.day,x.ends,x.city_id) then raise exception 'participation_unavailable'; end if;
  if p_action='confirm' and ((x.status='applied' and actor=x.market_owner) or (x.status='invited' and actor=x.vendor_owner)) then
    if (x.closed and x.date_change is null) or not x.published or not x.vendor_visible then raise exception 'opening_unavailable'; end if;
    if (x.date_change is null and circuito.opening_filled(x.opening_id,x.spots)) or (x.date_change is not null and (select count(*) from circuito.participations where opening_id=x.opening_id and status='confirmed')>=x.spots) then raise exception 'opening_full'; end if;
    target:='confirmed';
  elsif p_action='decline' and ((x.status='applied' and actor=x.market_owner) or (x.status='invited' and actor=x.vendor_owner)) then
    target:='declined';
  elsif p_action='withdraw' and ((x.status='applied' and actor=x.vendor_owner) or (x.status='invited' and actor=x.market_owner)
    or x.status='confirmed') then
    target:=case when x.status='confirmed' then 'canceled' else 'withdrawn' end;
  else raise exception 'participation_unavailable'; end if;
  update circuito.participations set status=target,decision_note=coalesce(p_note,''),updated_at=now() where id=p_id;
end $$;


create or replace function public.circuito_dashboard(p_offset integer default 0,p_market uuid default null,
p_entry_status text default null,p_opening uuid default null,p_opening_status text default 'open') returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=circuito.actor();
begin
  return jsonb_build_object(
    'can_manage_openings',exists(select 1 from circuito.markets where owner_id=actor and (p_market is null or id=p_market)),
    'can_view_openings',exists(select 1 from circuito.vendors where owner_id=actor) or
      exists(select 1 from circuito.markets where owner_id=actor and (p_market is null or id=p_market)),
    'openings',coalesce((
      select jsonb_agg(to_jsonb(x) order by x.day,x.id) from (
        select o.*, array(select scoped.day from circuito.occurrences scoped where scoped.id=any(o.selected_dates) and not scoped.canceled order by scoped.day) as selected_days, d.market_id,d.day,d.starts,d.ends,d.canceled,listing.state,m.name market,m.city_id,
          m.owner_id=actor as owned, (select count(*) from circuito.participations p where p.opening_id=o.id and p.status='confirmed') as confirmed
        from circuito.openings o join circuito.occurrences d on d.id=o.occurrence_id
        join circuito.markets m on m.id=d.market_id
        cross join lateral (select case when d.canceled or o.closed then 'closed'
          when circuito.opening_filled(o.id,o.spots) then 'filled' else 'open' end state) listing
        where not o.removed and o.series_opening_id is null and listing.state=p_opening_status
          and listing.state<>'filled'
          and (p_market is null or m.id=p_market) and not circuito.ended(d.day,d.ends,m.city_id)
          and (m.owner_id=actor or (listing.state='open' and m.published
            and exists(select 1 from circuito.vendors v where v.owner_id=actor and v.published and v.category=o.category
              and (v.available_from is null or v.available_from<=d.day) and (v.available_until is null or v.available_until>=d.day))))
        order by d.day,o.id limit 60 offset greatest(coalesce(p_offset,0),0)
      ) x
    ),'[]'),
    'entries',coalesce((
      with eligible as (
        select p.id,p.vendor_id,p.updated_at,coalesce(o.series_opening_id,o.id) as series_id
        from circuito.participations p join circuito.vendors v on v.id=p.vendor_id
        join circuito.openings o on o.id=p.opening_id join circuito.occurrences d on d.id=o.occurrence_id
        join circuito.markets m on m.id=d.market_id
        where (p_market is null or m.id=p_market) and (m.owner_id=actor or v.owner_id=actor)
          and (p_opening is null or p.opening_id=p_opening or o.series_opening_id=p_opening)
          and (p_entry_status is null
            or (p_entry_status='open' and p.status in ('applied','invited','confirmed') and not d.canceled
              and not circuito.ended(d.day,d.ends,m.city_id))
            or (p_entry_status='roster' and p.status='confirmed' and not d.canceled and not circuito.ended(d.day,d.ends,m.city_id))
            or (p_entry_status='canceled' and p.status in ('canceled','withdrawn')))
      ), page as (
        select series_id,vendor_id,max(updated_at) as latest from eligible
        group by series_id,vendor_id order by latest desc,series_id,vendor_id
        limit 60 offset greatest(coalesce(p_offset,0),0)
      )
      select jsonb_agg(to_jsonb(x)-'group_updated_at' order by x.group_updated_at desc,x.series_id,x.vendor_id,x.day,x.id) from (
        select p.*, root.recurring,grouped.series_id,grouped.latest as group_updated_at,o.category,o.fee_cents,
          d.day,d.starts,d.ends,d.canceled,m.id market_id,m.name market,v.name vendor,circuito.vendor_json(v) vendor_profile,
          m.owner_id=actor as organizer,v.owner_id=actor as applicant,
          case when m.owner_id=actor then v.phone else m.phone end contact_phone,
          circuito.ended(d.day,d.ends,m.city_id) as ended,
          case when p.status in ('applied','invited') and p.date_change is null and (root.recurring or root.selected_dates is not null)
            then array(select sd.day from circuito.occurrences sd where sd.market_id=m.id and not sd.canceled
              and ((root.recurring and sd.day>=d.day) or sd.id=any(root.selected_dates)) order by sd.day)
            else array[]::date[] end as scope_days
        from eligible e join page grouped using(series_id,vendor_id)
        join circuito.participations p on p.id=e.id join circuito.vendors v on v.id=p.vendor_id
        join circuito.openings o on o.id=p.opening_id join circuito.openings root on root.id=grouped.series_id
        join circuito.occurrences d on d.id=o.occurrence_id join circuito.markets m on m.id=d.market_id
      ) x
    ),'[]')
  );
end $$;

revoke all on function public.circuito_dashboard(integer,uuid,text,uuid,text) from public, anon, authenticated;
grant execute on function public.circuito_dashboard(integer,uuid,text,uuid,text) to authenticated;










do $$
declare d circuito.occurrences;
begin
  for d in select x.* from circuito.occurrences x join circuito.markets m on m.id=x.market_id
    where not x.canceled and not circuito.ended(x.day,x.ends,m.city_id) order by x.day
  loop
    perform circuito.invite_recurring_vendors(d);
  end loop;
end $$;
