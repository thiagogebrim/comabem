-- Reuse saved media when an edit only changes profile details.
create function public.circuito_update_profile(p_kind text,p_id uuid,p_data jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  viewer uuid:=circuito.require_role(case p_kind when 'market' then 'admin' when 'vendor' then 'vendor' end);
  photos text[];
  descriptions text[];
begin
  if jsonb_typeof(p_data) is distinct from 'object' then raise exception 'invalid_selection'; end if;

  if p_kind='vendor' then
    select v.photos,v.product_descriptions into photos,descriptions
    from circuito.vendors v where v.id=p_id and v.owner_id=viewer for update;
  else
    select m.photos into photos from circuito.markets m where m.id=p_id and m.owner_id=viewer for update;
  end if;
  if not found then raise exception 'profile_unavailable'; end if;

  if not (p_data ? 'photos') then p_data:=p_data||jsonb_build_object('photos',photos); end if;
  if p_kind='vendor' and not (p_data ? 'product_descriptions') then
    p_data:=p_data||jsonb_build_object('product_descriptions',descriptions);
  end if;

  return public.circuito_save_profile(p_kind,p_id,p_data);
end $$;

-- Photo positions reference the row the owner loaded. A concurrent edit invalidates those positions.
create function public.circuito_update_products(p_id uuid,p_version text,p_positions integer[],p_added jsonb,p_descriptions text[]) returns void
language plpgsql security definer set search_path='' as $$
declare
  viewer uuid:=circuito.require_role('vendor');
  existing text[];
  current_version text;
  added text[];
  next_photos text[];
begin
  select v.photos,v.xmin::text into existing,current_version
  from circuito.vendors v where v.id=p_id and v.owner_id=viewer for update;
  if not found then raise exception 'profile_unavailable'; end if;
  if current_version is distinct from p_version then raise exception 'gallery_changed'; end if;

  if p_positions is null or cardinality(p_positions)>100 or cardinality(p_positions) is distinct from cardinality(p_descriptions)
     or exists(select 1 from unnest(p_descriptions) d where length(d)>2000) then
    raise exception 'invalid_photos';
  end if;
  added:=circuito.photos(p_added);
  select array(select case when position>0 then existing[position]
      when position between -cardinality(added) and -1 then added[-position] end
    from unnest(p_positions) with ordinality p(position,idx) order by idx) into next_photos;
  if array_position(next_photos,null) is not null then raise exception 'invalid_photos'; end if;

  update circuito.vendors v set photos=next_photos,product_descriptions=p_descriptions where v.id=p_id and v.owner_id=viewer;
end $$;

revoke all on function public.circuito_update_profile(text,uuid,jsonb),
  public.circuito_update_products(uuid,text,integer[],jsonb,text[]) from public,anon,authenticated;
grant execute on function public.circuito_update_profile(text,uuid,jsonb),
  public.circuito_update_products(uuid,text,integer[],jsonb,text[]) to authenticated;

