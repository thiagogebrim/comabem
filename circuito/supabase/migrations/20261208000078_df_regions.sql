-- Administrative regions share Brasília's IBGE municipality ID.
alter table circuito.account_roles add column df_region_id integer
  check (df_region_id is null or (city_id is not distinct from 5300108 and df_region_id between 1 and 37));
alter table circuito.markets add column df_region_id integer
  check (df_region_id is null or (city_id is not distinct from 5300108 and df_region_id between 1 and 37));
alter table circuito.vendors add column df_region_id integer
  check (df_region_id is null or (city_id is not distinct from 5300108 and df_region_id between 1 and 37));

create function circuito.clear_df_region() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.city_id is distinct from 5300108 then new.df_region_id:=null; end if;
  return new;
end $$;
create trigger clear_df_region before update of city_id on circuito.account_roles for each row execute function circuito.clear_df_region();
create trigger clear_df_region before update of city_id on circuito.markets for each row execute function circuito.clear_df_region();
create trigger clear_df_region before update of city_id on circuito.vendors for each row execute function circuito.clear_df_region();

create function circuito.city_with_df_region(p_city integer,p_region integer) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',c.id,'name',c.name,'state',c.state)
    || case when p_region is not null then jsonb_build_object('dfRegionId',p_region) else '{}'::jsonb end
  from public.municipalities c where c.id=p_city
$$;

create function public.circuito_save_default_city(p_city integer,p_df_region integer) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform public.circuito_save_default_city(p_city);
  update circuito.account_roles set df_region_id=p_df_region where account_id=auth.uid();
  return public.circuito_account_profile();
end $$;

create function public.circuito_save_account_profile(p_role text,p_name text,p_phone text,p_city integer,p_df_region integer) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform public.circuito_save_account_profile(p_role,p_name,p_phone,p_city);
  update circuito.account_roles set df_region_id=p_df_region where account_id=auth.uid();
  return public.circuito_account_profile();
end $$;

revoke all on function circuito.clear_df_region(),circuito.city_with_df_region(integer,integer) from public,anon,authenticated;
revoke all on function public.circuito_save_default_city(integer,integer),
  public.circuito_save_account_profile(text,text,text,integer,integer) from public,anon,authenticated;
grant execute on function public.circuito_save_default_city(integer,integer),
  public.circuito_save_account_profile(text,text,text,integer,integer) to authenticated;

create or replace function public.circuito_account_profile() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare viewer uuid:=circuito.actor();
begin
  return coalesce((select jsonb_build_object('role',a.role,'name',a.name,'phone',a.phone,
    'city',circuito.city_with_df_region(a.city_id,a.df_region_id),
    'vendor_city',case when a.role='vendor' and a.city_id is null then (
      select circuito.city_with_df_region(v.city_id,v.df_region_id)
      from circuito.vendors v
      where v.owner_id=viewer order by v.name,v.id limit 1
    ) end)
    from circuito.account_roles a where a.account_id=viewer),
    '{"role":null,"name":null,"phone":null,"vendor_city":null}'::jsonb);
end $$;

create or replace function circuito.market_json(m circuito.markets, private boolean default false) returns jsonb
language sql stable set search_path='' as $$
  select (to_jsonb(m)-'owner_id'-'phone'-'photos') ||
    jsonb_build_object('owned',m.owner_id=auth.uid() and circuito.active_role()='admin', 'cover',coalesce(m.avatar,m.photos[1]),
      'city',circuito.city_with_df_region(m.city_id,m.df_region_id),
      'rating',(select jsonb_build_object('average',round(avg(stars),1),'count',count(*),'mine',max(stars) filter(where reviewer=auth.uid()))
        from circuito.market_ratings where target=m.id))
    || case when private and m.owner_id=auth.uid() and circuito.active_role()='admin' then jsonb_build_object('phone',m.phone,'photos',m.photos) else '{}'::jsonb end
$$;

create or replace function circuito.vendor_json(v circuito.vendors, private boolean default false) returns jsonb
language sql stable set search_path='' as $$
  select (to_jsonb(v)-'owner_id'-'phone'-'photos'-'available_from'-'available_until'-'avatar'-'instagram'-'owner_name') ||
    jsonb_build_object('owned',v.owner_id=auth.uid() and circuito.active_role()='vendor','cover',v.avatar,
      'city',circuito.city_with_df_region(v.city_id,v.df_region_id),
      'rating',(select jsonb_build_object('average',round(avg(stars),1),'count',count(*),'mine',max(stars) filter(where reviewer=auth.uid()))
        from circuito.vendor_ratings where target=v.id))
    || case when auth.uid() is not null then jsonb_build_object('instagram',v.instagram) else '{}'::jsonb end
    || case when private and v.owner_id=auth.uid() and circuito.active_role()='vendor' then
      jsonb_build_object('phone',v.phone,'owner_name',v.owner_name,'photos',v.photos,'available_from',v.available_from,'available_until',v.available_until)
      else '{}'::jsonb end
$$;

create or replace function circuito.listing_market_profile(m circuito.markets, viewer uuid, is_owner boolean, cover_photo text)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object(
    'id',m.id,'name',m.name,'description',m.description,'category',m.category,'categories',m.categories,
    'published',m.published,'owned',is_owner,'cover',cover_photo,
    'city',circuito.city_with_df_region(m.city_id,m.df_region_id),
    'rating',(select jsonb_build_object('average',round(avg(r.stars),1),'count',count(*),'mine',max(r.stars) filter(where r.reviewer=viewer))
      from circuito.market_ratings r where r.target=m.id)
  )
$$;

create or replace function circuito.listing_vendor_profile(v circuito.vendors, viewer uuid, is_owner boolean)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object(
    'id',v.id,'name',v.name,'description',v.description,'category',v.category,'categories',v.categories,
    'published',v.published,'owned',is_owner,'cover',v.avatar,
    'city',circuito.city_with_df_region(v.city_id,v.df_region_id),
    'rating',(select jsonb_build_object('average',round(avg(r.stars),1),'count',count(*),'mine',max(r.stars) filter(where r.reviewer=viewer))
      from circuito.vendor_ratings r where r.target=v.id)
  ) || case when viewer is not null then jsonb_build_object('instagram',v.instagram) else '{}'::jsonb end
$$;

create or replace function public.circuito_market_management(p_id uuid,p_edit boolean default false)
returns jsonb language sql stable security definer set search_path='' as $$
  select case when p_edit then circuito.market_json(m,true)
    else jsonb_build_object(
      'id',m.id,'name',m.name,'description',m.description,'category',m.category,'categories',m.categories,
      'owned',true,'published',m.published,'review_ticket',m.review_ticket,'review_rejected',m.review_rejected,
      'address',m.address,'lat',m.lat,'lng',m.lng,'cover',null,
      'city',circuito.city_with_df_region(m.city_id,m.df_region_id),
      'rating',(select jsonb_build_object('average',round(avg(stars),1),'count',count(*),'mine',null)
        from circuito.market_ratings where target=m.id),
      'schedule',(select to_jsonb(s) from circuito.schedules s where s.market_id=m.id),
      'dates',coalesce((select jsonb_agg(to_jsonb(d)||jsonb_build_object(
        'ended',circuito.ended(d.day,d.ends,m.city_id),'lineup','[]'::jsonb) order by d.day)
        from circuito.occurrences d where d.market_id=m.id and d.day>=circuito.today(m.city_id)),'[]')
    ) end
  from circuito.markets m where m.id=p_id and m.owner_id=circuito.require_role('admin')
    and circuito.can_view_owner(m.owner_id)
$$;

create or replace function public.circuito_save_profile(p_kind text,p_id uuid,p_data jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare result uuid;
begin
  result:=public.circuito_save_profile_vendor_hero(p_kind,p_id,p_data);
  if p_kind='market' and p_data ? 'hero_photos' then
    if jsonb_typeof(p_data->'hero_photos') is distinct from 'array' or jsonb_array_length(p_data->'hero_photos')>10 then raise exception 'invalid_photos'; end if;
    update circuito.markets set hero_photos=circuito.photos(p_data->'hero_photos') where id=result and owner_id=auth.uid();
  elsif p_kind='vendor' and p_data ? 'subcategories' then
    update circuito.vendors v set subcategories=circuito.normalize_vendor_subcategories(p_data->'subcategories',v.categories)
      where v.id=result and v.owner_id=auth.uid();
  end if;
  if p_data ? 'df_region_id' then
    if p_kind='market' then
      update circuito.markets set df_region_id=(p_data->>'df_region_id')::integer where id=result and owner_id=auth.uid();
    elsif p_kind='vendor' then
      update circuito.vendors set df_region_id=(p_data->>'df_region_id')::integer where id=result and owner_id=auth.uid();
    end if;
  end if;
  return result;
end $$;

create function circuito.participation_dashboard_page(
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
create or replace function circuito.participation_dashboard_page(
  p_offset integer,p_market uuid,p_entry_status text,p_opening uuid,p_opening_status text,
  p_opening_day date,p_opening_end date,p_city integer,p_category text,p_section text,p_compact boolean
) returns jsonb language sql stable set search_path='' as $$
  select circuito.participation_dashboard_page(p_offset,p_market,p_entry_status,p_opening,p_opening_status,
    p_opening_day,p_opening_end,p_city,p_category,p_section,p_compact,null)
$$;

create function public.circuito_participation_dashboard(p_offset integer,p_market uuid,
  p_entry_status text,p_opening uuid,p_opening_status text,p_opening_day date,p_opening_end date,p_city integer,
  p_category text,p_section text,p_df_region integer)
returns jsonb language sql stable security definer set search_path='' as $$
  select circuito.participation_dashboard_page(p_offset,p_market,p_entry_status,p_opening,p_opening_status,
    p_opening_day,p_opening_end,p_city,p_category,p_section,true,p_df_region)
$$;

create function public.circuito_listing_market_options(p_city integer,p_df_region integer)
returns jsonb language sql stable security definer set search_path='' as $$
  with viewer as materialized (select circuito.actor() id,circuito.active_role() role)
  select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'name',m.name,'city_id',m.city_id)
    order by m.name,m.id),'[]')
  from viewer a join circuito.markets m on (p_city is null or m.city_id=p_city)
  where (p_df_region is null or m.df_region_id=p_df_region) and ((a.role='admin' and m.owner_id=a.id) or
    (a.role='vendor' and m.published and circuito.can_view_owner(m.owner_id)
      and exists(select 1 from circuito.vendors v where v.owner_id=a.id)))
$$;

revoke all on function circuito.participation_dashboard_page(integer,uuid,text,uuid,text,date,date,integer,text,text,boolean,integer),
  public.circuito_participation_dashboard(integer,uuid,text,uuid,text,date,date,integer,text,text,integer),
  public.circuito_listing_market_options(integer,integer) from public,anon,authenticated;
grant execute on function public.circuito_participation_dashboard(integer,uuid,text,uuid,text,date,date,integer,text,text,integer),
  public.circuito_listing_market_options(integer,integer) to authenticated;
