alter table circuito.vendors add column product_descriptions text[] not null default '{}';
alter function public.circuito_save_profile(text,uuid,jsonb) rename to circuito_save_profile_base;
revoke all on function public.circuito_save_profile_base(text,uuid,jsonb) from public,anon,authenticated;
create function public.circuito_save_profile(p_kind text,p_id uuid,p_data jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare result uuid; descriptions text[];
begin
  result:=public.circuito_save_profile_base(p_kind,p_id,p_data);
  if p_kind='vendor' then
    select coalesce(array_agg(value order by ord),'{}') into descriptions
      from jsonb_array_elements_text(coalesce(p_data->'product_descriptions','[]'::jsonb)) with ordinality t(value,ord);
    if cardinality(descriptions)>100 or exists(select 1 from unnest(descriptions) d where length(d)>2000) then raise exception 'invalid_photos'; end if;
    update circuito.vendors set product_descriptions=descriptions where id=result and owner_id=auth.uid();
  end if;
  return result;
end $$;
revoke all on function public.circuito_save_profile(text,uuid,jsonb) from public,anon;
grant execute on function public.circuito_save_profile(text,uuid,jsonb) to authenticated;
