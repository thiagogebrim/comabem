-- Existing registrations keep rating alerts. New registrations start with the kinds the user selects.
alter table circuito.push_devices
  alter column token drop not null,
  add column alert_kinds text[] not null default array['vendor_rating']
    check (alert_kinds <@ array['vendor_rating','application_approved','application_received']);

create function circuito.push_alert_kinds(p_role text) returns text[]
language sql immutable set search_path='' as $$
  select case p_role when 'vendor' then array['vendor_rating','application_approved']
    when 'admin' then array['application_received'] else '{}'::text[] end
$$;

create function public.circuito_push_alert_preferences(p_device uuid,p_recipient uuid,p_role text)
returns text[] language plpgsql stable security definer set search_path='' as $$
declare viewer uuid:=circuito.require_role(p_role);
begin
  if viewer is distinct from p_recipient or p_device is null or cardinality(circuito.push_alert_kinds(p_role))=0 then
    raise exception 'invalid_selection';
  end if;
  return array(select kind from circuito.push_devices d cross join lateral unnest(d.alert_kinds) kind
    where d.id=p_device and d.recipient_id=viewer and kind=any(circuito.push_alert_kinds(p_role)));
end $$;

create function public.circuito_configure_push_alerts(p_device uuid,p_recipient uuid,p_role text,
  p_language text,p_kinds text[],p_token text)
returns void language plpgsql security definer set search_path='' as $$
declare
  viewer uuid:=circuito.require_role(p_role);
  supported text[]:=circuito.push_alert_kinds(p_role);
  selected text[]:=array(select kind from unnest(supported) kind where kind=any(p_kinds));
begin
  if viewer is distinct from p_recipient or p_device is null or cardinality(supported)=0
    or p_language is null or p_language not in ('pt-BR','en')
    or (p_kinds is not null and (not p_kinds <@ supported or cardinality(p_kinds)<>cardinality(selected)))
    or (p_token is not null and p_token !~ '^(Expo|Exponent)PushToken\[[A-Za-z0-9_-]{10,100}\]$') then
    raise exception 'invalid_selection';
  end if;

  if p_token is not null then perform pg_advisory_xact_lock(hashtextextended(p_token,0)); end if;
  if p_kinds is null then
    -- Token refresh and permission revocation preserve choices and never transfer the installation.
    if exists(select 1 from circuito.push_devices where id=p_device and recipient_id=viewer) then
      delete from circuito.push_devices where token=p_token and id<>p_device;
      update circuito.push_devices set token=p_token,language=p_language where id=p_device and recipient_id=viewer;
    end if;
  elsif p_token is null then
    -- Turning off an alert must work even after the device permission is revoked.
    update circuito.push_devices d set language=p_language,
      alert_kinds=array(select kind from unnest(d.alert_kinds) kind where not(kind=any(supported))) || selected
    where id=p_device and recipient_id=viewer and selected <@ d.alert_kinds;
    if not found and cardinality(selected)>0 then raise exception 'invalid_selection'; end if;
  else
    delete from circuito.push_devices where token=p_token and id<>p_device;
    insert into circuito.push_devices(id,recipient_id,token,language,alert_kinds)
      values (p_device,viewer,p_token,p_language,selected)
    on conflict (id) do update set recipient_id=excluded.recipient_id,token=excluded.token,language=excluded.language,
      alert_kinds=case when push_devices.recipient_id=viewer then
        array(select kind from unnest(push_devices.alert_kinds) kind where not(kind=any(supported))) || selected
        else selected end
    where push_devices.recipient_id=viewer or push_devices.token=excluded.token;
    if not found then raise exception 'profile_unavailable'; end if;
  end if;
end $$;

create function public.circuito_open_notification_push(p_id text) returns jsonb
language sql security definer set search_path='' as $$
  update circuito.notifications n set read_at=coalesce(n.read_at,now())
  where n.id=p_id::bigint and n.recipient_id=circuito.actor() and circuito.receives_notification(n.kind,true)
    and circuito.can_view_owner(n.sender_id)
  returning jsonb_build_object('kind',n.kind,'market_id',n.market_id,'vendor_id',n.vendor_id,'listing_id',n.listing_id)
$$;

revoke all on function public.circuito_push_alert_preferences(uuid,uuid,text),
  public.circuito_configure_push_alerts(uuid,uuid,text,text,text[],text),public.circuito_open_notification_push(text)
  from public,anon,authenticated;
grant execute on function public.circuito_push_alert_preferences(uuid,uuid,text),
  public.circuito_configure_push_alerts(uuid,uuid,text,text,text[],text),public.circuito_open_notification_push(text)
  to authenticated;

drop trigger queue_vendor_rating_push on circuito.notifications;
drop function circuito.queue_vendor_rating_push();
create function circuito.queue_notification_push() returns trigger
language plpgsql set search_path='' as $$
begin
  insert into circuito.push_deliveries(notification_id,device_id)
  select new.id,d.id from circuito.push_devices d join circuito.account_roles r on r.account_id=d.recipient_id
  where d.recipient_id=new.recipient_id and d.token is not null and new.kind=any(d.alert_kinds)
    and new.kind=any(circuito.push_alert_kinds(r.role));
  return new;
end $$;
create trigger queue_notification_push after insert on circuito.notifications
  for each row execute function circuito.queue_notification_push();
revoke all on function circuito.queue_notification_push(),circuito.push_alert_kinds(text) from public,anon,authenticated;

-- Keep the existing scheduled worker and apply saved preferences again before delivery.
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
    select p.*,d.token,d.language,n.recipient_id,n.kind,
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
            when 'application_approved' then 'application-approved' else 'vendor-ratings' end,
          'title',case job.kind
            when 'application_received' then case job.language when 'en' then 'New pending application' else 'Nova inscrição pendente' end
            when 'application_approved' then case job.language when 'en' then 'Application accepted' else 'Inscrição aprovada' end
            else case job.language when 'en' then 'New vendor rating' else 'Nova avaliação de expositor' end end,
          'body',case job.kind
            when 'application_received' then case job.language when 'en' then 'Open ComaBem to review the application.' else 'Abra o ComaBem para analisar a inscrição.' end
            when 'application_approved' then case job.language when 'en' then 'Open ComaBem to view the market.' else 'Abra o ComaBem para ver a feira.' end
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
