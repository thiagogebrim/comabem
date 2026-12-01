create function public.circuito_delete_market(p_id uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
  delete from circuito.markets where id=p_id and owner_id=circuito.require_role('admin');
  if not found then raise exception 'profile_unavailable'; end if;
end $$;
revoke all on function public.circuito_delete_market(uuid) from public,anon,authenticated;
grant execute on function public.circuito_delete_market(uuid) to authenticated;
