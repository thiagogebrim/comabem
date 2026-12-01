-- Register a market and its initial dates in one transaction.
create function public.circuito_register_market(p_data jsonb,p_dates jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare market uuid; day_value text;
begin
 perform circuito.require_role('admin');
 if p_dates is null or p_dates->>'mode' is null or p_dates->>'mode' not in ('weekly','custom') then raise exception 'invalid_schedule'; end if;
 market:=public.circuito_save_profile('market',null,p_data);
 if p_dates->>'mode'='weekly' then
  perform public.circuito_save_schedule(market,
   array(select value::integer from jsonb_array_elements_text(p_dates->'weekdays')),
   (p_dates->>'first_day')::date,(p_dates->>'last_day')::date,(p_dates->>'starts')::time,(p_dates->>'ends')::time);
 else
  if jsonb_typeof(p_dates->'days') is distinct from 'array' or jsonb_array_length(p_dates->'days') not between 1 and 60 then raise exception 'invalid_schedule'; end if;
  for day_value in select value from jsonb_array_elements_text(p_dates->'days') loop
   perform public.circuito_save_date(market,null,day_value::date,(p_dates->>'starts')::time,(p_dates->>'ends')::time,false);
  end loop;
 end if;
 if not exists(select 1 from circuito.occurrences where market_id=market) then raise exception 'invalid_schedule'; end if;
 return market;
end $$;
revoke all on function public.circuito_register_market(jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.circuito_register_market(jsonb,jsonb) to authenticated;
