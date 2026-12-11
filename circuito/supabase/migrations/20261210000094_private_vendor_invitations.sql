create table circuito.private_invitations (
  id uuid primary key default gen_random_uuid(),
  market_id uuid not null references circuito.markets on delete cascade,
  vendor_id uuid references circuito.vendors on delete cascade,
  token_hash bytea unique,
  date_ids uuid[] not null,
  dates jsonb not null,
  cadence jsonb,
  category text not null,
  fee_cents integer,
  fee_frequency text not null,
  note text not null,
  status text not null default 'pending' check(status in ('pending','accepted','declined','revoked')),
  accepted_by uuid references auth.users on delete cascade,
  booking_id uuid references circuito.openings on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  check ((vendor_id is null) <> (token_hash is null))
);
create index private_invites_by_market on circuito.private_invitations(market_id,created_at desc);
create index private_invites_by_vendor on circuito.private_invitations(vendor_id,created_at desc);
create index invite_vendor_phone on circuito.vendors(phone) where published;
create table circuito.private_link_declines (
  invitation_id uuid references circuito.private_invitations on delete cascade,
  recipient_id uuid references auth.users on delete cascade,
  primary key (invitation_id,recipient_id)
);
revoke all on circuito.private_invitations,circuito.private_link_declines from public,anon,authenticated;

create function circuito.invite_dates(p_ids uuid[]) returns jsonb language sql stable set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'day',day,'starts',starts,'ends',ends) order by day,id),'[]')
  from circuito.occurrences where id=any(p_ids) and not canceled
$$;

create function circuito.invite_cadence(p_market uuid) returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object('frequency',frequency,'weekdays',weekdays,'month_days',month_days,'starts',starts,'ends',ends,
    'first_day',first_day,'last_day',last_day) from circuito.schedules where market_id=p_market
$$;

create function circuito.invite_status(i circuito.private_invitations,m circuito.markets) returns text
language sql stable set search_path='' as $$
  select case
    when i.status<>'pending' then i.status
    when exists(select 1 from circuito.private_link_declines where invitation_id=i.id and recipient_id=auth.uid())
      then 'declined'
    when i.expires_at<=now() or not m.published or circuito.invite_dates(i.date_ids)<>i.dates
      or (i.cadence is not null and circuito.invite_cadence(m.id) is distinct from i.cadence)
      or exists(select 1 from circuito.occurrences d where id=any(i.date_ids) and circuito.ended(d.day,d.ends,m.city_id))
    then 'expired' else 'pending' end
$$;

create function circuito.invite_json(i circuito.private_invitations,m circuito.markets,p_private boolean) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',i.id,'market_id',m.id,'market',m.name,'city',
    (select jsonb_build_object('id',city.id,'name',city.name,'state',city.state) from public.municipalities city where id=m.city_id),
    'vendor_id',case when p_private then i.vendor_id end,
    'vendor',(select name from circuito.vendors where id=i.vendor_id and p_private),
    'status',circuito.invite_status(i,m),'dates',i.dates,'cadence',i.cadence,'category',i.category,
    'fee_cents',i.fee_cents,'fee_frequency',i.fee_frequency,'note',case when p_private then i.note end,
    'expires_at',i.expires_at,'booking_id',case when p_private then i.booking_id end)
$$;

create function public.circuito_invite_vendor_search(p_market uuid,p_query text,p_phone text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=circuito.require_role('admin'); search text:=btrim(coalesce(p_query,''));
begin
  if not exists(select 1 from circuito.markets where id=p_market and owner_id=actor and published)
    then raise exception 'profile_unavailable'; end if;
  if char_length(search)>80 or (p_phone is not null and p_phone !~ '^[0-9]{11,13}$')
    or (p_phone is null and char_length(search)<2) then return '[]'; end if;
  return coalesce((select jsonb_agg(to_jsonb(item) order by item.name,item.id) from (
    select v.id,v.name,jsonb_build_object('id',c.id,'name',c.name,'state',c.state) as city
    from circuito.vendors v join public.municipalities c on c.id=v.city_id
    where v.published and circuito.can_view_owner(v.owner_id)
      and case when p_phone is not null then v.phone=p_phone else strpos(lower(v.name),lower(search))>0 end
    order by v.name,v.id limit 20
  ) item),'[]');
end $$;

create function public.circuito_create_private_invite(p_market uuid,p_request uuid,p_dates uuid[],p_recurring boolean,p_category text,
  p_fee integer,p_frequency text,p_note text,p_vendor uuid,p_token text)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor uuid:=circuito.require_role('admin'); dates uuid[]; cadence jsonb; saved uuid; invite circuito.private_invitations;
  token_digest bytea; description text:=btrim(coalesce(p_note,''));
begin
  if p_request is null or p_category is null or not (p_category='any' or p_category=any(circuito.profile_categories()))
    or (p_vendor is null)=(p_token is null) or (p_token is not null and p_token !~ '^[0-9a-f]{64}$')
    then raise exception 'invalid_selection'; end if;
  if not exists(select 1 from circuito.markets where id=p_market and owner_id=actor and published)
    then raise exception 'profile_unavailable'; end if;
  perform pg_advisory_xact_lock(hashtextextended('invite/' || p_request::text,0));
  if p_token is not null then token_digest:=sha256(convert_to(p_token,'UTF8')); end if;
  select * into invite from circuito.private_invitations where id=p_request;
  if found then
    if invite.market_id=p_market and invite.vendor_id is not distinct from p_vendor and invite.token_hash is not distinct from token_digest
      and (invite.date_ids,invite.cadence is not null,invite.category,invite.fee_cents,invite.fee_frequency,invite.note)
        is not distinct from (p_dates,p_recurring,p_category,p_fee,p_frequency,description)
      then return invite.id; end if;
    raise exception 'batch_request_changed';
  end if;
  dates:=circuito.validate_roster_terms(p_market,p_dates,p_recurring,p_fee,p_frequency,description);
  if p_recurring then cadence:=circuito.invite_cadence(p_market); end if;
  if p_vendor is not null and not exists(select 1 from circuito.vendors
    where id=p_vendor and published and circuito.can_view_owner(owner_id))
    then raise exception 'profile_unavailable'; end if;
  insert into circuito.private_invitations (id,market_id,vendor_id,token_hash,date_ids,dates,cadence,category,fee_cents,fee_frequency,note,expires_at)
  values(p_request,p_market,p_vendor,token_digest,dates,circuito.invite_dates(dates),cadence,p_category,p_fee,p_frequency,
    description,now()+interval '7 days') returning id into saved;
  return saved;
end $$;

create function public.circuito_private_invites(p_market uuid default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=circuito.require_role(case when p_market is null then 'vendor' else 'admin' end);
begin
  return coalesce((select jsonb_agg(item.payload order by item.created_at desc,item.id) from (
    select i.id,i.created_at,circuito.invite_json(i,m,true) payload
    from circuito.private_invitations i join circuito.markets m on m.id=i.market_id
    left join circuito.vendors v on v.id=i.vendor_id
    where (p_market=m.id and m.owner_id=actor)
      or (p_market is null and (v.owner_id=actor or i.accepted_by=actor) and circuito.can_view_owner(m.owner_id))
    order by i.created_at desc,i.id limit 100
  ) item),'[]');
end $$;

create function public.circuito_private_invite(p_token text) returns jsonb
language sql stable security definer set search_path='' as $$
  select circuito.invite_json(i,m,circuito.active_role()='vendor')
  from circuito.private_invitations i join circuito.markets m on m.id=i.market_id
  where p_token ~ '^[0-9a-f]{64}$' and i.token_hash=sha256(convert_to(p_token,'UTF8'))
    and m.published and circuito.can_view_owner(m.owner_id)
    and (i.status<>'accepted' or i.accepted_by=auth.uid())
$$;

create function circuito.decide_private_invite(p_id uuid,p_digest bytea,p_action text,p_vendor uuid,actor uuid)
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
    return null;
  end if;
  if exists(select 1 from circuito.suspended_accounts where user_id in (actor,m.owner_id))
    or exists(select 1 from circuito.profile_blocks where (viewer,profile_owner) in ((actor,m.owner_id),(m.owner_id,actor)))
    then raise exception 'private_invite_unavailable'; end if;
  if i.vendor_id is null and i.token_hash is distinct from p_digest then raise exception 'private_invite_unavailable'; end if;
  if i.vendor_id is not null and not exists(select 1 from circuito.vendors where id=i.vendor_id and owner_id=actor)
    then raise exception 'private_invite_unavailable'; end if;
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

  for d in select * from circuito.occurrences where id=any(days) order by day,id loop
    slot:=booking;
    if d.id<>anchor.id then
      insert into circuito.openings(occurrence_id,category,spots,fee_cents,fee_frequency,note,closed,series_opening_id,invite_only)
        values(d.id,i.category,1,i.fee_cents,i.fee_frequency,i.note,true,booking,true) returning id into slot;
    end if;
    insert into circuito.participations(opening_id,vendor_id,status) values(slot,v.id,'confirmed');
  end loop;
  update circuito.private_invitations set status='accepted',accepted_by=actor,booking_id=booking where id=i.id;
  return booking;
end $$;

create function public.circuito_decide_private_invite(p_id uuid,p_token text,p_action text,p_vendor uuid default null)
returns uuid language sql security definer set search_path='' as $$
  select circuito.decide_private_invite(p_id,
    case when p_token ~ '^[0-9a-f]{64}$' then sha256(convert_to(p_token,'UTF8')) end,
    p_action,p_vendor,circuito.require_role(case when p_action='revoke' then 'admin' else 'vendor' end))
$$;

-- Private slots use the same roster rows as public bookings. Applications can never target them.
create function circuito.reject_private_applications() returns trigger language plpgsql set search_path='' as $$
begin
  if new.status='applied' and exists(
    select 1 from circuito.openings o join circuito.openings root on root.id=coalesce(o.series_opening_id,o.id)
    where o.id=new.opening_id and root.invite_only
  ) then raise exception 'opening_unavailable'; end if;
  return new;
end $$;
create trigger reject_private_applications before insert or update of status on circuito.participations
for each row execute function circuito.reject_private_applications();

revoke all on function circuito.invite_dates(uuid[]),circuito.invite_cadence(uuid),
  circuito.invite_status(circuito.private_invitations,circuito.markets),
  circuito.invite_json(circuito.private_invitations,circuito.markets,boolean),circuito.reject_private_applications(),
  circuito.decide_private_invite(uuid,bytea,text,uuid,uuid),
  public.circuito_invite_vendor_search(uuid,text,text),
  public.circuito_create_private_invite(uuid,uuid,uuid[],boolean,text,integer,text,text,uuid,text),
  public.circuito_private_invites(uuid),public.circuito_private_invite(text),
  public.circuito_decide_private_invite(uuid,text,text,uuid)
  from public,anon,authenticated;
grant execute on function public.circuito_invite_vendor_search(uuid,text,text),
  public.circuito_create_private_invite(uuid,uuid,uuid[],boolean,text,integer,text,text,uuid,text),
  public.circuito_private_invites(uuid),public.circuito_decide_private_invite(uuid,text,text,uuid) to authenticated;
grant execute on function public.circuito_private_invite(text) to anon,authenticated;
