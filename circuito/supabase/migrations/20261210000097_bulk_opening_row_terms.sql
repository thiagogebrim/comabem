-- Keep the old RPC available for clients that publish shared terms only.
create function public.circuito_publish_opening_batch_with_row_terms(p_market uuid,p_request uuid,p_dates uuid[],p_recurring boolean,
  p_fee integer,p_frequency text,p_note text,p_rows jsonb)
returns uuid[] language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=circuito.require_role('admin'); batch circuito.opening_batches;
  defaults uuid[]; dates uuid[]; recurring boolean; fee integer; frequency text; saved uuid; row_data record;
  description text:=btrim(coalesce(p_note,''));
  payload jsonb:=jsonb_build_array(p_market,p_dates,p_recurring,p_fee,p_frequency,description,p_rows);
begin
  if p_request is null or jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'invalid_selection'; end if;
  if jsonb_array_length(p_rows) not between 1 and 30 then raise exception 'invalid_selection'; end if;
  insert into circuito.opening_batches(owner_id,request_id,request) values(actor,p_request,payload)
    on conflict do nothing;
  select * into batch from circuito.opening_batches where owner_id=actor and request_id=p_request for update;
  if batch.request is distinct from payload then raise exception 'batch_request_changed'; end if;
  if cardinality(batch.opening_ids)>0 then return batch.opening_ids; end if;

  if exists (select 1 from jsonb_to_recordset(p_rows) as r(category text,subcategory text)
    group by r.category,lower(regexp_replace(btrim(r.subcategory),'[[:space:]]+',' ','g')) having count(*)>1)
  then raise exception 'duplicate_opening_pair'; end if;

  if exists (select 1 from jsonb_to_recordset(p_rows) as r(schedule jsonb,pricing jsonb)
    where (r.schedule is not null and (
      jsonb_typeof(r.schedule->'dates') is distinct from 'array'
      or jsonb_typeof(r.schedule->'recurring') is distinct from 'boolean'))
    or (r.pricing is not null and (
      coalesce(jsonb_typeof(r.pricing->'fee'),'') not in ('number','null')
      or jsonb_typeof(r.pricing->'frequency') is distinct from 'string')))
  then raise exception 'invalid_opening_row'; end if;

  -- Lock all affected dates in calendar order even when individual rows use different dates.
  perform 1 from circuito.markets where id=p_market and owner_id=actor and published for share;
  if not found then raise exception 'profile_unavailable'; end if;
  perform 1 from circuito.schedules where market_id=p_market for share;
  perform d.id from circuito.occurrences d
    where d.market_id=p_market and d.id in (
      select unnest(p_dates)
      union
      select picked.id::uuid from jsonb_to_recordset(p_rows) as r(schedule jsonb)
        cross join lateral jsonb_array_elements_text(r.schedule->'dates') as picked(id)
    )
    order by d.day,d.id for update;
  defaults:=circuito.validate_roster_terms(p_market,p_dates,p_recurring,p_fee,p_frequency,description);

  for row_data in select * from jsonb_to_recordset(p_rows)
    as r(category text,subcategory text,title text,spots integer,schedule jsonb,pricing jsonb)
  loop
    if row_data.category is null or not (row_data.category=any(circuito.profile_categories()))
      or not circuito.opening_subcategory_allowed(row_data.category,row_data.subcategory)
      or row_data.spots is null or row_data.spots not between 1 and 200
      or row_data.title is null or char_length(btrim(row_data.title)) not between 2 and 100
    then raise exception 'invalid_opening_row'; end if;

    recurring:=coalesce((row_data.schedule->>'recurring')::boolean,p_recurring);
    dates:=case when row_data.schedule is null then defaults
      else array(select id::uuid from jsonb_array_elements_text(row_data.schedule->'dates') as picked(id)) end;
    fee:=case when row_data.pricing is null then p_fee else (row_data.pricing->>'fee')::integer end;
    frequency:=coalesce(row_data.pricing->>'frequency',p_frequency);

    if row_data.schedule is not null or row_data.pricing is not null then
      dates:=circuito.validate_roster_terms(p_market,dates,recurring,fee,frequency,description);
    end if;
    insert into circuito.openings (occurrence_id,category,subcategory,title,spots,fee_cents,fee_frequency,note,recurring,selected_dates)
    values (dates[1],row_data.category,regexp_replace(btrim(row_data.subcategory),'[[:space:]]+',' ','g'),btrim(row_data.title),
      row_data.spots,fee,frequency,description,recurring,case when not recurring then dates end)
    returning id into saved;
    batch.opening_ids:=array_append(batch.opening_ids,saved);
  end loop;

  update circuito.opening_batches set opening_ids=batch.opening_ids where owner_id=actor and request_id=p_request;
  return batch.opening_ids;
end $$;

create or replace function public.circuito_publish_opening_batch(p_market uuid,p_request uuid,p_dates uuid[],p_recurring boolean,
  p_fee integer,p_frequency text,p_note text,p_rows jsonb)
returns uuid[] language sql security definer set search_path='' as $$
  select public.circuito_publish_opening_batch_with_row_terms(p_market,p_request,p_dates,p_recurring,p_fee,p_frequency,p_note,p_rows)
$$;

revoke all on function public.circuito_publish_opening_batch_with_row_terms(uuid,uuid,uuid[],boolean,integer,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.circuito_publish_opening_batch_with_row_terms(uuid,uuid,uuid[],boolean,integer,text,text,jsonb) to authenticated;
