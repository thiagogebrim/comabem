alter table circuito.vendors add column avatar text, add column instagram text
  check (instagram is null or instagram ~ '^[a-z0-9_.]{1,30}$');
update circuito.vendors set avatar=photos[1] where avatar is null and cardinality(photos)>0;

create function public.circuito_delete_vendor(p_id uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
  delete from circuito.vendors where id=p_id and owner_id=circuito.actor();
  if not found then raise exception 'profile_unavailable'; end if;
end $$;

revoke all on function public.circuito_delete_vendor(uuid) from public,anon,authenticated;
grant execute on function public.circuito_delete_vendor(uuid) to authenticated;

create or replace function circuito.vendor_json(v circuito.vendors, private boolean default false) returns jsonb
language sql stable set search_path='' as $$
  select (to_jsonb(v)-'owner_id'-'phone'-'photos'-'available_from'-'available_until'-'avatar'-'instagram') ||
    jsonb_build_object('owned',v.owner_id=auth.uid(),'cover',v.avatar,
      'city',(select jsonb_build_object('id',c.id,'name',c.name,'state',c.state) from public.municipalities c where c.id=v.city_id),
      'rating',(select jsonb_build_object('average',round(avg(stars),1),'count',count(*),'mine',max(stars) filter(where reviewer=auth.uid()))
        from circuito.vendor_ratings where target=v.id))
    || case when auth.uid() is not null then jsonb_build_object('instagram',v.instagram) else '{}'::jsonb end
    || case when private and v.owner_id=auth.uid() then
      jsonb_build_object('phone',v.phone,'photos',v.photos,'available_from',v.available_from,'available_until',v.available_until)
      else '{}'::jsonb end
$$;

create or replace function public.circuito_save_profile(p_kind text,p_id uuid,p_data jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare actor uuid:=circuito.actor(); result uuid; pics text[]:=circuito.photos(p_data->'photos'); city integer:=(p_data->>'city_id')::integer;
begin
  if p_kind='market' then
    if p_id is null then
      insert into circuito.markets(owner_id,name,description,category,city_id,address,lat,lng,phone,photos,published)
      values(actor,trim(p_data->>'name'),trim(coalesce(p_data->>'description','')),p_data->>'category',city,
        trim(p_data->>'address'),(p_data->>'lat')::double precision,(p_data->>'lng')::double precision,p_data->>'phone',pics,
        coalesce((p_data->>'published')::boolean,false)) returning id into result;
    else
      update circuito.markets set name=trim(p_data->>'name'),description=trim(coalesce(p_data->>'description','')),category=p_data->>'category',
        city_id=city,address=trim(p_data->>'address'),lat=(p_data->>'lat')::double precision,lng=(p_data->>'lng')::double precision,
        phone=p_data->>'phone',photos=pics,published=coalesce((p_data->>'published')::boolean,false)
      where id=p_id and owner_id=actor returning id into result;
    end if;
  elsif p_kind='vendor' then
    if p_data ? 'avatar' then
      perform circuito.photos(case when p_data->>'avatar' is null then '[]'::jsonb else jsonb_build_array(p_data->>'avatar') end);
    end if;
    if p_data->>'instagram' is not null and (p_data->>'instagram') !~ '^[A-Za-z0-9_.]{1,30}$' then raise exception 'invalid_instagram'; end if;
    if p_id is null then
      insert into circuito.vendors(owner_id,name,description,category,city_id,phone,photos,published,available_from,available_until,avatar,instagram)
      values(actor,trim(p_data->>'name'),trim(coalesce(p_data->>'description','')),p_data->>'category',city,p_data->>'phone',pics,
        coalesce((p_data->>'published')::boolean,false),(p_data->>'available_from')::date,(p_data->>'available_until')::date,coalesce(p_data->>'avatar',case when not (p_data ? 'avatar') then pics[1] end),lower(p_data->>'instagram')) returning id into result;
    else
      update circuito.vendors set name=trim(p_data->>'name'),description=trim(coalesce(p_data->>'description','')),category=p_data->>'category',
        city_id=city,phone=p_data->>'phone',photos=pics,published=coalesce((p_data->>'published')::boolean,false),
        available_from=(p_data->>'available_from')::date,available_until=(p_data->>'available_until')::date,
        avatar=case when p_data ? 'avatar' then p_data->>'avatar' else avatar end,
        instagram=case when p_data ? 'instagram' then lower(p_data->>'instagram') else instagram end
      where id=p_id and owner_id=actor returning id into result;
    end if;
  end if;
  if result is null then raise exception 'profile_unavailable'; end if;
  return result;
end $$;


