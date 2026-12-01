create function public.edit_business_service(p_id uuid, p_index integer, p_original jsonb, p_service jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  business marketplace.profiles;
  card jsonb;
  city_id integer;
  has_offers boolean;
  has_requests boolean;
begin
  if not marketplace.is_active_user(auth.uid()) then raise exception 'account_unavailable'; end if;
  select * into business from marketplace.profiles where id = p_id and owner_id = auth.uid() for update;
  if not found then raise exception 'profile_unavailable'; end if;
  card := marketplace.normalize_service_card(p_service);
  if p_index is not null then
    if p_index < 0 or business.service_cards->p_index is distinct from p_original then
      raise exception 'service_unavailable';
    end if;
    business.service_cards := jsonb_set(business.service_cards, array[p_index::text], card, false);
  else
    if p_original->>'kind' = 'offer' and (p_original->>'name') = any(business.service_names) then
      business.service_names := array_remove(business.service_names, p_original->>'name');
    elsif p_original->>'kind' = 'opening' and (p_original->>'name') = any(business.requested_service_names) then
      business.requested_service_names := array_remove(business.requested_service_names, p_original->>'name');
    else
      raise exception 'service_unavailable';
    end if;
    business.service_cards := business.service_cards || jsonb_build_array(card);
  end if;
  city_id := (card#>>'{city,id}')::integer;
  if not city_id = any(business.city_ids) then business.city_ids := array_append(business.city_ids, city_id); end if;
  if cardinality(business.city_ids) > 20 then raise exception 'invalid_cities'; end if;
  has_offers := cardinality(business.service_names) > 0 or business.service_cards @> '[{"kind":"offer"}]';
  has_requests := cardinality(business.requested_service_names) > 0 or business.service_cards @> '[{"kind":"opening"}]';
  update marketplace.profiles set service_cards = business.service_cards, service_names = business.service_names,
    requested_service_names = business.requested_service_names, city_ids = business.city_ids, category = null, subcategory = null,
    service_intent = case when has_offers and has_requests then 'both' when has_offers then 'offer' else 'seek' end,
    updated_at = now()
  where id = p_id returning * into business;
  return marketplace.profile_json(business);
end
$$;

revoke all on function public.edit_business_service(uuid,integer,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.edit_business_service(uuid,integer,jsonb,jsonb) to authenticated;
