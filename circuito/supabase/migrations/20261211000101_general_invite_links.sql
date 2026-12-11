-- Reusable invitation links submit private applications for organizer approval.
alter table circuito.private_invitations add column link_type text not null default 'unique'
  check (link_type in ('unique','general'));
alter table circuito.private_invitations add constraint general_invite_token_required check(link_type<>'general' or token_hash is not null);
create table circuito.general_invite_requests (
  invitation_id uuid not null references circuito.private_invitations on delete cascade,
  vendor_id uuid not null references circuito.vendors on delete cascade,
  booking_id uuid not null unique references circuito.openings on delete cascade,
  created_at timestamptz not null default now(),
  primary key(invitation_id,vendor_id)
);
create index general_invite_requests_vendor on circuito.general_invite_requests(vendor_id);
revoke all on circuito.general_invite_requests from public,anon,authenticated;

create function public.circuito_create_invite_link(p_market uuid,p_request uuid,p_dates uuid[],p_recurring boolean,
  p_category text,p_fee integer,p_frequency text,p_note text,p_token text,p_link_type text)
returns uuid language plpgsql security definer set search_path='' as $$
declare saved uuid; existing text;
begin
  perform circuito.require_role('admin');
  if p_link_type is null or p_link_type not in ('unique','general') then raise exception 'invalid_selection'; end if;
  perform pg_advisory_xact_lock(hashtextextended('invite/' || p_request::text,0));
  select link_type into existing from circuito.private_invitations where id=p_request;
  if found and existing<>p_link_type then raise exception 'batch_request_changed'; end if;
  saved:=public.circuito_create_private_invite(p_market,p_request,p_dates,p_recurring,p_category,p_fee,p_frequency,p_note,null,p_token);
  update circuito.private_invitations set link_type=p_link_type where id=saved;
  return saved;
end $$;

create function circuito.general_invite_request_status(p_invitation uuid,p_actor uuid) returns text
language sql stable set search_path='' as $$
  select case when bool_or(p.status='applied') then 'applied' when bool_or(p.status='confirmed') then 'confirmed'
    when bool_or(p.status='invited') then 'invited' when bool_or(p.status='declined') then 'declined'
    when bool_or(p.status='canceled') then 'canceled' when bool_or(p.status='withdrawn') then 'withdrawn' end
  from circuito.general_invite_requests r join circuito.vendors v on v.id=r.vendor_id
  join circuito.openings o on o.id=r.booking_id or o.series_opening_id=r.booking_id
  join circuito.participations p on p.opening_id=o.id and p.vendor_id=r.vendor_id
  where r.invitation_id=p_invitation and v.owner_id=p_actor
$$;



create or replace function circuito.reject_private_applications() returns trigger language plpgsql set search_path='' as $$
begin
  if new.status='applied' and exists(select 1 from circuito.openings o join circuito.openings root on root.id=coalesce(o.series_opening_id,o.id)
    where o.id=new.opening_id and root.invite_only) then
    if tg_op<>'INSERT' or not exists(select 1 from circuito.general_invite_requests r join circuito.openings o
      on o.id=r.booking_id or o.series_opening_id=r.booking_id where o.id=new.opening_id and r.vendor_id=new.vendor_id)
      then raise exception 'opening_unavailable'; end if;
  end if;
  return new;
end $$;


create or replace function circuito.decide_private_invite(p_id uuid,p_digest bytea,p_action text,p_vendor uuid,actor uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare i circuito.private_invitations; m circuito.markets; v circuito.vendors; s circuito.schedules;
  anchor circuito.occurrences; d circuito.occurrences; days uuid[]; booking uuid; slot uuid;
begin
  if p_action is null or p_action not in ('accept','decline','revoke') then raise exception 'invalid_selection'; end if;
  -- Match publication and the existing booking mutation order before acquiring invitation locks.
  if p_action='accept' then
    select * into i from circuito.private_invitations where id=p_id;
    if not found then raise exception 'private_invite_unavailable'; end if;
    select * into v from circuito.vendors where id=coalesce(i.vendor_id,p_vendor) and owner_id=actor and published for update;
  end if;
  select * into i from circuito.private_invitations where id=p_id for update;
  if not found then raise exception 'private_invite_unavailable'; end if;
  select * into m from circuito.markets where id=i.market_id for share;
  if p_action='revoke' then
    if m.owner_id<>actor or i.status<>'pending' then raise exception 'private_invite_unavailable'; end if;
    update circuito.private_invitations set status='revoked' where id=i.id;
    update circuito.participations p set status='withdrawn',updated_at=now()
    from circuito.general_invite_requests r,circuito.openings o
    where r.invitation_id=i.id and (o.id=r.booking_id or o.series_opening_id=r.booking_id)
      and p.opening_id=o.id and p.vendor_id=r.vendor_id and p.status='applied';
    return null;
  end if;
  if exists(select 1 from circuito.suspended_accounts where user_id in (actor,m.owner_id))
    or exists(select 1 from circuito.profile_blocks where (viewer,profile_owner) in ((actor,m.owner_id),(m.owner_id,actor)))
    then raise exception 'private_invite_unavailable'; end if;
  if i.vendor_id is null and i.token_hash is distinct from p_digest then raise exception 'private_invite_unavailable'; end if;
  if i.vendor_id is not null and not exists(select 1 from circuito.vendors where id=i.vendor_id and owner_id=actor)
    then raise exception 'private_invite_unavailable'; end if;
  if i.link_type='general' and p_action='accept' and v.id is not null then
    select booking_id into booking from circuito.general_invite_requests where invitation_id=i.id and vendor_id=v.id;
    if found then return booking; end if;
  end if;
  if i.status='accepted' and i.accepted_by=actor then return i.booking_id; end if;
  if i.cadence is not null then select * into s from circuito.schedules where market_id=m.id for share; end if;

  if p_action='decline' then
    if circuito.invite_status(i,m)<>'pending' then raise exception 'private_invite_unavailable'; end if;
    -- An unclaimed link stays usable if someone who received a forward declines it.
    if i.vendor_id is not null then update circuito.private_invitations set status='declined' where id=i.id;
    else insert into circuito.private_link_declines values(i.id,actor) on conflict do nothing; end if;
    return null;
  end if;

  if v.id is null then raise exception 'profile_unavailable'; end if;
  if not circuito.vendor_matches_opening_category(v.categories,i.category) then raise exception 'opening_category_mismatch'; end if;

  select * into anchor from circuito.occurrences where id=i.date_ids[1];
  if i.cadence is null then days:=i.date_ids;
  else
    select array_agg(event.id order by event.day,event.id) into days from circuito.occurrences event
      where event.market_id=m.id and event.day>=anchor.day and not event.canceled
        and (event.id=anchor.id or (event.generated and event.day>=s.first_day and (s.last_day is null or event.day<=s.last_day)
          and circuito.market_schedule_matches(s.frequency,s.weekdays,s.month_days,event.day)));
  end if;
  perform 1 from circuito.occurrences where id=any(days) order by day,id for update;
  perform pg_advisory_xact_lock(hashtextextended('booking/' || v.id::text,0));
  if not (anchor.id=any(coalesce(days,'{}'))) or anchor.id is null or circuito.invite_status(i,m)<>'pending'
    then raise exception 'private_invite_unavailable'; end if;

  for d in select * from circuito.occurrences where id=any(days) order by day,id loop
    if d.canceled or circuito.ended(d.day,d.ends,m.city_id) then raise exception 'private_invite_unavailable'; end if;
    if d.day<v.available_from or d.day>v.available_until then raise exception 'private_invite_vendor_unavailable'; end if;
    if circuito.vendor_conflicts_with_occurrence(v.id,d.id) or exists (
      select 1 from circuito.participations p join circuito.openings o on o.id=p.opening_id
      where o.occurrence_id=d.id and p.vendor_id=v.id and p.status in ('confirmed','invited')
    ) then raise exception 'vendor_already_booked'; end if;
  end loop;

  insert into circuito.openings(occurrence_id,category,spots,fee_cents,fee_frequency,note,title,recurring,selected_dates,invite_only)
  values(anchor.id,i.category,1,i.fee_cents,i.fee_frequency,i.note,'Convite particular',i.cadence is not null,
    case when i.cadence is null then days end,true) returning id into booking;

  if i.link_type='general' then
    insert into circuito.general_invite_requests(invitation_id,vendor_id,booking_id) values(i.id,v.id,booking);
  end if;
  for d in select * from circuito.occurrences where id=any(days) order by day,id loop
    slot:=booking;
    if d.id<>anchor.id then
      insert into circuito.openings(occurrence_id,category,spots,fee_cents,fee_frequency,note,closed,series_opening_id,invite_only)
        values(d.id,i.category,1,i.fee_cents,i.fee_frequency,i.note,i.link_type<>'general',booking,true) returning id into slot;
    end if;
    insert into circuito.participations(opening_id,vendor_id,status) values(slot,v.id,case when i.link_type='general' then 'applied' else 'confirmed' end);
  end loop;
  if i.link_type<>'general' then
    update circuito.private_invitations set status='accepted',accepted_by=actor,booking_id=booking where id=i.id;
  end if;
  return booking;
end $$;

create or replace function circuito.invite_json(i circuito.private_invitations,m circuito.markets,p_private boolean) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',i.id,'market_id',m.id,'market',m.name,'city',
    (select jsonb_build_object('id',city.id,'name',city.name,'state',city.state) from public.municipalities city where id=m.city_id),
    'vendor_id',case when p_private then i.vendor_id end,
    'vendor',(select name from circuito.vendors where id=i.vendor_id and p_private),
    'link_type',i.link_type,'request_status',case when p_private then circuito.general_invite_request_status(i.id,auth.uid()) end,
    'pending_requests',case when m.owner_id=auth.uid() then (select count(*) from circuito.general_invite_requests r
      where r.invitation_id=i.id and exists(select 1 from circuito.participations p join circuito.openings o on o.id=p.opening_id
        where (o.id=r.booking_id or o.series_opening_id=r.booking_id) and p.vendor_id=r.vendor_id and p.status='applied')) end,
    'status',circuito.invite_status(i,m),'dates',i.dates,'cadence',i.cadence,'category',i.category,
    'fee_cents',i.fee_cents,'fee_frequency',i.fee_frequency,'note',case when p_private then i.note end,
    'expires_at',i.expires_at,'booking_id',case when p_private then i.booking_id end)
$$;

create or replace function public.circuito_private_invites(p_market uuid default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=circuito.require_role(case when p_market is null then 'vendor' else 'admin' end);
begin
  return coalesce((select jsonb_agg(item.payload order by item.created_at desc,item.id) from (
    select i.id,i.created_at,circuito.invite_json(i,m,true) payload
    from circuito.private_invitations i join circuito.markets m on m.id=i.market_id
    left join circuito.vendors v on v.id=i.vendor_id
    where (p_market=m.id and m.owner_id=actor)
      or (p_market is null and (v.owner_id=actor or i.accepted_by=actor or exists(select 1 from circuito.general_invite_requests r join circuito.vendors rv on rv.id=r.vendor_id where r.invitation_id=i.id and rv.owner_id=actor)) and circuito.can_view_owner(m.owner_id))
    order by i.created_at desc,i.id limit 100
  ) item),'[]');
end $$;

create or replace function circuito.confirm_recurring_store() returns trigger
language plpgsql set search_path='' as $$
declare advert circuito.openings; anchor circuito.occurrences; store circuito.vendors;
begin

  if new.status<>'confirmed' or old.status='confirmed' or old.date_change is not null then return new; end if;
  if exists(select 1 from circuito.general_invite_requests where booking_id=new.opening_id) then return new; end if;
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

  if exists (
    select 1 from circuito.occurrences d where d.market_id=anchor.market_id and d.day>=anchor.day
      and not d.canceled and (advert.recurring or d.id=any(advert.selected_dates))
      and circuito.series_date_filled(advert.id,d.id,advert.spots,new.id)
  ) then raise exception 'opening_full'; end if;
  if advert.subcategory is not null and exists (
    select 1 from circuito.occurrences d where d.market_id=anchor.market_id and d.day>=anchor.day
      and not d.canceled and (advert.recurring or d.id=any(advert.selected_dates))
      and circuito.vendor_conflicts_with_occurrence(new.vendor_id,d.id)
  ) then raise exception 'vendor_already_booked'; end if;
  if advert.recurring and exists (
    select 1 from circuito.participations p join circuito.openings child on child.id=p.opening_id
    where child.series_opening_id=advert.id and p.vendor_id=new.vendor_id and p.date_selected
      and p.status in ('applied','invited','confirmed')
  ) then raise exception 'participation_exists'; end if;

  with dates as (
    insert into circuito.openings (occurrence_id,category,spots,fee_cents,fee_frequency,note,closed,series_opening_id)
    select d.id,advert.category,advert.spots,advert.fee_cents,advert.fee_frequency,advert.note,true,advert.id
    from circuito.occurrences d where d.market_id=anchor.market_id and d.day>anchor.day and not d.canceled and (advert.recurring or d.id=any(advert.selected_dates))
    order by d.day
    on conflict(series_opening_id,occurrence_id) do update set fee_cents=excluded.fee_cents,fee_frequency=excluded.fee_frequency,spots=excluded.spots
    returning id
  )
  insert into circuito.participations (opening_id,vendor_id,status,note,decision_note)
  select id,new.vendor_id,'confirmed',new.note,new.decision_note from dates
  on conflict(opening_id,vendor_id) do update set status='confirmed',note=excluded.note,decision_note=excluded.decision_note,date_selected=false,updated_at=now();
  return new;
end $$;

create or replace function circuito.decide_participation_base(p_id uuid,p_action text,p_note text default '')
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


create or replace function public.circuito_participation_decide(p_id uuid,p_action text,p_note text default '')
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=circuito.actor(); req circuito.general_invite_requests; i circuito.private_invitations;
  m circuito.markets; v circuito.vendors; row record; current_status text;
begin
  select r.* into req from circuito.participations p join circuito.openings o on o.id=p.opening_id
    join circuito.general_invite_requests r on r.booking_id=coalesce(o.series_opening_id,o.id) and r.vendor_id=p.vendor_id
    where p.id=p_id and p.status='applied';
  if not found then perform circuito.decide_participation_base(p_id,p_action,p_note); return; end if;
  select * into v from circuito.vendors where id=req.vendor_id for update;
  select * into i from circuito.private_invitations where id=req.invitation_id for update;
  select * into m from circuito.markets where id=i.market_id for share;
  if not ((circuito.active_role()='admin' and m.owner_id=actor and p_action in ('confirm','decline'))
    or (circuito.active_role()='vendor' and v.owner_id=actor and p_action='withdraw')) then raise exception 'participation_unavailable'; end if;
  if p_action='confirm' then
    -- Link expiry prevents new requests; requests already submitted remain reviewable.
    if i.status<>'pending' or not m.published or circuito.invite_dates(i.date_ids)<>i.dates
      or (i.cadence is not null and circuito.invite_cadence(m.id) is distinct from i.cadence)
      then raise exception 'private_invite_unavailable'; end if;
    if not v.published or not circuito.vendor_matches_opening_category(v.categories,i.category) then raise exception 'profile_unavailable'; end if;
  end if;
  perform 1 from circuito.occurrences d join circuito.openings o on o.occurrence_id=d.id
    where o.id=req.booking_id or o.series_opening_id=req.booking_id order by d.day,d.id for update of d;
  select status into current_status from circuito.participations where id=p_id for update;
  if current_status<>'applied' then return; end if;
  for row in select p.id,d.day from circuito.participations p join circuito.openings o on o.id=p.opening_id
    join circuito.occurrences d on d.id=o.occurrence_id
    where (o.id=req.booking_id or o.series_opening_id=req.booking_id) and p.vendor_id=v.id and p.status='applied'
    order by d.day,d.id,p.id
  loop
    if p_action='confirm' and (row.day<v.available_from or row.day>v.available_until) then raise exception 'private_invite_vendor_unavailable'; end if;
    perform circuito.decide_participation_base(row.id,p_action,p_note);
  end loop;
end $$;


create or replace function circuito.complete_invite_registration(p_vendor uuid) returns void
language plpgsql security definer set search_path='' as $$
declare registration circuito.invite_registrations; booking_result text;
begin
  select * into registration from circuito.invite_registrations where vendor_id=p_vendor and
    invite_registrations.outcome='pending' for update;
  if not found then return; end if;
  begin
    perform circuito.decide_private_invite(registration.invitation_id,registration.token_hash,'accept',p_vendor,registration.owner_id);
    select case when link_type='general' then 'applied' else 'confirmed' end into booking_result
      from circuito.private_invitations where id=registration.invitation_id;
  exception when raise_exception then
    booking_result:=sqlerrm;
  end;
  update circuito.invite_registrations set outcome=booking_result,token_hash=null where vendor_id=p_vendor;
end $$;


revoke all on function public.circuito_create_invite_link(uuid,uuid,uuid[],boolean,text,integer,text,text,text,text),
  circuito.general_invite_request_status(uuid,uuid),circuito.decide_participation_base(uuid,text,text) from public,anon,authenticated;
grant execute on function public.circuito_create_invite_link(uuid,uuid,uuid[],boolean,text,integer,text,text,text,text) to authenticated;
create or replace function circuito.participation_dashboard_page(
  p_offset integer,p_market uuid,p_entry_status text,p_opening uuid,p_opening_status text,
  p_opening_day date,p_opening_end date,p_city integer,p_category text,p_section text,p_compact boolean,p_df_region integer,
  p_lat double precision,p_lng double precision,p_radius integer
) returns jsonb language plpgsql stable set search_path='' as $$
declare
  actor uuid:=circuito.actor();
  selected_role text:=circuito.active_role();
  manages_market boolean:=selected_role='admin' and exists(
    select 1 from circuito.markets where owner_id=actor and (p_market is null or id=p_market)
  );
  has_store boolean:=selected_role='vendor' and exists(select 1 from circuito.vendors where owner_id=actor);
  nearby boolean:=has_store and p_section='openings' and p_opening is null and p_market is null and p_lat is not null;
  openings jsonb:='[]';
  entries jsonb:='[]';
  markets jsonb:='{}';
  vendors jsonb:='{}';
begin
  if p_section is null or p_section not in ('openings','entries','both')
     or (p_lat is null) <> (p_lng is null)
     or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'invalid_selection';
  end if;

  if p_section in ('openings','both') and (manages_market or has_store) then
    with market_scope as materialized (
      select m.id,m.name,m.owner_id,m.city_id,m.published,circuito.can_view_owner(m.owner_id) as visible,proximity.distance
      from circuito.markets m
      left join public.municipalities c on c.id=m.city_id and nearby
      cross join lateral (
        select case when nearby then circuito.distance(p_lat,p_lng,
          coalesce(m.lat,c.center_lat),coalesce(m.lng,c.center_lng)) end as distance
      ) proximity
      where (p_market is null or m.id=p_market) and (has_store or m.owner_id=actor)
        and (case when nearby then proximity.distance<=greatest(1,least(200,coalesce(p_radius,50)))
          else (p_city is null or m.city_id=p_city) and (p_df_region is null or m.df_region_id=p_df_region) end)
    ), candidates as materialized (
      select o.*,d.market_id,d.day,d.starts,d.ends,d.canceled,m.name as market,m.city_id,m.distance,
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
      where o.series_opening_id is null and not o.invite_only and (p_category is null or o.category=p_category or o.category in ('any','other'))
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
      select o.*,greatest(0,o.spots-(select count(distinct p.vendor_id) from circuito.participations p
        join circuito.openings slot on slot.id=p.opening_id
        where (slot.id=o.id or slot.series_opening_id=o.id) and slot.occurrence_id=coalesce(matched.id,o.occurrence_id)
          and (p.status='confirmed' or (p.status='invited' and p.date_change='updated')))) as spots_remaining,
        matched.day as matched_day,matched.starts as matched_starts,matched.ends as matched_ends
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
      order by o.distance nulls last,coalesce(matched.day,o.day),o.id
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
    select coalesce(jsonb_agg((to_jsonb(o)-'distance')
      || case when nearby then jsonb_build_object('distance',round(o.distance::numeric,1)) else '{}'::jsonb end
      || case when p_compact then '{}'::jsonb else jsonb_build_object('market_profile',p.profile) end
      order by o.distance nulls last,coalesce(o.matched_day,o.day),o.id),'[]'),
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
      select p.*,root.invite_only,root.title as opening_title,root.recurring,grouped.series_id,grouped.latest as group_updated_at,o.category,o.fee_cents,
        d.day,d.starts,d.ends,d.canceled,m.id market_id,m.name market,v.name vendor,
        (selected_role='admin' and m.owner_id=actor) as organizer,(selected_role='vendor' and v.owner_id=actor) as applicant,
        case when selected_role='admin' and circuito.can_view_owner(v.owner_id) then v.phone
          when selected_role='vendor' and circuito.can_view_owner(m.owner_id) then m.phone end as contact_phone,
        circuito.ended(d.day,d.ends,m.city_id) as ended,
        case when root.invite_only and p.status in ('applied','invited') and p.date_change is null then
          array(select sd.day from circuito.participations sp join circuito.openings so on so.id=sp.opening_id
            join circuito.occurrences sd on sd.id=so.occurrence_id
            where (so.id=root.id or so.series_opening_id=root.id) and sp.vendor_id=p.vendor_id
              and sp.status in ('applied','invited') and not sd.canceled order by sd.day)
        when p.status in ('applied','invited') and p.date_change is null and not p.date_selected and (root.recurring or root.selected_dates is not null)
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

notify pgrst,'reload schema';

