-- New profiles publish on save. Only corrections to profiles already held by
-- moderation need a new approval.
create or replace function circuito.queue_profile_review() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' or auth.uid() is distinct from new.owner_id then return new; end if;
  -- Preserve moderator decisions, including decisions on their own profiles.
  if new.review_ticket is distinct from old.review_ticket then return new; end if;
  if not old.review_rejected and old.review_ticket is null then return new; end if;

  new.published := false;
  if circuito.profile_review_fields(to_jsonb(new)) = circuito.profile_review_fields(to_jsonb(old)) then
    return new;
  end if;

  if not exists (
    select 1 from circuito.reports r
    where (tg_table_name = 'markets' and r.market_id = new.id)
       or (tg_table_name = 'vendors' and r.vendor_id = new.id)
  ) then return new; end if;

  new.review_ticket := gen_random_uuid();
  new.review_requested_at := now();
  new.review_rejected := false;
  return new;
end $$;

-- Release submissions parked by the old prepublication queue. Keep any
-- already-reported or rejected profile and any suspended account unchanged.
update circuito.markets m
set published = true, review_ticket = null, review_requested_at = null
where m.review_ticket is not null and not m.review_rejected
  and not exists (select 1 from circuito.reports r where r.market_id = m.id)
  and not exists (select 1 from circuito.suspended_accounts s where s.user_id = m.owner_id);

update circuito.vendors v
set published = true, review_ticket = null, review_requested_at = null
where v.review_ticket is not null and not v.review_rejected
  and not exists (select 1 from circuito.reports r where r.vendor_id = v.id)
  and not exists (select 1 from circuito.suspended_accounts s where s.user_id = v.owner_id);
