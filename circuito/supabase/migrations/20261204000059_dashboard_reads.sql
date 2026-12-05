-- The dashboard needs profile cards, dates, and counts. Keep the full editing API separate.
create function public.circuito_profile_cards()
returns jsonb language sql stable security definer set search_path='' as $$
  with viewer as materialized (select circuito.actor() id,circuito.active_role() role)
  select jsonb_build_object(
    'markets',coalesce((select jsonb_agg(circuito.market_card(m,a.id,true) order by m.name,m.id)
      from circuito.markets m where m.owner_id=a.id and a.role='admin'),'[]'),
    'vendors',coalesce((select jsonb_agg(circuito.listing_vendor_profile(v,a.id,true)
        || jsonb_build_object('review_ticket',v.review_ticket,'review_rejected',v.review_rejected) order by v.name,v.id)
      from circuito.vendors v where v.owner_id=a.id and a.role='vendor'),'[]')
  ) from viewer a
$$;

create or replace function public.circuito_account_profile() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare viewer uuid:=circuito.actor();
begin
  return coalesce((select jsonb_build_object('role',a.role,'name',a.name,'phone',a.phone,
    'city',(select jsonb_build_object('id',c.id,'name',c.name,'state',c.state)
      from public.municipalities c where c.id=a.city_id),
    'vendor_city',case when a.role='vendor' and a.city_id is null then (
      select jsonb_build_object('id',c.id,'name',c.name,'state',c.state)
      from circuito.vendors v join public.municipalities c on c.id=v.city_id
      where v.owner_id=viewer order by v.name,v.id limit 1
    ) end)
    from circuito.account_roles a where a.account_id=viewer),
    '{"role":null,"name":null,"phone":null,"vendor_city":null}'::jsonb);
end $$;

create function public.circuito_organizer_pending()
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(to_jsonb(p) order by p.market_id),'[]')
  from (
    select distinct on (m.id) m.id market_id,d.day,count(*) as count
    from circuito.markets m join circuito.occurrences d on d.market_id=m.id
    join circuito.openings o on o.occurrence_id=d.id
    join circuito.participations p on p.opening_id=o.id and p.status='applied'
    where m.owner_id=circuito.require_role('admin') and not d.canceled and d.day>=circuito.today(m.city_id)
      and not circuito.ended(d.day,d.ends,m.city_id)
    group by m.id,d.day order by m.id,d.day
  ) p
$$;

create function public.circuito_organizer_events(p_offset integer default 0,p_limit integer default 10)
returns jsonb language sql stable security definer set search_path='' as $$
  with viewer as materialized (select circuito.require_role('admin') id),
  page_size as (select greatest(1,least(coalesce(p_limit,10),30)) size),
  upcoming as materialized (
    select d.*
    from viewer a join circuito.markets m on m.owner_id=a.id
    join circuito.occurrences d on d.market_id=m.id
    where not d.canceled and d.day>=circuito.today(m.city_id) and not circuito.ended(d.day,d.ends,m.city_id)
    order by d.day,d.starts,d.id
    offset greatest(coalesce(p_offset,0),0) limit (select size+1 from page_size)
  ), page as materialized (
    select * from upcoming order by day,starts,id limit (select size from page_size)
  )
  select jsonb_build_object(
    'dates',coalesce((select jsonb_agg(to_jsonb(d)||jsonb_build_object('lineup','[]'::jsonb,'ended',false)
      order by d.day,d.starts,d.id) from page d),'[]'),
    'markets',coalesce((select jsonb_object_agg(m.id,circuito.market_card(m,auth.uid(),true))
      from circuito.markets m where m.id in (select market_id from page)),'{}'),
    'more',(select count(*) from upcoming)>(select size from page_size)
  )
$$;

create function public.circuito_vendor_agenda(p_status text default null,p_offset integer default 0,p_limit integer default 30)
returns jsonb language sql stable security definer set search_path='' as $$
  with stores as materialized (
    select id,name from circuito.vendors where owner_id=circuito.require_role('vendor')
  ), page_size as (select greatest(1,least(coalesce(p_limit,30),60)) size),
  events as materialized (
    select p.id,p.status,v.name vendor,m.id market_id,m.name market,coalesce(o.series_opening_id,o.id) series_id,
      d.day,d.starts,d.ends,d.canceled,circuito.ended(d.day,d.ends,m.city_id) ended
    from stores v join circuito.participations p on p.vendor_id=v.id
    join circuito.openings o on o.id=p.opening_id join circuito.occurrences d on d.id=o.occurrence_id
    join circuito.markets m on m.id=d.market_id
    where (p_status is null and p.status in ('confirmed','canceled'))
      or (p_status='canceled' and p.status='canceled')
      or (p_status='roster' and p.status='confirmed' and not d.canceled and d.day>=circuito.today(m.city_id)
        and not circuito.ended(d.day,d.ends,m.city_id))
    order by d.day,d.starts,p.id
    offset greatest(coalesce(p_offset,0),0) limit (select size+1 from page_size)
  )
  select jsonb_build_object('registered',exists(select 1 from stores),
    'items',coalesce((select jsonb_agg(to_jsonb(e) order by e.day,e.starts,e.id)
      from (select * from events order by day,starts,id limit (select size from page_size)) e),'[]'),
    'more',(select count(*) from events)>(select size from page_size))
$$;

create function public.circuito_organizer_approvals(p_market uuid,p_day date,p_category text default null,p_offset integer default 0)
returns jsonb language sql stable security definer set search_path='' as $$
  with selected as materialized (
    select m.id,m.name,m.city_id,event.id as occurrence_id,event.day
    from circuito.markets m join circuito.occurrences event on event.market_id=m.id
    where m.id=p_market and m.owner_id=circuito.require_role('admin') and event.day=p_day and not event.canceled
  ), matching as materialized (
    select p.*,root.id series_id,root.title opening_title,root.recurring,root.selected_dates,o.category,o.fee_cents,
      d.day,d.starts,d.ends,d.market_id,s.name market
    from selected s join circuito.occurrences d on d.market_id=s.id
    join circuito.openings o on o.occurrence_id=d.id
    join circuito.participations p on p.opening_id=o.id and p.status='applied'
    join circuito.openings root on root.id=coalesce(o.series_opening_id,o.id)
    where not d.canceled and d.day>=circuito.today(s.city_id) and not circuito.ended(d.day,d.ends,s.city_id)
      and (p_category is null or o.category=p_category)
      and (d.id=s.occurrence_id or (p.date_change is null and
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
      'scope_days',case when p.date_change is null and (p.recurring or p.selected_dates is not null) then
        array(select d.day from circuito.occurrences d where d.market_id=p.market_id and not d.canceled
          and ((p.recurring and d.day>=p.day) or d.id=any(p.selected_dates)) order by d.day) else '{}'::date[] end
      ) order by p.updated_at desc,p.series_id,p.vendor_id,p.day,p.id)
      from page p join profiles v on v.id=p.vendor_id),'[]'),
    'more',(select count(*)>20 from matching)
  )
$$;

create function public.circuito_listing_market_options(p_city integer default null)
returns jsonb language sql stable security definer set search_path='' as $$
  with viewer as materialized (select circuito.actor() id,circuito.active_role() role)
  select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'name',m.name,'city_id',m.city_id)
    order by m.name,m.id),'[]')
  from viewer a join circuito.markets m on (p_city is null or m.city_id=p_city)
  where (a.role='admin' and m.owner_id=a.id) or
    (a.role='vendor' and m.published and circuito.can_view_owner(m.owner_id)
      and exists(select 1 from circuito.vendors v where v.owner_id=a.id))
$$;

revoke all on function public.circuito_profile_cards(),public.circuito_organizer_pending(),
  public.circuito_organizer_events(integer,integer),public.circuito_vendor_agenda(text,integer,integer),
  public.circuito_organizer_approvals(uuid,date,text,integer),public.circuito_listing_market_options(integer)
  from public,anon,authenticated;
grant execute on function public.circuito_profile_cards(),public.circuito_organizer_pending(),
  public.circuito_organizer_events(integer,integer),public.circuito_vendor_agenda(text,integer,integer),
  public.circuito_organizer_approvals(uuid,date,text,integer),public.circuito_listing_market_options(integer) to authenticated;

