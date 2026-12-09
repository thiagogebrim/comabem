create or replace function circuito.participation_dashboard_page(
  p_offset integer,p_market uuid,p_entry_status text,p_opening uuid,p_opening_status text,
  p_opening_day date,p_opening_end date,p_city integer,p_category text,p_section text,p_compact boolean,p_df_region integer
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
        and (p_df_region is null or m.df_region_id=p_df_region)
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
        and ((p_opening=o.id and (
          selected_role='admin'
          or (p_section='openings' and has_store and m.published and m.visible and not o.removed
            and not d.canceled and not o.closed and not circuito.ended(d.day,d.ends,m.city_id)
            and not circuito.opening_filled(o.id,o.spots))
          or exists(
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
        eligible.category_mismatch as application_category_mismatch,
        eligible.previously_declined as application_declined,
        exists(select 1 from circuito.participations p join circuito.vendors v on v.id=p.vendor_id
          where p.opening_id=o.id and p.status='applied' and v.owner_id=actor) as application_pending,
        case when o.owned then (select count(*) from circuito.participations p where p.opening_id=o.id and p.status='applied')
          else 0 end as pending_approvals,
        (select count(*) from circuito.participations p where p.opening_id=o.id and p.status='confirmed') as confirmed,
        array(select d.day from circuito.occurrences d where d.id=any(o.selected_dates) and not d.canceled order by d.day) as selected_days
      from page o join market_scope m on m.id=o.market_id
      cross join lateral (
        select count(*)>0 and not coalesce(bool_or(matches.category_matches),false) as category_mismatch,
          coalesce(bool_or(existing.status='declined'),false) as previously_declined,
          coalesce(array_agg(v.id) filter (where matches.category_matches
            and (existing.id is null or existing.status in ('canceled','withdrawn','declined'))
            and (v.available_from is null or v.available_from<=o.day)
            and (v.available_until is null or v.available_until>=o.day)
            and not exists(select 1 from circuito.participations p join circuito.openings booked on booked.id=p.opening_id
              where p.vendor_id=v.id and p.status='confirmed' and circuito.opening_conflicts_with_date(o.id,booked.occurrence_id))
          ),'{}'::uuid[]) as vendor_ids
        from circuito.vendors v
        left join circuito.participations existing on existing.opening_id=o.id and existing.vendor_id=v.id
        cross join lateral (select circuito.vendor_matches_opening_category(v.categories,o.category) as category_matches) matches
        where has_store and o.state='open' and m.published and m.visible and v.owner_id=actor and v.published
      ) eligible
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

create or replace function public.circuito_participation_send(p_openings uuid[],p_vendor uuid,p_invite boolean,p_note text)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=circuito.actor(); item record; v circuito.vendors; inserted_count integer:=0;
begin
  if p_invite is null or p_openings is null or cardinality(p_openings) not between 1 and 30 or cardinality(p_openings)<>(select count(distinct x) from unnest(p_openings) x) then
    raise exception 'invalid_selection';
  end if;
  if p_invite then raise exception 'manual_invitations_disabled'; end if;
  perform circuito.require_role('vendor');
  select * into v from circuito.vendors where id=p_vendor and published for update;
  if not found or (not p_invite and v.owner_id<>actor) then raise exception 'profile_unavailable'; end if;
  for item in select o.id,o.category,o.deadline,o.closed,o.spots,d.day,d.ends,d.canceled,m.city_id,m.published,m.owner_id
    from circuito.openings o join circuito.occurrences d on d.id=o.occurrence_id join circuito.markets m on m.id=d.market_id
    where o.id=any(p_openings) order by d.day,d.id,o.id for update of d,o
  loop
    if (p_invite and item.owner_id<>actor) or item.closed or item.canceled or not item.published or not circuito.can_view_owner(item.owner_id)
      or circuito.ended(item.day,item.ends,item.city_id)
      or (item.deadline is not null and item.deadline<circuito.today(item.city_id))
      or (v.available_from is not null and v.available_from>item.day)
      or (v.available_until is not null and v.available_until<item.day)
      then raise exception 'opening_unavailable'; end if;
    if not circuito.vendor_matches_opening_category(v.categories,item.category) then
      raise exception 'opening_category_mismatch' using detail=item.category;
    end if;
    if circuito.opening_filled(item.id,item.spots)
      then raise exception 'opening_full'; end if;
    if not p_invite and exists(select 1 from circuito.participations p join circuito.vendors existing on existing.id=p.vendor_id
      where p.opening_id=item.id and p.status='applied' and existing.owner_id=actor) then
      raise exception 'participation_exists';
    end if;
    if not p_invite and exists (
      select 1 from circuito.participations p join circuito.openings booked on booked.id=p.opening_id
      where p.vendor_id=v.id and p.status='confirmed' and circuito.opening_conflicts_with_date(item.id,booked.occurrence_id)
    ) then raise exception 'vendor_already_booked'; end if;
    insert into circuito.participations(opening_id,vendor_id,status,note)
    values(item.id,v.id,case when p_invite then 'invited' else 'applied' end,coalesce(p_note,''))
    on conflict(opening_id,vendor_id) do update set status=excluded.status,note=excluded.note,decision_note='',date_change=null,updated_at=now()
    where circuito.participations.status in ('canceled','withdrawn','declined');
    if not found then raise exception 'participation_exists'; end if;
    inserted_count:=inserted_count+1;
  end loop;
  if inserted_count<>cardinality(p_openings) then raise exception 'opening_unavailable'; end if;
end $$;
