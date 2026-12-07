create table circuito.push_devices (
  id uuid primary key,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  token text not null unique,
  language text not null check (language in ('pt-BR','en'))
);
create index push_devices_recipient on circuito.push_devices(recipient_id);

create table circuito.push_deliveries (
  notification_id bigint not null references circuito.notifications(id) on delete cascade,
  device_id uuid not null references circuito.push_devices(id) on delete cascade,
  stage text not null default 'pending' check (stage in ('pending','send','ticket','receipt','done','failed')),
  due_at timestamptz not null default now(),
  attempts integer not null default 0,
  request_id bigint,
  ticket_id text,
  sent_token text,
  primary key(notification_id,device_id)
);
create index push_deliveries_due on circuito.push_deliveries(due_at) where stage not in ('done','failed');
alter table circuito.push_devices enable row level security;
alter table circuito.push_deliveries enable row level security;
revoke all on circuito.push_devices,circuito.push_deliveries from public,anon,authenticated;

create function public.circuito_register_rating_push(p_device uuid,p_recipient uuid,p_token text,p_language text)
returns void language plpgsql security definer set search_path='' as $$
declare viewer uuid:=circuito.require_role('vendor');
begin
  if p_recipient is distinct from viewer or p_device is null or p_token is null
    or p_token !~ '^(Expo|Exponent)PushToken\[[A-Za-z0-9_-]{10,100}\]$'
    or p_language is null or p_language not in ('pt-BR','en') then
    raise exception 'invalid_selection';
  end if;
  -- Serialize replacement of the Expo token when the same app is reinstalled.
  perform pg_advisory_xact_lock(hashtextextended(p_token,0));
  delete from circuito.push_devices where token=p_token and id<>p_device;
  insert into circuito.push_devices(id,recipient_id,token,language) values (p_device,viewer,p_token,p_language)
    on conflict (id) do update set recipient_id=excluded.recipient_id,token=excluded.token,language=excluded.language
      where push_devices.recipient_id=viewer or push_devices.token=excluded.token;
  if not found then raise exception 'profile_unavailable'; end if;
end $$;

create function public.circuito_unregister_rating_push(p_device uuid,p_recipient uuid)
returns void language sql security definer set search_path='' as $$
  delete from circuito.push_devices where id=p_device and recipient_id=p_recipient and recipient_id=circuito.actor()
$$;

create function public.circuito_open_rating_push(p_id text) returns uuid
language sql security definer set search_path='' as $$
  update circuito.notifications n set read_at=coalesce(n.read_at,now())
  where n.id=p_id::bigint and n.recipient_id=circuito.require_role('vendor')
    and n.kind='vendor_rating' and circuito.can_view_owner(n.sender_id)
  returning n.vendor_id
$$;

revoke all on function public.circuito_register_rating_push(uuid,uuid,text,text),
  public.circuito_unregister_rating_push(uuid,uuid),public.circuito_open_rating_push(text) from public,anon,authenticated;
grant execute on function public.circuito_register_rating_push(uuid,uuid,text,text),
  public.circuito_unregister_rating_push(uuid,uuid),public.circuito_open_rating_push(text) to authenticated;

create function circuito.queue_vendor_rating_push() returns trigger
language plpgsql set search_path='' as $$
begin
  insert into circuito.push_deliveries(notification_id,device_id)
  select new.id,id from circuito.push_devices where recipient_id=new.recipient_id;
  return new;
end $$;
create trigger queue_vendor_rating_push after insert on circuito.notifications
for each row when (new.kind='vendor_rating') execute function circuito.queue_vendor_rating_push();

create function circuito.dispatch_vendor_rating_push() returns void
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
    select p.*,d.token,d.language,n.recipient_id,
      (d.recipient_id=n.recipient_id and ar.role='vendor'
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
          'title',case when job.language='en' then 'New vendor rating' else 'Nova avaliação de expositor' end,
          'body',case when job.language='en' then 'Open ComaBem to see your rating.' else 'Abra o ComaBem para ver sua avaliação.' end,
          'data',jsonb_build_object('type','vendor_rating','id',job.notification_id::text)));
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
      delete from circuito.push_devices where id=job.device_id and token=job.sent_token and recipient_id=job.recipient_id;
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

revoke all on function circuito.queue_vendor_rating_push(),circuito.dispatch_vendor_rating_push() from public,anon,authenticated;

-- Supabase supplies these extensions. Lightweight SQL test databases still exercise registration and queueing.
do $$
begin
  if exists(select 1 from pg_available_extensions where name='pg_cron')
    and exists(select 1 from pg_available_extensions where name='pg_net') then
    create extension if not exists pg_cron;
    create extension if not exists pg_net with schema extensions;
    perform cron.schedule('comabem-vendor-rating-push','30 seconds','select circuito.dispatch_vendor_rating_push()');
  end if;
end $$;
