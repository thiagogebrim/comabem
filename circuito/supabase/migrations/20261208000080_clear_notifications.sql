alter table circuito.notifications add column dismissed_at timestamptz;

create function public.circuito_clear_notifications()
returns void language sql security definer set search_path='' as $$
  update circuito.notifications n
  set dismissed_at=now(),read_at=coalesce(n.read_at,now())
  where n.recipient_id=circuito.actor() and n.dismissed_at is null
    and circuito.can_view_owner(n.sender_id)
    and (circuito.receives_notification(n.kind,true) or circuito.receives_cancellation(n.kind))
$$;

revoke all on function public.circuito_clear_notifications() from public,anon,authenticated;
grant execute on function public.circuito_clear_notifications() to authenticated;

create or replace function public.circuito_notifications(p_before text default null)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',n.id::text,'kind',n.kind,'market_id',n.market_id,
    'market_name',n.market_name,'vendor_name',n.vendor_name,'listing_id',n.listing_id,
    'listing_title',n.listing_title,'created_at',n.created_at,'read',n.read_at is not null) order by n.id desc),'[]')
  from (
    select * from circuito.notifications n
    where n.recipient_id=circuito.actor() and n.dismissed_at is null and n.kind=circuito.notification_kind()
      and (p_before is null or n.id<p_before::bigint) and circuito.can_view_owner(n.sender_id)
    order by n.id desc limit 26
  ) n
$$;

create or replace function public.circuito_notifications(p_include_ratings boolean,p_before text default null)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',n.id::text,'kind',n.kind,'market_id',n.market_id,
    'market_name',n.market_name,'vendor_id',n.vendor_id,'vendor_name',n.vendor_name,'listing_id',n.listing_id,
    'listing_title',n.listing_title,'rating_stars',n.rating_stars,'created_at',n.created_at,'read',n.read_at is not null)
    order by n.id desc),'[]')
  from (
    select * from circuito.notifications n
    where n.recipient_id=circuito.actor() and n.dismissed_at is null and circuito.receives_notification(n.kind,p_include_ratings)
      and (p_before is null or n.id<p_before::bigint) and circuito.can_view_owner(n.sender_id)
    order by n.id desc limit 26
  ) n
$$;

create or replace function public.circuito_notifications(p_include_ratings boolean,p_include_cancellations boolean,p_before text)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',n.id::text,'kind',n.kind,'market_id',n.market_id,
    'market_name',n.market_name,'vendor_id',n.vendor_id,'vendor_name',n.vendor_name,'listing_id',n.listing_id,
    'listing_title',n.listing_title,'rating_stars',n.rating_stars,'occurrence_id',n.occurrence_id,'event_day',n.event_day,
    'event_days',n.event_days,'all_bookings',n.all_bookings,
    'created_at',n.created_at,'read',n.read_at is not null) order by n.id desc),'[]')
  from (
    select * from circuito.notifications n
    where n.recipient_id=circuito.actor() and n.dismissed_at is null and circuito.can_view_owner(n.sender_id)
      and (p_before is null or n.id<p_before::bigint)
      and (circuito.receives_notification(n.kind,p_include_ratings)
        or (p_include_cancellations and circuito.receives_cancellation(n.kind)))
    order by n.id desc limit 26
  ) n
$$;
