alter table circuito.vendor_ratings
  add column review_id uuid not null default gen_random_uuid() unique,
  add column photo text check (length(photo)<=98304),
  add column content_removed boolean not null default false;
alter table circuito.market_ratings
  add column review_id uuid not null default gen_random_uuid() unique,
  add column photo text check (length(photo)<=98304);

create table circuito.vendor_review_reports (
  id bigint generated always as identity primary key,
  review_id uuid not null references circuito.vendor_ratings(review_id) on delete cascade,
  reporter uuid not null references auth.users on delete cascade,
  reason text not null check (char_length(reason) between 5 and 600),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  unique(review_id,reporter)
);
alter table circuito.vendor_review_reports enable row level security;
revoke all on circuito.vendor_review_reports from public,anon,authenticated;
create index vendor_review_reports_pending on circuito.vendor_review_reports(created_at,id) where resolved_at is null;

create function public.circuito_rate(p_kind text,p_target uuid,p_stars integer,p_comment text,p_photo text) returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid:=circuito.actor(); owner uuid;
  message text:=nullif(regexp_replace(p_comment,'^[[:space:]]+|[[:space:]]+$','','g'),'');
begin
  if p_stars is null or p_stars not between 1 and 5 then raise exception 'invalid_rating'; end if;
  if length(message)>600 then raise exception 'invalid_review_comment'; end if;
  perform circuito.check_public_text(message);
  if p_photo is not null then
    if length(p_photo)>98304 then raise exception 'invalid_review_photo'; end if;
    begin
      perform circuito.photos(jsonb_build_array(p_photo));
    exception when others then
      if sqlerrm='invalid_photos' or sqlstate in ('22021','22023') then raise exception 'invalid_review_photo'; end if;
      raise;
    end;
  end if;

  if p_kind='market' then
    select m.owner_id into owner from circuito.markets m
    where m.id=p_target and m.published and circuito.can_view_owner(m.owner_id);
  elsif p_kind='vendor' then
    select v.owner_id into owner from circuito.vendors v where v.id=p_target and circuito.vendor_public(v.id);
  end if;
  if owner is null then raise exception 'profile_unavailable'; end if;
  if owner=actor then raise exception 'own_rating'; end if;

  if p_kind='market' then
    insert into circuito.market_ratings as r(target,reviewer,stars,comment,photo) values(p_target,actor,p_stars,message,p_photo)
    on conflict (target,reviewer) do update
      set comment=coalesce(r.comment,excluded.comment),photo=coalesce(r.photo,excluded.photo),created_at=now()
      where r.stars=excluded.stars and ((r.comment is null and excluded.comment is not null)
        or (r.photo is null and excluded.photo is not null));
  else
    insert into circuito.vendor_ratings as r(target,reviewer,stars,comment,photo) values(p_target,actor,p_stars,message,p_photo)
    on conflict (target,reviewer) do update
      set comment=coalesce(r.comment,excluded.comment),photo=coalesce(r.photo,excluded.photo),created_at=now()
      where not r.content_removed and r.stars=excluded.stars and ((r.comment is null and excluded.comment is not null)
        or (r.photo is null and excluded.photo is not null));
  end if;
  if not found then raise exception 'rating_exists'; end if;
end $$;

create or replace function public.circuito_rate(p_kind text,p_target uuid,p_stars integer,p_comment text) returns void
language sql security definer set search_path='' as $$
  select public.circuito_rate(p_kind,p_target,p_stars,p_comment,null)
$$;

create function public.circuito_review_comments(p_kind text,p_target uuid,p_offset integer,p_include_photos boolean) returns jsonb
language sql stable security definer set search_path='' as $$
  with visible as (
    select r.review_id,r.stars,r.comment,r.photo,r.content_removed,r.created_at,r.reviewer
    from circuito.vendor_ratings r join circuito.vendors v on v.id=r.target
    where p_kind='vendor' and v.id=p_target and circuito.can_read_vendor(v)
      and circuito.can_view_owner(r.reviewer)
    union all
    select r.review_id,r.stars,r.comment,r.photo,false,r.created_at,r.reviewer
    from circuito.market_ratings r join circuito.markets m on m.id=r.target
    where p_kind='market' and m.id=p_target and circuito.can_read_market(m)
      and circuito.can_view_owner(r.reviewer)
  ), page as (
    select review_id,stars,comment,photo,created_at,
      exists(select 1 from circuito.vendor_review_reports report where report.review_id=visible.review_id
        and p_kind='vendor' and report.reporter=auth.uid()) as reported,
      row_number() over(order by created_at desc,review_id) as position
    from visible
    where not content_removed and (comment is not null or (p_include_photos and photo is not null))
    order by created_at desc,review_id offset greatest(0,coalesce(p_offset,0)) limit 21
  )
  select jsonb_build_object('more',count(*)>20,
    'mineHasComment',exists(select 1 from visible where reviewer=auth.uid() and comment is not null),
    'mineHasPhoto',exists(select 1 from visible where reviewer=auth.uid() and photo is not null),
    'mineContentRemoved',exists(select 1 from visible where reviewer=auth.uid() and content_removed),
    'items',coalesce(jsonb_agg(jsonb_build_object('id',review_id,'comment',comment,
      'photo',case when p_include_photos then photo end,'stars',stars,'created_at',created_at,'reported',reported) order by position)
      filter (where position<=greatest(0,coalesce(p_offset,0))::bigint+20),'[]'))
  from page
$$;

create function public.circuito_report_vendor_review(p_review uuid,p_reason text) returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid:=circuito.require_role('vendor'); reason text:=nullif(trim(p_reason),'');
begin
  if reason is null or length(reason) not between 5 and 600 then raise exception 'invalid_review_report_reason'; end if;
  perform 1 from circuito.vendor_ratings r join circuito.vendors v on v.id=r.target
  where r.review_id=p_review and v.owner_id=actor and not r.content_removed
    and (r.comment is not null or r.photo is not null) and circuito.can_view_owner(r.reviewer)
  for update of r;
  if not found then raise exception 'review_unavailable'; end if;

  insert into circuito.vendor_review_reports(review_id,reporter,reason) values(p_review,actor,reason)
  on conflict (review_id,reporter) do nothing;
end $$;

create function public.circuito_vendor_review_reports() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform circuito.require_moderator();
  return coalesce((select jsonb_agg(to_jsonb(pending) order by pending.id) from (
    select report.id,report.reason,v.name as vendor_name
    from circuito.vendor_review_reports report join circuito.vendor_ratings r on r.review_id=report.review_id
    join circuito.vendors v on v.id=r.target
    where report.resolved_at is null order by report.created_at,report.id limit 30
  ) pending),'[]'::jsonb);
end $$;

create function public.circuito_vendor_review_report(p_id bigint) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  perform circuito.require_moderator();
  select jsonb_build_object('comment',r.comment,'photo',r.photo,'stars',r.stars) into result
  from circuito.vendor_review_reports report join circuito.vendor_ratings r on r.review_id=report.review_id
  where report.id=p_id and report.resolved_at is null;
  if result is null then raise exception 'moderation_changed'; end if;
  return result;
end $$;

create function public.circuito_resolve_vendor_review_report(p_id bigint,p_action text) returns void
language plpgsql security definer set search_path='' as $$
declare target_review uuid;
begin
  perform circuito.require_moderator();
  if p_action is null or p_action not in ('dismiss','remove') then raise exception 'moderation_changed'; end if;
  select report.review_id into target_review from circuito.vendor_review_reports report
  join circuito.vendor_ratings r on r.review_id=report.review_id
  where report.id=p_id and report.resolved_at is null for update of r;
  if not found then raise exception 'moderation_changed'; end if;

  update circuito.vendor_review_reports set resolved_at=now() where id=p_id and resolved_at is null;
  if not found then raise exception 'moderation_changed'; end if;
  if p_action='remove' then
    update circuito.vendor_ratings set comment=null,photo=null,content_removed=true where review_id=target_review;
  end if;
end $$;

revoke all on function public.circuito_rate(text,uuid,integer,text,text),
  public.circuito_review_comments(text,uuid,integer,boolean),public.circuito_report_vendor_review(uuid,text),
  public.circuito_vendor_review_reports(),public.circuito_vendor_review_report(bigint),
  public.circuito_resolve_vendor_review_report(bigint,text) from public,anon,authenticated;
grant execute on function public.circuito_review_comments(text,uuid,integer,boolean) to anon,authenticated;
grant execute on function public.circuito_rate(text,uuid,integer,text,text),public.circuito_report_vendor_review(uuid,text),
  public.circuito_vendor_review_reports(),public.circuito_vendor_review_report(bigint),
  public.circuito_resolve_vendor_review_report(bigint,text) to authenticated;
