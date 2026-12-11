create table circuito.invite_registrations (
  owner_id uuid references auth.users on delete cascade,
  request_id uuid,
  vendor_id uuid not null unique references circuito.vendors on delete cascade,
  invitation_id uuid not null,
  token_hash bytea,
  outcome text not null default 'pending',
  primary key(owner_id,request_id)
);
revoke all on circuito.invite_registrations from public,anon,authenticated;

-- Booking failure rolls back only the booking attempt. The profile can still be published.
create function circuito.complete_invite_registration(p_vendor uuid) returns void
language plpgsql security definer set search_path='' as $$
declare registration circuito.invite_registrations; booking_result text;
begin
  select * into registration from circuito.invite_registrations where vendor_id=p_vendor and
    invite_registrations.outcome='pending' for update;
  if not found then return; end if;
  begin
    perform circuito.decide_private_invite(registration.invitation_id,registration.token_hash,'accept',p_vendor,registration.owner_id);
    booking_result:='confirmed';
  exception when raise_exception then
    booking_result:=sqlerrm;
  end;
  update circuito.invite_registrations set outcome=booking_result,token_hash=null where vendor_id=p_vendor;
end $$;

create function circuito.complete_invited_vendor_publication() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.published and not old.published then perform circuito.complete_invite_registration(new.id); end if;
  return new;
end $$;
create trigger complete_invited_vendor_publication after update of published on circuito.vendors
for each row execute function circuito.complete_invited_vendor_publication();

create function public.circuito_register_invited_vendor(p_data jsonb,p_invitation uuid,p_token text,p_request uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor uuid:=circuito.require_role('vendor'); saved uuid; digest bytea; bound_vendor uuid;
begin
  if p_request is null or p_invitation is null then raise exception 'invalid_selection'; end if;
  perform pg_advisory_xact_lock(hashtextextended('invite-registration/' || actor::text || '/' || p_request::text,0));
  select vendor_id into saved from circuito.invite_registrations where owner_id=actor and request_id=p_request;
  if found then return saved; end if;
  if p_token ~ '^[0-9a-f]{64}$' then digest:=sha256(convert_to(p_token,'UTF8')); end if;
  select vendor_id into bound_vendor from circuito.private_invitations where id=p_invitation;
  if bound_vendor is not null then raise exception 'private_invite_unavailable'; end if;
  saved:=public.circuito_save_profile('vendor',null,p_data);
  insert into circuito.invite_registrations(owner_id,request_id,vendor_id,invitation_id,token_hash)
  values(actor,p_request,saved,p_invitation,digest);
  if exists(select 1 from circuito.vendors where id=saved and published) then
    perform circuito.complete_invite_registration(saved);
  end if;
  return saved;
end $$;

create function public.circuito_invite_registration_outcome(p_vendor uuid) returns text
language sql stable security definer set search_path='' as $$
  select outcome from circuito.invite_registrations where vendor_id=p_vendor and owner_id=circuito.require_role('vendor')
$$;
revoke all on function circuito.complete_invite_registration(uuid),circuito.complete_invited_vendor_publication(),
  public.circuito_register_invited_vendor(jsonb,uuid,text,uuid),public.circuito_invite_registration_outcome(uuid)
  from public,anon,authenticated;
grant execute on function public.circuito_register_invited_vendor(jsonb,uuid,text,uuid),
  public.circuito_invite_registration_outcome(uuid) to authenticated;
