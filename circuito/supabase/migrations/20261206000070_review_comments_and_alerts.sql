alter table circuito.vendor_ratings
  add column comment text check (length(comment) between 1 and 600),
  add column created_at timestamptz not null default now();
alter table circuito.market_ratings
  add column comment text check (length(comment) between 1 and 600),
  add column created_at timestamptz not null default now();
create index vendor_rating_comments on circuito.vendor_ratings(target,created_at desc,reviewer)
  where comment is not null;
create index market_rating_comments on circuito.market_ratings(target,created_at desc,reviewer)
  where comment is not null;

create function circuito.check_public_text(p_text text) returns void
language plpgsql immutable set search_path='' as $$
declare content text:=regexp_replace(translate(lower(p_text), 'áàãâéêíóôõúüç', 'aaaaeeiooouuc'), '[^a-z0-9]+', ' ', 'g');
begin
  if content ~ '\m(kill yourself|mate se|heil hitler|gas the jews|morte aos judeus|death to all jews)\M' then
    raise exception 'content_not_allowed';
  end if;
end $$;

create or replace function circuito.screen_listing_text() returns trigger
language plpgsql set search_path='' as $$
begin
  perform circuito.check_public_text(concat_ws(' ',new.title,new.note));
  return new;
end $$;

create function public.circuito_rate(p_kind text,p_target uuid,p_stars integer,p_comment text) returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid:=circuito.actor(); owner uuid;
  message text:=nullif(regexp_replace(p_comment,'^[[:space:]]+|[[:space:]]+$','','g'),'');
begin
  if p_stars is null or p_stars not between 1 and 5 then raise exception 'invalid_rating'; end if;
  if length(message)>600 then raise exception 'invalid_review_comment'; end if;
  perform circuito.check_public_text(message);
  if p_kind='market' then
    select m.owner_id into owner from circuito.markets m
    where m.id=p_target and m.published and circuito.can_view_owner(m.owner_id);
  elsif p_kind='vendor' then
    select v.owner_id into owner from circuito.vendors v where v.id=p_target and circuito.vendor_public(v.id);
  end if;
  if owner is null then raise exception 'profile_unavailable'; end if;
  if owner=actor then raise exception 'own_rating'; end if;

  if p_kind='market' then
    insert into circuito.market_ratings as r(target,reviewer,stars,comment) values(p_target,actor,p_stars,message)
    on conflict (target,reviewer) do update set comment=excluded.comment,created_at=now()
      where r.stars=excluded.stars and r.comment is null and excluded.comment is not null;
  else
    insert into circuito.vendor_ratings as r(target,reviewer,stars,comment) values(p_target,actor,p_stars,message)
    on conflict (target,reviewer) do update set comment=excluded.comment,created_at=now()
      where r.stars=excluded.stars and r.comment is null and excluded.comment is not null;
  end if;
  if not found then raise exception 'rating_exists'; end if;
end $$;

create or replace function public.circuito_rate(p_kind text,p_target uuid,p_stars integer) returns void
language sql security definer set search_path='' as $$
  select public.circuito_rate(p_kind,p_target,p_stars,null)
$$;

create function public.circuito_review_comments(p_kind text,p_target uuid,p_offset integer default 0) returns jsonb
language sql stable security definer set search_path='' as $$
  with visible as (
    select r.stars,r.comment,r.created_at,r.reviewer
    from circuito.vendor_ratings r join circuito.vendors v on v.id=r.target
    where p_kind='vendor' and v.id=p_target and circuito.can_read_vendor(v)
      and r.comment is not null and circuito.can_view_owner(r.reviewer)
    union all
    select r.stars,r.comment,r.created_at,r.reviewer
    from circuito.market_ratings r join circuito.markets m on m.id=r.target
    where p_kind='market' and m.id=p_target and circuito.can_read_market(m)
      and r.comment is not null and circuito.can_view_owner(r.reviewer)
  ), page as (
    select stars,comment,created_at,row_number() over(order by created_at desc,reviewer) as position
    from visible
    order by created_at desc,reviewer offset greatest(0,coalesce(p_offset,0)) limit 21
  )
  select jsonb_build_object('more',count(*)>20,'mineHasComment',exists(select 1 from visible where reviewer=auth.uid()),
    'items',coalesce(jsonb_agg(jsonb_build_object('comment',comment,'stars',stars,'created_at',created_at) order by position)
      filter (where position<=greatest(0,coalesce(p_offset,0))::bigint+20),'[]'))
  from page
$$;

alter table circuito.notifications drop constraint notifications_kind_check;
alter table circuito.notifications alter column market_id drop not null,
  alter column market_name drop not null, alter column listing_id drop not null,
  add column rating_stars integer,
  add constraint notifications_kind_payload check (
    (kind in ('application_received','application_approved') and market_id is not null
      and market_name is not null and listing_id is not null and rating_stars is null)
    or (kind='vendor_rating' and market_id is null and market_name is null and listing_id is null
      and rating_stars is not null and rating_stars between 1 and 5)
  );

create function circuito.notify_vendor_rating() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if auth.uid()=new.reviewer then
    insert into circuito.notifications(recipient_id,sender_id,kind,vendor_id,vendor_name,rating_stars,event_transaction)
      select v.owner_id,new.reviewer,'vendor_rating',v.id,v.name,new.stars,pg_current_xact_id()::text
      from circuito.vendors v where v.id=new.target and v.owner_id<>new.reviewer;
  end if;
  return new;
end $$;
create trigger notify_vendor_rating after insert on circuito.vendor_ratings
for each row execute function circuito.notify_vendor_rating();

-- The old signatures expose only applications, which older clients know how to open.
create function circuito.receives_notification(p_kind text,p_include_ratings boolean) returns boolean
language sql stable set search_path='' as $$
  select p_kind=circuito.notification_kind() or
    (p_include_ratings and p_kind='vendor_rating' and circuito.active_role()='vendor')
$$;

create function public.circuito_notification_count(p_include_ratings boolean)
returns integer language sql stable security definer set search_path='' as $$
  select count(*)::integer from circuito.notifications n
  where n.recipient_id=circuito.actor() and circuito.receives_notification(n.kind,p_include_ratings)
    and n.read_at is null and circuito.can_view_owner(n.sender_id)
$$;
create function public.circuito_notifications(p_include_ratings boolean,p_before text default null)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',n.id::text,'kind',n.kind,'market_id',n.market_id,
    'market_name',n.market_name,'vendor_id',n.vendor_id,'vendor_name',n.vendor_name,'listing_id',n.listing_id,
    'listing_title',n.listing_title,'rating_stars',n.rating_stars,'created_at',n.created_at,'read',n.read_at is not null)
    order by n.id desc),'[]')
  from (
    select * from circuito.notifications n
    where n.recipient_id=circuito.actor() and circuito.receives_notification(n.kind,p_include_ratings)
      and (p_before is null or n.id<p_before::bigint) and circuito.can_view_owner(n.sender_id)
    order by n.id desc limit 26
  ) n
$$;
create function public.circuito_read_notification(p_id text,p_include_ratings boolean)
returns void language sql security definer set search_path='' as $$
  update circuito.notifications n set read_at=now()
  where n.id=p_id::bigint and n.recipient_id=circuito.actor() and circuito.receives_notification(n.kind,p_include_ratings)
    and n.read_at is null and circuito.can_view_owner(n.sender_id)
$$;

revoke all on function circuito.notify_vendor_rating(),circuito.receives_notification(text,boolean),
  circuito.check_public_text(text) from public,anon,authenticated;
revoke all on function public.circuito_rate(text,uuid,integer,text),public.circuito_review_comments(text,uuid,integer),
  public.circuito_notification_count(boolean),public.circuito_notifications(boolean,text),
  public.circuito_read_notification(text,boolean) from public,anon,authenticated;
grant execute on function public.circuito_review_comments(text,uuid,integer) to anon,authenticated;
grant execute on function public.circuito_rate(text,uuid,integer,text),public.circuito_notification_count(boolean),
  public.circuito_notifications(boolean,text),public.circuito_read_notification(text,boolean) to authenticated;
