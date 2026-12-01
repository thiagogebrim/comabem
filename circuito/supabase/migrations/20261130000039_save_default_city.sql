create function public.circuito_save_default_city(p_city integer default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=circuito.actor();
begin
 update circuito.account_roles set city_id=p_city where account_id=actor;
 if not found then raise exception 'role_required'; end if;
 return public.circuito_account_profile();
end $$;
revoke all on function public.circuito_save_default_city(integer) from public,anon,authenticated;
grant execute on function public.circuito_save_default_city(integer) to authenticated;
