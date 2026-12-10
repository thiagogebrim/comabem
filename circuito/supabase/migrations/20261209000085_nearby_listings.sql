-- Apply the GPS radius before constructing listing candidates, then rank before pagination.
create function circuito.participation_dashboard_page(
  p_offset integer,p_market uuid,p_entry_status text,p_opening uuid,p_opening_status text,
  p_opening_day date,p_opening_end date,p_city integer,p_category text,p_section text,p_compact boolean,p_df_region integer,
  p_lat double precision,p_lng double precision,p_radius integer
) returns jsonb language plpgsql stable set search_path='' as $$
declare
  actor uuid:=circuito.actor();
  selected_role text:=circuito.active_role();
  manages_market boolean:=selected_role='admin' and exists(
    select 1 from circuito.markets where owner_id=actor and (p_market is null or id=p_market)
  );
  has_store boolean:=selected_role='vendor' and exists(select 1 from circuito.vendors where owner_id=actor);
  nearby boolean:=has_store and p_section='openings' and p_opening is null and p_market is null and p_lat is not null;
  openings jsonb:='[]';
  entries jsonb:='[]';
  markets jsonb:='{}';
  vendors jsonb:='{}';
begin
  if p_section is null or p_section not in ('openings','entries','both')
     or (p_lat is null) <> (p_lng is null)
     or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'invalid_selection';
  end if;

  if p_section in ('openings','both') and (manages_market or has_store) then
    with market_scope as materialized (
      select m.id,m.name,m.owner_id,m.city_id,m.published,circuito.can_view_owner(m.owner_id) as visible,proximity.distance
      from circuito.markets m
      left join public.municipalities c on c.id=m.city_id and nearby
      cross join lateral (
        select case when nearby then circuito.distance(p_lat,p_lng,
          coalesce(m.lat,c.center_lat),coalesce(m.lng,c.center_lng)) end as distance
      ) proximity
      where (p_market is null or m.id=p_market) and (has_store or m.owner_id=actor)
        and (case when nearby then proximity.distance<=greatest(1,least(200,coalesce(p_radius,50)))
          else (p_city is null or m.city_id=p_city) and (p_df_region is null or m.df_region_id=p_df_region) end)
    ), candidates as materialized (
      select o.*,d.market_id,d.day,d.starts,d.ends,d.canceled,m.name as market,m.city_id,m.distance,
        (selected_role='admin' and m.owner_id=actor) as owned,
        p_opening is not null and case when o.recurring then not remaining.upcoming
          else circuito.ended(d.day,d.ends,m.city_id) end as ended,
        case when o.closed or (not o.recurring and d.canceled) then 'closed'
          when o.recurring and not remaining.bookable then 'filled'
          when not o.recurring and circuito.opening_filled(o.id,o.spots) then 'filled'
          else 'open' end as state
      from market_scope m join circuito.occurrences d on d.market_id=m.id
      join circuito.openings o on o.occurrence_id=d.id
      cross join lateral (
        select exists(select 1 from circuito.occurrences event
          where o.recurring and event.market_id=m.id and event.day>=d.day
            and not circuito.ended(event.day,event.ends,m.city_id)) as upcoming,
          exists(select 1 from circuito.occurrences event
          where o.recurring and event.market_id=m.id and event.day>=d.day
            and not event.canceled and not circuito.ended(event.day,event.ends,m.city_id)
            and (o.deadline is null or o.deadline>=circuito.today(m.city_id))
            and not circuito.series_date_filled(o.id,event.id,o.spots)) as bookable
      ) remaining
      where o.series_opening_id is null and (p_category is null or o.category=p_category or o.category in ('any','other'))
        and ((p_opening=o.id and (
          selected_role='admin'
          or (p_section='openings' and has_store and m.published and m.visible and not o.removed and not o.closed
            and (o.recurring and remaining.bookable or not o.recurring and not d.canceled
              and not circuito.ended(d.day,d.ends,m.city_id) and not circuito.opening_filled(o.id,o.spots)))
          or exists(
            select 1 from circuito.participations p join circuito.openings related on related.id=p.opening_id
            join circuito.vendors v on v.id=p.vendor_id
            where v.owner_id=actor and (related.id=o.id or related.series_opening_id=o.id)
          ))) or
        (p_opening is null and not o.removed
          and (o.recurring and remaining.upcoming or not o.recurring and not circuito.ended(d.day,d.ends,m.city_id))
          and (selected_role='admin' or (p_opening_status='open' and m.published and m.visible))))
    ), page as materialized (
      select o.*,matched.day as matched_day,matched.starts as matched_starts,matched.ends as matched_ends
      from candidates o
      left join lateral (
        select event.id,event.day,event.starts,event.ends
        from circuito.occurrences event
        where event.market_id=o.market_id
          and (p_opening_day is null and o.recurring or event.day between p_opening_day and coalesce(p_opening_end,p_opening_day))
          and (event.id=o.occurrence_id or (o.recurring and event.day>=o.day) or event.id=any(o.selected_dates))
          and (o.state<>'open' or (not event.canceled and not circuito.ended(event.day,event.ends,o.city_id)))
          and (not o.recurring or (not circuito.ended(event.day,event.ends,o.city_id)
            and (o.state<>'open' or not circuito.series_date_filled(o.id,event.id,o.spots))))
        order by event.day limit 1
      ) matched on true
      where p_opening is not null or (o.state=p_opening_status
        and (p_opening_day is null or matched.id is not null))
      order by o.distance nulls last,coalesce(matched.day,o.day),o.id
      limit 60 offset case when p_opening is null then greatest(coalesce(p_offset,0),0) else 0 end
    ), profiles as materialized (
      select m.id,circuito.listing_market_profile(m,actor,selected_role='admin' and m.owner_id=actor) as profile
      from circuito.markets m where m.id in (select p.market_id from page p)
    ), decorated as (
      select o.*,eligible.vendor_ids as eligible_vendor_ids,cardinality(eligible.vendor_ids)>0 as can_apply,
        eligible.category_mismatch as application_category_mismatch,
        eligible.previously_declined as application_declined,
        exists(select 1 from circuito.participations p join circuito.vendors v on v.id=p.vendor_id
          where p.opening_id=o.id and p.status='applied' and v.owner_id=actor
            and (not o.recurring or not o.canceled and not circuito.ended(o.day,o.ends,o.city_id))) as application_pending,
        case when o.owned then (select count(*) from circuito.participations p
          join circuito.openings slot on slot.id=p.opening_id join circuito.occurrences date on date.id=slot.occurrence_id
          where (slot.id=o.id or slot.series_opening_id=o.id) and p.status='applied' and not date.canceled and not circuito.ended(date.day,date.ends,o.city_id))
          else 0 end as pending_approvals,
        (select count(distinct p.vendor_id) from circuito.participations p join circuito.openings slot on slot.id=p.opening_id
          where (slot.id=o.id or slot.series_opening_id=o.id) and p.status='confirmed') as confirmed,
        array(select d.day from circuito.occurrences d where d.id=any(o.selected_dates) and not d.canceled order by d.day) as selected_days
      from page o join market_scope m on m.id=o.market_id
      join circuito.openings root on root.id=o.id join circuito.markets market_row on market_row.id=o.market_id
      cross join lateral (
        select count(*)>0 and not coalesce(bool_or(matches.category_matches),false) as category_mismatch,
          coalesce(bool_or(existing.status='declined'),false) as previously_declined,
          coalesce(array_agg(v.id) filter (where matches.category_matches
            and (o.recurring and exists (
              select 1 from circuito.occurrences event
              where event.market_id=o.market_id and event.day>=o.day
                and (p_opening_day is null or p_opening is not null or event.day between p_opening_day and coalesce(p_opening_end,p_opening_day))
                and circuito.series_date_unavailable(root,event,market_row,v) is null
            ) or not o.recurring and (
              (existing.id is null or existing.status in ('canceled','withdrawn','declined'))
            and (v.available_from is null or v.available_from<=o.day)
            and (v.available_until is null or v.available_until>=o.day)
            and not exists(select 1 from circuito.participations p join circuito.openings booked on booked.id=p.opening_id
              where p.vendor_id=v.id and p.status='confirmed' and circuito.opening_conflicts_with_date(o.id,booked.occurrence_id))))
          ),'{}'::uuid[]) as vendor_ids
        from circuito.vendors v
        left join circuito.participations existing on existing.opening_id=o.id and existing.vendor_id=v.id
        cross join lateral (select circuito.vendor_matches_opening_category(v.categories,o.category) as category_matches) matches
        where has_store and o.state='open' and m.published and m.visible and v.owner_id=actor and v.published
      ) eligible
    )
    select coalesce(jsonb_agg((to_jsonb(o)-'distance')
      || case when nearby then jsonb_build_object('distance',round(o.distance::numeric,1)) else '{}'::jsonb end
      || case when p_compact then '{}'::jsonb else jsonb_build_object('market_profile',p.profile) end
      order by o.distance nulls last,coalesce(o.matched_day,o.day),o.id),'[]'),
      case when p_compact then coalesce((select jsonb_object_agg(id,profile) from profiles),'{}') else '{}'::jsonb end
    into openings,markets
    from decorated o join profiles p on p.id=o.market_id;
  end if;

  if p_section in ('entries','both') and (manages_market or has_store) then
    with eligible as materialized (
      select p.id,p.vendor_id,p.updated_at,coalesce(o.series_opening_id,o.id) as series_id
      from circuito.participations p join circuito.vendors v on v.id=p.vendor_id
      join circuito.openings o on o.id=p.opening_id join circuito.occurrences d on d.id=o.occurrence_id
      join circuito.markets m on m.id=d.market_id
      where (p_market is null or m.id=p_market)
        and ((selected_role='admin' and m.owner_id=actor) or (has_store and v.owner_id=actor))
        and (p_opening is null or p.opening_id=p_opening or o.series_opening_id=p_opening)
        and (p_entry_status is null
          or (p_entry_status='open' and p.status in ('applied','invited','confirmed') and not d.canceled
            and not circuito.ended(d.day,d.ends,m.city_id))
          or (p_entry_status='roster' and p.status='confirmed' and not d.canceled and not circuito.ended(d.day,d.ends,m.city_id))
          or (p_entry_status='pending' and p.status in ('applied','invited') and not d.canceled and not circuito.ended(d.day,d.ends,m.city_id))
          or (p_entry_status='rejected' and p.status='declined')
          or (p_entry_status='canceled' and p.status in ('canceled','withdrawn')))
    ), page as materialized (
      select series_id,vendor_id,max(updated_at) as latest from eligible
      group by series_id,vendor_id order by latest desc,series_id,vendor_id
      limit 60 offset greatest(coalesce(p_offset,0),0)
    ), profiles as materialized (
      select v.id,circuito.listing_vendor_profile(v,actor,selected_role='vendor' and v.owner_id=actor) as profile
      from circuito.vendors v where v.id in (select p.vendor_id from page p)
    ), decorated as (
      select p.*,root.title as opening_title,root.recurring,grouped.series_id,grouped.latest as group_updated_at,o.category,o.fee_cents,
        d.day,d.starts,d.ends,d.canceled,m.id market_id,m.name market,v.name vendor,
        (selected_role='admin' and m.owner_id=actor) as organizer,(selected_role='vendor' and v.owner_id=actor) as applicant,
        case when selected_role='admin' and circuito.can_view_owner(v.owner_id) then v.phone
          when selected_role='vendor' and circuito.can_view_owner(m.owner_id) then m.phone end as contact_phone,
        circuito.ended(d.day,d.ends,m.city_id) as ended,
        case when p.status in ('applied','invited') and p.date_change is null and not p.date_selected and (root.recurring or root.selected_dates is not null)
          then array(select sd.day from circuito.occurrences sd where sd.market_id=m.id and not sd.canceled
            and ((root.recurring and sd.day>=d.day) or sd.id=any(root.selected_dates)) order by sd.day)
          else array[]::date[] end as scope_days
      from eligible e join page grouped using(series_id,vendor_id)
      join circuito.participations p on p.id=e.id join circuito.vendors v on v.id=p.vendor_id
      join circuito.openings o on o.id=p.opening_id join circuito.openings root on root.id=grouped.series_id
      join circuito.occurrences d on d.id=o.occurrence_id join circuito.markets m on m.id=d.market_id
    )
    select coalesce(jsonb_agg((to_jsonb(e)-'group_updated_at') ||
      case when p_compact then '{}'::jsonb else jsonb_build_object('vendor_profile',p.profile) end
      order by e.group_updated_at desc,e.series_id,e.vendor_id,e.day,e.id),'[]'),
      case when p_compact then coalesce((select jsonb_object_agg(id,profile) from profiles),'{}') else '{}'::jsonb end
    into entries,vendors
    from decorated e join profiles p on p.id=e.vendor_id;
  end if;

  return jsonb_build_object(
    'can_manage_openings',manages_market,'can_view_openings',manages_market or has_store,
    'openings',openings,'entries',entries
  ) || case when p_compact then jsonb_build_object('market_profiles',markets,'vendor_profiles',vendors) else '{}'::jsonb end;
end $$;

-- Keep existing callers on the same city/region filters and date ordering.
create or replace function circuito.participation_dashboard_page(
  p_offset integer,p_market uuid,p_entry_status text,p_opening uuid,p_opening_status text,
  p_opening_day date,p_opening_end date,p_city integer,p_category text,p_section text,p_compact boolean,p_df_region integer
) returns jsonb language sql stable set search_path='' as $$
  select circuito.participation_dashboard_page(p_offset,p_market,p_entry_status,p_opening,p_opening_status,
    p_opening_day,p_opening_end,p_city,p_category,p_section,p_compact,p_df_region,null,null,null)
$$;

create function public.circuito_participation_dashboard(
  p_offset integer,p_market uuid,p_entry_status text,p_opening uuid,p_opening_status text,
  p_opening_day date,p_opening_end date,p_city integer,p_category text,p_section text,p_df_region integer,
  p_lat double precision,p_lng double precision,p_radius integer
) returns jsonb language sql stable security definer set search_path='' as $$
  select circuito.participation_dashboard_page(p_offset,p_market,p_entry_status,p_opening,p_opening_status,
    p_opening_day,p_opening_end,p_city,p_category,p_section,true,p_df_region,p_lat,p_lng,p_radius)
$$;

create function public.circuito_listing_market_options(
  p_city integer,p_df_region integer,p_lat double precision,p_lng double precision,p_radius integer
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  actor uuid:=circuito.actor();
begin
  if (p_lat is null) <> (p_lng is null)
     or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'invalid_selection';
  end if;

  if p_lat is null or circuito.active_role() is distinct from 'vendor' then
    return public.circuito_listing_market_options(p_city,p_df_region);
  end if;
  if not exists(select 1 from circuito.vendors v where v.owner_id=actor) then return '[]'; end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object('id',m.id,'name',m.name,'city_id',m.city_id)
      order by proximity.distance,m.name,m.id)
    from circuito.markets m join public.municipalities c on c.id=m.city_id
    cross join lateral (
      select circuito.distance(p_lat,p_lng,coalesce(m.lat,c.center_lat),coalesce(m.lng,c.center_lng)) as distance
    ) proximity
    where m.published and circuito.can_view_owner(m.owner_id)
      and proximity.distance<=greatest(1,least(200,coalesce(p_radius,50)))
  ),'[]');
end $$;

revoke all on function circuito.participation_dashboard_page(integer,uuid,text,uuid,text,date,date,integer,text,text,boolean,integer,double precision,double precision,integer),
  public.circuito_participation_dashboard(integer,uuid,text,uuid,text,date,date,integer,text,text,integer,double precision,double precision,integer),
  public.circuito_listing_market_options(integer,integer,double precision,double precision,integer) from public,anon,authenticated;
grant execute on function public.circuito_participation_dashboard(integer,uuid,text,uuid,text,date,date,integer,text,text,integer,double precision,double precision,integer),
  public.circuito_listing_market_options(integer,integer,double precision,double precision,integer) to authenticated;
