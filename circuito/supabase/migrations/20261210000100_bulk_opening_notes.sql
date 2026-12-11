-- Optional per-opening information overrides the batch note. Older clients keep the batch default.
create or replace function circuito.publish_opening_batch(p_market uuid,p_request uuid,p_dates uuid[],p_recurring boolean,
  p_fee integer,p_frequency text,p_note text,p_rows jsonb,p_individual_spots boolean)
returns uuid[] language plpgsql set search_path='' as $$
declare
  actor uuid:=circuito.require_role('admin'); batch circuito.opening_batches;
  defaults uuid[]; dates uuid[]; recurring boolean; fee integer; frequency text; saved uuid; row_data record;
  tags text[]; primary_subcategory text; row_description text;
  description text:=btrim(coalesce(p_note,''));
  payload jsonb:=jsonb_build_array(p_market,p_dates,p_recurring,p_fee,p_frequency,description,p_rows)
    || case when p_individual_spots then '["spots"]'::jsonb else '[]'::jsonb end;
begin
  if p_request is null or jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'invalid_selection'; end if;
  if jsonb_array_length(p_rows) not between 1 and 30 then raise exception 'invalid_selection'; end if;
  insert into circuito.opening_batches(owner_id,request_id,request) values(actor,p_request,payload)
    on conflict do nothing;
  select * into batch from circuito.opening_batches where owner_id=actor and request_id=p_request for update;
  if batch.request is distinct from payload then raise exception 'batch_request_changed'; end if;
  if cardinality(batch.opening_ids)>0 then return batch.opening_ids; end if;

  if not p_individual_spots and exists (select 1 from jsonb_to_recordset(p_rows) as r(category text,subcategory text)
    group by r.category,lower(regexp_replace(btrim(r.subcategory),'[[:space:]]+',' ','g')) having count(*)>1)
  then raise exception 'duplicate_opening_pair'; end if;

  if exists (select 1 from jsonb_to_recordset(p_rows) as r(schedule jsonb,pricing jsonb,note jsonb)
    where (r.note is not null and jsonb_typeof(r.note) not in ('string','null'))
    or (r.schedule is not null and (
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
    as r(category text,subcategory text,subcategories text[],title text,spots integer,schedule jsonb,pricing jsonb,note text)
  loop
    row_description:=btrim(coalesce(row_data.note,description));
    if char_length(row_description)>600 then raise exception 'invalid_opening_row'; end if;
    if row_data.category is null or not (row_data.category=any(circuito.profile_categories()))
      or row_data.title is null or char_length(btrim(row_data.title)) not between 2 and 100
      or (not p_individual_spots and row_data.spots is null)
      or coalesce(row_data.spots,1) not between 1 and 200
    then raise exception 'invalid_opening_row'; end if;
    if p_individual_spots then
      tags:=row_data.subcategories;
      if coalesce(cardinality(tags),0)=0
        or cardinality(tags)<>(select count(distinct tag) from unnest(tags) tag)
        or exists(select 1 from unnest(tags) tag where not circuito.opening_subcategory_allowed(row_data.category,tag))
      then raise exception 'invalid_opening_spot_categories'; end if;
      primary_subcategory:=tags[1];
    else
      tags:=null;
      if not circuito.opening_subcategory_allowed(row_data.category,row_data.subcategory)
      then raise exception 'invalid_opening_row'; end if;
      primary_subcategory:=regexp_replace(btrim(row_data.subcategory),'[[:space:]]+',' ','g');
    end if;

    recurring:=coalesce((row_data.schedule->>'recurring')::boolean,p_recurring);
    dates:=case when row_data.schedule is null then defaults
      else array(select id::uuid from jsonb_array_elements_text(row_data.schedule->'dates') as picked(id)) end;
    fee:=case when row_data.pricing is null then p_fee else (row_data.pricing->>'fee')::integer end;
    frequency:=coalesce(row_data.pricing->>'frequency',p_frequency);

    if row_data.schedule is not null or row_data.pricing is not null then
      dates:=circuito.validate_roster_terms(p_market,dates,recurring,fee,frequency,description);
    end if;
    insert into circuito.openings (occurrence_id,category,subcategory,subcategories,title,spots,fee_cents,fee_frequency,note,recurring,selected_dates)
    values (dates[1],row_data.category,primary_subcategory,tags,btrim(row_data.title),
      coalesce(row_data.spots,1),fee,frequency,row_description,recurring,case when not recurring then dates end)
    returning id into saved;
    batch.opening_ids:=array_append(batch.opening_ids,saved);
  end loop;

  update circuito.opening_batches set opening_ids=batch.opening_ids where owner_id=actor and request_id=p_request;
  return batch.opening_ids;
end $$;
