-- Apply account blocks before paginating public results, and keep existing booking history without contact links.
create or replace function public.circuito_markets(p_city integer default null,p_lat double precision default null,p_lng double precision default null,
  p_radius integer default 50,p_day date default null,p_category text default null,p_offset integer default 0)
returns jsonb language sql stable security definer set search_path='' as $$
  with center as (
    select coalesce(p_lat,c.center_lat) lat,coalesce(p_lng,c.center_lng) lng
    from (select 1) seed left join public.municipalities c on c.id=p_city
  ), results as (
    select m, d.day, d.starts, d.ends, coalesce(m.lat,c.center_lat) pin_lat, coalesce(m.lng,c.center_lng) pin_lng,
      circuito.distance(center.lat,center.lng,coalesce(m.lat,c.center_lat),coalesce(m.lng,c.center_lng)) km
    from circuito.markets m join public.municipalities c on c.id=m.city_id cross join center
    cross join lateral (
      select x.day,x.starts,x.ends from circuito.occurrences x
      where x.market_id=m.id and not x.canceled and not circuito.ended(x.day,x.ends,m.city_id) and (p_day is null or x.day=p_day)
    and (p_category is null or m.category=p_category or exists (
      select 1 from circuito.occurrences dx join circuito.openings o on o.occurrence_id=dx.id
      where dx.market_id=m.id and dx.day=x.day and o.category=p_category
    ) or exists (
      select 1 from circuito.occurrences dx join circuito.openings o on o.occurrence_id=dx.id
      join circuito.participations p on p.opening_id=o.id join circuito.vendors v on v.id=p.vendor_id
      where dx.market_id=m.id and dx.day=x.day and p.status='confirmed' and v.published and circuito.can_view_owner(v.owner_id) and p_category=any(v.categories)
    ))
      order by x.day limit 1
    ) d
    where m.published and circuito.can_view_owner(m.owner_id)
  ), page as (
    select * from results
    where (p_city is null and p_lat is null and p_lng is null)
      or km<=greatest(1,least(200,coalesce(p_radius,50)))
      or (km is null and (m).city_id=p_city)
    order by km nulls last, day, (m).id
    offset greatest(coalesce(p_offset,0),0) limit 30
  )
  select coalesce(jsonb_agg(circuito.market_json(m)||jsonb_build_object(
    'next_day',day,'starts',starts,'ends',ends,'pin_lat',pin_lat,'pin_lng',pin_lng,'distance',round(km::numeric,1)
  ) order by km nulls last,day,(m).id),'[]') from page
$$;

create or replace function public.circuito_market(p_id uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select circuito.market_json(m,true) || jsonb_build_object(
    'photos',m.photos,
    'can_view_openings',coalesce((circuito.active_role()='admin' and m.owner_id=auth.uid()) or (circuito.active_role()='vendor' and exists(select 1 from circuito.vendors v where v.owner_id=auth.uid())),false),
    'schedule',case when m.owner_id=auth.uid() and circuito.active_role()='admin' then (select to_jsonb(s) from circuito.schedules s where s.market_id=m.id) end,
    'dates',coalesce((select jsonb_agg(to_jsonb(d)||jsonb_build_object('ended',circuito.ended(d.day,d.ends,m.city_id), 'lineup', coalesce((
      select jsonb_agg(circuito.vendor_json(v) order by r.average desc nulls last,v.created_at,v.id)
      from circuito.vendors v cross join lateral (select round(avg(stars),1) average from circuito.vendor_ratings where target=v.id) r where v.published and circuito.can_view_owner(v.owner_id) and not d.canceled and exists (
        select 1 from circuito.openings o join circuito.participations p on p.opening_id=o.id
        where o.occurrence_id=d.id and p.vendor_id=v.id and p.status='confirmed'
      )
    ),'[]')) order by d.day)
      from circuito.occurrences d where d.market_id=m.id and d.day>=circuito.today(m.city_id)), '[]')
  ) from circuito.markets m where m.id=p_id and circuito.can_view_owner(m.owner_id) and (m.published or (m.owner_id=auth.uid() and circuito.active_role()='admin'))
$$;

create or replace function public.circuito_vendor(p_id uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select circuito.vendor_json(v,true)||jsonb_build_object('photos',v.photos,
    'appearances',coalesce((select jsonb_agg(jsonb_build_object('occurrence_id',d.id,'market_id',m.id,'market',m.name,'day',d.day,'starts',d.starts,'ends',d.ends) order by d.day)
      from circuito.occurrences d join circuito.markets m on m.id=d.market_id
      where m.published and circuito.can_view_owner(m.owner_id) and not d.canceled and not circuito.ended(d.day,d.ends,m.city_id) and exists (
        select 1 from circuito.openings o join circuito.participations p on p.opening_id=o.id
        where o.occurrence_id=d.id and p.vendor_id=v.id and p.status='confirmed'
      )),'[]')
  ) from circuito.vendors v where v.id=p_id and circuito.can_view_owner(v.owner_id) and ((v.owner_id=auth.uid() and circuito.active_role()='vendor') or circuito.vendor_public(v.id) or (v.review_ticket is null and not v.review_rejected and exists(select 1 from circuito.participations p join circuito.openings o on o.id=p.opening_id join circuito.occurrences d on d.id=o.occurrence_id join circuito.markets m on m.id=d.market_id where p.vendor_id=v.id and m.owner_id=auth.uid() and circuito.active_role()='admin')))
$$;

create or replace function circuito.vendor_public(v uuid) returns boolean language sql stable set search_path='' as $$
  select exists(select 1 from circuito.vendors x join circuito.participations p on p.vendor_id=x.id
    join circuito.openings o on o.id=p.opening_id join circuito.occurrences d on d.id=o.occurrence_id
    join circuito.markets m on m.id=d.market_id
    where x.id=v and x.published and circuito.can_view_owner(x.owner_id) and circuito.can_view_owner(m.owner_id) and p.status='confirmed' and m.published and not d.canceled)
$$;

create or replace function public.circuito_vendor_directory(p_date uuid,p_category text default null,p_city integer default null,p_search text default '')
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare event_day date;
begin
  select d.day into event_day from circuito.occurrences d join circuito.markets m on m.id=d.market_id
    where d.id=p_date and m.owner_id=circuito.require_role('admin') and not d.canceled;
  if not found then raise exception 'profile_unavailable'; end if;
  return coalesce((select jsonb_agg(circuito.vendor_json(v) order by v.name,v.id) from (
    select x.* from circuito.vendors x where x.published and circuito.can_view_owner(x.owner_id) and circuito.vendor_matches_category(x.categories,p_category)
      and (p_city is null or x.city_id=p_city) and x.name ilike '%'||coalesce(p_search,'')||'%'
      and (x.available_from is null or x.available_from<=event_day) and (x.available_until is null or x.available_until>=event_day)
    order by x.name,x.id limit 60
  ) v),'[]');
end $$;

create or replace function public.circuito_dashboard(p_offset integer default 0,p_market uuid default null,
p_entry_status text default null,p_opening uuid default null,p_opening_status text default 'open',p_opening_day date default null,p_opening_end date default null,p_city integer default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=circuito.actor(); selected_role text:=circuito.active_role();
begin
  return jsonb_build_object(
    'can_manage_openings',selected_role='admin' and exists(select 1 from circuito.markets where owner_id=actor and (p_market is null or id=p_market)),
    'can_view_openings',(selected_role='vendor' and exists(select 1 from circuito.vendors where owner_id=actor)) or
      (selected_role='admin' and exists(select 1 from circuito.markets where owner_id=actor and (p_market is null or id=p_market))),
    'openings',coalesce((
      select jsonb_agg(to_jsonb(x) order by coalesce(x.matched_day,x.day),x.id) from (
        select o.*, array(select scoped.day from circuito.occurrences scoped where scoped.id=any(o.selected_dates) and not scoped.canceled order by scoped.day) as selected_days, d.market_id,d.day,d.starts,d.ends,d.canceled,circuito.ended(d.day,d.ends,m.city_id) as ended,listing.state,matched.day as matched_day,matched.starts as matched_starts,matched.ends as matched_ends,
          cardinality(eligible.vendor_ids)>0 as can_apply,eligible.vendor_ids as eligible_vendor_ids,
          exists(select 1 from circuito.participations p join circuito.vendors applied on applied.id=p.vendor_id
            where p.opening_id=o.id and p.status='applied' and applied.owner_id=actor) as application_pending,m.name market,m.city_id,circuito.market_json(m) as market_profile,
          case when selected_role='admin' and m.owner_id=actor then (select count(*) from circuito.participations p where p.opening_id=o.id and p.status='applied') else 0 end as pending_approvals,
          (selected_role='admin' and m.owner_id=actor) as owned, (select count(*) from circuito.participations p where p.opening_id=o.id and p.status='confirmed') as confirmed
        from circuito.openings o join circuito.occurrences d on d.id=o.occurrence_id
        join circuito.markets m on m.id=d.market_id
        cross join lateral (select case when d.canceled or o.closed then 'closed'
          when circuito.opening_filled(o.id,o.spots) then 'filled' else 'open' end state) listing
        left join lateral (
          select event.id,event.day,event.starts,event.ends
          from circuito.occurrences event
          where event.market_id=m.id and event.day between p_opening_day and coalesce(p_opening_end,p_opening_day)
            and (event.id=d.id or (o.recurring and event.day>=d.day) or event.id=any(o.selected_dates))
            and (listing.state<>'open' or (not event.canceled and not circuito.ended(event.day,event.ends,m.city_id)))
          order by event.day limit 1
        ) matched on true
        cross join lateral (select array(
          select v.id from circuito.vendors v where selected_role='vendor' and listing.state='open' and m.published
            and circuito.can_view_owner(m.owner_id)
            and v.owner_id=actor and v.published and circuito.vendor_matches_category(v.categories,o.category)
            and (v.available_from is null or v.available_from<=d.day)
            and (v.available_until is null or v.available_until>=d.day)
            and not exists(select 1 from circuito.participations p join circuito.openings booked on booked.id=p.opening_id
              where p.vendor_id=v.id and p.status='confirmed' and circuito.opening_conflicts_with_date(o.id,booked.occurrence_id))
        ) as vendor_ids) eligible
        where (p_city is null or m.city_id=p_city) and o.series_opening_id is null and (p_market is null or m.id=p_market) and (
          (p_opening=o.id and ((selected_role='admin' and m.owner_id=actor) or
            (selected_role='vendor' and exists(
              select 1 from circuito.participations own_entry
              join circuito.openings own_opening on own_opening.id=own_entry.opening_id
              join circuito.vendors own_vendor on own_vendor.id=own_entry.vendor_id
              where own_vendor.owner_id=actor
                and (own_opening.id=o.id or own_opening.series_opening_id=o.id)
            )))) or
          (p_opening is null and not o.removed and listing.state=p_opening_status
          and listing.state<>'filled'
          and (p_opening_day is null or matched.id is not null)
          and (p_market is null or m.id=p_market) and not circuito.ended(d.day,d.ends,m.city_id)
          and ((selected_role='admin' and m.owner_id=actor) or (selected_role='vendor' and listing.state='open' and m.published
            and circuito.can_view_owner(m.owner_id) and exists(select 1 from circuito.vendors v where v.owner_id=actor))))
        )
        order by coalesce(matched.day,d.day),o.id limit 60 offset case when p_opening is null then greatest(coalesce(p_offset,0),0) else 0 end
      ) x
    ),'[]'),
    'entries',coalesce((
      with eligible as (
        select p.id,p.vendor_id,p.updated_at,coalesce(o.series_opening_id,o.id) as series_id
        from circuito.participations p join circuito.vendors v on v.id=p.vendor_id
        join circuito.openings o on o.id=p.opening_id join circuito.occurrences d on d.id=o.occurrence_id
        join circuito.markets m on m.id=d.market_id
        where (p_market is null or m.id=p_market) and ((selected_role='admin' and m.owner_id=actor) or (selected_role='vendor' and v.owner_id=actor))
          and (p_opening is null or p.opening_id=p_opening or o.series_opening_id=p_opening)
          and (p_entry_status is null
            or (p_entry_status='open' and p.status in ('applied','invited','confirmed') and not d.canceled
              and not circuito.ended(d.day,d.ends,m.city_id))
            or (p_entry_status='roster' and p.status='confirmed' and not d.canceled and not circuito.ended(d.day,d.ends,m.city_id))
            or (p_entry_status='pending' and p.status in ('applied','invited') and not d.canceled)
            or (p_entry_status='rejected' and p.status='declined')
            or (p_entry_status='canceled' and p.status in ('canceled','withdrawn')))
      ), page as (
        select series_id,vendor_id,max(updated_at) as latest from eligible
        group by series_id,vendor_id order by latest desc,series_id,vendor_id
        limit 60 offset greatest(coalesce(p_offset,0),0)
      )
      select jsonb_agg(to_jsonb(x)-'group_updated_at' order by x.group_updated_at desc,x.series_id,x.vendor_id,x.day,x.id) from (
        select p.*, root.title as opening_title,root.recurring,grouped.series_id,grouped.latest as group_updated_at,o.category,o.fee_cents,
          d.day,d.starts,d.ends,d.canceled,m.id market_id,m.name market,v.name vendor,circuito.vendor_json(v) vendor_profile,
          (selected_role='admin' and m.owner_id=actor) as organizer,(selected_role='vendor' and v.owner_id=actor) as applicant,
          case when selected_role='admin' and circuito.can_view_owner(v.owner_id) then v.phone
               when selected_role='vendor' and circuito.can_view_owner(m.owner_id) then m.phone end contact_phone,
          circuito.ended(d.day,d.ends,m.city_id) as ended,
          case when p.status in ('applied','invited') and p.date_change is null and (root.recurring or root.selected_dates is not null)
            then array(select sd.day from circuito.occurrences sd where sd.market_id=m.id and not sd.canceled
              and ((root.recurring and sd.day>=d.day) or sd.id=any(root.selected_dates)) order by sd.day)
            else array[]::date[] end as scope_days
        from eligible e join page grouped using(series_id,vendor_id)
        join circuito.participations p on p.id=e.id join circuito.vendors v on v.id=p.vendor_id
        join circuito.openings o on o.id=p.opening_id join circuito.openings root on root.id=grouped.series_id
        join circuito.occurrences d on d.id=o.occurrence_id join circuito.markets m on m.id=d.market_id
      ) x
    ),'[]')
  );
end $$;

create or replace function public.circuito_category_dashboard(p_offset integer default 0,p_market uuid default null,
p_entry_status text default null,p_opening uuid default null,p_opening_status text default 'open',p_opening_day date default null,p_opening_end date default null,p_city integer default null,p_category text default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=circuito.actor(); selected_role text:=circuito.active_role();
begin
  return jsonb_build_object(
    'can_manage_openings',selected_role='admin' and exists(select 1 from circuito.markets where owner_id=actor and (p_market is null or id=p_market)),
    'can_view_openings',(selected_role='vendor' and exists(select 1 from circuito.vendors where owner_id=actor)) or
      (selected_role='admin' and exists(select 1 from circuito.markets where owner_id=actor and (p_market is null or id=p_market))),
    'openings',coalesce((
      select jsonb_agg(to_jsonb(x) order by coalesce(x.matched_day,x.day),x.id) from (
        select o.*, array(select scoped.day from circuito.occurrences scoped where scoped.id=any(o.selected_dates) and not scoped.canceled order by scoped.day) as selected_days, d.market_id,d.day,d.starts,d.ends,d.canceled,circuito.ended(d.day,d.ends,m.city_id) as ended,listing.state,matched.day as matched_day,matched.starts as matched_starts,matched.ends as matched_ends,
          cardinality(eligible.vendor_ids)>0 as can_apply,eligible.vendor_ids as eligible_vendor_ids,
          exists(select 1 from circuito.participations p join circuito.vendors applied on applied.id=p.vendor_id
            where p.opening_id=o.id and p.status='applied' and applied.owner_id=actor) as application_pending,m.name market,m.city_id,circuito.market_json(m) as market_profile,
          case when selected_role='admin' and m.owner_id=actor then (select count(*) from circuito.participations p where p.opening_id=o.id and p.status='applied') else 0 end as pending_approvals,
          (selected_role='admin' and m.owner_id=actor) as owned, (select count(*) from circuito.participations p where p.opening_id=o.id and p.status='confirmed') as confirmed
        from circuito.openings o join circuito.occurrences d on d.id=o.occurrence_id
        join circuito.markets m on m.id=d.market_id
        cross join lateral (select case when d.canceled or o.closed then 'closed'
          when circuito.opening_filled(o.id,o.spots) then 'filled' else 'open' end state) listing
        left join lateral (
          select event.id,event.day,event.starts,event.ends
          from circuito.occurrences event
          where event.market_id=m.id and event.day between p_opening_day and coalesce(p_opening_end,p_opening_day)
            and (event.id=d.id or (o.recurring and event.day>=d.day) or event.id=any(o.selected_dates))
            and (listing.state<>'open' or (not event.canceled and not circuito.ended(event.day,event.ends,m.city_id)))
          order by event.day limit 1
        ) matched on true
        cross join lateral (select array(
          select v.id from circuito.vendors v where selected_role='vendor' and listing.state='open' and m.published
            and circuito.can_view_owner(m.owner_id)
            and v.owner_id=actor and v.published and circuito.vendor_matches_category(v.categories,o.category)
            and (v.available_from is null or v.available_from<=d.day)
            and (v.available_until is null or v.available_until>=d.day)
            and not exists(select 1 from circuito.participations p join circuito.openings booked on booked.id=p.opening_id
              where p.vendor_id=v.id and p.status='confirmed' and circuito.opening_conflicts_with_date(o.id,booked.occurrence_id))
        ) as vendor_ids) eligible
        where (p_category is null or o.category=p_category or o.category='any') and (p_city is null or m.city_id=p_city) and o.series_opening_id is null and (p_market is null or m.id=p_market) and (
          (p_opening=o.id and ((selected_role='admin' and m.owner_id=actor) or
            (selected_role='vendor' and exists(
              select 1 from circuito.participations own_entry
              join circuito.openings own_opening on own_opening.id=own_entry.opening_id
              join circuito.vendors own_vendor on own_vendor.id=own_entry.vendor_id
              where own_vendor.owner_id=actor
                and (own_opening.id=o.id or own_opening.series_opening_id=o.id)
            )))) or
          (p_opening is null and not o.removed and listing.state=p_opening_status
          and listing.state<>'filled'
          and (p_opening_day is null or matched.id is not null)
          and (p_market is null or m.id=p_market) and not circuito.ended(d.day,d.ends,m.city_id)
          and ((selected_role='admin' and m.owner_id=actor) or (selected_role='vendor' and listing.state='open' and m.published
            and circuito.can_view_owner(m.owner_id) and exists(select 1 from circuito.vendors v where v.owner_id=actor))))
        )
        order by coalesce(matched.day,d.day),o.id limit 60 offset case when p_opening is null then greatest(coalesce(p_offset,0),0) else 0 end
      ) x
    ),'[]'),
    'entries',coalesce((
      with eligible as (
        select p.id,p.vendor_id,p.updated_at,coalesce(o.series_opening_id,o.id) as series_id
        from circuito.participations p join circuito.vendors v on v.id=p.vendor_id
        join circuito.openings o on o.id=p.opening_id join circuito.occurrences d on d.id=o.occurrence_id
        join circuito.markets m on m.id=d.market_id
        where (p_market is null or m.id=p_market) and ((selected_role='admin' and m.owner_id=actor) or (selected_role='vendor' and v.owner_id=actor))
          and (p_opening is null or p.opening_id=p_opening or o.series_opening_id=p_opening)
          and (p_entry_status is null
            or (p_entry_status='open' and p.status in ('applied','invited','confirmed') and not d.canceled
              and not circuito.ended(d.day,d.ends,m.city_id))
            or (p_entry_status='roster' and p.status='confirmed' and not d.canceled and not circuito.ended(d.day,d.ends,m.city_id))
            or (p_entry_status='canceled' and p.status in ('canceled','withdrawn')))
      ), page as (
        select series_id,vendor_id,max(updated_at) as latest from eligible
        group by series_id,vendor_id order by latest desc,series_id,vendor_id
        limit 60 offset greatest(coalesce(p_offset,0),0)
      )
      select jsonb_agg(to_jsonb(x)-'group_updated_at' order by x.group_updated_at desc,x.series_id,x.vendor_id,x.day,x.id) from (
        select p.*, root.title as opening_title,root.recurring,grouped.series_id,grouped.latest as group_updated_at,o.category,o.fee_cents,
          d.day,d.starts,d.ends,d.canceled,m.id market_id,m.name market,v.name vendor,circuito.vendor_json(v) vendor_profile,
          (selected_role='admin' and m.owner_id=actor) as organizer,(selected_role='vendor' and v.owner_id=actor) as applicant,
          case when selected_role='admin' and circuito.can_view_owner(v.owner_id) then v.phone
               when selected_role='vendor' and circuito.can_view_owner(m.owner_id) then m.phone end contact_phone,
          circuito.ended(d.day,d.ends,m.city_id) as ended,
          case when p.status in ('applied','invited') and p.date_change is null and (root.recurring or root.selected_dates is not null)
            then array(select sd.day from circuito.occurrences sd where sd.market_id=m.id and not sd.canceled
              and ((root.recurring and sd.day>=d.day) or sd.id=any(root.selected_dates)) order by sd.day)
            else array[]::date[] end as scope_days
        from eligible e join page grouped using(series_id,vendor_id)
        join circuito.participations p on p.id=e.id join circuito.vendors v on v.id=p.vendor_id
        join circuito.openings o on o.id=p.opening_id join circuito.openings root on root.id=grouped.series_id
        join circuito.occurrences d on d.id=o.occurrence_id join circuito.markets m on m.id=d.market_id
      ) x
    ),'[]')
  );
end $$;

create or replace function public.circuito_listing_markets() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=circuito.actor(); selected_role text:=circuito.active_role();
begin
 return coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'name',m.name,'city_id',m.city_id) order by m.name)
 from circuito.markets m where
 (selected_role='admin' and m.owner_id=actor) or
 (selected_role='vendor' and m.published and circuito.can_view_owner(m.owner_id) and exists(select 1 from circuito.vendors v where v.owner_id=actor))), '[]'::jsonb);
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
      or not circuito.vendor_matches_category(v.categories,item.category) or (v.available_from is not null and v.available_from>item.day)
      or (v.available_until is not null and v.available_until<item.day)
      then raise exception 'opening_unavailable'; end if;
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
    where circuito.participations.status in ('canceled','withdrawn');
    if not found then raise exception 'participation_exists'; end if;
    inserted_count:=inserted_count+1;
  end loop;
  if inserted_count<>cardinality(p_openings) then raise exception 'opening_unavailable'; end if;
end $$;

create or replace function public.circuito_participation_decide(p_id uuid,p_action text,p_note text default '')
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=circuito.actor(); x record; target text; selected_role text:=circuito.active_role();
begin
  if p_action='confirm' then
    -- A store can only confirm one booking at a time, even across different markets.
    perform 1 from circuito.vendors store join circuito.participations p on p.vendor_id=store.id
    join circuito.openings o on o.id=p.opening_id join circuito.occurrences d on d.id=o.occurrence_id
    join circuito.markets m on m.id=d.market_id
    where p.id=p_id and ((selected_role='admin' and actor=m.owner_id) or (selected_role='vendor' and actor=store.owner_id)) for update of store;
  end if;
  select p.status,p.date_change,o.id as opening_id,o.closed,o.spots,d.canceled,d.day,d.ends,m.city_id,m.published,
    m.owner_id market_owner,v.owner_id vendor_owner,v.published vendor_visible into x
  from circuito.participations p join circuito.openings o on o.id=p.opening_id
  join circuito.occurrences d on d.id=o.occurrence_id join circuito.markets m on m.id=d.market_id
  join circuito.vendors v on v.id=p.vendor_id where p.id=p_id and ((selected_role='admin' and actor=m.owner_id) or (selected_role='vendor' and actor=v.owner_id))
  for update of d,o,p;
  if not found or x.canceled or circuito.ended(x.day,x.ends,x.city_id) then raise exception 'participation_unavailable'; end if;
  if p_action='confirm' and ((x.status='applied' and (selected_role='admin' and actor=x.market_owner)) or (x.status='invited' and (selected_role='vendor' and actor=x.vendor_owner))) then
    if (x.closed and x.date_change is null) or not x.published or not x.vendor_visible
      or not circuito.can_view_owner(case when selected_role='admin' then x.vendor_owner else x.market_owner end) then raise exception 'opening_unavailable'; end if;
    if (x.date_change is null and circuito.opening_filled(x.opening_id,x.spots)) or (x.date_change is not null and (select count(*) from circuito.participations where opening_id=x.opening_id and status='confirmed')>=x.spots) then raise exception 'opening_full'; end if;
    target:='confirmed';
  elsif p_action='decline' and ((x.status='applied' and (selected_role='admin' and actor=x.market_owner)) or (x.status='invited' and (selected_role='vendor' and actor=x.vendor_owner))) then
    target:='declined';
  elsif p_action='withdraw' and ((x.status='applied' and (selected_role='vendor' and actor=x.vendor_owner)) or (x.status='invited' and (selected_role='admin' and actor=x.market_owner))
    or x.status='confirmed') then
    target:=case when x.status='confirmed' then 'canceled' else 'withdrawn' end;
  else raise exception 'participation_unavailable'; end if;
  update circuito.participations set status=target,decision_note=coalesce(p_note,''),updated_at=now() where id=p_id;
end $$;
