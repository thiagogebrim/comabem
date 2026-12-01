drop function public.circuito_dashboard(integer,uuid,text,uuid,text);

create or replace function public.circuito_dashboard(p_offset integer default 0,p_market uuid default null,
p_entry_status text default null,p_opening uuid default null,p_opening_status text default 'open',p_opening_day date default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=circuito.actor(); selected_role text:=circuito.active_role();
begin
  return jsonb_build_object(
    'can_manage_openings',selected_role='admin' and exists(select 1 from circuito.markets where owner_id=actor and (p_market is null or id=p_market)),
    'can_view_openings',(selected_role='vendor' and exists(select 1 from circuito.vendors where owner_id=actor)) or
      (selected_role='admin' and exists(select 1 from circuito.markets where owner_id=actor and (p_market is null or id=p_market))),
    'openings',coalesce((
      select jsonb_agg(to_jsonb(x) order by x.day,x.id) from (
        select o.*, array(select scoped.day from circuito.occurrences scoped where scoped.id=any(o.selected_dates) and not scoped.canceled order by scoped.day) as selected_days, d.market_id,d.day,d.starts,d.ends,d.canceled,listing.state,matched.day as matched_day,matched.starts as matched_starts,matched.ends as matched_ends,
          cardinality(eligible.vendor_ids)>0 as can_apply,eligible.vendor_ids as eligible_vendor_ids,
          exists(select 1 from circuito.participations p join circuito.vendors applied on applied.id=p.vendor_id
            where p.opening_id=o.id and p.status='applied' and applied.owner_id=actor) as application_pending,m.name market,m.city_id,
          (selected_role='admin' and m.owner_id=actor) as owned, (select count(*) from circuito.participations p where p.opening_id=o.id and p.status='confirmed') as confirmed
        from circuito.openings o join circuito.occurrences d on d.id=o.occurrence_id
        join circuito.markets m on m.id=d.market_id
        left join circuito.occurrences matched on matched.market_id=m.id and matched.day=p_opening_day
          and (matched.id=d.id or (o.recurring and matched.day>=d.day) or matched.id=any(o.selected_dates))
        cross join lateral (select case when d.canceled or o.closed then 'closed'
          when circuito.opening_filled(o.id,o.spots) then 'filled' else 'open' end state) listing
        cross join lateral (select array(
          select v.id from circuito.vendors v where selected_role='vendor' and listing.state='open' and m.published
            and v.owner_id=actor and v.published and circuito.vendor_matches_category(v.categories,o.category)
            and (v.available_from is null or v.available_from<=d.day)
            and (v.available_until is null or v.available_until>=d.day)
            and not exists(select 1 from circuito.participations p join circuito.openings booked on booked.id=p.opening_id
              where p.vendor_id=v.id and p.status='confirmed' and circuito.opening_conflicts_with_date(o.id,booked.occurrence_id))
        ) as vendor_ids) eligible
        where not o.removed and o.series_opening_id is null and listing.state=p_opening_status
          and listing.state<>'filled'
          and (p_opening_day is null or (matched.id is not null and
            (listing.state='closed' or (not matched.canceled and not circuito.ended(matched.day,matched.ends,m.city_id)))))
          and (p_market is null or m.id=p_market) and not circuito.ended(d.day,d.ends,m.city_id)
          and ((selected_role='admin' and m.owner_id=actor) or (selected_role='vendor' and listing.state='open' and m.published
            and exists(select 1 from circuito.vendors v where v.owner_id=actor)))
        order by d.day,o.id limit 60 offset greatest(coalesce(p_offset,0),0)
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
        select p.*, root.recurring,grouped.series_id,grouped.latest as group_updated_at,o.category,o.fee_cents,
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


revoke all on function public.circuito_dashboard(integer,uuid,text,uuid,text,date) from public,anon,authenticated;
grant execute on function public.circuito_dashboard(integer,uuid,text,uuid,text,date) to authenticated;
