-- Keep older clients on their existing inbox signatures.
alter table circuito.notifications
  drop constraint notifications_kind_payload,
  alter column vendor_id drop not null,
  alter column vendor_name drop not null,
  add column occurrence_id uuid,
  add column event_day date,
  add column event_days date[],
  add column all_bookings boolean,
  add constraint notifications_kind_payload check (
    ((kind in ('application_received','application_approved') and market_id is not null
      and market_name is not null and vendor_id is not null and vendor_name is not null and listing_id is not null
      and rating_stars is null and occurrence_id is null and event_day is null)
    or (kind='vendor_rating' and market_id is null and market_name is null and listing_id is null
      and vendor_id is not null and vendor_name is not null and rating_stars is not null
      and rating_stars between 1 and 5 and occurrence_id is null and event_day is null)
    or (kind in ('market_date_canceled','vendor_booking_canceled') and market_id is not null and market_name is not null
      and listing_id is null and rating_stars is null and occurrence_id is not null and event_day is not null
      and ((kind='market_date_canceled' and vendor_id is null and vendor_name is null)
        or (kind='vendor_booking_canceled' and vendor_id is not null and vendor_name is not null))))
      and event_days is null and all_bookings is null
    or (kind='organizer_booking_canceled' and market_id is not null and market_name is not null
      and vendor_id is not null and vendor_name is not null and listing_id is null and rating_stars is null
      and occurrence_id is null and event_day is null and event_days is not null and all_bookings is not null
      and cardinality(event_days)>0 and (all_bookings or cardinality(event_days)=1))
  );

create unique index notification_market_date_canceled_once on circuito.notifications(recipient_id,occurrence_id,event_transaction)
  where kind='market_date_canceled';
create unique index notification_vendor_booking_canceled_once on circuito.notifications(recipient_id,occurrence_id,vendor_id,event_transaction)
  where kind='vendor_booking_canceled';

create function circuito.notify_market_date_canceled() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  -- save_date marks the occurrence canceled before updating the linked bookings.
  insert into circuito.notifications(recipient_id,sender_id,kind,market_id,market_name,occurrence_id,event_day,event_transaction)
  select distinct v.owner_id,m.owner_id,'market_date_canceled',m.id,m.name,new.id,new.day,pg_current_xact_id()::text
  from circuito.markets m
  join circuito.openings o on o.occurrence_id=new.id
  join circuito.participations p on p.opening_id=o.id
  join circuito.vendors v on v.id=p.vendor_id
  where m.id=new.market_id and m.owner_id=auth.uid() and circuito.active_role()='admin'
    and v.owner_id<>m.owner_id and p.status in ('applied','invited','confirmed')
  on conflict do nothing;
  return new;
end $$;

create trigger notify_market_date_canceled after update of canceled on circuito.occurrences
  for each row when (not old.canceled and new.canceled) execute function circuito.notify_market_date_canceled();

create function circuito.notify_vendor_booking_canceled() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  insert into circuito.notifications(recipient_id,sender_id,kind,market_id,market_name,vendor_id,vendor_name,
    occurrence_id,event_day,event_transaction)
  select m.owner_id,v.owner_id,'vendor_booking_canceled',m.id,m.name,v.id,v.name,d.id,d.day,pg_current_xact_id()::text
  from circuito.openings o join circuito.occurrences d on d.id=o.occurrence_id
  join circuito.markets m on m.id=d.market_id join circuito.vendors v on v.id=new.vendor_id
  where o.id=new.opening_id and not d.canceled and v.owner_id=auth.uid() and circuito.active_role()='vendor'
    and v.owner_id<>m.owner_id
  on conflict do nothing;
  return new;
end $$;

create trigger notify_vendor_booking_canceled after update of status on circuito.participations
  for each row when (old.status='confirmed' and new.status in ('canceled','withdrawn'))
  execute function circuito.notify_vendor_booking_canceled();

create or replace function public.circuito_remove_market_vendor(p_date uuid,p_vendor uuid,p_all boolean)
returns void language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=circuito.require_role('admin');
  market circuito.markets;
  affected_days date[];
begin
  select m.* into market from circuito.markets m join circuito.occurrences d on d.market_id=m.id
  where d.id=p_date and m.owner_id=actor;
  if not found or p_all is null then raise exception 'participation_unavailable'; end if;

  perform 1 from circuito.occurrences d where d.market_id=market.id and (p_all or d.id=p_date)
    and not circuito.ended(d.day,d.ends,market.city_id) order by d.day,d.id for update;

  with canceled as (
    update circuito.participations p set status='canceled',updated_at=now()
    from circuito.openings o join circuito.occurrences d on d.id=o.occurrence_id
    where p.opening_id=o.id and p.vendor_id=p_vendor and p.status='confirmed' and d.market_id=market.id
      and (p_all or d.id=p_date) and not circuito.ended(d.day,d.ends,market.city_id)
    returning d.day
  )
  select array_agg(distinct day order by day) into affected_days from canceled;
  if affected_days is null then raise exception 'participation_unavailable'; end if;

  insert into circuito.notifications(recipient_id,sender_id,kind,market_id,market_name,vendor_id,vendor_name,
    event_days,all_bookings,event_transaction)
  select v.owner_id,actor,'organizer_booking_canceled',market.id,market.name,v.id,v.name,
    affected_days,p_all,pg_current_xact_id()::text
  from circuito.vendors v where v.id=p_vendor and v.owner_id<>actor;
end $$;

create function circuito.receives_cancellation(p_kind text) returns boolean
language sql stable set search_path='' as $$
  select case p_kind
    when 'market_date_canceled' then circuito.active_role()='vendor'
    when 'vendor_booking_canceled' then circuito.active_role()='admin'
    when 'organizer_booking_canceled' then circuito.active_role()='vendor'
    else false end
$$;

create function public.circuito_notification_count(p_include_ratings boolean,p_include_cancellations boolean)
returns integer language sql stable security definer set search_path='' as $$
  select count(*)::integer from circuito.notifications n
  where n.recipient_id=circuito.actor() and n.read_at is null and circuito.can_view_owner(n.sender_id)
    and (circuito.receives_notification(n.kind,p_include_ratings)
      or (p_include_cancellations and circuito.receives_cancellation(n.kind)))
$$;

create function public.circuito_notifications(p_include_ratings boolean,p_include_cancellations boolean,p_before text)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',n.id::text,'kind',n.kind,'market_id',n.market_id,
    'market_name',n.market_name,'vendor_id',n.vendor_id,'vendor_name',n.vendor_name,'listing_id',n.listing_id,
    'listing_title',n.listing_title,'rating_stars',n.rating_stars,'occurrence_id',n.occurrence_id,'event_day',n.event_day,
    'event_days',n.event_days,'all_bookings',n.all_bookings,
    'created_at',n.created_at,'read',n.read_at is not null) order by n.id desc),'[]')
  from (
    select * from circuito.notifications n
    where n.recipient_id=circuito.actor() and circuito.can_view_owner(n.sender_id)
      and (p_before is null or n.id<p_before::bigint)
      and (circuito.receives_notification(n.kind,p_include_ratings)
        or (p_include_cancellations and circuito.receives_cancellation(n.kind)))
    order by n.id desc limit 26
  ) n
$$;

create function public.circuito_read_notification(p_id text,p_include_ratings boolean,p_include_cancellations boolean)
returns void language sql security definer set search_path='' as $$
  update circuito.notifications n set read_at=now()
  where n.id=p_id::bigint and n.recipient_id=circuito.actor() and n.read_at is null and circuito.can_view_owner(n.sender_id)
    and (circuito.receives_notification(n.kind,p_include_ratings)
      or (p_include_cancellations and circuito.receives_cancellation(n.kind)))
$$;

create or replace function public.circuito_open_notification_push(p_id text) returns jsonb
language sql security definer set search_path='' as $$
  update circuito.notifications n set read_at=coalesce(n.read_at,now())
  where n.id=p_id::bigint and n.recipient_id=circuito.actor()
    and (circuito.receives_notification(n.kind,true) or circuito.receives_cancellation(n.kind))
    and circuito.can_view_owner(n.sender_id)
  returning jsonb_build_object('kind',n.kind,'market_id',n.market_id,'vendor_id',n.vendor_id,'listing_id',n.listing_id)
    || case when n.occurrence_id is not null then jsonb_build_object('occurrence_id',n.occurrence_id) else '{}'::jsonb end
    || case when n.kind='organizer_booking_canceled' then jsonb_build_object('market_name',n.market_name,
      'vendor_name',n.vendor_name,'event_days',n.event_days,'all_bookings',n.all_bookings) else '{}'::jsonb end
$$;

revoke all on function circuito.notify_market_date_canceled(),circuito.notify_vendor_booking_canceled(),
  circuito.receives_cancellation(text) from public,anon,authenticated;
revoke all on function public.circuito_notification_count(boolean,boolean),
  public.circuito_notifications(boolean,boolean,text),public.circuito_read_notification(text,boolean,boolean)
  from public,anon,authenticated;
grant execute on function public.circuito_notification_count(boolean,boolean),
  public.circuito_notifications(boolean,boolean,text),public.circuito_read_notification(text,boolean,boolean)
  to authenticated;

alter table circuito.push_devices
  drop constraint push_devices_alert_kinds_check,
  add constraint push_devices_alert_kinds_check check (
    alert_kinds <@ array['vendor_rating','application_approved','application_received','market_date_canceled','vendor_booking_canceled','organizer_booking_canceled']
  );

create or replace function circuito.push_alert_kinds(p_role text) returns text[]
language sql immutable set search_path='' as $$
  select case p_role when 'vendor' then array['vendor_rating','application_approved','market_date_canceled','organizer_booking_canceled']
    when 'admin' then array['application_received','vendor_booking_canceled'] else '{}'::text[] end
$$;

create or replace function circuito.dispatch_vendor_rating_push() returns void
language plpgsql security definer set search_path='' as $$
declare job record; response record; result jsonb; error_code text; next_request bigint;
  headers jsonb:='{"Content-Type":"application/json"}'; access_token text;
begin
  -- Expo's optional access token is stored in Vault when push security is enabled.
  if to_regclass('vault.decrypted_secrets') is not null then
    select decrypted_secret into access_token from vault.decrypted_secrets where name='comabem_expo_push_access_token';
    if access_token is not null then headers:=headers||jsonb_build_object('Authorization','Bearer '||access_token); end if;
  end if;

  delete from circuito.push_deliveries where due_at<now()-interval '1 day';
  for job in
    select p.*,d.token,d.language,n.recipient_id,n.kind,n.event_days,n.all_bookings,
      (d.recipient_id=n.recipient_id and d.token is not null and n.kind=any(d.alert_kinds)
        and n.kind=any(circuito.push_alert_kinds(ar.role))
        and not exists(select 1 from circuito.suspended_accounts where user_id in (n.recipient_id,n.sender_id))
        and not exists(select 1 from circuito.profile_blocks
          where (viewer=n.recipient_id and profile_owner=n.sender_id) or (viewer=n.sender_id and profile_owner=n.recipient_id))) as eligible
    from circuito.push_deliveries p join circuito.push_devices d on d.id=p.device_id
    join circuito.notifications n on n.id=p.notification_id
    left join circuito.account_roles ar on ar.account_id=n.recipient_id
    where p.stage not in ('done','failed') and p.due_at<=now()
    order by p.due_at,p.notification_id limit 50 for update of p skip locked
  loop
    if job.eligible is not true then
      update circuito.push_deliveries set stage='failed',sent_token=null
      where notification_id=job.notification_id and device_id=job.device_id;
      continue;
    end if;

    if job.stage='pending' then
      next_request:=net.http_post(url:='https://exp.host/--/api/v2/push/send',headers:=headers,
        body:=jsonb_build_object('to',job.token,'sound','default','ttl',900,
          'channelId',case job.kind when 'application_received' then 'application-received'
            when 'application_approved' then 'application-approved'
            when 'market_date_canceled' then 'market-date-canceled'
            when 'organizer_booking_canceled' then 'organizer-booking-canceled'
            when 'vendor_booking_canceled' then 'vendor-booking-canceled' else 'vendor-ratings' end,
          'title',case job.kind
            when 'application_received' then case job.language when 'en' then 'New pending application' else 'Nova inscrição pendente' end
            when 'application_approved' then case job.language when 'en' then 'Application accepted' else 'Inscrição aprovada' end
            when 'market_date_canceled' then case job.language when 'en' then 'Market date canceled' else 'Data da feira cancelada' end
            when 'organizer_booking_canceled' then case
              when job.all_bookings and job.language='en' then 'All upcoming bookings removed'
              when job.all_bookings then 'Todas as próximas participações removidas'
              when job.language='en' then 'Booking removed by organizer' else 'Participação removida pelo organizador' end
            when 'vendor_booking_canceled' then case job.language when 'en' then 'Vendor booking canceled' else 'Participação cancelada pelo expositor' end
            else case job.language when 'en' then 'New vendor rating' else 'Nova avaliação de expositor' end end,
          'body',case job.kind
            when 'application_received' then case job.language when 'en' then 'Open ComaBem to review the application.' else 'Abra o ComaBem para analisar a inscrição.' end
            when 'application_approved' then case job.language when 'en' then 'Open ComaBem to view the market.' else 'Abra o ComaBem para ver a feira.' end
            when 'market_date_canceled' then case job.language when 'en' then 'Open ComaBem to see which market date was canceled.' else 'Abra o ComaBem para ver a data cancelada.' end
            when 'organizer_booking_canceled' then
              -- Limit the push payload size. The notification details always show every date.
              (select string_agg(to_char(day,case job.language when 'en' then 'MM/DD/YYYY' else 'DD/MM/YYYY' end),', ' order by day)
                from unnest(job.event_days[1:150]) as affected(day))
              || case when cardinality(job.event_days)>150 then
                case job.language when 'en' then ' and ' else ' e mais ' end || (cardinality(job.event_days)-150)::text
                || case job.language when 'en' then ' more' else '' end else '' end
            when 'vendor_booking_canceled' then case job.language when 'en' then 'Open ComaBem to see the booking that was canceled.' else 'Abra o ComaBem para ver a participação cancelada.' end
            else case job.language when 'en' then 'Open ComaBem to see your rating.' else 'Abra o ComaBem para ver sua avaliação.' end end,
          'data',jsonb_build_object('type',job.kind,'id',job.notification_id::text)));
      update circuito.push_deliveries set stage='send',request_id=next_request,attempts=attempts+1,
        sent_token=job.token,due_at=now()+interval '30 seconds'
      where notification_id=job.notification_id and device_id=job.device_id;
      continue;
    end if;

    if job.stage='ticket' then
      next_request:=net.http_post(url:='https://exp.host/--/api/v2/push/getReceipts',headers:=headers,
        body:=jsonb_build_object('ids',jsonb_build_array(job.ticket_id)));
      update circuito.push_deliveries set stage='receipt',request_id=next_request,due_at=now()+interval '30 seconds'
      where notification_id=job.notification_id and device_id=job.device_id;
      continue;
    end if;

    select status_code,content into response from net._http_response where id=job.request_id;
    result:=null;
    if response.status_code between 200 and 299 then
      if job.stage='send' then result:=response.content::jsonb->'data';
      else result:=response.content::jsonb->'data'->job.ticket_id; end if;
    end if;
    error_code:=result->'details'->>'error';
    if error_code='DeviceNotRegistered' then
      update circuito.push_devices set token=null where id=job.device_id and token=job.sent_token and recipient_id=job.recipient_id;
    end if;

    update circuito.push_deliveries set
      stage=case
        when job.stage='send' and result->>'status'='ok' and result->>'id' is not null then 'ticket'
        when job.stage='receipt' and result->>'status'='ok' then 'done'
        when job.stage='receipt' and result is null and job.attempts<4 then 'ticket'
        when job.stage='send' and job.attempts<4 and (response.status_code is null or response.status_code=429
          or response.status_code>=500 or error_code='MessageRateExceeded') then 'pending'
        else 'failed' end,
      ticket_id=case when job.stage='send' then result->>'id' else job.ticket_id end,
      attempts=attempts+case when job.stage='receipt' then 1 else 0 end,
      due_at=now()+case when job.stage='send' and result->>'status'='ok' then interval '15 minutes'
        when job.stage='receipt' then interval '2 minutes' else interval '1 minute' * job.attempts end
    where notification_id=job.notification_id and device_id=job.device_id;
  end loop;
end $$;

