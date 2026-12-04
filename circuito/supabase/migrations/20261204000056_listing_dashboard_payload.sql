-- Listing cards need one cover. The profile endpoints still supply the full galleries.
create function circuito.listing_market_profile(m circuito.markets, viewer uuid, is_owner boolean)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object(
    'id',m.id,'name',m.name,'description',m.description,'category',m.category,'categories',m.categories,
    'published',m.published,'owned',is_owner,'cover',coalesce(m.avatar,m.photos[1]),
    'city',(select jsonb_build_object('id',c.id,'name',c.name,'state',c.state) from public.municipalities c where c.id=m.city_id),
    'rating',(select jsonb_build_object('average',round(avg(r.stars),1),'count',count(*),'mine',max(r.stars) filter(where r.reviewer=viewer))
      from circuito.market_ratings r where r.target=m.id)
  )
$$;

create function circuito.listing_vendor_profile(v circuito.vendors, viewer uuid, is_owner boolean)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object(
    'id',v.id,'name',v.name,'description',v.description,'category',v.category,'categories',v.categories,
    'published',v.published,'owned',is_owner,'cover',v.avatar,'instagram',v.instagram,
    'city',(select jsonb_build_object('id',c.id,'name',c.name,'state',c.state) from public.municipalities c where c.id=v.city_id),
    'rating',(select jsonb_build_object('average',round(avg(r.stars),1),'count',count(*),'mine',max(r.stars) filter(where r.reviewer=viewer))
      from circuito.vendor_ratings r where r.target=v.id)
  )
$$;

create function circuito.participation_dashboard_page(
  p_offset integer,p_market uuid,p_entry_status text,p_opening uuid,p_opening_status text,
  p_opening_day date,p_opening_end date,p_city integer,p_category text,p_section text,p_compact boolean
) returns jsonb language plpgsql stable set search_path='' as $$
declare
  actor uuid:=circuito.actor();
  selected_role text:=circuito.active_role();
  manages_market boolean:=selected_role='admin' and exists(
    select 1 from circuito.markets where owner_id=actor and (p_market is null or id=p_market)
  );
  has_store boolean:=selected_role='vendor' and exists(select 1 from circuito.vendors where owner_id=actor);
  openings jsonb:='[]';
  entries jsonb:='[]';
  markets jsonb:='{}';
  vendors jsonb:='{}';
begin
  if p_section is null or p_section not in ('openings','entries','both') then
    raise exception 'invalid_selection';
  end if;

  if p_section in ('openings','both') and (manages_market or has_store) then
    with market_scope as materialized (
      select m.id,m.name,m.owner_id,m.city_id,m.published,circuito.can_view_owner(m.owner_id) as visible
      from circuito.markets m
      where (p_city is null or m.city_id=p_city) and (p_market is null or m.id=p_market)
        and (has_store or m.owner_id=actor)
    ), candidates as materialized (
      select o.*,d.market_id,d.day,d.starts,d.ends,d.canceled,m.name as market,m.city_id,
        (selected_role='admin' and m.owner_id=actor) as owned,
        p_opening is not null and circuito.ended(d.day,d.ends,m.city_id) as ended,
        case when d.canceled or o.closed then 'closed'
          when circuito.opening_filled(o.id,o.spots) then 'filled' else 'open' end as state
      from market_scope m join circuito.occurrences d on d.market_id=m.id
      join circuito.openings o on o.occurrence_id=d.id
      where o.series_opening_id is null and (p_category is null or o.category=p_category or o.category='any')
        and ((p_opening=o.id and (selected_role='admin' or exists(
          select 1 from circuito.participations p join circuito.openings related on related.id=p.opening_id
          join circuito.vendors v on v.id=p.vendor_id
          where v.owner_id=actor and (related.id=o.id or related.series_opening_id=o.id)
        ))) or
        (p_opening is null and not o.removed and not circuito.ended(d.day,d.ends,m.city_id)
          and (selected_role='admin' or (p_opening_status='open' and m.published and m.visible))))
    ), page as materialized (
      select o.*,matched.day as matched_day,matched.starts as matched_starts,matched.ends as matched_ends
      from candidates o
      left join lateral (
        select event.id,event.day,event.starts,event.ends
        from circuito.occurrences event
        where event.market_id=o.market_id and event.day between p_opening_day and coalesce(p_opening_end,p_opening_day)
          and (event.id=o.occurrence_id or (o.recurring and event.day>=o.day) or event.id=any(o.selected_dates))
          and (o.state<>'open' or (not event.canceled and not circuito.ended(event.day,event.ends,o.city_id)))
        order by event.day limit 1
      ) matched on true
      where p_opening is not null or (o.state=p_opening_status and o.state<>'filled'
        and (p_opening_day is null or matched.id is not null))
      order by coalesce(matched.day,o.day),o.id
      limit 60 offset case when p_opening is null then greatest(coalesce(p_offset,0),0) else 0 end
    ), profiles as materialized (
      select m.id,circuito.listing_market_profile(m,actor,selected_role='admin' and m.owner_id=actor) as profile
      from circuito.markets m where m.id in (select p.market_id from page p)
    ), decorated as (
      select o.*,eligible.vendor_ids as eligible_vendor_ids,cardinality(eligible.vendor_ids)>0 as can_apply,
        exists(select 1 from circuito.participations p join circuito.vendors v on v.id=p.vendor_id
          where p.opening_id=o.id and p.status='applied' and v.owner_id=actor) as application_pending,
        case when o.owned then (select count(*) from circuito.participations p where p.opening_id=o.id and p.status='applied')
          else 0 end as pending_approvals,
        (select count(*) from circuito.participations p where p.opening_id=o.id and p.status='confirmed') as confirmed,
        array(select d.day from circuito.occurrences d where d.id=any(o.selected_dates) and not d.canceled order by d.day) as selected_days
      from page o join market_scope m on m.id=o.market_id
      cross join lateral (select array(
        select v.id from circuito.vendors v where has_store and o.state='open' and m.published and m.visible
          and v.owner_id=actor and v.published and circuito.vendor_matches_category(v.categories,o.category)
          and (v.available_from is null or v.available_from<=o.day)
          and (v.available_until is null or v.available_until>=o.day)
          and not exists(select 1 from circuito.participations p join circuito.openings booked on booked.id=p.opening_id
            where p.vendor_id=v.id and p.status='confirmed' and circuito.opening_conflicts_with_date(o.id,booked.occurrence_id))
      ) as vendor_ids) eligible
    )
    select coalesce(jsonb_agg(to_jsonb(o) || case when p_compact then '{}'::jsonb else jsonb_build_object('market_profile',p.profile) end
      order by coalesce(o.matched_day,o.day),o.id),'[]'),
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
          or (p_entry_status='pending' and p.status in ('applied','invited') and not d.canceled)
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
        case when p.status in ('applied','invited') and p.date_change is null and (root.recurring or root.selected_dates is not null)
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

revoke all on function circuito.listing_market_profile(circuito.markets,uuid,boolean),
  circuito.listing_vendor_profile(circuito.vendors,uuid,boolean),
  circuito.participation_dashboard_page(integer,uuid,text,uuid,text,date,date,integer,text,text,boolean)
  from public,anon,authenticated;

-- Installed builds keep their existing response shape and receive the smaller cards.
create or replace function public.circuito_dashboard(p_offset integer default 0,p_market uuid default null,
  p_entry_status text default null,p_opening uuid default null,p_opening_status text default 'open',
  p_opening_day date default null,p_opening_end date default null,p_city integer default null)
returns jsonb language sql stable security definer set search_path='' as $$
  select circuito.participation_dashboard_page(p_offset,p_market,p_entry_status,p_opening,p_opening_status,
    p_opening_day,p_opening_end,p_city,null,'both',false)
$$;

create or replace function public.circuito_category_dashboard(p_offset integer default 0,p_market uuid default null,
  p_entry_status text default null,p_opening uuid default null,p_opening_status text default 'open',
  p_opening_day date default null,p_opening_end date default null,p_city integer default null,p_category text default null)
returns jsonb language sql stable security definer set search_path='' as $$
  select circuito.participation_dashboard_page(p_offset,p_market,p_entry_status,p_opening,p_opening_status,
    p_opening_day,p_opening_end,p_city,p_category,'both',false)
$$;

create function public.circuito_participation_dashboard(p_offset integer default 0,p_market uuid default null,
  p_entry_status text default null,p_opening uuid default null,p_opening_status text default 'open',
  p_opening_day date default null,p_opening_end date default null,p_city integer default null,
  p_category text default null,p_section text default 'both')
returns jsonb language sql stable security definer set search_path='' as $$
  select circuito.participation_dashboard_page(p_offset,p_market,p_entry_status,p_opening,p_opening_status,
    p_opening_day,p_opening_end,p_city,p_category,p_section,true)
$$;

revoke all on function public.circuito_participation_dashboard(integer,uuid,text,uuid,text,date,date,integer,text,text)
  from public,anon,authenticated;
grant execute on function public.circuito_participation_dashboard(integer,uuid,text,uuid,text,date,date,integer,text,text)
  to authenticated;
