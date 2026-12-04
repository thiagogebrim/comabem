create table circuito.moderators (
  user_id uuid primary key references auth.users on delete cascade
);

create table circuito.suspended_accounts (
  user_id uuid primary key references auth.users on delete cascade,
  suspended_at timestamptz not null default now()
);

create table circuito.profile_blocks (
  id uuid primary key default gen_random_uuid(),
  viewer uuid not null references auth.users on delete cascade,
  profile_owner uuid not null references auth.users on delete cascade,
  profile_name text not null,
  kind text not null check (kind in ('market', 'vendor')),
  unique (viewer, profile_owner),
  check (viewer <> profile_owner)
);

alter table circuito.moderators enable row level security;
alter table circuito.suspended_accounts enable row level security;
alter table circuito.profile_blocks enable row level security;
revoke all on circuito.moderators, circuito.suspended_accounts, circuito.profile_blocks
  from public, anon, authenticated;

alter table circuito.markets
  add column review_ticket uuid,
  add column review_requested_at timestamptz,
  add column review_rejected boolean not null default false;
alter table circuito.vendors
  add column review_ticket uuid,
  add column review_requested_at timestamptz,
  add column review_rejected boolean not null default false;

create or replace function circuito.actor() returns uuid
language plpgsql stable set search_path = '' as $$
begin
  if not exists (select 1 from auth.users where id = auth.uid() and email_confirmed_at is not null) then
    raise exception 'account_unavailable';
  end if;
  if exists (select 1 from circuito.suspended_accounts where user_id = auth.uid()) then
    raise exception 'account_suspended';
  end if;
  return auth.uid();
end $$;

create or replace function circuito.active_role() returns text
language sql stable set search_path = '' as $$
  select role from circuito.account_roles where account_id = auth.uid()
    and not exists (select 1 from circuito.suspended_accounts where user_id = auth.uid())
$$;

create function circuito.can_view_owner(p_owner uuid) returns boolean
language sql stable set search_path = '' as $$
  select not exists (select 1 from circuito.suspended_accounts where user_id = p_owner)
    and not exists (
    select 1 from circuito.profile_blocks where
      (viewer = auth.uid() and profile_owner = p_owner)
      or (profile_owner = auth.uid() and viewer = p_owner)
  )
$$;

create function public.circuito_is_moderator() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from circuito.moderators where user_id = auth.uid())
    and not exists (select 1 from circuito.suspended_accounts where user_id = auth.uid())
$$;

create function circuito.require_moderator() returns uuid
language plpgsql stable set search_path = '' as $$
declare moderator uuid := circuito.actor();
begin
  if not public.circuito_is_moderator() then raise exception 'moderator_required'; end if;
  return moderator;
end $$;

create function circuito.profile_review_fields(p_profile jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb)
  from jsonb_each(p_profile) where key in (
    'name', 'description', 'owner_name', 'photos', 'avatar', 'hero_photos',
    'product_descriptions', 'instagram', 'address', 'lat', 'lng', 'city_id'
  )
$$;

create function circuito.queue_profile_review() returns trigger
language plpgsql set search_path = '' as $$
begin
  -- The operator can seed listings and decide reviews through server-only operations.
  if auth.uid() is null or auth.uid() <> new.owner_id then return new; end if;
  if tg_op = 'INSERT' then
    if not new.published then return new; end if;
  else
    -- Review tickets can only be assigned here or changed by the moderator RPC.
    if new.review_ticket is distinct from old.review_ticket then return new; end if;
    if not new.published and old.review_ticket is null then return new; end if;
    if (old.published or old.review_ticket is not null) and
       circuito.profile_review_fields(to_jsonb(new)) = circuito.profile_review_fields(to_jsonb(old)) then
      if old.review_ticket is not null then new.published := false; end if;
      return new;
    end if;
  end if;
  new.published := false;
  new.review_ticket := gen_random_uuid();
  new.review_requested_at := now();
  new.review_rejected := false;
  return new;
end $$;

create trigger queue_market_review before insert or update on circuito.markets
for each row execute function circuito.queue_profile_review();
create trigger queue_vendor_review before insert or update on circuito.vendors
for each row execute function circuito.queue_profile_review();

create function circuito.screen_listing_text() returns trigger
language plpgsql set search_path = '' as $$
declare content text := lower(concat_ws(' ', new.title, new.note));
begin
  content := regexp_replace(translate(content, 'áàãâéêíóôõúüç', 'aaaaeeiooouuc'), '[^a-z0-9]+', ' ', 'g');
  if content ~ '\m(kill yourself|mate se|heil hitler|gas the jews|morte aos judeus|death to all jews)\M' then
    raise exception 'content_not_allowed';
  end if;
  return new;
end $$;

create trigger screen_listing_text before insert or update of title, note on circuito.openings
for each row execute function circuito.screen_listing_text();

create function circuito.review_item(p_kind text, p_profile jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object('kind', p_kind, 'id', p_profile->'id',
    'ticket', p_profile->'review_ticket', 'name', p_profile->'name',
    'description', p_profile->'description', 'address', p_profile->'address',
    'owner_name', p_profile->'owner_name', 'instagram', p_profile->'instagram',
    'avatar', p_profile->'avatar', 'photos', p_profile->'photos',
    'hero_photos', p_profile->'hero_photos', 'product_descriptions', p_profile->'product_descriptions')
$$;

create function public.circuito_moderation_queue() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform circuito.require_moderator();
  return jsonb_build_object(
    'profiles', coalesce((select jsonb_agg(item order by submitted) from (
      select jsonb_build_object('kind', 'market', 'id', m.id, 'name', m.name) item, m.review_requested_at submitted
      from circuito.markets m where m.review_ticket is not null
      union all
      select jsonb_build_object('kind', 'vendor', 'id', v.id, 'name', v.name), v.review_requested_at
      from circuito.vendors v where v.review_ticket is not null
      order by submitted limit 30
    ) pending), '[]'::jsonb),
    'reports', coalesce((select jsonb_agg(item order by created_at) from (
      select jsonb_build_object('id', r.id, 'reason', r.reason, 'created_at', r.created_at,
        'profile', case when r.market_id is not null then jsonb_build_object('kind', 'market', 'id', m.id, 'name', m.name)
                    else jsonb_build_object('kind', 'vendor', 'id', v.id, 'name', v.name) end) item, r.created_at
      from circuito.reports r left join circuito.markets m on m.id = r.market_id
      left join circuito.vendors v on v.id = r.vendor_id where r.resolved_at is null
      order by r.created_at, r.id limit 30
    ) pending), '[]'::jsonb)
  );
end $$;

create function public.circuito_moderation_profile(p_kind text, p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare result jsonb;
begin
  perform circuito.require_moderator();
  if p_kind = 'market' then
    select circuito.review_item(p_kind, to_jsonb(m)) into result from circuito.markets m where m.id = p_id;
  elsif p_kind = 'vendor' then
    select circuito.review_item(p_kind, to_jsonb(v)) into result from circuito.vendors v where v.id = p_id;
  end if;
  if result is null then raise exception 'profile_unavailable'; end if;
  return result;
end $$;

create function public.circuito_review_profile(p_kind text, p_id uuid, p_ticket uuid, p_approve boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform circuito.require_moderator();
  if p_approve is null or p_ticket is null then raise exception 'moderation_changed'; end if;
  if p_kind = 'market' then
    update circuito.markets set published = p_approve, review_ticket = null, review_requested_at = null,
      review_rejected = not p_approve where id = p_id and review_ticket = p_ticket;
  elsif p_kind = 'vendor' then
    update circuito.vendors set published = p_approve, review_ticket = null, review_requested_at = null,
      review_rejected = not p_approve where id = p_id and review_ticket = p_ticket;
  else
    raise exception 'profile_unavailable';
  end if;
  if not found then raise exception 'moderation_changed'; end if;
end $$;

create function public.circuito_resolve_report(p_id bigint, p_action text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  moderator uuid := circuito.require_moderator();
  report circuito.reports;
  target_owner uuid;
begin
  if p_action is null or p_action not in ('dismiss', 'remove', 'suspend') then raise exception 'moderation_changed'; end if;
  select * into report from circuito.reports where id = p_id and resolved_at is null for update;
  if not found then raise exception 'moderation_changed'; end if;
  if p_action = 'remove' then
    if report.market_id is not null then
      update circuito.markets set published = false, review_ticket = null, review_requested_at = null, review_rejected = true
      where id = report.market_id;
    else
      update circuito.vendors set published = false, review_ticket = null, review_requested_at = null, review_rejected = true
      where id = report.vendor_id;
    end if;
  elsif p_action = 'suspend' then
    select coalesce(m.owner_id, v.owner_id) into target_owner
    from circuito.reports r left join circuito.markets m on m.id = r.market_id
    left join circuito.vendors v on v.id = r.vendor_id where r.id = p_id;
    if target_owner is null or target_owner = moderator or
       exists (select 1 from circuito.moderators where user_id = target_owner) then
      raise exception 'account_unavailable';
    end if;
    insert into circuito.suspended_accounts(user_id) values (target_owner) on conflict do nothing;
    update circuito.markets set published = false, review_ticket = null, review_requested_at = null, review_rejected = true
      where owner_id = target_owner;
    update circuito.vendors set published = false, review_ticket = null, review_requested_at = null, review_rejected = true
      where owner_id = target_owner;
  end if;
  update circuito.reports set resolved_at = now() where id = p_id;
end $$;

create function public.circuito_block_profile(p_kind text, p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare account uuid := circuito.actor(); target_owner uuid; target_name text;
begin
  if p_kind = 'market' then
    select owner_id, name into target_owner, target_name from circuito.markets where id = p_id and published;
  elsif p_kind = 'vendor' then
    select owner_id, name into target_owner, target_name from circuito.vendors where id = p_id and published;
  end if;
  if target_owner is null or target_owner = account then raise exception 'profile_unavailable'; end if;
  insert into circuito.profile_blocks(viewer, profile_owner, profile_name, kind)
    values (account, target_owner, target_name, p_kind) on conflict (viewer, profile_owner) do nothing;
end $$;

create function public.circuito_blocked_profiles() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare account uuid := circuito.actor();
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', profile_name, 'kind', kind) order by profile_name)
    from circuito.profile_blocks where viewer = account), '[]'::jsonb);
end $$;

create function public.circuito_unblock_profile(p_id uuid) returns void
language sql security definer set search_path = '' as $$
  delete from circuito.profile_blocks where id = p_id and viewer = circuito.actor()
$$;

revoke all on function public.circuito_is_moderator(), public.circuito_moderation_queue(),
  public.circuito_moderation_profile(text, uuid),
  public.circuito_review_profile(text, uuid, uuid, boolean), public.circuito_resolve_report(bigint, text),
  public.circuito_block_profile(text, uuid), public.circuito_blocked_profiles(),
  public.circuito_unblock_profile(uuid) from public, anon, authenticated;
grant execute on function public.circuito_is_moderator(), public.circuito_moderation_queue(),
  public.circuito_moderation_profile(text, uuid),
  public.circuito_review_profile(text, uuid, uuid, boolean), public.circuito_resolve_report(bigint, text),
  public.circuito_block_profile(text, uuid), public.circuito_blocked_profiles(),
  public.circuito_unblock_profile(uuid) to authenticated;
