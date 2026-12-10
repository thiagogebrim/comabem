-- Existing whole-series consent applies to the cadence the vendor accepted.
alter table circuito.schedules add column cadence_changed_at timestamptz;

create function circuito.track_schedule_cadence() returns trigger
language plpgsql set search_path='' as $$
begin
  if tg_op='INSERT' then
    if exists (
      select 1 from circuito.recurring_roster r join circuito.openings root on root.id=r.series_id
      join circuito.occurrences d on d.id=root.occurrence_id
      where d.market_id=new.market_id and r.stopped_at is null
    ) then new.cadence_changed_at:=now(); end if;
  elsif (array(select distinct d from unnest(old.weekdays) d order by d),old.starts,old.ends)
    is distinct from (array(select distinct d from unnest(new.weekdays) d order by d),new.starts,new.ends) then
    new.cadence_changed_at:=now();
  end if;
  return new;
end $$;

create trigger track_schedule_cadence before insert or update of weekdays,starts,ends on circuito.schedules
for each row execute function circuito.track_schedule_cadence();

revoke all on function circuito.track_schedule_cadence() from public,anon,authenticated;

create or replace function circuito.confirm_rolling_roster(target circuito.occurrences) returns void
language plpgsql set search_path='' as $$
declare member record; slot uuid;
begin
  for member in
    select root.id series_id,root.category,root.spots,root.fee_cents,root.fee_frequency,root.note,r.vendor_id,
      coalesce(r.confirmed_at<s.cadence_changed_at,false) needs_reconfirmation
    from circuito.recurring_roster r
    join circuito.openings root on root.id=r.series_id
    join circuito.occurrences anchor on anchor.id=root.occurrence_id
    join circuito.markets m on m.id=anchor.market_id
    join circuito.schedules s on s.market_id=m.id
    join circuito.vendors v on v.id=r.vendor_id
    where anchor.market_id=target.market_id and anchor.day<target.day and not target.canceled
      and root.recurring and not root.closed and not root.removed and r.stopped_at is null
      and m.published and v.published and target.day between coalesce(v.available_from,target.day) and coalesce(v.available_until,target.day)
      and circuito.vendor_matches_opening_category(v.categories,root.category)
      and not exists(select 1 from circuito.suspended_accounts a where a.user_id in (m.owner_id,v.owner_id))
      and not exists(select 1 from circuito.profile_blocks b where (b.viewer,b.profile_owner) in ((m.owner_id,v.owner_id),(v.owner_id,m.owner_id)))
    order by root.id,r.confirmed_at,r.vendor_id
  loop
    perform pg_advisory_xact_lock(hashtextextended('booking/' || member.vendor_id::text,0));
    if circuito.vendor_conflicts_with_occurrence(member.vendor_id,target.id)
      or circuito.series_date_filled(member.series_id,target.id,member.spots) then continue; end if;
    slot:=null;
    insert into circuito.openings(occurrence_id,category,spots,fee_cents,fee_frequency,note,closed,series_opening_id)
    values(target.id,member.category,1,member.fee_cents,member.fee_frequency,member.note,true,member.series_id)
    on conflict(series_opening_id,occurrence_id) do nothing returning id into slot;
    if slot is null then
      select id into slot from circuito.openings where occurrence_id=target.id and series_opening_id=member.series_id;
    end if;
    if member.needs_reconfirmation then
      insert into circuito.participations(opening_id,vendor_id,status,note,date_change)
      values(slot,member.vendor_id,'invited','A feira adicionou uma data. Aceite o convite para incluí-la no seu calendário.','added')
      on conflict(opening_id,vendor_id) do nothing;
    else
      insert into circuito.participations(opening_id,vendor_id,status)
      values(slot,member.vendor_id,'confirmed') on conflict(opening_id,vendor_id) do nothing;
    end if;
  end loop;
end $$;
