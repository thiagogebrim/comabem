alter table circuito.account_roles add column city_id integer references public.municipalities;
drop function public.circuito_save_account_profile(text,text,text);
create or replace function public.circuito_account_profile() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=circuito.actor();
begin
  return coalesce((select jsonb_build_object('role',role,'name',name,'phone',phone,'city',(select jsonb_build_object('id',c.id,'name',c.name,'state',c.state) from public.municipalities c where c.id=city_id))
    from circuito.account_roles where account_id=actor), '{"role":null,"name":null,"phone":null}'::jsonb);
end $$;

create function public.circuito_save_account_profile(p_role text,p_name text,p_phone text,p_city integer default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=circuito.actor(); full_name text:=btrim(coalesce(p_name,''));
begin
  if p_role is null or p_role not in ('vendor','admin','consumer') then raise exception 'role_required'; end if;
  if char_length(full_name) not between 2 and 100 then raise exception 'invalid_account_name'; end if;
  if p_phone is null or p_phone !~ '^55[1-9][0-9]([2-5][0-9]{7}|9[0-9]{8})$' then raise exception 'invalid_phone'; end if;
  insert into circuito.account_roles(account_id,role,name,phone,city_id) values(actor,p_role,full_name,p_phone,p_city)
    on conflict(account_id) do update set role=excluded.role,name=excluded.name,phone=excluded.phone,city_id=excluded.city_id;
  return public.circuito_account_profile();
end $$;

revoke all on function public.circuito_account_profile(), public.circuito_save_account_profile(text,text,text,integer)
  from public,anon,authenticated;
grant execute on function public.circuito_account_profile(), public.circuito_save_account_profile(text,text,text,integer) to authenticated;
