alter table circuito.vendors add column owner_name text
  check (owner_name is null or char_length(btrim(owner_name)) between 2 and 100);

create or replace function public.circuito_save_profile(p_kind text,p_id uuid,p_data jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare actor uuid:=circuito.require_role(case p_kind when 'market' then 'admin' when 'vendor' then 'vendor' end); result uuid; pics text[]:=circuito.photos(p_data->'photos'); selected_categories text[]; registered_owner text; city integer:=(p_data->>'city_id')::integer;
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
    registered_owner:=btrim(coalesce(p_data->>'owner_name',''));
    if char_length(registered_owner) not between 2 and 100 then raise exception 'invalid_owner_name'; end if;
    if p_data ? 'categories' then
      if jsonb_typeof(p_data->'categories') is distinct from 'array' then raise exception 'invalid_vendor_categories'; end if;
      select array_agg(value order by position) into selected_categories from (
        select value,min(position) position from jsonb_array_elements_text(p_data->'categories') with ordinality as items(value,position)
        group by value
      ) unique_categories;
    else
      select categories into selected_categories from circuito.vendors
      where id=p_id and owner_id=actor and category=p_data->>'category';
      selected_categories:=coalesce(selected_categories,array[p_data->>'category']);
    end if;
    if selected_categories is null or cardinality(selected_categories) not between 1 and 6
      or array_position(selected_categories,null) is not null
      or not (selected_categories <@ array['food','retail','entertainment','music','crafts','other'])
      then raise exception 'invalid_vendor_categories'; end if;
    if p_data ? 'avatar' then
      perform circuito.photos(case when p_data->>'avatar' is null then '[]'::jsonb else jsonb_build_array(p_data->>'avatar') end);
    end if;
    if p_data->>'instagram' is not null and (p_data->>'instagram') !~ '^[A-Za-z0-9_.]{1,30}$' then raise exception 'invalid_instagram'; end if;
    if p_id is null then
      insert into circuito.vendors(owner_id,name,description,category,city_id,phone,photos,published,available_from,available_until,avatar,instagram,categories,owner_name)
      values(actor,trim(p_data->>'name'),trim(coalesce(p_data->>'description','')),selected_categories[1],city,p_data->>'phone',pics,
        coalesce((p_data->>'published')::boolean,false),(p_data->>'available_from')::date,(p_data->>'available_until')::date,coalesce(p_data->>'avatar',case when not (p_data ? 'avatar') then pics[1] end),lower(p_data->>'instagram'),selected_categories,registered_owner) returning id into result;
    else
      update circuito.vendors set name=trim(p_data->>'name'),description=trim(coalesce(p_data->>'description','')),category=selected_categories[1],categories=selected_categories,
        city_id=city,phone=p_data->>'phone',photos=pics,published=coalesce((p_data->>'published')::boolean,false),
        available_from=(p_data->>'available_from')::date,available_until=(p_data->>'available_until')::date,
        avatar=case when p_data ? 'avatar' then p_data->>'avatar' else avatar end,
        instagram=case when p_data ? 'instagram' then lower(p_data->>'instagram') else instagram end,
        owner_name=registered_owner
      where id=p_id and owner_id=actor returning id into result;
    end if;
  end if;
  if result is null then raise exception 'profile_unavailable'; end if;
  return result;
end $$;

create or replace function circuito.vendor_json(v circuito.vendors, private boolean default false) returns jsonb
language sql stable set search_path='' as $$
  select (to_jsonb(v)-'owner_id'-'phone'-'photos'-'available_from'-'available_until'-'avatar'-'instagram'-'owner_name') ||
    jsonb_build_object('owned',v.owner_id=auth.uid() and circuito.active_role()='vendor','cover',v.avatar,
      'city',(select jsonb_build_object('id',c.id,'name',c.name,'state',c.state) from public.municipalities c where c.id=v.city_id),
      'rating',(select jsonb_build_object('average',round(avg(stars),1),'count',count(*),'mine',max(stars) filter(where reviewer=auth.uid()))
        from circuito.vendor_ratings where target=v.id))
    || case when auth.uid() is not null then jsonb_build_object('instagram',v.instagram) else '{}'::jsonb end
    || case when private and v.owner_id=auth.uid() and circuito.active_role()='vendor' then
      jsonb_build_object('phone',v.phone,'owner_name',v.owner_name,'photos',v.photos,'available_from',v.available_from,'available_until',v.available_until)
      else '{}'::jsonb end
$$;


