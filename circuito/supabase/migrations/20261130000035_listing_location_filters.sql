drop function public.circuito_dashboard(integer,uuid,text,uuid,text,date,date);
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
            where p.opening_id=o.id and p.status='applied' and applied.owner_id=actor) as application_pending,m.name market,m.city_id,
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
            and exists(select 1 from circuito.vendors v where v.owner_id=actor))))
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
          case when selected_role='admin' then v.phone else m.phone end contact_phone,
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


revoke all on function public.circuito_dashboard(integer,uuid,text,uuid,text,date,date,integer) from public,anon,authenticated;
grant execute on function public.circuito_dashboard(integer,uuid,text,uuid,text,date,date,integer) to authenticated;





create function public.circuito_listing_markets() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=circuito.actor(); selected_role text:=circuito.active_role();
begin
 return coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'name',m.name,'city_id',m.city_id) order by m.name)
 from circuito.markets m where
 (selected_role='admin' and m.owner_id=actor) or
 (selected_role='vendor' and m.published and exists(select 1 from circuito.vendors v where v.owner_id=actor))), '[]'::jsonb);
end $$;
revoke all on function public.circuito_listing_markets() from public,anon,authenticated;
grant execute on function public.circuito_listing_markets() to authenticated;
