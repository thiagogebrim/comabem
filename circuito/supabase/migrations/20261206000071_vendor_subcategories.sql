alter table circuito.vendors add column subcategories jsonb not null default '{}'::jsonb;

create function circuito.normalize_vendor_subcategories(p_value jsonb,p_categories text[]) returns jsonb
language plpgsql immutable set search_path='' as $$
declare
  category text;
  labels jsonb;
  label_value jsonb;
  label text;
  normalized text[];
  output jsonb:='{}';
begin
  if jsonb_typeof(p_value) is distinct from 'object' then raise exception 'invalid_vendor_subcategories'; end if;
  for category,labels in select key,value from jsonb_each(p_value) loop
    if not (category=any(p_categories)) or jsonb_typeof(labels) is distinct from 'array'
      then raise exception 'invalid_vendor_subcategories'; end if;
    if jsonb_array_length(labels)>12 then raise exception 'invalid_vendor_subcategories'; end if;
    normalized:='{}';
    for label_value in select value from jsonb_array_elements(labels) loop
      if jsonb_typeof(label_value) is distinct from 'string' then raise exception 'invalid_vendor_subcategories'; end if;
      label:=btrim(regexp_replace(label_value #>> '{}','[[:space:]]+',' ','g'));
      if length(label) not between 1 and 40 then raise exception 'invalid_vendor_subcategories'; end if;
      perform circuito.check_public_text(label);
      if not exists(select 1 from unnest(normalized) n where lower(n)=lower(label)) then
        normalized:=array_append(normalized,label);
      end if;
    end loop;
    if cardinality(normalized)>0 then output:=output||jsonb_build_object(category,normalized); end if;
  end loop;
  return output;
end $$;

create function circuito.prune_vendor_subcategories() returns trigger
language plpgsql set search_path='' as $$
begin
  select coalesce(jsonb_object_agg(key,value),'{}') into new.subcategories
  from jsonb_each(new.subcategories) where key=any(new.categories);
  return new;
end $$;
create trigger prune_vendor_subcategories before update of categories on circuito.vendors
for each row execute function circuito.prune_vendor_subcategories();

create or replace function public.circuito_save_profile(p_kind text,p_id uuid,p_data jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare result uuid;
begin
  result:=public.circuito_save_profile_vendor_hero(p_kind,p_id,p_data);
  if p_kind='market' and p_data ? 'hero_photos' then
    if jsonb_typeof(p_data->'hero_photos') is distinct from 'array' or jsonb_array_length(p_data->'hero_photos')>10 then raise exception 'invalid_photos'; end if;
    update circuito.markets set hero_photos=circuito.photos(p_data->'hero_photos') where id=result and owner_id=auth.uid();
  elsif p_kind='vendor' and p_data ? 'subcategories' then
    update circuito.vendors v set subcategories=circuito.normalize_vendor_subcategories(p_data->'subcategories',v.categories)
      where v.id=result and v.owner_id=auth.uid();
  end if;
  return result;
end $$;

create or replace function public.circuito_vendor_page(p_id uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select circuito.listing_vendor_profile(v,auth.uid(),v.owner_id=auth.uid() and circuito.active_role()='vendor') ||
    jsonb_build_object('hero_photos',v.hero_photos[1:3],'photos_deferred',true,'subcategories',v.subcategories,
      'review_ticket',v.review_ticket,'review_rejected',v.review_rejected,'appearances',circuito.vendor_appearances(v.id))
  from circuito.vendors v where v.id=p_id and circuito.can_read_vendor(v)
$$;

revoke all on function circuito.normalize_vendor_subcategories(jsonb,text[]),circuito.prune_vendor_subcategories()
  from public,anon,authenticated;
