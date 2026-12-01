alter table circuito.openings add column removed boolean not null default false;
alter table circuito.openings add constraint removed_opening_closed check (not removed or closed);

create function circuito.opening_filled(p_id uuid,p_spots integer) returns boolean
language sql stable set search_path='' as $$
  select (select count(*) from circuito.participations where opening_id=p_id and status='confirmed')>=p_spots
    or exists(select 1 from circuito.openings child join circuito.participations p on p.opening_id=child.id
      join circuito.occurrences d on d.id=child.occurrence_id join circuito.markets m on m.id=d.market_id
      where child.series_opening_id=p_id and p.status='confirmed' and not d.canceled
        and not circuito.ended(d.day,d.ends,m.city_id))
$$;

create function public.circuito_set_opening_state(p_id uuid,p_action text) returns void
language plpgsql security definer set search_path='' as $$
declare item record;
begin
  select o.spots,o.closed,d.canceled,d.day,d.ends,m.city_id into item
  from circuito.openings o join circuito.occurrences d on d.id=o.occurrence_id
  join circuito.markets m on m.id=d.market_id
  where o.id=p_id and not o.removed and o.series_opening_id is null and m.owner_id=circuito.actor()
  for update of d,o;
  if not found or p_action is null or p_action not in ('open','close','remove')
    or circuito.opening_filled(p_id,item.spots)
    or (p_action='open' and (item.canceled or circuito.ended(item.day,item.ends,item.city_id)))
    then raise exception 'opening_state_unavailable'; end if;
  update circuito.openings set closed=p_action<>'open',removed=p_action='remove' where id=p_id;
  if p_action='remove' then
    update circuito.participations set status='canceled',updated_at=now()
      where opening_id=p_id and status in ('applied','invited');
  end if;
end $$;

revoke all on function public.circuito_set_opening_state(uuid,text) from public,anon,authenticated;
grant execute on function public.circuito_set_opening_state(uuid,text) to authenticated;

drop function public.circuito_dashboard(integer,uuid,text,uuid);

create or replace function circuito.confirm_recurring_store() returns trigger
language plpgsql set search_path='' as $$
declare advert circuito.openings; anchor circuito.occurrences; store circuito.vendors;
begin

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
    on conflict(opening_id,vendor_id) do update set status=excluded.status,note=excluded.note,decision_note='',updated_at=now()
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
  select p.status,o.id as opening_id,o.closed,o.spots,d.canceled,d.day,d.ends,m.city_id,m.published,
    m.owner_id market_owner,v.owner_id vendor_owner,v.published vendor_visible into x
  from circuito.participations p join circuito.openings o on o.id=p.opening_id
  join circuito.occurrences d on d.id=o.occurrence_id join circuito.markets m on m.id=d.market_id
  join circuito.vendors v on v.id=p.vendor_id where p.id=p_id and (actor=m.owner_id or actor=v.owner_id)
  for update of d,o,p;
  if not found or x.canceled or circuito.ended(x.day,x.ends,x.city_id) then raise exception 'participation_unavailable'; end if;
  if p_action='confirm' and ((x.status='applied' and actor=x.market_owner) or (x.status='invited' and actor=x.vendor_owner)) then
    if x.closed or not x.published or not x.vendor_visible then raise exception 'opening_unavailable'; end if;
    if circuito.opening_filled(x.opening_id,x.spots) then raise exception 'opening_full'; end if;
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
      select jsonb_agg(to_jsonb(x) order by x.updated_at desc,x.id) from (
        select p.*,o.recurring,o.series_opening_id,o.category,o.fee_cents,d.day,d.starts,d.ends,d.canceled,m.id market_id,m.name market,v.name vendor,
          m.owner_id=actor as organizer,v.owner_id=actor as applicant,
          case when m.owner_id=actor then v.phone else m.phone end contact_phone,
          circuito.ended(d.day,d.ends,m.city_id) as ended
        from circuito.participations p join circuito.vendors v on v.id=p.vendor_id join circuito.openings o on o.id=p.opening_id
        join circuito.occurrences d on d.id=o.occurrence_id join circuito.markets m on m.id=d.market_id
        where (p_market is null or m.id=p_market) and (m.owner_id=actor or v.owner_id=actor)
          and (p_opening is null or p.opening_id=p_opening)
          and (p_entry_status is null
            or (p_entry_status='open' and p.status in ('applied','invited','confirmed') and not d.canceled
              and not circuito.ended(d.day,d.ends,m.city_id))
            or (p_entry_status='roster' and p.status='confirmed' and not d.canceled and not circuito.ended(d.day,d.ends,m.city_id))
            or (p_entry_status='canceled' and p.status in ('canceled','withdrawn')))
        order by p.updated_at desc,p.id limit 60
        offset greatest(coalesce(p_offset,0),0)
      ) x
    ),'[]')
  );
end $$;

revoke all on function public.circuito_dashboard(integer,uuid,text,uuid,text) from public, anon, authenticated;
grant execute on function public.circuito_dashboard(integer,uuid,text,uuid,text) to authenticated;






