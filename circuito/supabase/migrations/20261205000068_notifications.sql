create table circuito.notifications (
  id bigint generated always as identity primary key,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('application_received','application_approved')),
  market_id uuid not null,
  market_name text not null,
  vendor_id uuid not null,
  vendor_name text not null,
  listing_id uuid not null,
  listing_title text,
  event_transaction text not null,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  unique (recipient_id,kind,event_transaction,listing_id,vendor_id)
);

alter table circuito.notifications enable row level security;
revoke all on circuito.notifications from public,anon,authenticated;
create index notifications_inbox on circuito.notifications (recipient_id,kind,id desc);
create index notifications_unread on circuito.notifications (recipient_id,kind) where read_at is null;
create index notifications_sender on circuito.notifications (sender_id);

create function circuito.notify_participation()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  event_kind text;
begin
  if tg_op='UPDATE' and old.status=new.status then return new; end if;
  if new.status='applied' then
    event_kind:='application_received';
  elsif tg_op='UPDATE' and old.status='applied' and new.status='confirmed' then
    event_kind:='application_approved';
  else
    return new;
  end if;

  -- A single action can affect several dates of the same listing.
  insert into circuito.notifications(recipient_id,sender_id,kind,market_id,market_name,vendor_id,vendor_name,
    listing_id,listing_title,event_transaction)
  select case when event_kind='application_received' then m.owner_id else v.owner_id end,
    case when event_kind='application_received' then v.owner_id else m.owner_id end,
    event_kind,m.id,m.name,v.id,v.name,root.id,root.title,pg_current_xact_id()::text
  from circuito.openings o join circuito.openings root on root.id=coalesce(o.series_opening_id,o.id)
  join circuito.occurrences d on d.id=o.occurrence_id join circuito.markets m on m.id=d.market_id
  join circuito.vendors v on v.id=new.vendor_id
  where o.id=new.opening_id
  on conflict (recipient_id,kind,event_transaction,listing_id,vendor_id) do nothing;
  return new;
end $$;

create trigger notify_participation after insert or update of status on circuito.participations
  for each row execute function circuito.notify_participation();

create function circuito.notification_kind()
returns text language sql stable set search_path='' as $$
  select case circuito.active_role() when 'admin' then 'application_received' when 'vendor' then 'application_approved' end
$$;

create function public.circuito_notification_count()
returns integer language sql stable security definer set search_path='' as $$
  select count(*)::integer from circuito.notifications n
  where n.recipient_id=circuito.actor() and n.kind=circuito.notification_kind()
    and n.read_at is null and circuito.can_view_owner(n.sender_id)
$$;

create function public.circuito_notifications(p_before text default null)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',n.id::text,'kind',n.kind,'market_id',n.market_id,
    'market_name',n.market_name,'vendor_name',n.vendor_name,'listing_id',n.listing_id,
    'listing_title',n.listing_title,'created_at',n.created_at,'read',n.read_at is not null) order by n.id desc),'[]')
  from (
    select * from circuito.notifications n
    where n.recipient_id=circuito.actor() and n.kind=circuito.notification_kind()
      and (p_before is null or n.id<p_before::bigint) and circuito.can_view_owner(n.sender_id)
    order by n.id desc limit 26
  ) n
$$;

create function public.circuito_read_notification(p_id text)
returns void language sql security definer set search_path='' as $$
  update circuito.notifications n set read_at=now()
  where n.id=p_id::bigint and n.recipient_id=circuito.actor() and n.kind=circuito.notification_kind()
    and n.read_at is null and circuito.can_view_owner(n.sender_id)
$$;

revoke all on function circuito.notify_participation(),circuito.notification_kind() from public,anon,authenticated;
revoke all on function public.circuito_notification_count(),public.circuito_notifications(text),
  public.circuito_read_notification(text) from public,anon;
grant execute on function public.circuito_notification_count(),public.circuito_notifications(text),
  public.circuito_read_notification(text) to authenticated;
