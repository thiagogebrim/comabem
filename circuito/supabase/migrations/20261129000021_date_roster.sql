create function public.circuito_date_roster(p_date uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare selected circuito.occurrences; city integer;
begin
  select d.* into selected from circuito.occurrences d join circuito.markets m on m.id=d.market_id
    where d.id=p_date and m.owner_id=circuito.require_role('admin');
  if not found then raise exception 'profile_unavailable'; end if;
  select city_id into city from circuito.markets where id=selected.market_id;

  return coalesce((
    with listings as (
      select o.*,anchor.canceled as anchor_canceled,circuito.ended(anchor.day,anchor.ends,city) as anchor_ended
      from circuito.openings o join circuito.occurrences anchor on anchor.id=o.occurrence_id
      where o.series_opening_id is null and anchor.market_id=selected.market_id and
        (anchor.id=p_date or (o.recurring and anchor.day<=selected.day) or p_date=any(o.selected_dates))
    ), booked as (
      select p.id,o.category,o.fee_cents,p.status,p.decision_note,circuito.vendor_json(v) as vendor,
        (select round(avg(stars),1) from circuito.vendor_ratings where target=v.id) as score,v.created_at
      from circuito.openings o join circuito.participations p on p.opening_id=o.id
      join circuito.vendors v on v.id=p.vendor_id
      where o.occurrence_id=p_date and p.status in ('confirmed','canceled','withdrawn')
    ), rows as (
      select id,category,fee_cents,'open' as status,'Aberta' as label,note,null::jsonb as vendor,
        null::numeric as score,null::timestamptz as created_at
      from listings where not closed and not removed and not anchor_canceled and not selected.canceled
        and not anchor_ended and not circuito.ended(selected.day,selected.ends,city) and not circuito.opening_filled(id,spots)
      union all
      select id,category,fee_cents,'canceled',case when removed then 'Vaga removida'
        when selected.canceled or anchor_canceled then 'Data cancelada' else 'Vaga fechada' end,
        note,null::jsonb,null::numeric,null::timestamptz
      from listings where closed or removed or anchor_canceled or selected.canceled
      union all
      select id,category,fee_cents,case when status='confirmed' then 'confirmed' else 'canceled' end,
        case status when 'confirmed' then 'Confirmada' when 'withdrawn' then 'Inscrição retirada' else 'Cancelada' end,
        decision_note,vendor,score,created_at
      from booked
    )
    select jsonb_agg(to_jsonb(rows)-'score'-'created_at' order by score desc nulls last,created_at,category,id) from rows
  ),'[]');
end $$;

revoke all on function public.circuito_date_roster(uuid) from public,anon,authenticated;
grant execute on function public.circuito_date_roster(uuid) to authenticated;
