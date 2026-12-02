alter table circuito.markets add column hero_photos text[] not null default '{}';
alter function public.circuito_save_profile(text,uuid,jsonb) rename to circuito_save_profile_vendor_hero;
revoke all on function public.circuito_save_profile_vendor_hero(text,uuid,jsonb) from public,anon,authenticated;
create function public.circuito_save_profile(p_kind text,p_id uuid,p_data jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare result uuid;
begin
  result:=public.circuito_save_profile_vendor_hero(p_kind,p_id,p_data);
  if p_kind='market' and p_data ? 'hero_photos' then
    if jsonb_typeof(p_data->'hero_photos') is distinct from 'array' or jsonb_array_length(p_data->'hero_photos')>10 then raise exception 'invalid_photos'; end if;
    update circuito.markets set hero_photos=circuito.photos(p_data->'hero_photos') where id=result and owner_id=auth.uid();
  end if;
  return result;
end $$;
revoke all on function public.circuito_save_profile(text,uuid,jsonb) from public,anon;
grant execute on function public.circuito_save_profile(text,uuid,jsonb) to authenticated;
