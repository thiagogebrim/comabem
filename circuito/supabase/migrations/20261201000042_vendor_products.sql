create function public.circuito_save_products(p_id uuid,p_photos jsonb,p_descriptions text[]) returns void
language plpgsql security definer set search_path='' as $$
begin
  if cardinality(p_descriptions)>100 or exists(select 1 from unnest(p_descriptions) d where length(d)>2000) then raise exception 'invalid_photos'; end if;
  update circuito.vendors set photos=circuito.photos(p_photos),product_descriptions=coalesce(p_descriptions,'{}')
    where id=p_id and owner_id=circuito.require_role('vendor');
  if not found then raise exception 'profile_unavailable'; end if;
end $$;
revoke all on function public.circuito_save_products(uuid,jsonb,text[]) from public,anon;
grant execute on function public.circuito_save_products(uuid,jsonb,text[]) to authenticated;
