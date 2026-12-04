create or replace function public.circuito_before_user_created(event jsonb)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select case when event #>> '{user,app_metadata,provider}' = 'email' then
    jsonb_build_object('error', jsonb_build_object(
      'http_code', 403,
      'message', 'Use sua conta Google para criar uma conta no ComaBem.'
    ))
  else '{}'::jsonb
  end;
$$;

revoke execute on function public.circuito_before_user_created(jsonb) from public, anon, authenticated;
grant execute on function public.circuito_before_user_created(jsonb) to supabase_auth_admin;
