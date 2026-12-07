create function public.circuito_market_banner_photos(p_ids uuid[])
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_object_agg(m.id,coalesce(nullif(m.hero_photos[1],''),nullif(m.photos[1],''))), '{}'::jsonb)
  from (select distinct id from unnest(p_ids[1:8]) as requested(id)) ids
  join circuito.markets m on m.id=ids.id
  where circuito.can_read_market(m)
$$;

revoke all on function public.circuito_market_banner_photos(uuid[]) from public,anon,authenticated;
grant execute on function public.circuito_market_banner_photos(uuid[]) to authenticated;
