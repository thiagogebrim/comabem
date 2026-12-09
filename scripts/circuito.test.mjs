import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const project = new URL('../circuito/supabase/migrations/', import.meta.url);
const [owner, firstVendor, secondVendor, outsider, unverified, moderator] = [11, 12, 13, 14, 15, 16]
  .map(value => '00000000-0000-4000-8000-0000000000' + value);

test('Circuito enforces dates, participation privacy, capacity and ratings', async () => {
  await using db = await PGlite.create();
  await db.exec(`
    create role anon;
    create role authenticated;
    create role supabase_auth_admin;
    create role service_role;
    create schema auth;
    create table auth.users (id uuid primary key, email_confirmed_at timestamptz, created_at timestamptz default now());
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid
    $$;
  `);
  await db.query('insert into auth.users values ($1,now()),($2,now()),($3,now()),($4,now()),($5,null),($6,now())',
    [owner, firstVendor, secondVendor, outsider, unverified, moderator]);
  for (const name of (await readdir(project)).filter(name => name.endsWith('.sql')).sort()) {
    await db.exec(await readFile(new URL(name, project), 'utf8'));
  }
  const value = async (sql, args) => (await db.query(sql, args)).rows[0]?.value;
  await db.query('insert into circuito.moderators(user_id) values ($1)', [moderator]);
  const signUp = provider => value('select public.circuito_before_user_created($1::jsonb) value', [
    JSON.stringify({ user: { app_metadata: { provider } } }),
  ]);
  await db.exec('set role supabase_auth_admin');
  assert.equal((await signUp('email')).error.http_code, 403);
  assert.deepEqual(await signUp('google'), {});
  assert.deepEqual(await signUp('apple'), {});
  await db.exec('set role anon');
  await assert.rejects(signUp('email'), /permission denied/);
  await db.exec('reset role');

  async function as(id = null, mode = id === owner ? 'admin' : id === outsider ? 'consumer' : 'vendor') {
    await db.exec('reset role; set role ' + (id ? 'authenticated' : 'anon'));
    await value("select set_config('request.jwt.claim.sub',$1,false) value", [id ?? '']);
    if (id && id !== unverified && mode) await value('select public.circuito_select_role($1) value', [mode]);
  }
  const profile = (kind, fields, id = null) => value('select public.circuito_save_profile($1,$2,$3::jsonb) value', [
    kind, id, JSON.stringify({ category: 'food', city_id: 3550308, phone: '5511912345678', published: true, owner_name: 'Pessoa Responsável', ...fields }),
  ]);
  const marketDetails = id => value('select public.circuito_market($1) value', [id]);
  const marketPage = id => value('select public.circuito_market_page($1) value', [id]);
  const marketCovers = ids => value('select public.circuito_market_covers($1::uuid[]) value', [ids]);
  const marketBanners = ids => value('select public.circuito_market_banner_photos($1::uuid[]) value', [ids]);
  const marketLineup = id => value("select public.circuito_market_lineup($1)->'items' value", [id]);
  const marketVendorPhotos = date => value('select public.circuito_market_vendor_photos($1) value', [date]);
  const notifications = (before = null) => value('select public.circuito_notifications($1) value', [before]);
  const unread = () => value('select public.circuito_notification_count() value');
  const readNotification = id => value('select public.circuito_read_notification($1) value', [id]);
  const marketManagement = (id, edit = false) => value('select public.circuito_market_management($1,$2) value', [id, edit]);
  const vendorDetails = id => value('select public.circuito_vendor($1) value', [id]);
  const vendorPage = id => value('select public.circuito_vendor_page($1) value', [id]);
  const album = (kind, id, view, offset = 0) => value('select public.circuito_profile_photos($1,$2,$3,$4) value', [kind, id, view, offset]);
  const dashboard = market => value('select public.circuito_dashboard(0,$1) value', [market]);
  const dateEdit = (market, id, day, cancel = false) =>
    value("select public.circuito_save_date($1,$2,$3::date,'10:00','17:00',$4) value", [market, id, day, cancel]);
  const vacancy = (date, category = 'food') =>
    value("select public.circuito_save_opening($1,null,$2,1,5000,null,'Chegar antes de abrir',false) value", [date, category]);
  const openingsOn = (market, date, status = 'open') =>
    value('select public.circuito_dashboard(0,$1,null,null,$2,$3::date) value', [market, status, date]);
  const openingsBetween = (market, start, end) =>
    value("select public.circuito_dashboard(0,$1,null,null,'open',$2::date,$3::date) value", [market, start, end]);
  const filterDates = market => value('select public.circuito_opening_filter_dates($1)::text[] value', [market]);
  const send = (openings, vendor, invite) =>
    value("select public.circuito_participation_send($1::uuid[],$2,$3,'Nota privada') value", [openings, vendor, invite]);
  const decide = (id, action) =>
    value("select public.circuito_participation_decide($1,$2,'Confirmação privada') value", [id, action]);
  const rate = (kind, id, stars) => value('select public.circuito_rate($1,$2,$3) value', [kind, id, stars]);
  const days = await value(`select jsonb_build_object(
    'start',((now() at time zone 'America/Sao_Paulo')::date+2)::text,
    'next',((now() at time zone 'America/Sao_Paulo')::date+9)::text,
    'extra',((now() at time zone 'America/Sao_Paulo')::date+3)::text,
    'skipped',((now() at time zone 'America/Sao_Paulo')::date+4)::text,
    'weekday',extract(dow from (now() at time zone 'America/Sao_Paulo')::date+2)::integer) value`);

  await as(unverified);
  await assert.rejects(profile('market', { name: 'Sem confirmação' }), /account_unavailable/);
  await as(owner);
  const marketPhoto = Buffer.from('ffd8ffe2ffd9', 'hex').toString('base64');
  const marketFields = { name: 'Feira de Teste', address: 'Rua da Feira 100', lat: -23.55, lng: -46.63,
    photos: [marketPhoto], hero_photos: [marketPhoto] };
  const market = await profile('market', marketFields);
  assert.equal((await marketDetails(market)).published, true);
  assert.equal((await marketDetails(market)).review_ticket, null);
  await assert.rejects(value('select public.circuito_moderation_queue() value'), /moderator_required/);
  await assert.rejects(value('select public.circuito_apple_authorization($1) value', [owner]), /permission denied/);
  await as();
  assert.equal((await marketDetails(market)).id, market);
  await assert.rejects(marketManagement(market), /permission denied/);
  await as(moderator);
  const queue = await value('select public.circuito_moderation_queue() value');
  assert.deepEqual(queue.profiles, []);
  assert.deepEqual(queue.reports, []);
  await as(owner);
  await assert.rejects(profile('vendor', { name: 'Modo incorreto' }), /role_required/);
  await as(owner, 'vendor');
  const ownVendor = await profile('vendor', { name: 'Expositor do Organizador' });
  assert.equal((await value('select public.circuito_mine() value')).vendors[0].id, ownVendor);
  assert.equal((await vendorDetails(ownVendor)).published, true);
  assert.equal((await vendorDetails(ownVendor)).review_ticket, null);
  await as(owner);
  await value("select public.circuito_save_schedule($1,$2::integer[],$3::date,$4::date,'09:00','18:00') value",
    [market, [days.weekday], days.start, days.next]);
  const initialMarket = await marketDetails(market);
  assert.equal(initialMarket.dates.length, 2);
  const managedMarket = await marketManagement(market);
  assert.equal(managedMarket.owned, true);
  assert.deepEqual(managedMarket.schedule, initialMarket.schedule);
  assert.deepEqual(managedMarket.dates, initialMarket.dates);
  assert.equal(managedMarket.cover, null);
  assert.equal(managedMarket.photos, undefined);
  assert.equal(managedMarket.hero_photos, undefined);
  const editingMarket = await marketManagement(market, true);
  assert.deepEqual(editingMarket.photos, [marketPhoto]);
  assert.deepEqual(editingMarket.hero_photos, [marketPhoto]);
  assert.equal(editingMarket.phone, '5511912345678');
  assert.equal(editingMarket.dates, undefined);
  const [first, second] = initialMarket.dates;
  const extra = await dateEdit(market, null, days.extra);
  await dateEdit(market, second.id, second.day, true);
  assert.deepEqual(await filterDates(market), [days.start, days.extra, days.next]);
  const organizerCards = await value('select public.circuito_profile_cards() value');
  assert.equal(organizerCards.markets[0].cover, marketPhoto);
  assert.equal(organizerCards.markets[0].photos, undefined);
  assert.equal(organizerCards.markets[0].hero_photos, undefined);
  const eventPreview = await value('select public.circuito_organizer_events(0,1) value');
  assert.deepEqual(eventPreview.dates.map(item => item.id), [first.id]);
  assert.equal(eventPreview.more, true);
  assert.equal(eventPreview.markets[market].name, initialMarket.name);
  const nextEvent = await value('select public.circuito_organizer_events(1,1) value');
  assert.deepEqual(nextEvent.dates.map(item => item.id), [extra]);
  assert.equal(nextEvent.more, false);
  const openingA = await vacancy(first.id);
  const openingB = await vacancy(extra);
  const musicOpening = await vacancy(extra, 'music');
  const directory = () => value("select public.circuito_vendor_directory($1,'food',3550308,'') value", [first.id]);
  await as(firstVendor);
  const vendorA = await profile('vendor', { name: 'Comida do Bairro', instagram: 'comida.bairro',
    avatar: marketPhoto, hero_photos: [marketPhoto], photos: [marketPhoto] });
  const vendorSettings = await value('select public.circuito_account_profile() value');
  assert.equal(vendorSettings.vendor_city.id, 3550308);
  const vendorCards = await value('select public.circuito_profile_cards() value');
  assert.equal(vendorCards.vendors[0].id, vendorA);
  assert.equal(vendorCards.vendors[0].photos, undefined);
  assert.equal(vendorCards.vendors[0].phone, undefined);
  assert.deepEqual(await filterDates(market), [days.start, days.extra]);
  const vendorListings = (await dashboard(market)).openings;
  assert.equal(vendorListings.find(row => row.id === musicOpening).can_apply, false);
  assert.equal(vendorListings.find(row => row.id === openingA).can_apply, true);
  const compactListings = await value(
    "select public.circuito_participation_dashboard(p_market=>$1,p_section=>'openings') value", [market],
  );
  assert.deepEqual(compactListings.openings.map(item => item.id), vendorListings.map(item => item.id));
  assert.deepEqual(Object.keys(compactListings.market_profiles), [market]);
  assert.deepEqual(compactListings.market_profiles[market], vendorListings[0].market_profile);
  assert.equal(compactListings.openings[0].market_profile, undefined);
  assert.deepEqual(compactListings.entries, []);
  const foodListings = await value(
    "select public.circuito_participation_dashboard(p_market=>$1,p_category=>'food',p_section=>'openings') value", [market],
  );
  assert.deepEqual(new Set(foodListings.openings.map(item => item.id)), new Set([openingA, openingB]));
  await send([openingA, openingB], vendorA, false);
  assert.deepEqual(await notifications(), []);
  assert.equal((await dashboard(market)).openings.find(item => item.id === openingA).application_pending, true);
  await assert.rejects(send([openingA], vendorA, false), /participation_exists/);
  await as(secondVendor);
  const vendorB = await profile('vendor', { name: 'Café da Praça' });
  await send([openingA], vendorB, false);
  await as(outsider);
  assert.deepEqual(await filterDates(market), []);
  assert.equal((await marketDetails(market)).can_view_openings, false);
  assert.equal((await dashboard(market)).can_view_openings, false);
  assert.deepEqual((await dashboard(market)).openings, []);
  await assert.rejects(send([openingB], vendorB, null), /invalid_selection/);
  await assert.rejects(send([openingB], vendorB, false), /role_required/);
  await assert.rejects(directory(), /role_required/);
  assert.equal((await dashboard(market)).entries.length, 0);
  const consumerDashboard = await value('select public.circuito_participation_dashboard(p_market=>$1) value', [market]);
  assert.equal(consumerDashboard.can_view_openings, false);
  assert.deepEqual(consumerDashboard.market_profiles, {});
  assert.deepEqual(consumerDashboard.vendor_profiles, {});
  assert.deepEqual(await notifications(), []);
  await as(owner);
  const applicationNotices = await notifications();
  assert.equal(await unread(), 3);
  assert.deepEqual(await notifications(applicationNotices[0].id), applicationNotices.slice(1));
  assert.ok(applicationNotices.every(notice => notice.kind === 'application_received' && notice.market_id === market && !notice.read));
  const firstNotice = applicationNotices.find(notice => notice.listing_id === openingA && notice.vendor_name !== 'Café da Praça');
  assert.ok(firstNotice);
  await as(secondVendor);
  await readNotification(firstNotice.id);
  assert.deepEqual(await notifications(), []);
  await as(owner);
  assert.equal(await unread(), 3);
  await readNotification(firstNotice.id);
  await readNotification(firstNotice.id);
  assert.equal(await unread(), 2);
  assert.equal((await notifications()).find(notice => notice.id === firstNotice.id).read, true);
  assert.equal((await marketDetails(market)).can_view_openings, true);
  assert.equal((await directory()).find(item => item.id === vendorB).phone, undefined);
  const pending = (await dashboard(market)).entries;
  const pendingSummary = await value('select public.circuito_organizer_pending() value');
  assert.deepEqual(pendingSummary, [{ market_id: market, day: first.day, count: 2 }]);
  const firstDayApprovals = await value('select public.circuito_organizer_approvals($1,$2) value', [market, first.day]);
  assert.equal(firstDayApprovals.more, false);
  assert.deepEqual(new Set(firstDayApprovals.items.map(row => row.id)),
    new Set(pending.filter(row => row.day === first.day).map(row => row.id)));
  const compactApplications = await value(
    "select public.circuito_participation_dashboard(p_market=>$1,p_entry_status=>'pending',p_section=>'entries') value", [market],
  );
  assert.deepEqual(compactApplications.openings, []);
  assert.deepEqual(compactApplications.entries.map(item => item.id), pending.map(item => item.id));
  assert.deepEqual(compactApplications.vendor_profiles[vendorA], pending.find(item => item.vendor_id === vendorA).vendor_profile);
  assert.equal(compactApplications.entries[0].vendor_profile, undefined);
  const application = (opening, vendor) => pending.find(row => row.opening_id === opening && row.vendor_id === vendor).id;
  await decide(application(openingA, vendorA), 'confirm');
  await assert.rejects(decide(application(openingA, vendorB), 'confirm'), /participation_unavailable/);
  assert.equal((await dashboard(market)).entries.find(item => item.id === application(openingA, vendorB)).status, 'canceled');
  await decide(application(openingB, vendorA), 'decline');
  await as(firstVendor);
  const approvals = await notifications();
  assert.equal(await unread(), 1);
  assert.deepEqual(approvals.map(({ kind, market_id, listing_id }) => [kind, market_id, listing_id]),
    [['application_approved', market, openingA]]);
  await readNotification(approvals[0].id);
  assert.equal(await unread(), 0);
  await as(owner);
  await assert.rejects(send([openingB], vendorB, true), /manual_invitations_disabled/);
  await as(secondVendor);
  await send([openingB], vendorB, false);
  const applied = (await dashboard(market)).entries.find(row => row.opening_id === openingB);
  await as(owner);
  await decide(applied.id, 'confirm');

  await as();
  const publicMarket = await marketDetails(market);
  await assert.rejects(notifications(), /permission denied/);
  assert.equal(publicMarket.can_view_openings, false);
  assert.equal(publicMarket.phone, undefined);
  const publicVendorCard = publicMarket.dates.find(date => date.id === first.id).lineup[0];
  assert.equal(publicVendorCard.id, vendorA);
  assert.equal(publicVendorCard.cover, marketPhoto);
  assert.equal(publicVendorCard.hero_photos, undefined);
  assert.equal(publicVendorCard.instagram, undefined);
  assert.equal(publicVendorCard.phone, undefined);
  assert.equal(publicMarket.dates.find(date => date.id === extra).lineup[0].id, vendorB);
  assert.equal(publicMarket.dates.find(date => date.id === second.id).canceled, true);
  assert.equal((await vendorDetails(vendorA)).phone, undefined);
  assert.equal(await vendorDetails(ownVendor), null);
  const marketOverview = await marketPage(market);
  assert.equal(marketOverview.photos_deferred, true);
  assert.equal(marketOverview.photos, undefined);
  assert.ok(marketOverview.dates.every(day => day.lineup.length === 0));
  const firstLineup = await marketLineup(first.id);
  assert.deepEqual(firstLineup.map(item => item.id), [vendorA]);
  assert.deepEqual(firstLineup[0].photos, [marketPhoto]);
  assert.equal(firstLineup[0].instagram, undefined);
  assert.deepEqual((await marketLineup(extra)).map(item => item.id), [vendorB]);
  assert.deepEqual(await marketLineup(second.id), []);
  assert.equal((await vendorPage(vendorA)).photos, undefined);
  assert.equal((await vendorDetails(vendorA)).product_version, undefined);
  assert.deepEqual(await album('vendor', vendorA, 'products'), { total: 1, items: [{ photo: marketPhoto, description: '' }] });
  await assert.rejects(album('vendor', ownVendor, 'gallery'), /profile_unavailable/);
  assert.deepEqual((await value('select public.circuito_markets(3550308) value')).map(item => item.id), [market]);
  assert.deepEqual(await value('select public.circuito_markets(5300108) value'), []);
  assert.equal((await value("select public.circuito_markets(p_category=>'music') value"))[0].next_day, days.extra);
  await assert.rejects(rate('market', market, 5), /permission denied/);

  await as(outsider);
  await rate('market', market, 4);
  await assert.rejects(rate('market', market, 5), /rating_exists/);
  await rate('vendor', vendorA, 5);
  await value("select public.circuito_report('market',$1,'Informações incorretas') value", [market]);
  assert.deepEqual((await marketDetails(market)).rating, { average: 4, count: 1, mine: 4 });
  assert.equal((await vendorDetails(vendorA)).rating.average, 5);
  await as(owner);
  await assert.rejects(rate('market', market, 5), /own_rating/);
  await assert.rejects(
    value("select public.circuito_save_opening($1,null,'food',2,null,null,'',false) value", [first.id]),
    /single_store_opening/,
  );
  const recurring = await value(
    "select public.circuito_save_store_opening($1,null,'food',null,null,'',false,true) value", [first.id],
  );
  const recurringMatch = (await openingsOn(market, days.extra)).openings.find(item => item.id === recurring);
  assert.equal(recurringMatch.matched_day, days.extra);
  assert.equal(recurringMatch.day, days.start);
  assert.ok(!(await openingsOn(market, days.next)).openings.some(item => item.id === recurring));
  await as(firstVendor);
  assert.equal((await openingsBetween(market, days.extra, days.next)).openings.find(item => item.id === recurring).matched_day, days.extra);
  assert.ok(!(await openingsBetween(market, days.next, days.next)).openings.some(item => item.id === recurring));
  const cover = Buffer.from('ffd8ffe0ffd9', 'hex').toString('base64');
  const secondStore = await profile('vendor', { name: 'A Segunda Loja', photos: [cover] });
  assert.equal((await marketDetails(market)).can_view_openings, true);
  assert.equal((await dashboard(market)).can_view_openings, true);
  await send([recurring], secondStore, false);
  await as(owner);
  assert.equal((await notifications()).filter(notice => notice.listing_id === recurring).length, 1);
  assert.equal((await dashboard(market)).openings.find(row => row.id === recurring).recurring, true);
  const request = (await dashboard(market)).entries.find(row => row.opening_id === recurring);
  assert.equal(request.vendor, 'A Segunda Loja');
  assert.equal(request.vendor_profile.name, request.vendor);
  assert.equal(request.vendor_profile.cover, cover);
  assert.equal(request.vendor_profile.rating.count, 0);
  assert.equal(request.vendor_profile.phone, undefined);
  assert.equal(request.vendor_profile.owner_name, undefined);
  assert.deepEqual(request.scope_days, [days.start, days.extra]);
  await assert.rejects(
    value("select public.circuito_save_store_opening($1,$2,'food',null,null,'',false,false) value", [first.id, recurring]),
    /opening_scope_locked/,
  );
  await decide(request.id, 'confirm');
  const acceptedSeries = (await dashboard(market)).entries.filter(row => row.series_id === recurring);
  assert.deepEqual(acceptedSeries.map(row => [row.day, row.status]), [[days.start, 'confirmed'], [days.extra, 'confirmed']]);
  assert.ok(acceptedSeries.every(row => row.recurring && row.vendor_id === secondStore));
  assert.equal((await dashboard(market)).openings.some(row => row.id === recurring), false);
  const series = (await marketDetails(market)).dates;
  assert.ok(series.find(date => date.id === first.id).lineup.some(item => item.id === secondStore));
  assert.deepEqual(series.find(date => date.id === first.id).lineup.map(item => item.id), [vendorA, secondStore]);
  await as(outsider);
  await rate('vendor', secondStore, 5);
  assert.deepEqual((await marketDetails(market)).dates.find(date => date.id === first.id).lineup.map(item => item.id), [vendorA, secondStore]);
  await as(owner);
  assert.ok(series.find(date => date.id === extra).lineup.some(item => item.id === secondStore));
  assert.equal(series.find(date => date.id === second.id).lineup.length, 0);
  const unselected = await dateEdit(market, null, days.skipped);
  const dated = await value(
    "select public.circuito_save_dated_opening($1,null,'food',null,'',false,false,$2::uuid[]) value",
    [first.id, [first.id, extra]],
  );
  assert.deepEqual((await dashboard(market)).openings.find(row => row.id === dated).selected_days, [days.start, days.extra]);
  assert.ok((await openingsOn(market, days.extra)).openings.some(item => item.id === dated));
  assert.ok(!(await openingsOn(market, days.skipped)).openings.some(item => item.id === dated));
  await as(secondVendor);
  await send([dated], vendorB, false);
  await assert.rejects(value('select public.circuito_remove_market_vendor($1,$2,false) value', [extra, vendorB]),
    /role_required/);
  await as(owner);
  await decide((await dashboard(market)).entries.find(row => row.opening_id === dated).id, 'confirm');
  assert.ok((await marketDetails(market)).dates.find(date => date.id === first.id).lineup.some(item => item.id === vendorB));
  assert.equal((await marketDetails(market)).dates.find(date => date.id === unselected).lineup.length, 0);
  const addedInvite = (await dashboard(market)).entries.find(row => row.series_id === recurring && row.day === days.skipped);
  assert.equal(addedInvite.status, 'invited');
  const invitedRoster = await value('select public.circuito_date_roster($1) value', [unselected]);
  assert.ok(!invitedRoster.some(item => item.id === addedInvite.id));
  assert.equal(addedInvite.date_change, 'added');
  assert.deepEqual(addedInvite.scope_days, []);
  await as(firstVendor);
  await decide(addedInvite.id, 'confirm');
  assert.ok((await marketDetails(market)).dates.find(date => date.id === unselected).lineup.some(item => item.id === secondStore));
  await as(owner);
  await value("select public.circuito_save_date($1,$2,$3::date,'11:00','17:00',false) value", [market, unselected, days.skipped]);
  const changedInvite = (await dashboard(market)).entries.find(row => row.id === addedInvite.id);
  assert.equal(changedInvite.status, 'invited');
  assert.equal(changedInvite.date_change, 'updated');
  assert.equal(changedInvite.starts, '11:00:00');
  assert.equal((await marketDetails(market)).dates.find(date => date.id === unselected).lineup.length, 0);
  await as(firstVendor);
  await decide(changedInvite.id, 'decline');
  await as(owner);
  await value('select public.circuito_remove_market_vendor($1,$2,false) value', [extra, vendorB]);
  assert.equal((await marketDetails(market)).dates.find(date => date.id === extra).lineup.some(item => item.id === vendorB), false);
  assert.ok((await marketDetails(market)).dates.find(date => date.id === first.id).lineup.some(item => item.id === vendorB));
  await value('select public.circuito_remove_market_vendor($1,$2,true) value', [extra, vendorB]);
  assert.equal((await marketDetails(market)).dates.find(date => date.id === first.id).lineup.some(item => item.id === vendorB), false);
  const legacy = await vacancy(first.id);
  await db.exec('reset role; alter table circuito.openings disable trigger single_store_opening');
  await db.query('update circuito.openings set spots=2 where id=$1', [legacy]);
  await db.exec('alter table circuito.openings enable trigger single_store_opening');
  await db.query("insert into circuito.participations(opening_id,vendor_id,status) values($1,$2,'canceled')", [legacy, vendorA]);
  await as(owner);
  await value("select public.circuito_save_dated_opening($1,$2,'food',3000,'Editada',false,true,null) value", [first.id, legacy]);
  const converted = (await dashboard(market)).openings.find(row => row.id === legacy);
  assert.equal(converted.recurring, true);
  assert.equal(converted.spots, 1);
  assert.equal(converted.fee_cents, 3000);
  assert.equal((await dashboard(market)).entries.find(row => row.opening_id === legacy).status, 'canceled');
  await dateEdit(market, first.id, first.day, true);
  assert.equal((await marketDetails(market)).dates.find(date => date.id === first.id).lineup.length, 0);
  assert.ok((await marketDetails(market)).dates.find(date => date.id === extra).lineup.some(item => item.id === secondStore));
  assert.equal((await dashboard(market)).entries.find(row => row.id === application(openingA, vendorA)).status, 'canceled');
  const filtered = (status, opening = null) =>
    value('select public.circuito_dashboard(0,$1,$2,$3) value', [market, status, opening]);
  await as(firstVendor);
  const upcoming = (await filtered('open')).entries.find(row => row.vendor_id === secondStore && row.day === days.extra);
  assert.ok(upcoming);
  assert.deepEqual((await filtered('open', upcoming.opening_id)).entries.map(row => row.id), [upcoming.id]);
  await as(outsider);
  assert.deepEqual((await filtered('open', upcoming.opening_id)).entries, []);
  await assert.rejects(decide(upcoming.id, 'withdraw'), /participation_unavailable/);
  await as(firstVendor);
  await decide(upcoming.id, 'withdraw');
  assert.equal((await filtered('open')).entries.some(row => row.id === upcoming.id), false);
  assert.equal((await filtered('canceled')).entries.find(row => row.id === upcoming.id).status, 'canceled');
  await as();
  assert.equal((await marketDetails(market)).dates.find(date => date.id === extra).lineup.some(item => item.id === secondStore), false);
  const vacancies = (status = 'open') =>
    value('select public.circuito_dashboard(0,$1,null,null,$2) value', [market, status]);
  const setState = (id, action) => value('select public.circuito_set_opening_state($1,$2) value', [id, action]);
  await as(owner);
  const reopenable = await vacancy(unselected);
  await setState(reopenable, 'close');
  assert.equal((await vacancies('closed')).openings.find(row => row.id === reopenable).state, 'closed');
  assert.ok((await openingsOn(market, days.skipped, 'closed')).openings.some(item => item.id === reopenable));
  assert.ok(!(await openingsOn(market, days.extra, 'closed')).openings.some(item => item.id === reopenable));
  assert.ok(!(await vacancies()).openings.some(row => row.id === reopenable));
  await as(secondVendor);
  assert.deepEqual((await vacancies('closed')).openings, []);
  await assert.rejects(setState(reopenable, 'open'), /role_required/);
  await assert.rejects(send([reopenable], vendorB, false), /opening_unavailable/);
  await as(owner);
  await setState(reopenable, 'open');
  await as(secondVendor);
  await send([reopenable], vendorB, false);
  const booked = (await dashboard(market)).entries.find(row => row.opening_id === reopenable);
  await as(owner);
  await decide(booked.id, 'confirm');
  assert.ok(!(await vacancies()).openings.some(row => row.id === reopenable));
  assert.deepEqual((await filtered('roster', reopenable)).entries.map(row => row.id), [booked.id]);
  await assert.rejects(setState(reopenable, 'remove'), /opening_state_unavailable/);
  await as(secondVendor);
  await decide(booked.id, 'withdraw');
  assert.equal((await vacancies()).openings.find(row => row.id === reopenable).state, 'open');
  await send([reopenable], vendorB, false);
  await as(owner);
  await setState(reopenable, 'remove');
  assert.ok(!(await vacancies()).openings.some(row => row.id === reopenable));
  assert.ok(!(await vacancies('closed')).openings.some(row => row.id === reopenable));
  assert.equal((await filtered('canceled', reopenable)).entries[0].status, 'canceled');
  await as(firstVendor);
  const productPhoto = Buffer.from('ffd8ffe1ffd9', 'hex').toString('base64');
  const removable = await profile('vendor', {
    name: 'Loja com produtos', avatar: cover, photos: [productPhoto], instagram: 'Minha.Loja',
    categories: ['retail', 'music'],
  });
  const savedStore = await vendorDetails(removable);
  assert.equal(savedStore.owner_name, 'Pessoa Responsável');
  await assert.rejects(profile('vendor', { name: 'Loja sem responsável', owner_name: '' }), /invalid_owner_name/);
  assert.equal(savedStore.cover, cover);
  assert.deepEqual(savedStore.photos, [productPhoto]);
  assert.equal(savedStore.instagram, 'minha.loja');
  assert.deepEqual(savedStore.categories, ['retail', 'music']);
  const additionalPhotos = Array.from({ length: 7 }, (_, index) =>
    Buffer.from('ffd8ffe3' + index.toString(16).padStart(2, '0') + 'ffd9', 'hex').toString('base64'));
  const savePhotoChanges = version => value('select public.circuito_update_products($1,$2,$3,$4::jsonb,$5) value',
    [removable, version, [1, -1, -2, -3, -4, -5, -6, -7], JSON.stringify(additionalPhotos),
      Array.from({ length: 8 }, (_, index) => 'Produto ' + (index + 1))]);
  await savePhotoChanges(savedStore.product_version);
  await assert.rejects(savePhotoChanges(savedStore.product_version), /gallery_changed/);
  assert.deepEqual((await album('vendor', removable, 'products')).items.map(item => item.photo), [productPhoto, ...additionalPhotos.slice(0, 5)]);
  assert.deepEqual(await album('vendor', removable, 'products', 6), {
    total: 8, items: additionalPhotos.slice(5).map((photo, index) => ({ photo, description: 'Produto ' + (index + 7) })),
  });
  await value("select public.circuito_update_profile('vendor',$1,$2::jsonb) value", [removable, JSON.stringify({
    name: savedStore.name, description: 'Novos detalhes da loja', category: 'retail', city_id: 3550308,
    phone: savedStore.phone, categories: savedStore.categories, owner_name: savedStore.owner_name, published: true,
  })]);
  const updatedStore = await vendorDetails(removable);
  assert.equal(updatedStore.description, 'Novos detalhes da loja');
  assert.deepEqual(updatedStore.photos, [productPhoto, ...additionalPhotos]);
  assert.equal(updatedStore.product_descriptions[7], 'Produto 8');
  await assert.rejects(profile('vendor', { name: 'Sem categorias', categories: [] }), /invalid_vendor_categories/);
  await assert.rejects(profile('vendor', { name: 'Loja inválida', instagram: 'https://example.com/' }), /invalid_instagram/);
  await as(owner);
  const anyOpening = await value("select public.circuito_save_dated_opening($1,null,'any',null,'',false,false,array[$1::uuid]) value", [unselected]);
  const musicOnly = await vacancy(unselected, 'music');
  const otherOpening = await vacancy(unselected, 'other');
  const craftsOnly = await vacancy(unselected, 'crafts');
  const otherDirectory = await value("select public.circuito_vendor_directory($1,'other',null,'') value", [unselected]);
  assert.ok(!otherDirectory.some(item => item.id === removable));
  const musicDirectory = await value("select public.circuito_vendor_directory($1,'music',null,'') value", [unselected]);
  assert.ok(musicDirectory.some(item => item.id === removable));
  await as(firstVendor);
  const eligibleOpenings = (await dashboard(market)).openings;
  assert.equal(eligibleOpenings.find(item => item.id === musicOnly).can_apply, true);
  assert.equal(eligibleOpenings.find(item => item.id === anyOpening).can_apply, true);
  const unrestrictedOpening = eligibleOpenings.find(item => item.id === otherOpening);
  assert.equal(unrestrictedOpening.category, 'other');
  assert.equal(unrestrictedOpening.can_apply, true);
  assert.equal(unrestrictedOpening.application_category_mismatch, false);
  assert.ok(unrestrictedOpening.eligible_vendor_ids.includes(removable));
  const blockedByCategory = eligibleOpenings.find(item => item.id === craftsOnly);
  assert.equal(blockedByCategory.can_apply, false);
  assert.equal(blockedByCategory.application_category_mismatch, true);
  await assert.rejects(send([craftsOnly], removable, false), { message: 'opening_category_mismatch', detail: 'crafts' });
  await send([otherOpening], removable, false);
  assert.equal((await dashboard(market)).openings.find(item => item.id === otherOpening).application_pending, true);
  await send([musicOnly, anyOpening], removable, false);
  assert.equal((await dashboard(market)).openings.find(item => item.id === anyOpening).application_pending, true);
  assert.equal((await dashboard(market)).entries.filter(item =>
    item.vendor_id === removable && [musicOnly, anyOpening].includes(item.opening_id) && item.status === 'applied').length, 2);
  const applicationsByStatus = status => value('select public.circuito_dashboard(0,$1,$2) value', [market, status]);
  const pendingApplication = (await applicationsByStatus('pending')).entries.find(item =>
    item.vendor_id === removable && item.opening_id === musicOnly);
  assert.equal(pendingApplication?.status, 'applied');
  await as(owner);
  await decide(pendingApplication.id, 'decline');
  await as(firstVendor);
  assert.ok(!(await applicationsByStatus('pending')).entries.some(item => item.id === pendingApplication.id));
  assert.ok((await applicationsByStatus('rejected')).entries.some(item => item.id === pendingApplication.id && item.status === 'declined'));
  await as(outsider, 'admin');
  const competingMarket = await profile('market', { name: 'Feira simultânea', address: 'Rua Central 1' });
  const competingDate = await dateEdit(competingMarket, null, days.skipped);
  const competingOpening = await vacancy(competingDate, 'music');
  await as(firstVendor);
  await send([competingOpening], removable, false);
  await as(outsider, 'admin');
  const competingEntry = (await dashboard(competingMarket)).entries.find(item => item.opening_id === competingOpening);
  await decide(competingEntry.id, 'confirm');
  await as(firstVendor);
  const afterBooking = await dashboard(market);
  assert.equal(afterBooking.entries.find(item => item.opening_id === anyOpening && item.vendor_id === removable).status, 'canceled');
  assert.equal(afterBooking.openings.find(item => item.id === anyOpening).application_pending, false);
  assert.ok(!afterBooking.openings.find(item => item.id === anyOpening).eligible_vendor_ids.includes(removable));
  await assert.rejects(send([anyOpening], removable, false), /vendor_already_booked/);
  const unavailableOther = afterBooking.openings.find(item => item.id === otherOpening);
  assert.ok(!unavailableOther.eligible_vendor_ids.includes(removable));
  assert.equal(unavailableOther.application_category_mismatch, false);
  await assert.rejects(send([otherOpening], removable, false), /vendor_already_booked/);
  await as(outsider, 'vendor');
  assert.ok(!(await applicationsByStatus('rejected')).entries.some(item => item.id === pendingApplication.id));
  await assert.rejects(value('select public.circuito_delete_vendor($1) value', [removable]), /profile_unavailable/);
  await as(firstVendor);
  await value('select public.circuito_delete_vendor($1) value', [removable]);
  assert.equal(await vendorDetails(removable), null);
  assert.ok((await value('select public.circuito_mine() value')).vendors.some(item => item.id === secondStore));
  await as(owner);
  const titledOpening = title => value(
    "select public.circuito_save_titled_opening($1,null,$2,'food',null,'',false,false,array[$1::uuid]) value",
    [unselected, title],
  );
  await assert.rejects(titledOpening('  '), /invalid_opening_title/);
  const ownOpening = await titledOpening('  Barraca de comida  ');
  assert.equal((await dashboard(market)).openings.find(item => item.id === ownOpening).title, 'Barraca de comida');
  await assert.rejects(send([ownOpening], ownVendor, false), /role_required/);
  await as(owner, 'consumer');
  assert.deepEqual((await dashboard(market)).openings, []);
  assert.equal((await marketDetails(market)).owned, false);
  await as(owner, 'vendor');
  assert.equal((await value('select public.circuito_account_role() value')), 'vendor');
  const ownMarketInVendorMode = await marketDetails(market);
  assert.equal(ownMarketInVendorMode.owned, false);
  assert.equal(ownMarketInVendorMode.can_view_openings, true);
  assert.equal((await dashboard(market)).openings.find(item => item.id === ownOpening).owned, false);
  await send([ownOpening], ownVendor, false);
  const ownApplication = (await dashboard(market)).entries.find(item => item.opening_id === ownOpening);
  assert.equal(ownApplication.opening_title, 'Barraca de comida');
  assert.equal(ownApplication.organizer, false);
  await assert.rejects(decide(ownApplication.id, 'confirm'), /participation_unavailable/);
  await as(owner);
  const inAdminMode = (await dashboard(market)).entries.find(item => item.id === ownApplication.id);
  assert.equal(inAdminMode.organizer, true);
  assert.equal(inAdminMode.applicant, false);
  const dateRoster = date => value('select public.circuito_date_roster($1) value', [date]);
  assert.ok((await dateRoster(unselected)).some(item =>
    item.id === ownApplication.id && item.status === 'applied' && item.opening_id === ownOpening));
  const scopedApprovals = await value('select public.circuito_organizer_approvals($1,$2) value',
    [market, (await marketDetails(market)).dates.find(date => date.id === unselected).day]);
  assert.ok(scopedApprovals.items.some(row => row.id === ownApplication.id));
  assert.equal((await dashboard(market)).openings.find(item => item.id === ownOpening).pending_approvals, 1);
  await decide(ownApplication.id, 'confirm');
  assert.ok((await dateRoster(unselected)).some(item =>
    item.id === ownApplication.id && item.status === 'confirmed' && item.opening_id === ownOpening && item.title === 'Barraca de comida'));
  const focusedListing = () => value('select public.circuito_dashboard(0,$1,null,$2) value', [market, ownOpening]);
  await value("select public.circuito_save_account_profile('admin','Organizador','5511912345678',3550308) value");
  const savedPreference = await value('select public.circuito_account_profile() value');
  assert.equal(savedPreference.city.id, 3550308);
  assert.equal(savedPreference.city.state, 'SP');
  await value('select public.circuito_save_default_city(null) value');
  assert.equal((await value('select public.circuito_account_profile() value')).city, null);
  await value('select public.circuito_save_default_city(3550308) value');
  assert.equal((await value('select public.circuito_account_profile() value')).city.id, 3550308);
  const listingMarkets = await value('select public.circuito_listing_markets() value');
  assert.ok(listingMarkets.some(item => item.id === market));
  assert.ok(!listingMarkets.some(item => item.id === competingMarket));
  const cityListings = city => value("select public.circuito_dashboard(0,$1,null,null,'open',null,null,$2) value", [market, city]);
  assert.deepEqual((await cityListings(9999999)).openings, []);
  assert.ok((await cityListings(3550308)).openings.every(item => item.city_id === 3550308));

  assert.deepEqual((await focusedListing()).openings.map(item => [item.id,item.state]), [[ownOpening,'filled']]);
  assert.ok(!(await dateRoster(extra)).some(item => item.id === ownApplication.id));
  const cancelVendorDate = vendor => value('select public.circuito_cancel_vendor_date($1,$2) value', [unselected, vendor]);
  await assert.rejects(cancelVendorDate(ownVendor), /role_required/);
  await as(secondVendor);
  assert.deepEqual((await focusedListing()).openings, []);
  await assert.rejects(dateRoster(unselected), /role_required/);
  await assert.rejects(marketManagement(market), /role_required/);
  await assert.rejects(cancelVendorDate(ownVendor), /participation_unavailable/);
  await as(owner, 'vendor');
  assert.deepEqual((await focusedListing()).openings.map(item => [item.id,item.state]), [[ownOpening,'filled']]);
  assert.ok((await focusedListing()).entries.every(item => item.vendor_id === ownVendor));
  assert.ok((await vendorDetails(ownVendor)).appearances.some(item => item.occurrence_id === unselected));
  const agenda = await value("select public.circuito_vendor_agenda('roster',0,30) value");
  assert.ok(agenda.items.some(item => item.id === ownApplication.id));
  assert.ok(agenda.items.every(item => !item.vendor_profile && item.status === 'confirmed' && !item.ended));
  await cancelVendorDate(ownVendor);
  assert.equal((await vendorDetails(ownVendor)).appearances.some(item => item.occurrence_id === unselected), false);
  assert.equal((await dashboard(market)).entries.find(item => item.id === ownApplication.id).status, 'canceled');
  const dateAfterVendorCancellation = (await marketDetails(market)).dates.find(item => item.id === unselected);
  assert.equal(dateAfterVendorCancellation.canceled, false);
  assert.equal(dateAfterVendorCancellation.lineup.some(item => item.id === ownVendor), false);
  assert.equal((await dashboard(market)).openings.find(item => item.id === ownOpening).state, 'open');
  await as(outsider, 'admin');
  await assert.rejects(dateRoster(unselected), /profile_unavailable/);
  assert.equal(await marketManagement(market), null);
  assert.equal(await marketManagement(market, true), null);
  await as(owner);
  const rosterAfterCancellation = await dateRoster(unselected);
  assert.ok(rosterAfterCancellation.some(item => item.id === ownOpening && item.status === 'open'));
  assert.ok(rosterAfterCancellation.some(item => item.id === ownApplication.id && item.status === 'canceled'));
  const rosterOverview = await value('select public.circuito_date_roster_overview($1) value', [unselected]);
  const withoutVendorCards = rows => rows.map(row => ({ ...row, vendor: null })).sort((a, b) => a.id.localeCompare(b.id));
  assert.deepEqual(rosterOverview.sort((a, b) => a.id.localeCompare(b.id)), withoutVendorCards(rosterAfterCancellation));
  const registrationData = { name: 'Feira com agenda', category: 'food', categories: ['food'], city_id: 3550308,
    address: 'Rua de teste 100', phone: '5511912345678', published: true };
  const registerMarket = schedule => value('select public.circuito_register_market($1::jsonb,$2::jsonb) value',
    [JSON.stringify(registrationData), JSON.stringify(schedule)]);
  const weeklyRegistration = { mode: 'weekly', first_day: days.start, last_day: days.next,
    weekdays: [days.weekday], starts: '10:00', ends: '17:00' };
  const registeredWeekly = await registerMarket(weeklyRegistration);
  assert.equal((await marketDetails(registeredWeekly)).dates.length, 2);
  const registeredCustom = await registerMarket({ mode: 'custom', days: [days.start, days.extra], starts: '10:00', ends: '17:00' });
  assert.deepEqual((await marketDetails(registeredCustom)).dates.map(item => item.day), [days.start, days.extra]);
  const ownedMarketCount = async () => (await value('select public.circuito_mine() value')).markets.length;
  const countBeforeInvalidSchedule = await ownedMarketCount();
  await assert.rejects(registerMarket({ ...weeklyRegistration, starts: '18:00', ends: '10:00' }), /invalid_schedule/);
  assert.equal(await ownedMarketCount(), countBeforeInvalidSchedule, 'Invalid dates must roll back the market registration');
  await as(firstVendor);
  await assert.rejects(registerMarket(weeklyRegistration), /role_required/);

  const boston = 102507000;
  await db.exec('reset role');
  assert.equal(await value('select circuito.zone($1) value', [boston]), 'America/New_York');
  await as(owner);
  const account = await value("select public.circuito_save_account_profile('admin','Boston Organizer','16175550100',$1) value", [boston]);
  assert.equal(account.city.name, 'Boston');
  const bostonMarket = await profile('market', { name: 'Boston QA Market', address: '100 Hanover Street',
    city_id: boston, phone: '16175550100', lat: 42.36208, lng: -71.05788, categories: ['food', 'clothing'],
    avatar: cover, hero_photos: [marketPhoto], photos: [productPhoto] });
  const bostonDate = await dateEdit(bostonMarket, null, days.start);
  await as();
  const bostonResults = await value('select public.circuito_markets($1) value', [boston]);
  assert.deepEqual(bostonResults.map(item => item.id), [bostonMarket]);
  assert.equal(bostonResults[0].cover, marketPhoto);
  assert.equal(bostonResults[0].hero_photos, undefined);
  assert.equal(bostonResults[0].photos, undefined);
  assert.equal((await marketPage(bostonMarket)).cover, cover);
  assert.equal(bostonResults[0].vendor_photo_date_id, null);
  const bostonDiscovery = await value('select public.circuito_discovery_markets(null,false,$1) value', [boston]);
  assert.deepEqual(bostonDiscovery, [{ ...bostonResults[0], cover: null, cover_deferred: true }]);
  assert.deepEqual(await marketCovers([bostonMarket, bostonMarket]), { [bostonMarket]: marketPhoto });
  await assert.rejects(marketBanners([bostonMarket]), /permission denied/);
  assert.deepEqual(await marketCovers(Array(8).fill(owner).concat(bostonMarket)), {}, 'Only the first eight IDs may be read');
  const clothingMarkets = await value("select public.circuito_markets(p_city=>$1,p_category=>'clothing') value", [boston]);
  assert.deepEqual(clothingMarkets.map(item => item.id), [bostonMarket]);
  const multiCategoryMarkets = await value(
    "select public.circuito_markets_by_categories(array['clothing','music','clothing'],p_city=>$1) value", [boston],
  );
  assert.deepEqual(multiCategoryMarkets.map(item => item.id), [bostonMarket]);

  await as(owner);
  const df = 5300108;
  const planaltina = [-15.61819, -47.65557];
  const sobradinho = [-15.65005, -47.78484];
  const locations = [
    ['Feira Planaltina DF', df, ...planaltina, 6],
    ['Feira Sobradinho DF', df, ...sobradinho, 5],
    ['Feira DF sem ponto', df, null, null, null],
    ['Feira Planaltina GO', 5217609, -15.4528, -47.6147, null],
  ];
  const dfMarkets = [];
  for (const [name, city_id, lat, lng, df_region_id] of locations) {
    const id = await profile('market', { ...marketFields, name, city_id, lat, lng, df_region_id, avatar: cover, hero_photos: [] });
    const occurrence = await dateEdit(id, null, days.start);
    if (df_region_id) await vacancy(occurrence);
    dfMarkets.push(id);
  }
  assert.equal((await marketManagement(dfMarkets[0], true)).city.dfRegionId, 6);
  const regionalOptions = region => value('select public.circuito_listing_market_options($1,$2) value', [df, region]);
  assert.deepEqual((await regionalOptions(5)).map(item => item.id), [dfMarkets[1]]);
  await as();
  const districtResults = await value('select public.circuito_markets_for_city(null,$1) value', [df]);
  assert.equal((await marketPage(dfMarkets[1])).city.dfRegionId, 5);
  assert.deepEqual(new Set(districtResults.map(item => item.id)), new Set(dfMarkets.slice(0, 3)));
  assert.ok(districtResults.every(item => item.cover === marketPhoto));
  assert.equal(districtResults.find(item => item.id === dfMarkets[2]).pin_lat, null);
  const dfSearch = (point, radius) => value(
    "select public.circuito_markets_for_city(array['food','crafts'],$1,$2,$3,$4,$5::date) value",
    [df, ...point, radius, days.start],
  );
  assert.deepEqual((await dfSearch(planaltina, 5)).map(item => item.id), [dfMarkets[0]]);
  assert.deepEqual((await dfSearch(sobradinho, 5)).map(item => item.id), [dfMarkets[1]]);
  assert.deepEqual((await dfSearch(planaltina, 25)).map(item => item.id), dfMarkets.slice(0, 2));
  const districtDiscovery = await value('select public.circuito_discovery_markets(null,true,$1) value', [df]);
  assert.deepEqual(districtDiscovery, districtResults.map(item => ({ ...item, cover: null, cover_deferred: true })));
  assert.deepEqual(await marketCovers(dfMarkets), Object.fromEntries(dfMarkets.map(id => [id, marketPhoto])));

  await as(owner);
  const clothingOpening = await vacancy(bostonDate, 'clothing');
  const avatarOnlyMarket = await profile('market', { ...marketFields, name: 'Feira sem banner',
    avatar: cover, hero_photos: [], photos: [] });
  await as(firstVendor);
  assert.deepEqual((await regionalOptions(6)).map(item => item.id), [dfMarkets[0]]);
  const regionOpenings = await value("select public.circuito_participation_dashboard(0,null,null,null,'open',null,null,$1,null,'openings',$2) value", [df, 6]);
  assert.deepEqual(regionOpenings.openings.map(item => item.market_id), [dfMarkets[0]]);
  assert.deepEqual(await marketBanners([bostonMarket, dfMarkets[0], bostonMarket, avatarOnlyMarket]), {
    [bostonMarket]: marketPhoto, [dfMarkets[0]]: marketPhoto, [avatarOnlyMarket]: null,
  });
  assert.deepEqual(await marketBanners(Array(8).fill(owner).concat(bostonMarket)), {});
  const clothingCategories = ['clothing', 'retail', 'food', 'crafts', 'music', 'entertainment', 'other'];
  const clothingVendor = await profile('vendor', {
    name: 'Boston Clothing Shop', category: 'clothing', categories: clothingCategories,
    city_id: boston, phone: '16175550105', photos: [marketPhoto, marketPhoto, productPhoto],
    hero_photos: [productPhoto, additionalPhotos[0]],
  });
  assert.deepEqual((await vendorDetails(clothingVendor)).categories, clothingCategories);
  const clothingOpenings = await value("select public.circuito_category_dashboard(p_market=>$1,p_category=>'clothing') value", [bostonMarket]);
  assert.equal(clothingOpenings.openings.find(item => item.id === clothingOpening)?.can_apply, true);
  assert.equal(clothingOpenings.openings.find(item => item.id === clothingOpening)?.market_profile.cover, cover);
  await send([clothingOpening], clothingVendor, false);
  await as();
  assert.deepEqual(await marketVendorPhotos(bostonDate), []);
  await as(owner);
  const clothingApplication = (await dashboard(bostonMarket)).entries.find(item => item.opening_id === clothingOpening);
  await decide(clothingApplication.id, 'confirm');
  await as();
  const clothingLineup = await marketLineup(bostonDate);
  assert.deepEqual(clothingLineup.map(item => item.id), [clothingVendor]);
  assert.deepEqual(clothingLineup[0].photos, [marketPhoto, productPhoto, additionalPhotos[0]]);
  const resultsWithPhotoPreview = await value('select public.circuito_markets($1) value', [boston]);
  assert.equal(resultsWithPhotoPreview[0].vendor_photo_date_id, bostonDate);
  const discoveryWithPhotoPreview = await value('select public.circuito_discovery_markets(null,false,$1) value', [boston]);
  assert.equal(discoveryWithPhotoPreview[0].vendor_photo_date_id, bostonDate);
  assert.deepEqual(await marketVendorPhotos(bostonDate), [{ id: clothingVendor, name: 'Boston Clothing Shop', photo: marketPhoto }]);

  await as(outsider);
  await value("select public.circuito_block_profile('vendor',$1) value", [clothingVendor]);
  assert.deepEqual(await marketVendorPhotos(bostonDate), []);
  const vendorBlock = (await value('select public.circuito_blocked_profiles() value')).find(item => item.name === 'Boston Clothing Shop');
  await value('select public.circuito_unblock_profile($1) value', [vendorBlock.id]);
  await as(owner);
  await dateEdit(bostonMarket, bostonDate, days.start, true);
  await as();
  assert.deepEqual(await marketVendorPhotos(bostonDate), []);

  await as(owner);
  const summaryMarket = await profile('market', { ...marketFields, name: 'Feira para resumo' });
  const summaryDates = () => value('select public.circuito_market_summary_dates($1) value', [summaryMarket]);
  assert.deepEqual(await summaryDates(), []);
  await db.exec('reset role');
  const plannedDate = await value(`insert into circuito.occurrences(market_id,day,starts,ends)
    values ($1,current_date+10,'10:00','17:00') returning id value`, [summaryMarket]);
  const completedDate = await value(`insert into circuito.occurrences(market_id,day,starts,ends)
    values ($1,current_date-10,'10:00','17:00') returning id value`, [summaryMarket]);
  const canceledDate = await value(`insert into circuito.occurrences(market_id,day,starts,ends,canceled)
    values ($1,current_date-11,'10:00','17:00',true) returning id value`, [summaryMarket]);
  const summaryOpening = (date, closed = false) => value(`insert into circuito.openings(occurrence_id,category,spots,closed)
    values ($1,'food',1,$2) returning id value`, [date, closed]);
  const summaryBooking = async (date, vendor, status = 'confirmed', closed = false) => {
    const openingId = await summaryOpening(date, closed);
    await db.query('insert into circuito.participations(opening_id,vendor_id,status) values($1,$2,$3)', [openingId, vendor, status]);
  };
  await summaryBooking(plannedDate, vendorA);
  await summaryBooking(plannedDate, vendorB, 'applied');
  await summaryBooking(plannedDate, secondStore, 'canceled', true);
  await summaryBooking(completedDate, vendorA);
  await summaryBooking(completedDate, vendorB);
  await summaryBooking(completedDate, ownVendor);
  await summaryBooking(completedDate, vendorA);
  await db.query('insert into circuito.vendor_ratings(target,reviewer,stars) values($1,$2,4)', [vendorB, outsider]);
  const dateSummary = date => value('select public.circuito_market_date_summary($1) value', [date]);
  await as();
  await assert.rejects(dateSummary(plannedDate), /permission denied/);
  await as(outsider, 'admin');
  await assert.rejects(summaryDates(), /profile_unavailable/);
  await assert.rejects(dateSummary(plannedDate), /profile_unavailable/);
  await as(owner);
  assert.deepEqual((await summaryDates()).map(date => [date.id, date.ended]), [
    [plannedDate, false], [completedDate, true], [canceledDate, true],
  ]);
  assert.deepEqual(await dateSummary(plannedDate), {
    ended: false, canceled: false, counts: { confirmed: 1, pending: 1, open: 1, canceled: 1 }, vendors: [],
  });
  const completedSummary = await dateSummary(completedDate);
  assert.deepEqual(completedSummary.vendors.map(vendor => [vendor.id, vendor.average, vendor.count]),
    [[vendorA, 5, 1], [vendorB, 4, 1]]);
  assert.equal(completedSummary.counts.open, 0);
  assert.deepEqual((await dateSummary(canceledDate)).vendors, []);

  const rateWithComment = (kind, id, stars, comment) =>
    value('select public.circuito_rate($1,$2,$3,$4) value', [kind, id, stars, comment]);
  const reviewComments = (kind, id) => value('select public.circuito_review_comments($1,$2) value', [kind, id]);
  const allNotices = () => value('select public.circuito_notifications(p_before=>null,p_include_ratings=>true) value');
  const allUnread = () => value('select public.circuito_notification_count(true) value');
  const pushDevice = '00000000-0000-4000-8000-000000000087';
  const token = 'ExpoPushToken[test_vendor_device]';
  const registerPush = (recipient, deviceToken = token) => value(
    "select public.circuito_register_rating_push($1,$2,$3,'en') value", [pushDevice, recipient, deviceToken],
  );
  const openPush = id => value('select public.circuito_open_rating_push($1) value', [id]);
  await assert.rejects(registerPush(owner), /role_required/);
  await as(secondVendor);
  await assert.rejects(registerPush(firstVendor), /invalid_selection/);
  await registerPush(secondVendor);
  await registerPush(secondVendor);
  await as(firstVendor);
  await assert.rejects(registerPush(firstVendor, 'ExpoPushToken[wrong_vendor_device]'), /profile_unavailable/);
  await as(owner);
  await assert.rejects(rateWithComment('vendor', vendorB, 4, 'a'.repeat(601)), /invalid_review_comment/);
  await assert.rejects(rateWithComment('vendor', vendorB, 4, 'kill yourself'), /content_not_allowed/);
  await rateWithComment('vendor', vendorB, 4, '  Ótimo café.  ');
  await assert.rejects(rateWithComment('vendor', vendorB, 4, 'Outra avaliação'), /rating_exists/);
  assert.equal((await reviewComments('vendor', vendorB)).mineHasComment, true);
  assert.equal((await reviewComments('vendor', vendorB)).items[0].comment, 'Ótimo café.');
  assert.deepEqual((await allNotices()).filter(item => item.kind === 'vendor_rating'), []);
  await as(secondVendor);
  const ratingAlert = (await allNotices()).filter(item => item.kind === 'vendor_rating');
  assert.equal(ratingAlert.length, 1);
  assert.equal(ratingAlert[0].vendor_id, vendorB);
  assert.equal(ratingAlert[0].rating_stars, 4);
  assert.equal(await allUnread(), await unread() + 1);
  assert.equal(await openPush(ratingAlert[0].id), vendorB);
  assert.equal(await openPush(ratingAlert[0].id), vendorB);
  assert.equal(await allUnread(), await unread());
  assert.equal((await allNotices()).find(item => item.id === ratingAlert[0].id).read, true);
  await assert.rejects(rateWithComment('vendor', vendorB, 4, 'Meu perfil'), /own_rating/);

  await as(firstVendor);
  assert.equal(await openPush(ratingAlert[0].id), null);
  await db.exec('reset role');
  assert.equal(await value('select count(*)::integer value from circuito.push_deliveries where device_id=$1', [pushDevice]), 1);
  await db.exec(`
    create schema net;
    create table net._http_response(id bigint,status_code integer,content text);
    create table net.requests(id bigint generated always as identity,url text,body jsonb);
    create function net.http_post(url text,headers jsonb,body jsonb) returns bigint language sql as $$
      insert into net.requests(url,body) values ($1,$3) returning id
    $$;
    select circuito.dispatch_vendor_rating_push();
  `);
  const payload = await value('select body value from net.requests where id=1');
  assert.deepEqual(payload.data, { type: 'vendor_rating', id: ratingAlert[0].id });
  assert.equal(payload.to, token);
  assert.equal(payload.title, 'New vendor rating');
  await db.exec(`
    insert into net._http_response values (1,200,'{"data":{"status":"ok","id":"expo-ticket"}}');
    update circuito.push_deliveries set due_at=now();
    select circuito.dispatch_vendor_rating_push();
    update circuito.push_deliveries set due_at=now();
    select circuito.dispatch_vendor_rating_push();
  `);
  assert.deepEqual(await value('select body value from net.requests where id=2'), { ids: ['expo-ticket'] });
  await db.exec(`
    insert into net._http_response values (2,200,'{"data":{"expo-ticket":{"status":"error","details":{"error":"DeviceNotRegistered"}}}}');
    update circuito.push_deliveries set due_at=now();
    select circuito.dispatch_vendor_rating_push();
  `);
  assert.deepEqual(await value("select jsonb_build_object('token',token,'kinds',alert_kinds) value from circuito.push_devices where id=$1", [pushDevice]),
    { token: null, kinds: ['vendor_rating'] });
  await as(secondVendor);
  await registerPush(secondVendor);
  await value('select public.circuito_unregister_rating_push($1,$2) value', [pushDevice, secondVendor]);
  await db.exec('reset role');
  assert.equal(await value('select count(*)::integer value from circuito.push_devices where id=$1', [pushDevice]), 0);

  const organizerDevice = '00000000-0000-4000-8000-000000000088';
  const organizerToken = 'ExpoPushToken[test_organizer_device]';
  const configureAlerts = (device, recipient, role, kinds, deviceToken = null) => value(
    "select public.circuito_configure_push_alerts($1,$2,$3,'en',$4::text[],$5) value",
    [device, recipient, role, kinds, deviceToken],
  );
  const alertPreferences = (device, recipient, role) => value('select public.circuito_push_alert_preferences($1,$2,$3) value',
    [device, recipient, role]);
  const openAlert = id => value('select public.circuito_open_notification_push($1) value', [id]);

  await as(owner);
  await assert.rejects(configureAlerts(organizerDevice, owner, 'admin', ['vendor_rating'], organizerToken), /invalid_selection/);
  await configureAlerts(organizerDevice, owner, 'admin', ['application_received'], organizerToken);
  await as(owner, 'vendor');
  await assert.rejects(alertPreferences(organizerDevice, owner, 'admin'), /role_required/);
  assert.deepEqual(await alertPreferences(organizerDevice, owner, 'vendor'), []);
  await configureAlerts(organizerDevice, owner, 'vendor', ['vendor_rating'], organizerToken);
  await configureAlerts(organizerDevice, owner, 'vendor', []);
  await as(owner);
  assert.deepEqual(await alertPreferences(organizerDevice, owner, 'admin'), ['application_received']);
  const alertDays = await value('select array[($1::date+21)::text,($1::date+22)::text,($1::date+23)::text] value', [days.start]);
  const bookingDate = await dateEdit(market, null, alertDays[0]);
  const canceledMarketDate = await dateEdit(market, null, alertDays[1]);
  const alertsOpening = await vacancy(bookingDate);
  const mutedOpening = await vacancy(canceledMarketDate);
  const rejectionDate = await dateEdit(market, null, alertDays[2]);
  const rejectedOpening = await vacancy(rejectionDate);

  await as(secondVendor);
  await assert.rejects(alertPreferences(organizerDevice, owner, 'vendor'), /invalid_selection/);
  await configureAlerts(pushDevice, secondVendor, 'vendor', ['application_approved'], token);
  await configureAlerts(pushDevice, secondVendor, 'vendor', null);
  assert.deepEqual(await alertPreferences(pushDevice, secondVendor, 'vendor'), ['application_approved']);
  await configureAlerts(pushDevice, secondVendor, 'vendor', null, token);
  assert.deepEqual(await alertPreferences(pushDevice, secondVendor, 'vendor'), ['application_approved']);
  await send([alertsOpening], vendorB, false);
  await as(owner);
  const pendingAlert = (await notifications()).find(item => item.listing_id === alertsOpening);
  assert.deepEqual(await openAlert(pendingAlert.id), {
    kind: 'application_received', market_id: market, vendor_id: vendorB, listing_id: alertsOpening,
  });
  const alertsApplication = (await dashboard(market)).entries.find(item => item.opening_id === alertsOpening);
  await decide(alertsApplication.id, 'confirm');
  await as(secondVendor);
  assert.equal(await openAlert(pendingAlert.id), null);
  const acceptedAlert = (await notifications()).find(item => item.listing_id === alertsOpening);
  assert.deepEqual(await openAlert(acceptedAlert.id), {
    kind: 'application_approved', market_id: market, vendor_id: vendorB, listing_id: alertsOpening,
  });
  const approvalInbox = await value('select public.circuito_notifications(true,true,true,null) value');
  const approvalTarget = approvalInbox.find(item => item.id === acceptedAlert.id);
  assert.equal(approvalTarget.vendor_id, vendorB);
  const approvalDestination = await value(
    "select public.circuito_participation_dashboard(p_market=>$1,p_opening=>$2,p_section=>'both') value",
    [approvalTarget.market_id, approvalTarget.listing_id]);
  assert.ok(approvalDestination.entries.some(item =>
    item.vendor_id === approvalTarget.vendor_id && item.status === 'confirmed' && !item.canceled));
  await db.exec('reset role; select circuito.dispatch_vendor_rating_push()');
  await as(secondVendor);
  await send([mutedOpening], vendorB, false);
  await as(owner);
  await configureAlerts(organizerDevice, owner, 'admin', []);
  const mutedAlert = (await notifications()).find(item => item.listing_id === mutedOpening);
  assert.ok(mutedAlert, 'Turning off push alerts preserves the in-app inbox');
  await as(secondVendor);
  await send([rejectedOpening], vendorB, false);
  await as(owner);
  const declinedApplication = (await dashboard(market)).entries.find(item => item.opening_id === rejectedOpening);
  await decide(declinedApplication.id, 'decline');
  const listingAfterDecline = await value(
    "select public.circuito_participation_dashboard(p_market=>$1,p_opening=>$2,p_section=>'both') value", [market, rejectedOpening]);
  assert.equal(listingAfterDecline.openings[0].pending_approvals, 0);
  assert.deepEqual(listingAfterDecline.entries.map(item => item.status), ['declined']);
  await as(secondVendor);
  const getRejectedOpening = async () => (await value(
    "select public.circuito_participation_dashboard(p_market=>$1,p_opening=>$2,p_section=>'openings') value",
    [market, rejectedOpening])).openings[0];
  const rejectedListing = await getRejectedOpening();
  assert.equal(rejectedListing.application_pending, false);
  assert.equal(rejectedListing.application_declined, true);
  assert.equal(rejectedListing.can_apply, true);
  assert.ok(rejectedListing.eligible_vendor_ids.includes(vendorB));
  await as(firstVendor);
  const otherVendorListing = await getRejectedOpening();
  assert.equal(otherVendorListing.application_declined, false);
  assert.equal(otherVendorListing.can_apply, true);
  await as(secondVendor);
  const currentInbox = () => value('select public.circuito_notifications(true,true,true,null) value');
  const currentUnread = () => value('select public.circuito_notification_count(true,true,true) value');
  const rejection = (await currentInbox()).find(item => item.listing_id === rejectedOpening && item.kind === 'application_rejected');
  assert.ok(rejection);
  assert.equal(rejection.read, false);
  assert.ok(!(await notifications()).some(item => item.id === rejection.id));
  const unreadBeforeRead = await currentUnread();
  await value('select public.circuito_read_notification($1,true,true,true)', [rejection.id]);
  assert.equal(await currentUnread(), unreadBeforeRead - 1);
  assert.deepEqual(await openAlert(rejection.id), {
    kind: 'application_rejected', market_id: market, vendor_id: vendorB, listing_id: rejectedOpening,
  });
  await as(firstVendor);
  assert.equal(await openAlert(rejection.id), null);
  assert.ok(!(await currentInbox()).some(item => item.id === rejection.id));
  await db.exec('reset role; select circuito.dispatch_vendor_rating_push()');
  assert.equal(await value('select stage value from circuito.push_deliveries where notification_id=$1', [mutedAlert.id]), 'failed');
  const applicationPushes = (await db.query("select body from net.requests where body->'data'->>'type' like 'application_%'"))
    .rows.map(row => [row.body.data.id, row.body.channelId, row.body.to]);
  assert.equal(applicationPushes.length, 3);
  assert.deepEqual(new Set(applicationPushes.map(JSON.stringify)), new Set([
    [pendingAlert.id, 'application-received', organizerToken], [acceptedAlert.id, 'application-approved', token],
    [rejection.id, 'application-approved', token],
  ].map(JSON.stringify)));
  assert.equal(await value("select body->>'title' value from net.requests where body->'data'->>'id'=$1", [rejection.id]),
    'Application declined');

  await as(owner);
  const originalReceived = (await notifications()).find(item => item.listing_id === rejectedOpening);
  await as(secondVendor);
  await value("select public.circuito_participation_send($1::uuid[],$2,false,'New application note')", [[rejectedOpening], vendorB]);
  await assert.rejects(send([rejectedOpening], vendorB, false), /participation_exists/);
  const resubmittedListing = await getRejectedOpening();
  assert.equal(resubmittedListing.application_pending, true);
  assert.equal(resubmittedListing.application_declined, false);
  assert.ok(!resubmittedListing.eligible_vendor_ids.includes(vendorB));
  assert.ok((await currentInbox()).some(item => item.id === rejection.id));
  await as(owner);
  const resubmitted = await value(
    "select public.circuito_participation_dashboard(p_market=>$1,p_opening=>$2,p_section=>'both') value", [market, rejectedOpening]);
  assert.equal(resubmitted.openings[0].pending_approvals, 1);
  assert.deepEqual(resubmitted.entries.map(item => [item.id, item.status, item.note, item.decision_note]),
    [[declinedApplication.id, 'applied', 'New application note', '']]);
  assert.ok((await notifications()).some(item => item.listing_id === rejectedOpening && item.id !== originalReceived.id));

  const cancellationNotices = () => value('select public.circuito_notifications(true,true,null) value');
  const cancellationUnread = () => value('select public.circuito_notification_count(true,true) value');
  const cancelBooking = () => value('select public.circuito_cancel_vendor_date($1,$2) value', [bookingDate, vendorB]);
  await as(owner);
  await configureAlerts(organizerDevice, owner, 'admin', ['vendor_booking_canceled'], organizerToken);
  const secondCanceledOpening = await vacancy(canceledMarketDate, 'any');
  await as(firstVendor);
  await send([secondCanceledOpening], vendorA, false);
  await as(owner);
  const confirmedAtCanceledMarket = (await dashboard(market)).entries.find(item => item.opening_id === secondCanceledOpening);
  await decide(confirmedAtCanceledMarket.id, 'confirm');
  await as(secondVendor);
  await configureAlerts(pushDevice, secondVendor, 'vendor', ['market_date_canceled'], token);
  await cancelBooking();
  await assert.rejects(cancelBooking(), /participation_unavailable/);
  assert.ok(!(await cancellationNotices()).some(item => item.occurrence_id === bookingDate));

  await as(owner);
  const bookingNotices = (await cancellationNotices()).filter(item => item.occurrence_id === bookingDate);
  assert.equal(bookingNotices.length, 1);
  const bookingNotice = bookingNotices[0];
  assert.equal(bookingNotice.kind, 'vendor_booking_canceled');
  assert.equal(bookingNotice.vendor_id, vendorB);
  assert.equal(bookingNotice.event_day, alertDays[0]);
  assert.equal(bookingNotice.market_id, market);
  assert.ok(!(await allNotices()).some(item => item.id === bookingNotice.id));
  const beforeReading = await cancellationUnread();
  await value('select public.circuito_read_notification($1,true,true)', [bookingNotice.id]);
  assert.equal(await cancellationUnread(), beforeReading - 1);

  await dateEdit(market, canceledMarketDate, alertDays[1], true);
  await dateEdit(market, canceledMarketDate, alertDays[1], true);
  assert.ok(!(await cancellationNotices()).some(item => item.occurrence_id === canceledMarketDate));
  await as(secondVendor);
  assert.equal(await openAlert(bookingNotice.id), null);
  const dateNotices = (await cancellationNotices()).filter(item => item.occurrence_id === canceledMarketDate);
  assert.equal(dateNotices.length, 1);
  const dateNotice = dateNotices[0];
  assert.equal(dateNotice.kind, 'market_date_canceled');
  assert.equal(dateNotice.event_day, alertDays[1]);
  assert.equal(dateNotice.market_id, market);
  assert.deepEqual(await openAlert(dateNotice.id), {
    kind: 'market_date_canceled', market_id: market, occurrence_id: canceledMarketDate, vendor_id: null, listing_id: null,
  });
  await as(firstVendor);
  assert.equal(await openAlert(dateNotice.id), null);
  const confirmedVendorNotices = (await cancellationNotices()).filter(item => item.occurrence_id === canceledMarketDate);
  assert.equal(confirmedVendorNotices.length, 1);
  assert.equal(confirmedVendorNotices[0].kind, 'market_date_canceled');
  await db.exec('reset role; select circuito.dispatch_vendor_rating_push()');
  const cancellationPushes = (await db.query("select body from net.requests where body->'data'->>'type' in ('market_date_canceled','vendor_booking_canceled')"))
    .rows.map(({ body }) => [body.data.id, body.channelId, body.to, body.title]);
  assert.deepEqual(new Set(cancellationPushes.map(JSON.stringify)), new Set([
    [bookingNotice.id, 'vendor-booking-canceled', organizerToken, 'Vendor booking canceled'],
    [dateNotice.id, 'market-date-canceled', token, 'Market date canceled'],
  ].map(JSON.stringify)));

  const removalDates = await value('select array[($1::date+40)::text,($1::date+41)::text,($1::date+42)::text] value', [days.start]);
  const removeVendor = (date, all) => value('select public.circuito_remove_market_vendor($1,$2,$3) value', [date, vendorB, all]);
  const removalNotices = async () => (await cancellationNotices()).filter(item => item.kind === 'organizer_booking_canceled'
    && item.event_days.some(day => removalDates.includes(day)));

  const removalOccurrences = [];
  for (const day of removalDates) {
    await as(owner);
    const occurrence = await dateEdit(market, null, day);
    const opening = await vacancy(occurrence);
    removalOccurrences.push(occurrence);
    await as(secondVendor);
    await send([opening], vendorB, false);
    await as(owner);
    const application = (await dashboard(market)).entries.find(item => item.opening_id === opening);
    await decide(application.id, 'confirm');
  }
  await as(secondVendor);
  await configureAlerts(pushDevice, secondVendor, 'vendor', ['market_date_canceled', 'organizer_booking_canceled'], token);
  await assert.rejects(removeVendor(removalOccurrences[0], false), /role_required/);
  await as(owner);
  await removeVendor(removalOccurrences[0], false);
  await assert.rejects(removeVendor(removalOccurrences[0], false), /participation_unavailable/);
  await removeVendor(removalOccurrences[1], true);
  await assert.rejects(removeVendor(removalOccurrences[1], true), /participation_unavailable/);
  assert.deepEqual(await removalNotices(), []);

  await as(secondVendor);
  const removedBookings = await removalNotices();
  assert.equal(removedBookings.length, 2);
  const allRemoved = removedBookings.find(item => item.all_bookings);
  const oneRemoved = removedBookings.find(item => !item.all_bookings);
  assert.deepEqual(oneRemoved.event_days, removalDates.slice(0, 1));
  assert.deepEqual(allRemoved.event_days, removalDates.slice(1));
  assert.equal(allRemoved.vendor_id, vendorB);
  assert.ok(!(await allNotices()).some(item => item.id === allRemoved.id));
  const openedRemoval = await openAlert(allRemoved.id);
  assert.equal(openedRemoval.market_id, market);
  assert.equal(openedRemoval.all_bookings, true);
  assert.deepEqual(openedRemoval.event_days, removalDates.slice(1));
  await as(firstVendor);
  assert.equal(await openAlert(allRemoved.id), null);
  await db.exec('reset role; select circuito.dispatch_vendor_rating_push()');
  const removalPushes = (await db.query("select body from net.requests where body->'data'->>'type'='organizer_booking_canceled'"))
    .rows.map(({ body }) => body);
  assert.equal(removalPushes.length, 2);
  const formatPushDate = iso => {
    const [year, month, day] = iso.split('-');
    return [month, day, year].join('/');
  };
  const singlePush = removalPushes.find(body => body.data.id === oneRemoved.id);
  assert.equal(singlePush.title, 'Booking removed by organizer');
  assert.equal(singlePush.body, formatPushDate(removalDates[0]));
  const bulkPush = removalPushes.find(body => body.data.id === allRemoved.id);
  assert.equal(bulkPush.to, token);
  assert.equal(bulkPush.channelId, 'organizer-booking-canceled');
  assert.equal(bulkPush.title, 'All upcoming bookings removed');
  assert.equal(bulkPush.body, removalDates.slice(1).map(formatPushDate).join(', '));
  await as(secondVendor);

  const vendorDraft = { name: 'Café da Praça', categories: ['food','retail'],
    subcategories: { food: ['  Hot   dog  ', 'hot dog', 'Suco de caju'], retail: ['Canecas artesanais'] } };
  await profile('vendor', vendorDraft, vendorB);
  assert.deepEqual((await vendorDetails(vendorB)).subcategories, {
    food: ['Hot dog', 'Suco de caju'], retail: ['Canecas artesanais'],
  });
  await assert.rejects(profile('vendor', { ...vendorDraft, subcategories: { music: ['Samba'] } }, vendorB),
    /invalid_vendor_subcategories/);
  await profile('vendor', { name: 'Café da Praça', categories: ['food'] }, vendorB);
  assert.deepEqual((await vendorDetails(vendorB)).subcategories, { food: ['Hot dog', 'Suco de caju'] });

  await as();
  const publicComments = await reviewComments('vendor', vendorB);
  assert.equal(publicComments.mineHasComment, false);
  assert.deepEqual(Object.keys(publicComments.items[0]).sort(), ['comment', 'created_at', 'stars']);
  assert.deepEqual((await vendorPage(vendorB)).subcategories, { food: ['Hot dog', 'Suco de caju'] });
  await assert.rejects(allNotices(), /permission denied/);
  await as(outsider);
  const earlierRating = (await vendorDetails(vendorB)).rating;
  await rateWithComment('vendor', vendorB, 4, 'Gostei dos sucos.');
  assert.deepEqual((await vendorDetails(vendorB)).rating, earlierRating);
  await rateWithComment('market', market, 4, 'Ótima feira.');
  assert.equal((await reviewComments('market', market)).items[0].comment, 'Ótima feira.');
  await as(secondVendor);
  assert.equal((await allNotices()).filter(item => item.kind === 'vendor_rating').length, 1);
  await as(firstVendor);
  await rate('vendor', vendorB, 5);
  await as(secondVendor);
  const mutedRating = (await allNotices()).find(item => item.kind === 'vendor_rating' && item.id !== ratingAlert[0].id);
  assert.ok(mutedRating);
  await db.exec('reset role');
  assert.equal(await value('select count(*)::integer value from circuito.push_deliveries where notification_id=$1', [mutedRating.id]), 0);

  const rateWithPhoto = (kind, id, stars, comment, photo) =>
    value('select public.circuito_rate($1,$2,$3,$4,$5) value', [kind, id, stars, comment, photo]);
  const photoReviews = (kind, id) => value('select public.circuito_review_comments($1,$2,0,true) value', [kind, id]);
  const reportReview = (id, reason = 'Conteúdo inadequado') => value('select public.circuito_report_vendor_review($1,$2)', [id, reason]);
  const reviewReports = () => value('select public.circuito_vendor_review_reports() value');
  const reviewReportDetails = id => value('select public.circuito_vendor_review_report($1) value', [id]);
  const resolveReviewReport = (id, action) => value('select public.circuito_resolve_vendor_review_report($1,$2)', [id, action]);

  await as(owner);
  await assert.rejects(rateWithPhoto('vendor', vendorB, 4, '', 'not-a-jpeg'), /invalid_review_photo/);
  await assert.rejects(rateWithPhoto('vendor', vendorB, 4, '', 'A'.repeat(98308)), /invalid_review_photo/);
  await rateWithPhoto('vendor', vendorB, 4, '', marketPhoto);
  const withComment = (await photoReviews('vendor', vendorB)).items.find(item => item.comment === 'Ótimo café.');
  assert.equal(withComment.photo, marketPhoto);
  assert.equal((await photoReviews('vendor', vendorB)).mineHasPhoto, true);
  assert.ok(!Object.hasOwn(withComment, 'reviewer'));
  await assert.rejects(rateWithPhoto('vendor', vendorB, 4, '', marketPhoto), /rating_exists/);

  await as(firstVendor);
  await rateWithPhoto('vendor', vendorB, 5, '', marketPhoto);
  const photoOnly = (await photoReviews('vendor', vendorB)).items.find(item => item.stars === 5);
  assert.equal(photoOnly.photo, marketPhoto);
  assert.equal(photoOnly.comment, null);
  await assert.rejects(reportReview(withComment.id), /review_unavailable/);
  await assert.rejects(reviewReports(), /moderator_required/);

  await as(outsider);
  await rateWithPhoto('market', market, 4, '', marketPhoto);
  const marketReview = (await photoReviews('market', market)).items.find(item => item.comment === 'Ótima feira.');
  assert.equal(marketReview.photo, marketPhoto);

  const reportMarketReview = (id, reason = 'Conteúdo da feira inadequado') =>
    value('select public.circuito_report_market_review($1,$2)', [id, reason]);
  const marketReports = () => value('select public.circuito_market_review_reports() value');
  const resolveMarketReview = (id, action) => value('select public.circuito_resolve_market_review_report($1,$2)', [id, action]);
  const marketRating = (await marketDetails(market)).rating;
  await as(firstVendor, 'admin');
  await assert.rejects(reportMarketReview(marketReview.id), /review_unavailable/);
  await as(owner);
  await assert.rejects(reportMarketReview(withComment.id), /review_unavailable/);
  await reportMarketReview(marketReview.id);
  await reportMarketReview(marketReview.id, 'Duplicada');
  assert.equal((await photoReviews('market', market)).items.find(item => item.id === marketReview.id).reported, true);
  await assert.rejects(marketReports(), /moderator_required/);
  await as(moderator);
  const marketQueue = await marketReports();
  assert.equal(marketQueue.length, 1);
  assert.equal(marketQueue[0].market_name, marketFields.name);
  assert.deepEqual(await value('select public.circuito_market_review_report($1) value', [marketQueue[0].id]),
    { comment: 'Ótima feira.', photo: marketPhoto, stars: 4 });
  await as(owner);
  await assert.rejects(resolveMarketReview(marketQueue[0].id, 'remove'), /moderator_required/);
  await as(moderator);
  await resolveMarketReview(marketQueue[0].id, 'remove');
  assert.deepEqual(await marketReports(), []);
  await as(outsider);
  assert.equal((await photoReviews('market', market)).mineContentRemoved, true);
  assert.equal((await photoReviews('market', market)).items.some(item => item.id === marketReview.id), false);
  assert.ok(!(await reviewComments('market', market)).items.some(item => item.comment === 'Ótima feira.'));
  assert.deepEqual((await marketDetails(market)).rating, marketRating);
  await assert.rejects(rateWithPhoto('market', market, 4, 'Comentário reenviado', marketPhoto), /rating_exists/);
  await assert.rejects(rateWithComment('market', market, 4, 'Comentário reenviado'), /rating_exists/);

  await as(secondVendor);
  const ratingBeforeModeration = (await vendorDetails(vendorB)).rating;
  await assert.rejects(reportReview(withComment.id, 'x'), /invalid_review_report_reason/);
  await reportReview(withComment.id);
  await reportReview(withComment.id, 'Denúncia duplicada');
  await reportReview(photoOnly.id, 'Verificar a foto');
  assert.ok((await photoReviews('vendor', vendorB)).items.find(item => item.id === withComment.id).reported);
  await assert.rejects(reportReview(marketReview.id), /review_unavailable/);

  await as(moderator);
  const queuedReviewReports = await reviewReports();
  assert.equal(queuedReviewReports.length, 2);
  const removeReview = queuedReviewReports.find(item => item.reason === 'Conteúdo inadequado');
  const dismissReview = queuedReviewReports.find(item => item.reason === 'Verificar a foto');
  assert.deepEqual(await reviewReportDetails(removeReview.id), { comment: 'Ótimo café.', photo: marketPhoto, stars: 4 });
  await resolveReviewReport(removeReview.id, 'remove');
  await resolveReviewReport(dismissReview.id, 'dismiss');
  assert.deepEqual(await reviewReports(), []);

  await as(secondVendor);
  assert.deepEqual((await vendorDetails(vendorB)).rating, ratingBeforeModeration);
  assert.ok(!(await photoReviews('vendor', vendorB)).items.some(item => item.id === withComment.id));
  assert.ok(!(await reviewComments('vendor', vendorB)).items.some(item => item.comment === 'Ótimo café.'));
  assert.equal((await photoReviews('vendor', vendorB)).items.find(item => item.id === photoOnly.id).photo, marketPhoto);
  await as(owner);
  assert.equal((await photoReviews('vendor', vendorB)).mineContentRemoved, true);
  await assert.rejects(rateWithComment('vendor', vendorB, 4, 'Comentário reenviado'), /rating_exists/);

  await as(outsider);
  await value("select public.circuito_report('market',$1,'Denúncia para revisão') value", [market]);
  await value("select public.circuito_block_profile('market',$1) value", [market]);
  assert.deepEqual(await marketCovers([market, bostonMarket]), {});
  assert.deepEqual(await marketBanners([market, bostonMarket]), {});
  assert.equal(await marketDetails(market), null);
  assert.equal(await marketPage(market), null);
  assert.deepEqual(await marketLineup(first.id), []);
  await assert.rejects(album('market', market, 'gallery'), /profile_unavailable/);
  const blocked = await value('select public.circuito_blocked_profiles() value');
  assert.equal(blocked.length, 1);
  await as(firstVendor);
  await value('select public.circuito_unblock_profile($1) value', [blocked[0].id]);
  await as(outsider);
  assert.equal(await marketDetails(market), null);
  await value('select public.circuito_unblock_profile($1) value', [blocked[0].id]);
  assert.equal((await marketDetails(market)).id, market);
  await as(moderator);
  const report = (await value('select public.circuito_moderation_queue() value')).reports
    .find(item => item.reason === 'Denúncia para revisão');
  assert.equal(report.profile.id, market);
  await value("select public.circuito_resolve_report($1,'remove') value", [report.id]);
  await as(owner);
  assert.equal((await marketDetails(market)).review_rejected, true);
  await profile('market', marketFields, market);
  assert.equal((await marketDetails(market)).published, false);
  assert.equal((await marketDetails(market)).review_ticket, null);
  await profile('market', { ...marketFields, description: 'Perfil corrigido' }, market);
  const correction = await marketDetails(market);
  assert.equal(correction.published, false);
  assert.deepEqual(await marketCovers([market]), {}, 'Unpublished covers are private');
  assert.ok(correction.review_ticket);
  await as(moderator);
  assert.ok((await value('select public.circuito_moderation_queue() value')).profiles.some(item => item.id === market));
  await value("select public.circuito_review_profile('market',$1,$2,true) value", [market, correction.review_ticket]);
  await as(outsider);
  assert.equal((await marketDetails(market)).published, true);
  await as(owner);
  const savedDfDefault = await value('select public.circuito_save_default_city($1,$2) value', [df, 36]);
  assert.equal(savedDfDefault.city.dfRegionId, 36);
  await value('select public.circuito_save_default_city($1) value', [boston]);
  assert.equal((await value('select public.circuito_account_profile() value')).city.dfRegionId, undefined);
  await as(firstVendor);
  const dfAccount = await value("select public.circuito_save_account_profile('vendor','Expositor DF','5561991234567',$1,$2) value", [df, 37]);
  assert.equal(dfAccount.city.dfRegionId, 37);
  const regionalVendor = await profile('vendor', { name: 'Expositor de Ponte Alta', city_id: df, df_region_id: 37 });
  assert.equal((await vendorDetails(regionalVendor)).city.dfRegionId, 37);
  assert.equal((await vendorPage(regionalVendor)).city.dfRegionId, 37);
  const clearNotifications = () => value('select public.circuito_clear_notifications()');
  const addInboxNotifications = (recipient, kind, title, count = 1) => db.query(`
    insert into circuito.notifications(recipient_id,sender_id,kind,market_id,market_name,
      vendor_id,vendor_name,listing_id,listing_title,event_transaction)
    select $1,$2,$3,$4,'Test Market',$5,'Test Business',$6,$7,$7 || '-' || ordinal
    from generate_series(1,$8::integer) ordinal
  `, [recipient, owner, kind, market, vendorB, alertsOpening, title, count]);
  await db.exec('reset role');
  await addInboxNotifications(secondVendor, 'application_approved', 'Vendor inbox fixture', 27);
  await addInboxNotifications(secondVendor, 'application_received', 'Organizer inbox fixture');
  await addInboxNotifications(firstVendor, 'application_approved', 'Other account fixture');
  await as();
  await assert.rejects(clearNotifications(), /permission denied/);
  await as(secondVendor);
  const beforeClear = await cancellationNotices();
  assert.equal(beforeClear.length, 26);
  assert.ok((await cancellationUnread()) > 26);
  await value('select public.circuito_read_notification($1,true,true)', [beforeClear[0].id]);
  await clearNotifications();
  await clearNotifications();
  assert.deepEqual(await currentInbox(), []);
  assert.deepEqual(await cancellationNotices(), []);
  assert.deepEqual(await allNotices(), []);
  assert.deepEqual(await notifications(), []);
  assert.equal(await cancellationUnread(), 0);
  await as(secondVendor, 'admin');
  assert.ok((await cancellationNotices()).some(item => item.listing_title === 'Organizer inbox fixture'));
  await as(firstVendor);
  assert.ok((await cancellationNotices()).some(item => item.listing_title === 'Other account fixture'));
  await db.exec('reset role');
  assert.equal(await value(`select count(*)::integer value from circuito.notifications
    where recipient_id=$1 and listing_title='Vendor inbox fixture' and dismissed_at is not null`, [secondVendor]), 27);
  await addInboxNotifications(secondVendor, 'application_approved', 'Arrived after clearing');
  await as(secondVendor);
  assert.deepEqual((await cancellationNotices()).map(item => item.listing_title), ['Arrived after clearing']);
  assert.equal(await cancellationUnread(), 1);

  {
    const fixtureDays = await value(`select array(select ((now() at time zone 'America/Sao_Paulo')::date+n)::text
      from unnest(array[-1,40,41,42,43,44,45,46]) n) value`);
    await as(owner);
    const seriesMarket = await profile('market', { ...marketFields, name: 'Feira de datas individuais' });
    const seriesDates = [];
    for (const day of fixtureDays.slice(1, -1)) {
      await dateEdit(seriesMarket, null, day);
      seriesDates.push((await marketDetails(seriesMarket)).dates.find(date => date.day === day).id);
    }
    const [anchorDate, bookedDate, declinedDate, canceledDate, conflictDate, deadlineDate] = seriesDates;
    const buildSeries = (date, category, deadline = null) => value(
      "select public.circuito_save_store_opening($1,null,$2,null,$3,'',false,true) value", [date, category, deadline]);
    const byDateSeries = await buildSeries(anchorDate, 'other');
    const anyOpening = await vacancy(anchorDate, 'any');
    const expiredDeadline = await buildSeries(deadlineDate, 'food', fixtureDays[0]);
    const foreignMarket = await profile('market', { ...marketFields, name: 'Feira no mesmo horário' });
    await dateEdit(foreignMarket, null, fixtureDays[5]);
    const foreignDate = (await marketDetails(foreignMarket)).dates[0].id;
    const foreignOpening = await vacancy(foreignDate);
    await as(firstVendor);
    await send([foreignOpening], secondStore, false);
    await as(owner);
    await decide((await dashboard(foreignMarket)).entries.find(item => item.opening_id === foreignOpening).id, 'confirm');
    await dateEdit(seriesMarket, canceledDate, fixtureDays[4], true);
    const dateChoices = (listing, vendor) => value('select public.circuito_recurring_opening_dates($1,$2) value', [listing, vendor]);
    const sendDates = (listing, vendor, dates) => value(
      "select public.circuito_send_recurring_application($1,$2,$3::uuid[],'Event dates')", [listing, vendor, dates]);
    const foodBrowse = () => value(`select public.circuito_participation_dashboard(
      0,$1,null,null,'open',null,null,null,'food','openings') value`, [seriesMarket]);
    await as(firstVendor);
    assert.equal((await foodBrowse()).openings.find(item => item.id === byDateSeries).category, 'other');
    assert.ok((await foodBrowse()).openings.some(item => item.id === anyOpening));
    assert.ok(!(await foodBrowse()).openings.some(item => item.id === expiredDeadline));
    await assert.rejects(dateChoices(byDateSeries, vendorB), /profile_unavailable/);
    assert.equal((await dateChoices(byDateSeries, secondStore)).find(date => date.id === anchorDate).unavailable, null);
    await db.exec('reset role');
    await db.query('update circuito.occurrences set day=$2 where id=$1', [anchorDate, fixtureDays[0]]);
    await as(firstVendor);
    assert.equal((await foodBrowse()).openings.find(item => item.id === byDateSeries).matched_day, fixtureDays[2]);
    const remaining = await dateChoices(byDateSeries, secondStore);
    assert.ok(!remaining.some(date => date.id === anchorDate));
    assert.equal(remaining.find(date => date.id === canceledDate).unavailable, 'opening_date_canceled');
    assert.equal(remaining.find(date => date.id === conflictDate).unavailable, 'vendor_already_booked');
    await assert.rejects(sendDates(byDateSeries, secondStore, [bookedDate, canceledDate]), /opening_date_canceled/);
    await assert.rejects(sendDates(byDateSeries, secondStore, [anchorDate]), /opening_date_ended/);
    await assert.rejects(sendDates(byDateSeries, secondStore, [conflictDate]), /vendor_already_booked/);
    await assert.rejects(sendDates(expiredDeadline, secondStore, [deadlineDate]), /opening_unavailable/);
    assert.ok(!(await dashboard(seriesMarket)).entries.some(item => item.series_id === byDateSeries));
    await sendDates(byDateSeries, secondStore, [bookedDate, declinedDate]);
    await assert.rejects(sendDates(byDateSeries, secondStore, [bookedDate]), /participation_exists/);

    await as(owner);
    const independent = (await dashboard(seriesMarket)).entries.filter(item => item.series_id === byDateSeries);
    assert.deepEqual(independent.map(item => [item.day,item.status,item.date_selected,item.scope_days]),
      [[fixtureDays[2],'applied',true,[]],[fixtureDays[3],'applied',true,[]]]);
    const dayApprovals = day => value('select public.circuito_organizer_approvals($1,$2::date,null,0) value', [seriesMarket, day]);
    assert.deepEqual((await dayApprovals(fixtureDays[3])).items.map(item => item.id), [independent[1].id]);
    await decide(independent[0].id, 'confirm');
    await decide(independent[1].id, 'decline');
    await dateEdit(seriesMarket, null, fixtureDays[7]);
    const newDate = (await marketDetails(seriesMarket)).dates.find(date => date.day === fixtureDays[7]).id;
    assert.ok(!(await dashboard(seriesMarket)).entries.some(item => item.series_id === byDateSeries && item.day === fixtureDays[7]));
    await as(secondVendor);
    assert.equal((await foodBrowse()).openings.find(item => item.id === byDateSeries).matched_day, fixtureDays[3]);
    await assert.rejects(sendDates(byDateSeries, vendorB, [bookedDate]), /opening_full/);
    await as(firstVendor);
    assert.equal((await dateChoices(byDateSeries, secondStore)).find(date => date.id === newDate).unavailable, null);
    await sendDates(byDateSeries, secondStore, [declinedDate, newDate]);
    const pendingForReceipt = await value(`select public.circuito_participation_dashboard(
      0,$1,'pending',$2,'open',null,null,null,null,'both') value`, [seriesMarket, byDateSeries]);
    assert.deepEqual(pendingForReceipt.entries.map(item => [item.day,item.status]), [[fixtureDays[3],'applied'],[fixtureDays[7],'applied']]);
    assert.equal((await dashboard(seriesMarket)).entries.find(item => item.id === independent[0].id).status, 'confirmed');
  }

  await as(outsider);
  await value("select public.circuito_report('market',$1,'Denúncia para suspensão') value", [market]);
  await as(moderator);
  const suspension = (await value('select public.circuito_moderation_queue() value')).reports
    .find(item => item.reason === 'Denúncia para suspensão');
  await value("select public.circuito_resolve_report($1,'suspend') value", [suspension.id]);
  await as();
  assert.equal(await marketDetails(market), null);
  assert.deepEqual(await marketCovers([market, bostonMarket]), {});
  await db.exec('reset role; set role authenticated');
  await value("select set_config('request.jwt.claim.sub',$1,false) value", [owner]);
  await assert.rejects(value('select public.circuito_mine() value'), /account_suspended/);
});
