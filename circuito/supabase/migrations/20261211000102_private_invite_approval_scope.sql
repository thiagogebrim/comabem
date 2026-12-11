-- The organizer's date roster must use the same private booking scope as notifications.
create or replace function public.circuito_organizer_approvals(p_market uuid,p_day date,p_category text default null,p_offset integer default 0)
returns jsonb language sql stable security definer set search_path='' as $$
  with selected as materialized (
    select m.id,m.name,m.city_id,event.id as occurrence_id,event.day
    from circuito.markets m join circuito.occurrences event on event.market_id=m.id
    where m.id=p_market and m.owner_id=circuito.require_role('admin') and event.day=p_day and not event.canceled
  ), matching as materialized (
    select p.*,root.id series_id,root.title opening_title,root.recurring,root.selected_dates,root.invite_only,o.category,o.fee_cents,
      d.day,d.starts,d.ends,d.market_id,s.name market
    from selected s join circuito.occurrences d on d.market_id=s.id
    join circuito.openings o on o.occurrence_id=d.id
    join circuito.participations p on p.opening_id=o.id and p.status='applied'
    join circuito.openings root on root.id=coalesce(o.series_opening_id,o.id)
    where not d.canceled and d.day>=circuito.today(s.city_id) and not circuito.ended(d.day,d.ends,s.city_id)
      and (p_category is null or o.category=p_category)
      and (d.id=s.occurrence_id or (not root.invite_only and p.date_change is null and not p.date_selected and
        ((root.recurring and s.day>=d.day) or s.occurrence_id=any(root.selected_dates))))
    order by p.updated_at desc,root.id,p.vendor_id,d.day,p.id
    offset greatest(coalesce(p_offset,0),0) limit 21
  ), page as materialized (
    select * from matching order by updated_at desc,series_id,vendor_id,day,id limit 20
  ), profiles as materialized (
    select v.id,v.name,v.owner_id,v.phone,circuito.listing_vendor_profile(v,auth.uid(),false) profile
    from circuito.vendors v where v.id in (select vendor_id from page)
  )
  select jsonb_build_object(
    'items',coalesce((select jsonb_agg((to_jsonb(p)-'selected_dates')||jsonb_build_object(
      'vendor',v.name,'vendor_profile',v.profile,'organizer',true,'applicant',false,'ended',false,'canceled',false,
      'contact_phone',case when circuito.can_view_owner(v.owner_id) then v.phone end,
      'scope_days',case when p.invite_only and p.date_change is null then
        array(select d.day from circuito.participations member join circuito.openings slot on slot.id=member.opening_id
          join circuito.occurrences d on d.id=slot.occurrence_id
          where (slot.id=p.series_id or slot.series_opening_id=p.series_id) and member.vendor_id=p.vendor_id
            and member.status='applied' and not d.canceled order by d.day)
      when p.date_change is null and not p.date_selected and (p.recurring or p.selected_dates is not null) then
        array(select d.day from circuito.occurrences d where d.market_id=p.market_id and not d.canceled
          and ((p.recurring and d.day>=p.day) or d.id=any(p.selected_dates)) order by d.day) else '{}'::date[] end
      ) order by p.updated_at desc,p.series_id,p.vendor_id,p.day,p.id)
      from page p join profiles v on v.id=p.vendor_id),'[]'),
    'more',(select count(*)>20 from matching)
  )
$$;
