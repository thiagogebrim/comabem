create or replace function public.circuito_vendor(p_id uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select circuito.vendor_json(v,true)||jsonb_build_object('photos',v.photos,
    'appearances',coalesce((select jsonb_agg(jsonb_build_object('occurrence_id',d.id,'market_id',m.id,'market',m.name,'day',d.day,'starts',d.starts,'ends',d.ends) order by d.day)
      from circuito.occurrences d join circuito.markets m on m.id=d.market_id
      where m.published and not d.canceled and not circuito.ended(d.day,d.ends,m.city_id) and exists (
        select 1 from circuito.openings o join circuito.participations p on p.opening_id=o.id
        where o.occurrence_id=d.id and p.vendor_id=v.id and p.status='confirmed'
      )),'[]')
  ) from circuito.vendors v where v.id=p_id and ((v.owner_id=auth.uid() and circuito.active_role()='vendor') or circuito.vendor_public(v.id))
$$;


create function public.circuito_cancel_vendor_date(p_date uuid,p_vendor uuid) returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid:=circuito.require_role('vendor');
begin
  if not exists(select 1 from circuito.vendors where id=p_vendor and owner_id=actor) then
    raise exception 'participation_unavailable';
  end if;
  perform 1 from circuito.occurrences d join circuito.markets m on m.id=d.market_id
    where d.id=p_date and not d.canceled and not circuito.ended(d.day,d.ends,m.city_id) for update of d;
  if not found then raise exception 'participation_unavailable'; end if;

  update circuito.participations p
    set status='canceled',updated_at=now(),decision_note='Participação cancelada pelo expositor.'
    from circuito.openings o
    where p.opening_id=o.id and o.occurrence_id=p_date and p.vendor_id=p_vendor and p.status='confirmed';
  if not found then raise exception 'participation_unavailable'; end if;
end $$;

revoke all on function public.circuito_cancel_vendor_date(uuid,uuid) from public,anon,authenticated;
grant execute on function public.circuito_cancel_vendor_date(uuid,uuid) to authenticated;
