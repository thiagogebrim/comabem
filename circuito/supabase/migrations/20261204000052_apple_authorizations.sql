create table circuito.apple_authorizations (
  user_id uuid primary key references auth.users on delete cascade,
  refresh_token text not null check (char_length(refresh_token) between 1 and 4096)
);

alter table circuito.apple_authorizations enable row level security;
revoke all on circuito.apple_authorizations from public, anon, authenticated;

create function public.circuito_save_apple_authorization(p_user uuid, p_token text)
returns void language sql security definer set search_path = '' as $$
  insert into circuito.apple_authorizations(user_id, refresh_token) values (p_user, p_token)
  on conflict (user_id) do update set refresh_token = excluded.refresh_token
$$;

create function public.circuito_apple_authorization(p_user uuid)
returns text language sql stable security definer set search_path = '' as $$
  select refresh_token from circuito.apple_authorizations where user_id = p_user
$$;

revoke all on function public.circuito_save_apple_authorization(uuid, text) from public, anon, authenticated;
revoke all on function public.circuito_apple_authorization(uuid) from public, anon, authenticated;
grant execute on function public.circuito_save_apple_authorization(uuid, text) to service_role;
grant execute on function public.circuito_apple_authorization(uuid) to service_role;

create or replace function public.circuito_before_user_created(event jsonb)
returns jsonb language sql stable set search_path = '' as $$
  select case when event #>> '{user,app_metadata,provider}' = 'email' then
    jsonb_build_object('error', jsonb_build_object(
      'http_code', 403, 'message', 'Use sua conta Google ou Apple para criar uma conta no ComaBem.'
    ))
  else '{}'::jsonb end
$$;
