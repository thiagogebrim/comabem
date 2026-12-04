alter table public.municipalities
  add column country_code text not null default 'BR' check(country_code in ('BR','US'));
-- International catalog IDs use a separate range. Boston is Census place 2507000.
insert into public.municipalities(id,name,state,center_lat,center_lng,country_code)
  values (102507000,'Boston','MA',42.3601,-71.0589,'US');

create function circuito.valid_phone(value text) returns boolean
language sql immutable strict set search_path='' as $$
  select value ~ '^(55[1-9][0-9]([2-5][0-9]{7}|9[0-9]{8})|1[2-9][0-9]{2}[2-9][0-9]{6})$'
$$;

alter table circuito.markets drop constraint markets_phone_check, drop constraint markets_lat_check, drop constraint markets_lng_check,
  add constraint markets_phone_check check(circuito.valid_phone(phone)),
  add constraint markets_lat_check check(lat between -90 and 90),
  add constraint markets_lng_check check(lng between -180 and 180);
alter table circuito.vendors drop constraint vendors_phone_check,
  add constraint vendors_phone_check check(circuito.valid_phone(phone));
alter table circuito.account_roles drop constraint account_roles_phone_check,
  add constraint account_roles_phone_check check(circuito.valid_phone(phone));

create or replace function circuito.zone(city integer) returns text language sql stable set search_path='' as $$
  select case
    when country_code='US' then 'America/New_York'
    when id=2605459 then 'America/Noronha'
    when id in (1300060,1300201,1300607,1301407,1301506,1301650,1301803,1301951,1302306,1303908,1304062) then 'America/Eirunepe'
    when state='AC' then 'America/Rio_Branco' when state='AM' then 'America/Manaus'
    when state='RR' then 'America/Boa_Vista' when state='RO' then 'America/Porto_Velho'
    when state='MT' then 'America/Cuiaba' when state='MS' then 'America/Campo_Grande'
    else 'America/Sao_Paulo' end
  from public.municipalities where id=city
$$;

create or replace function public.circuito_save_account_profile(p_role text,p_name text,p_phone text,p_city integer default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=circuito.actor(); full_name text:=btrim(coalesce(p_name,''));
begin
  if p_role is null or p_role not in ('vendor','admin','consumer') then raise exception 'role_required'; end if;
  if char_length(full_name) not between 2 and 100 then raise exception 'invalid_account_name'; end if;
  if not coalesce(circuito.valid_phone(p_phone),false) then raise exception 'invalid_phone'; end if;
  insert into circuito.account_roles(account_id,role,name,phone,city_id) values(actor,p_role,full_name,p_phone,p_city)
    on conflict(account_id) do update set role=excluded.role,name=excluded.name,phone=excluded.phone,city_id=excluded.city_id;
  return public.circuito_account_profile();
end $$;
