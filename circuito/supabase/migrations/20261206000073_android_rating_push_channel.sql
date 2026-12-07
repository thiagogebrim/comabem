-- Route Android alerts to the channel created before notification registration.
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
          'channelId','vendor-ratings',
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
