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
    if (p_invite and item.owner_id<>actor) or item.closed or item.canceled or not item.published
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

