alter table circuito.markets add column categories text[];
update circuito.markets set categories=array[category];
create or replace function public.circuito_save_profile(p_kind text,p_id uuid,p_data jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare actor uuid:=circuito.require_role(case p_kind when 'market' then 'admin' when 'vendor' then 'vendor' end); result uuid; pics text[]:=circuito.photos(p_data->'photos'); selected_categories text[]; registered_owner text; city integer:=(p_data->>'city_id')::integer;
begin
  if p_kind='market' then
    if p_data ? 'categories' then
      select array_agg(distinct x) into selected_categories from jsonb_array_elements_text(p_data->'categories') x;
      if selected_categories is null or cardinality(selected_categories)=0 or not (selected_categories <@ array['food','retail','crafts','music','entertainment','other']) then raise exception 'invalid_vendor_categories'; end if;
    else selected_categories:=array[p_data->>'category']; end if;
    if p_id is null then
      insert into circuito.markets(owner_id,name,description,category,city_id,address,lat,lng,phone,photos,published,avatar,categories)
      values(actor,trim(p_data->>'name'),trim(coalesce(p_data->>'description','')),p_data->>'category',city,
        trim(p_data->>'address'),(p_data->>'lat')::double precision,(p_data->>'lng')::double precision,p_data->>'phone',pics,
        coalesce((p_data->>'published')::boolean,false),p_data->>'avatar',selected_categories) returning id into result;
    else
      update circuito.markets set categories=selected_categories,name=trim(p_data->>'name'),description=trim(coalesce(p_data->>'description','')),category=p_data->>'category',
        city_id=city,address=trim(p_data->>'address'),lat=(p_data->>'lat')::double precision,lng=(p_data->>'lng')::double precision,
        avatar=case when p_data ? 'avatar' then p_data->>'avatar' else avatar end,phone=p_data->>'phone',photos=pics,published=coalesce((p_data->>'published')::boolean,false)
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

create or replace function public.circuito_vendor(p_id uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select circuito.vendor_json(v,true)||jsonb_build_object('photos',v.photos,
    'appearances',coalesce((select jsonb_agg(jsonb_build_object('occurrence_id',d.id,'market_id',m.id,'market',m.name,'day',d.day,'starts',d.starts,'ends',d.ends) order by d.day)
      from circuito.occurrences d join circuito.markets m on m.id=d.market_id
      where m.published and not d.canceled and not circuito.ended(d.day,d.ends,m.city_id) and exists (
        select 1 from circuito.openings o join circuito.participations p on p.opening_id=o.id
        where o.occurrence_id=d.id and p.vendor_id=v.id and p.status='confirmed'
      )),'[]')
  ) from circuito.vendors v where v.id=p_id and ((v.owner_id=auth.uid() and circuito.active_role()='vendor') or circuito.vendor_public(v.id) or exists(select 1 from circuito.participations p join circuito.openings o on o.id=p.opening_id join circuito.occurrences d on d.id=o.occurrence_id join circuito.markets m on m.id=d.market_id where p.vendor_id=v.id and m.owner_id=auth.uid() and circuito.active_role()='admin'))
$$;


