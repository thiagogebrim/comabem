create function public.circuito_opening_filter_dates(p_market uuid default null) returns date[]
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=circuito.actor(); selected_role text:=circuito.active_role();
begin
  return array(
    select distinct d.day
    from circuito.occurrences d join circuito.markets m on m.id=d.market_id
    where (p_market is null or m.id=p_market) and d.day>=circuito.today(m.city_id)
      and ((selected_role='admin' and m.owner_id=actor) or
        (selected_role='vendor' and m.published and not d.canceled and
          exists(select 1 from circuito.vendors v where v.owner_id=actor)))
    order by d.day
  );
end $$;

revoke all on function public.circuito_opening_filter_dates(uuid) from public,anon,authenticated;
grant execute on function public.circuito_opening_filter_dates(uuid) to authenticated;
