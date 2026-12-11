import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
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
  const nashua = 103350260;
  const gpsMarket = await profile('market', {
    ...marketFields, name: 'Nashua GPS market', city_id: nashua,
    address: 'Winnwood Street', lat: 42.7503, lng: -71.4588, phone: '16035550100',
  });
  assert.deepEqual((await marketManagement(gpsMarket)).city, { id: nashua, name: 'Nashua', state: 'NH', country: 'US' });
  await db.exec('reset role');
  assert.equal(await value('select circuito.zone($1) value', [nashua]), 'America/New_York');
  assert.equal(await value('select circuito.zone($1) value', [100000000 + 644000]), 'America/Los_Angeles');
  await as(owner);
  await value('select public.circuito_delete_market($1)', [gpsMarket]);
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
  {
    const nearbyOpenings = (latitude, longitude, radius, offset = 0, city = boston, region = null, marketId = null) => value(
      "select public.circuito_participation_dashboard($1,$2,null,null,'open',$3::date,$4::date,$5,'food','openings',$6,$7,$8,$9) value",
      [offset, marketId, days.start, days.extra, city, region, latitude, longitude, radius]);
    const nearbyMarketOptions = (point, radius, city = boston, region = null) => value(
      'select public.circuito_listing_market_options($1,$2,$3,$4,$5) value', [city, region, ...point, radius]);
    const rejectNearby = async (query, message) => {
      await db.exec('savepoint rejected_nearby');
      await assert.rejects(query(), message);
      await db.exec('rollback to rejected_nearby; release rejected_nearby');
    };
    await db.exec('begin');
    await as(owner);
    const sobradinhoDate = (await marketDetails(dfMarkets[1])).dates[0].id;
    const goDate = (await marketDetails(dfMarkets[3])).dates[0].id;
    const crossCity = await vacancy(goDate, 'other');
    await value("select count(public.circuito_save_opening($1,null,'food',1,5000,null,'',false))::integer value from generate_series(1,60)", [sobradinhoDate]);
    await dateEdit(dfMarkets[0], null, days.extra);
    const recurringDate = (await marketDetails(dfMarkets[0])).dates.find(item => item.day === days.extra).id;
    const nearbyRecurring = await value("select public.circuito_save_store_opening($1,null,'other',null,null,'',false,true) value", [recurringDate]);
    const categoryMismatch = await vacancy(recurringDate, 'music');
    await as(firstVendor);

    const firstPage = (await nearbyOpenings(...planaltina, 25)).openings;
    const secondPage = (await nearbyOpenings(...planaltina, 25, 60)).openings;
    assert.equal(firstPage.length, 60);
    assert.equal(firstPage[0].market_id, dfMarkets[0]);
    assert.equal(firstPage[1].id, nearbyRecurring, 'Distance precedes date before pagination');
    assert.equal(firstPage[1].matched_day, days.extra);
    assert.equal(firstPage[1].distance, 0);
    assert.ok(firstPage.slice(2).every(item => item.market_id === dfMarkets[1]));
    assert.equal(secondPage.at(-1).id, crossCity, 'An exact GPS search may cross a city boundary');
    assert.equal(new Set([...firstPage, ...secondPage].map(item => item.id)).size, firstPage.length + secondPage.length);
    assert.ok(![...firstPage, ...secondPage].some(item => item.id === categoryMismatch));

    const inside = (await nearbyOpenings(...planaltina, 5, 0, df, 5)).openings;
    assert.equal(inside.length, 2);
    assert.ok(inside.every(item => item.market_id === dfMarkets[0]));
    const options = await nearbyMarketOptions(planaltina, 5, df, 5);
    assert.deepEqual(options.map(item => item.id), [dfMarkets[0]]);
    const oldOrder = (await nearbyOpenings(null, null, null, 0, df, 6)).openings;
    assert.equal(oldOrder.length, 2);
    assert.ok(oldOrder.every(item => item.market_id === dfMarkets[0] && !Object.hasOwn(item, 'distance')));
    assert.deepEqual((await nearbyMarketOptions([null, null], null, df, 6)), await regionalOptions(6));
    const selectedMarket = (await nearbyOpenings(...planaltina, 5, 0, null, null, dfMarkets[1])).openings;
    assert.equal(selectedMarket.length, 60);
    assert.ok(selectedMarket.every(item => item.market_id === dfMarkets[1] && !Object.hasOwn(item, 'distance')));
    await rejectNearby(() => nearbyOpenings(91, 0, 25), /invalid_selection/);
    await rejectNearby(() => nearbyMarketOptions([null, 0], 25), /invalid_selection/);
    await as();
    await rejectNearby(() => nearbyOpenings(...planaltina, 25), /permission denied/);
    await rejectNearby(() => nearbyMarketOptions(planaltina, 25), /permission denied/);
    await db.exec('rollback');
    await as(firstVendor);
  }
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
  const alertsApplication = (await dashboard(market)).entries.find(item => item.opening_id === alertsOpening);
  const approvalDates = [{ participation_id: alertsApplication.id, day: alertDays[0] }];
  assert.deepEqual(await openAlert(pendingAlert.id), {
    kind: 'application_received', market_id: market, vendor_id: vendorB, listing_id: alertsOpening,
    application_dates: approvalDates,
  });
  await decide(alertsApplication.id, 'confirm');
  await as(secondVendor);
  assert.equal(await openAlert(pendingAlert.id), null);
  const acceptedAlert = (await notifications()).find(item => item.listing_id === alertsOpening);
  assert.deepEqual(await openAlert(acceptedAlert.id), {
    kind: 'application_approved', market_id: market, vendor_id: vendorB, listing_id: alertsOpening,
    application_dates: approvalDates,
  });
  const approvalInbox = await value('select public.circuito_notifications(true,true,true,null) value');
  const approvalTarget = approvalInbox.find(item => item.id === acceptedAlert.id);
  assert.equal(approvalTarget.vendor_id, vendorB);
  assert.deepEqual(approvalTarget.application_dates, approvalDates);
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
    application_dates: [{ participation_id: declinedApplication.id, day: alertDays[2] }],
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
  const [alertYear, alertMonth, alertDay] = alertDays[2].split('-');
  assert.ok((await value("select body->>'body' value from net.requests where body->'data'->>'id'=$1", [rejection.id]))
    .endsWith([alertMonth, alertDay, alertYear].join('/')));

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
    const receivedBatch = (await currentInbox()).filter(item => item.kind === 'application_received' && item.listing_id === byDateSeries);
    assert.equal(receivedBatch.length, 1);
    assert.deepEqual(receivedBatch[0].application_dates, independent.map(item => ({ participation_id: item.id, day: item.day })));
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

  {
    await db.exec('reset role');
    const calendar = await value(`select jsonb_build_object(
      'first',($1::date)::text, 'last',($1::date+14)::text, 'far',($1::date+200)::text,
      'cutoff',circuito.market_schedule_horizon(3550308)::text,
      'roll',((now()+interval '7 days') at time zone 'America/Sao_Paulo')::text,
      'horizon',circuito.market_schedule_horizon(3550308,now()+interval '7 days')::text) value`, [days.start]);
    const nextWeek = date => value('select ($1::date+7)::text value', [date]);
    const saveWeekly = (id, first = calendar.first, last = null, weekday = days.weekday) => value(
      "select public.circuito_save_schedule($1,array[$2::integer],$3::date,$4::date,'10:00','17:00')",
      [id, weekday, first, last]);
    const addWeeklyOpening = date => value(
      "select public.circuito_save_store_opening($1,null,'food',null,null,'',false,true) value", [date]);
    await as(owner);
    const futureMarket = await value("select public.circuito_register_market($1::jsonb,$2::jsonb) value", [
      JSON.stringify({ ...marketFields, name: 'Feira agendada com antecedência', category: 'food', city_id: 3550308, phone: '5511912345678', published: true }),
      JSON.stringify({ mode: 'weekly', first_day: calendar.far, weekdays: [days.weekday], starts: '10:00', ends: '17:00' }),
    ]);
    const future = await marketManagement(futureMarket);
    assert.equal(future.schedule.last_day, null);
    assert.equal(future.schedule.first_day, calendar.far);
    assert.deepEqual(future.dates, []);
    await db.exec('reset role');
    await value("select circuito.extend_market_schedule($1,($2::date-interval '2 months') at time zone 'America/Sao_Paulo',true)", [futureMarket, calendar.far]);
    assert.ok(await value('select exists(select 1 from circuito.occurrences where market_id=$1) value', [futureMarket]));
    assert.equal(await value("select circuito.market_schedule_horizon(3550308,'2027-01-31 14:00:00+00')::text value"), '2027-04-30');
    await as(owner);
    const finite = await profile('market', { ...marketFields, name: 'Feira com data final' });
    await saveWeekly(finite, calendar.first, calendar.last);
    assert.deepEqual((await marketManagement(finite)).dates.map(date => date.day),
      [calendar.first, await nextWeek(calendar.first), calendar.last]);

    const rollMarket = await profile('market', { ...marketFields, name: 'Feira da agenda automática' });
    await saveWeekly(rollMarket);
    const initial = await marketManagement(rollMarket);
    assert.equal(initial.dates_through, calendar.cutoff);
    assert.ok(initial.dates.every(date => date.day <= calendar.cutoff));
    const [anchor, moved, canceled] = initial.dates;
    const moveTo = await value('select ($1::date+1)::text value', [moved.day]);
    await dateEdit(rollMarket, moved.id, moveTo);
    await dateEdit(rollMarket, canceled.id, canceled.day, true);
    const legacy = await dateEdit(rollMarket, null, calendar.far);
    assert.ok((await marketManagement(rollMarket)).dates.some(date => date.id === legacy));
    assert.ok(!(await value("select public.circuito_organizer_events(0,30) value")).dates.some(date => date.id === legacy));

    const recurringRoot = await addWeeklyOpening(anchor.id);
    const oneDateRoot = await addWeeklyOpening(anchor.id);
    await as(firstVendor);
    const recurringVendor = await profile('vendor', { name: 'Expositor recorrente da agenda' });
    await send([recurringRoot], recurringVendor, false);
    await as(secondVendor);
    const dateVendor = await profile('vendor', { name: 'Expositor para uma data' });
    await value("select public.circuito_send_recurring_application($1,$2,array[$3::uuid],'Uma data')",
      [oneDateRoot, dateVendor, anchor.id]);
    await as(owner);
    const applications = (await dashboard(rollMarket)).entries;
    await decide(applications.find(item => item.series_id === recurringRoot).id, 'confirm');
    await decide(applications.find(item => item.series_id === oneDateRoot).id, 'confirm');
    await value('select public.circuito_remove_market_vendor($1,$2,false)', [anchor.id, recurringVendor]);

    const rolledDay = await nextWeek(initial.dates.at(-1).day);
    const roll = asOf => value("select circuito.extend_market_schedule($1,$2::timestamp at time zone 'America/Sao_Paulo',true)", [rollMarket, asOf]);
    await db.exec('reset role');
    await roll(calendar.roll);
    await roll(calendar.roll);
    const booked = await value(`select jsonb_agg(jsonb_build_array(p.vendor_id,p.status)) value
      from circuito.occurrences d join circuito.openings o on o.occurrence_id=d.id
      join circuito.participations p on p.opening_id=o.id where d.market_id=$1 and d.day=$2`, [rollMarket, rolledDay]);
    assert.deepEqual(booked, [[recurringVendor, 'confirmed']]);
    assert.equal(await value('select count(*)::integer value from circuito.occurrences where market_id=$1 and day=$2', [rollMarket, rolledDay]), 1);
    assert.equal(await value('select exists(select 1 from circuito.occurrences where market_id=$1 and day=$2) value', [rollMarket, moved.day]), false);
    assert.equal(await value('select canceled value from circuito.occurrences where id=$1', [canceled.id]), true);
    assert.equal(await value('select generated_through::text value from circuito.schedules where market_id=$1', [rollMarket]), calendar.horizon);
    await as(firstVendor);
    const agenda = await value("select public.circuito_vendor_agenda('roster',0,60) value");
    assert.ok(agenda.items.some(item => item.market_id === rollMarket && item.day === rolledDay));

    const conflictDay = await nextWeek(rolledDay);
    await as(owner);
    const conflictMarket = await profile('market', { ...marketFields, name: 'Feira com horário concorrente' });
    const conflictDate = await dateEdit(conflictMarket, null, conflictDay);
    const conflictOpening = await vacancy(conflictDate);
    await as(firstVendor);
    await send([conflictOpening], recurringVendor, false);
    await as(owner);
    await decide((await dashboard(conflictMarket)).entries.find(item => item.opening_id === conflictOpening).id, 'confirm');
    const laterRoll = ahead => value("select circuito.extend_market_schedule($1,now()+make_interval(days=>$2),true)", [rollMarket, ahead]);
    const hasRolledBooking = day => value(`select exists(select 1 from circuito.occurrences d
      join circuito.openings o on o.occurrence_id=d.id join circuito.participations p on p.opening_id=o.id
      where d.market_id=$1 and d.day=$2 and p.status='confirmed' and p.vendor_id=$3) value`, [rollMarket, day, recurringVendor]);
    await db.exec('reset role');
    await laterRoll(14);
    assert.equal(await hasRolledBooking(conflictDay), false);
    assert.equal(await value('select exists(select 1 from circuito.occurrences where market_id=$1 and day=$2) value', [rollMarket, conflictDay]), true);
    await db.query('update circuito.vendors set available_until=$2 where id=$1', [recurringVendor, conflictDay]);
    await laterRoll(21);
    const unavailableDay = await nextWeek(conflictDay);
    assert.equal(await hasRolledBooking(unavailableDay), false);
    await db.query('update circuito.vendors set available_until=null where id=$1', [recurringVendor]);
    // A legacy roster may contain more commitments than the listing's current capacity.
    await db.query('insert into circuito.recurring_roster(series_id,vendor_id,confirmed_at) values($1,$2,now())',
      [recurringRoot,dateVendor]);
    await laterRoll(28);
    const capacityDay = await nextWeek(unavailableDay);
    assert.equal(await hasRolledBooking(capacityDay), true);
    assert.equal(await value(`select count(*)::integer value from circuito.participations p
      join circuito.openings o on o.id=p.opening_id join circuito.occurrences d on d.id=o.occurrence_id
      where o.series_opening_id=$1 and d.day=$2 and p.status='confirmed'`, [recurringRoot, capacityDay]), 1);
    await db.query('delete from circuito.recurring_roster where series_id=$1 and vendor_id=$2', [recurringRoot,dateVendor]);
    await as(firstVendor);
    await value('select public.circuito_cancel_series($1,$2)', [recurringRoot, recurringVendor]);
    await db.exec('reset role');
    await laterRoll(35);
    assert.equal(await hasRolledBooking(await nextWeek(capacityDay)), false);
    assert.equal(await value('select stopped_at is not null value from circuito.recurring_roster where series_id=$1 and vendor_id=$2',
      [recurringRoot, recurringVendor]), true);

    await as(owner);
    const editMarket = await profile('market', { ...marketFields, name: 'Feira com mudança de dia semanal' });
    await saveWeekly(editMarket);
    const savedFirstDay = (await marketManagement(editMarket)).dates[0];
    const editRoot = await addWeeklyOpening(savedFirstDay.id);
    await as(secondVendor);
    const editVendor = await profile('vendor', { name: 'Expositor da agenda alterada' });
    await send([editRoot], editVendor, false);
    await as(owner);
    await decide((await dashboard(editMarket)).entries.find(item => item.series_id === editRoot).id, 'confirm');
    await saveWeekly(editMarket, calendar.first, null, (days.weekday + 1) % 7);
    assert.ok((await dashboard(editMarket)).entries.some(item => item.series_id === editRoot &&
      item.status === 'invited' && item.date_change === 'added'));
    await db.exec('reset role');
    await value("select circuito.extend_market_schedule($1,now()+interval '7 days',true)", [editMarket]);
    const changedCadenceRoll = await value(`select jsonb_agg(p.status) value from circuito.participations p
      join circuito.openings o on o.id=p.opening_id join circuito.occurrences d on d.id=o.occurrence_id
      where o.series_opening_id=$1 and d.day>$2`, [editRoot, calendar.cutoff]);
    assert.deepEqual(changedCadenceRoll, ['invited']);
    await as(owner);
    await value('select public.circuito_remove_market_vendor($1,$2,true)', [savedFirstDay.id, editVendor]);
    await db.exec('reset role');
    assert.equal(await value('select stopped_at is not null value from circuito.recurring_roster where series_id=$1 and vendor_id=$2',
      [editRoot, editVendor]), true);
  }

  {
    await as(owner);
    const year = await value('select extract(year from current_date)::integer+1 value');
    const start = year + '-01-01';
    const month = suffix => year + '-' + suffix;
    const hours = { starts: '10:00', ends: '17:00' };
    const createMarket = (name, schedule) => value('select public.circuito_register_market($1::jsonb,$2::jsonb) value', [
      JSON.stringify({ ...marketFields, name, category: 'food', city_id: 3550308, phone: '5511912345678', published: true }),
      JSON.stringify({ ...hours, ...schedule }),
    ]);
    const setMarketSchedule = (id, schedule) => value('select public.circuito_set_market_schedule($1,$2::jsonb)', [
      id, JSON.stringify({ ...hours, ...schedule }),
    ]);
    const monthlyMarket = await createMarket('Feira dos dias do mês', {
      mode: 'monthly', first_day: start, month_days: [31,15,1,31],
    });
    assert.deepEqual((await marketManagement(monthlyMarket)).schedule.month_days, [1,15,31]);
    await db.exec('reset role');
    const extend = day => value("select circuito.extend_market_schedule($1,($2::date+'08:00'::time) at time zone 'America/Sao_Paulo',true)",
      [monthlyMarket, day]);
    await extend(start);
    await extend(month('02-01'));
    await extend(month('02-01'));
    const materialized = await value('select array_agg(day::text order by day) value from circuito.occurrences where market_id=$1', [monthlyMarket]);
    assert.deepEqual(materialized, ['01-01','01-15','01-31','02-01','02-15','03-01','03-15','03-31','04-01','04-15','05-01'].map(month));
    await as(owner);
    await assert.rejects(createMarket('Feira sem um dia mensal válido', {
      mode: 'monthly', first_day: month('02-01'), last_day: month('02-28'), month_days: [31],
    }), /invalid_schedule/);
    await assert.rejects(setMarketSchedule(monthlyMarket, { mode: 'monthly', first_day: start, month_days: [32] }), /invalid_schedule/);

    const oneTimeMarket = await createMarket('Feira em um único dia', { mode: 'once', day: days.start });
    const oneTime = await marketManagement(oneTimeMarket);
    assert.equal(oneTime.schedule.frequency, 'once');
    assert.equal(oneTime.schedule.first_day, days.start);
    assert.deepEqual(oneTime.dates.map(date => date.day), [days.start]);
    await setMarketSchedule(oneTimeMarket, { mode: 'once', day: days.next });
    const movedEvent = await marketManagement(oneTimeMarket);
    assert.equal(movedEvent.schedule.first_day, days.next);
    assert.deepEqual(movedEvent.dates.map(date => [date.id,date.day]), [[oneTime.dates[0].id,days.next]]);
    await dateEdit(oneTimeMarket, oneTime.dates[0].id, days.start);
    assert.equal((await marketManagement(oneTimeMarket)).schedule.first_day, days.start);
    await dateEdit(oneTimeMarket, oneTime.dates[0].id, days.start, true);
    assert.equal((await marketManagement(oneTimeMarket)).schedule, null);

    const changingMarket = await createMarket('Feira com frequência alterada', {
      mode: 'weekly', first_day: days.start, weekdays: [days.weekday,(days.weekday + 2) % 7],
    });
    const weekly = await marketManagement(changingMarket);
    assert.deepEqual(weekly.schedule.weekdays, [days.weekday,(days.weekday + 2) % 7].sort((a, b) => a - b));
    const protectedDate = weekly.dates[0];
    await vacancy(protectedDate.id);
    const monthlyDays = [(Number(days.start.slice(-2)) % 28) + 1, 31];
    await setMarketSchedule(changingMarket, { mode: 'monthly', first_day: days.start, month_days: monthlyDays });
    const monthly = await marketManagement(changingMarket);
    assert.equal(monthly.schedule.frequency, 'monthly');
    assert.ok(monthly.schedule.cadence_changed_at);
    assert.ok(monthly.dates.some(date => date.id === protectedDate.id));
    assert.ok(monthly.dates.filter(date => date.id !== protectedDate.id)
      .every(date => monthlyDays.includes(Number(date.day.slice(-2)))));
    const chosenDate = monthly.dates.find(date => date.id !== protectedDate.id);
    assert.ok(chosenDate);
    await setMarketSchedule(changingMarket, { mode: 'once', day: chosenDate.day });
    const converted = await marketManagement(changingMarket);
    assert.equal(converted.schedule.frequency, 'once');
    await db.exec('reset role');
    await value("select circuito.extend_market_schedule($1,now()+interval '7 days',true)", [changingMarket]);
    await as(owner);
    assert.deepEqual((await marketManagement(changingMarket)).dates.map(date => date.id), [protectedDate.id,chosenDate.id]);
    assert.deepEqual(converted.dates.map(date => date.id), [protectedDate.id,chosenDate.id]);
    await as(outsider, 'admin');
    await assert.rejects(setMarketSchedule(changingMarket, { mode: 'once', day: days.next }), /profile_unavailable/);

    await as(owner);
    const farDay = (year + 1) + '-09-01';
    const disposable = await value("select ($1::date+5)::text value", [days.start]);
    const custom = await createMarket('Feira em datas personalizadas', {
      mode: 'custom', days: [farDay,days.extra,days.start,disposable,days.start],
    });
    const saveCustom = (dates, market = custom) => value(
      "select public.circuito_save_custom_schedule($1,$2::date[],'11:00','18:00')", [market, dates]);
    const chosen = (await marketManagement(custom)).dates;
    assert.deepEqual(chosen.map(date => date.day), [days.start,days.extra,disposable,farDay]);
    assert.ok(chosen.every(date => date.custom_selected));
    const [withOpening, toMove, toRemove, future] = chosen;
    await vacancy(withOpening.id);
    await dateEdit(custom, toMove.id, days.skipped);

    await saveCustom([days.next,farDay,days.next]);
    const editedCustom = await marketManagement(custom);
    assert.equal(editedCustom.schedule.frequency, 'custom');
    assert.deepEqual(editedCustom.dates.filter(date => date.custom_selected).map(date => date.day), [days.next,farDay]);
    assert.ok(editedCustom.dates.some(date => date.id === withOpening.id && date.starts === withOpening.starts));
    assert.ok(editedCustom.dates.some(date => date.id === toMove.id && date.day === days.skipped));
    assert.ok(editedCustom.dates.some(date => date.id === future.id && date.starts === '11:00:00'));
    assert.ok(!editedCustom.dates.some(date => date.id === toRemove.id));

    const next = editedCustom.dates.find(date => date.day === days.next);
    await saveCustom([days.next,farDay]);
    assert.equal((await marketManagement(custom)).dates.find(date => date.day === days.next).id, next.id);
    await dateEdit(custom, next.id, days.next, true);
    await assert.rejects(saveCustom([days.next,farDay]), /invalid_schedule/);
    await assert.rejects(saveCustom([]), /invalid_schedule/);
    await assert.rejects(saveCustom(['2000-01-01']), /invalid_schedule/);

    await db.exec('reset role');
    await value("select circuito.extend_market_schedule($1,now()+interval '14 days',true)", [custom]);
    await as(owner);
    assert.deepEqual((await marketManagement(custom)).dates.map(date => date.day), [days.start,days.skipped,days.next,farDay]);

    await setMarketSchedule(custom, { mode: 'weekly', first_day: days.start, weekdays: [days.weekday] });
    const backToWeekly = await marketManagement(custom);
    assert.equal(backToWeekly.schedule.frequency, 'weekly');
    assert.ok(backToWeekly.dates.every(date => !date.custom_selected));
    assert.ok(backToWeekly.dates.some(date => date.id === withOpening.id));
    assert.ok(backToWeekly.dates.some(date => date.id === toMove.id));

    await as(outsider, 'admin');
    await assert.rejects(saveCustom([days.extra]), /profile_unavailable/);
  }

  // Bulk ads represent each pair once and reserve capacity independently for each recurring date.
  {
    await as(owner);
    const toolsMarket = await profile('market', { ...marketFields, name: 'Feira para lote e convites' });
    await value("select public.circuito_save_schedule($1,$2::integer[],$3::date,null,'10:00','16:00')", [toolsMarket,[days.weekday],days.start]);
    const scheduled = (await marketManagement(toolsMarket)).dates;
    const [dateOne, dateTwo] = scheduled;
    const batch = (request, rows, recurring = false) => value(
      "select public.circuito_publish_opening_batch($1,$2,$3,$4,7500,'occurrence','Preparação na entrada',$5::jsonb) value",
      [toolsMarket,request,recurring ? [dateOne.id] : [dateOne.id,dateTwo.id],recurring,JSON.stringify(rows)]);
    const burgers = { category:'food',subcategory:'Hambúrguer',spots:5,title:'Vagas para hambúrguer' };
    const juice = { category:'food',subcategory:'Sucos',spots:2,title:'Vagas para sucos' };
    await assert.rejects(batch(randomUUID(), [burgers, { ...burgers, spots: 9 }]), /duplicate_opening_pair/);
    await assert.rejects(batch(randomUUID(), [burgers, { ...juice, subcategory: '' }]), /invalid_opening_row/);
    await assert.rejects(batch(randomUUID(), [burgers, { ...juice, category: 'music' }]), /invalid_opening_row/);
    assert.equal((await dashboard(toolsMarket)).openings.length, 0);
    const request = randomUUID();
    const [burgerAd, juiceAd] = await batch(request, [burgers, juice]);
    assert.deepEqual(await batch(request, [burgers, juice]), [burgerAd, juiceAd]);
    await assert.rejects(batch(request, [{ ...burgers, spots: 6 }, juice]), /batch_request_changed/);
    const [series] = await batch(randomUUID(), [{ ...burgers, spots: 1 }], true);
    const ads = (await dashboard(toolsMarket)).openings;
    assert.equal(ads.length, 3);
    assert.equal(ads.find(ad => ad.id === burgerAd).spots, 5);
    assert.equal(ads.find(ad => ad.id === burgerAd).spots_remaining, 5);
    assert.equal(ads.find(ad => ad.id === juiceAd).subcategory, 'Sucos');

    const batchWithTerms = (requestId, rows) => value(
      "select public.circuito_publish_opening_batch_with_row_terms($1,$2,$3,true,7500,'occurrence','Preparação na entrada',$4::jsonb) value",
      [toolsMarket, requestId, [dateOne.id], JSON.stringify(rows)]);
    await assert.rejects(batchWithTerms(randomUUID(), [
      burgers, { ...juice, schedule: { dates: [randomUUID()], recurring: false } },
    ]), /invalid_opening_dates/);
    assert.equal((await dashboard(toolsMarket)).openings.length, 3);
    const rowTerms = [
      { ...burgers, schedule: { dates: [dateTwo.id], recurring: false } },
      { ...juice, pricing: { fee: null, frequency: 'monthly' } },
      { category: 'crafts', subcategory: 'Vidro artesanal', title: 'Vagas para vidro', spots: 4,
        schedule: { dates: [dateTwo.id], recurring: false }, pricing: { fee: 0, frequency: 'na' } },
      { ...juice, subcategory: 'Café', title: 'Vagas para café' },
    ];
    const rowTermsRequest = randomUUID();
    const rowTermsIds = await batchWithTerms(rowTermsRequest, rowTerms);
    assert.deepEqual(await batchWithTerms(rowTermsRequest, rowTerms), rowTermsIds);
    await assert.rejects(batchWithTerms(rowTermsRequest, rowTerms.slice(1)), /batch_request_changed/);
    const withTerms = (await dashboard(toolsMarket)).openings;
    assert.deepEqual(rowTermsIds.map(id => {
      const ad = withTerms.find(item => item.id === id);
      return [ad.occurrence_id, ad.recurring, ad.fee_cents, ad.fee_frequency, ad.spots];
    }), [
      [dateTwo.id, false, 7500, 'occurrence', 5],
      [dateOne.id, true, null, 'monthly', 2],
      [dateTwo.id, false, 0, 'na', 4],
      [dateOne.id, true, 7500, 'occurrence', 2],
    ]);

    const publishSpots = (requestId, spots) => value(
      "select public.circuito_publish_opening_spots($1,$2,$3,true,7500,'occurrence','Preparação na entrada',$4::jsonb) value",
      [toolsMarket,requestId,[dateOne.id],JSON.stringify(spots)]);
    const spot = { category:'food', title:'Vaga para comidas e bebidas', subcategories:['Sucos', 'Café'] };
    const spotsRequest = randomUUID();
    await assert.rejects(publishSpots(spotsRequest, [
      spot, { ...spot, subcategories:['Sucos','Cerâmica'] },
    ]), /invalid_opening_spot_categories/);
    await assert.rejects(publishSpots(spotsRequest, [{ ...spot, subcategories:['Sucos', 'Sucos'] }]), /invalid_opening_spot_categories/);
    for (const invalidQuantity of [0, 201]) {
      await assert.rejects(publishSpots(spotsRequest, [spot, { ...spot, spots: invalidQuantity }]), /invalid_opening_row/);
    }
    for (const invalidNote of ['a'.repeat(601), { text: 'invalid' }]) {
      await assert.rejects(publishSpots(spotsRequest, [spot, { ...spot, note: invalidNote }]), /invalid_opening_row/);
    }
    assert.equal((await dashboard(toolsMarket)).openings.length, withTerms.length);
    const spots = [
      { ...spot, spots: 5, note: '  Trazer bancada e extensão.  ' },
      { ...spot, schedule: { dates:[dateTwo.id], recurring:false }, pricing: { fee:2450, frequency:'monthly' } },
    ];
    const spotIds = await publishSpots(spotsRequest, spots);
    assert.equal(new Set(spotIds).size, 2);
    assert.deepEqual(await publishSpots(spotsRequest, spots), spotIds);
    await assert.rejects(publishSpots(spotsRequest, [{ ...spots[0], spots: 6 }, spots[1]]), /batch_request_changed/);
    await assert.rejects(publishSpots(spotsRequest, [{ ...spots[0], note: 'Changed' }, spots[1]]), /batch_request_changed/);
    const notes = (await dashboard(toolsMarket)).openings;
    assert.deepEqual(spotIds.map(id => notes.find(ad => ad.id === id).note),
      ['Trazer bancada e extensão.', 'Preparação na entrada']);
    const [emptyNoteId] = await publishSpots(randomUUID(), [{ ...spot, note: '' }]);
    assert.equal((await dashboard(toolsMarket)).openings.find(ad => ad.id === emptyNoteId).note, '');
    const publishedSpots = (await dashboard(toolsMarket)).openings;
    assert.deepEqual(spotIds.map(id => {
      const ad = publishedSpots.find(item => item.id === id);
      return [ad.spots, ad.spots_remaining, ad.subcategory, ad.subcategories, ad.occurrence_id, ad.recurring, ad.fee_cents, ad.fee_frequency];
    }), [
      [5, 5, 'Sucos', ['Sucos', 'Café'], dateOne.id, true, 7500, 'occurrence'],
      [1, 1, 'Sucos', ['Sucos', 'Café'], dateTwo.id, false, 2450, 'monthly'],
    ]);

    const [invitee, newcomer, otherBusiness] = [randomUUID(), randomUUID(), randomUUID()];
    await db.exec('reset role');
    await db.query('insert into auth.users values ($1,now()),($2,now()),($3,now())', [invitee,newcomer,otherBusiness]);
    await as(invitee);
    const named = await profile('vendor', { name: 'Hambúrguer de teste', phone:'5511912340043' });
    await as(otherBusiness);
    const other = await profile('vendor', { name: 'Lanchonete de teste', phone:'5511912340044' });
    const applyDate = (vendor, date) => value('select public.circuito_send_recurring_application($1,$2,$3,\'\') value', [series,vendor,[date]]);
    await applyDate(other, dateTwo.id);
    await as(owner);
    const participation = (await dashboard(toolsMarket)).entries.find(item => item.vendor_id === other);
    await decide(participation.id,'confirm');
    await as(invitee);
    await assert.rejects(applyDate(named, dateTwo.id), /opening_full/);
    await applyDate(named, dateOne.id);
    await as(owner);
    const namedApplication = (await dashboard(toolsMarket)).entries.find(item => item.vendor_id === named);
    await decide(namedApplication.id,'decline');

    const search = (query, phone) => value('select public.circuito_invite_vendor_search($1,$2,$3) value',[toolsMarket,query,phone]);
    assert.equal((await search('Hambúrguer de teste', null))[0].id, named);
    assert.deepEqual(Object.keys((await search('', '5511912340043'))[0]).sort(), ['city','id','name']);
    assert.deepEqual(await search('', '551191234004'), []);
    const makeInvite = (id, vendor, token, dates, recurring = false) => value(
      "select public.circuito_create_private_invite($1,$2,$3,$4,'food',5000,'occurrence','Banca perto da entrada',$5,$6) value",
      [toolsMarket,id,dates,recurring,vendor,token]);
    const invitations = (id = null) => value('select public.circuito_private_invites($1) value',[id]);
    const openLink = token => value('select public.circuito_private_invite($1) value',[token]);
    const respond = (id, action, vendor = null, token = null) => value(
      'select public.circuito_decide_private_invite($1,$2,$3,$4) value',[id,token,action,vendor]);
    const direct = await makeInvite(randomUUID(), named, null,[dateOne.id,dateTwo.id]);
    const declined = await makeInvite(randomUUID(), named, null,[dateOne.id]);
    const revoked = await makeInvite(randomUUID(), named, null,[dateOne.id]);
    await respond(revoked,'revoke');
    const linkToken = '1'.repeat(64);
    const linkId = await makeInvite(randomUUID(),null,linkToken,[dateOne.id]);
    assert.equal(await makeInvite(linkId,null,linkToken,[dateOne.id]),linkId);
    const expiredToken = '2'.repeat(64);
    const expiredId = await makeInvite(randomUUID(),null,expiredToken,[dateOne.id]);
    await db.exec('reset role');
    await db.query("update circuito.private_invitations set expires_at=now()-interval '1 min' where id=$1",[expiredId]);
    await as();
    assert.equal((await openLink(linkToken)).note,null);
    assert.equal((await openLink(expiredToken)).status,'expired');
    await as(otherBusiness);
    await assert.rejects(respond(direct,'accept',other), /private_invite_unavailable/);
    await respond(linkId,'decline',other,linkToken);
    assert.equal((await openLink(linkToken)).status,'declined');
    await as(invitee);
    assert.ok((await invitations()).some(i => i.id === direct && i.status === 'pending'));
    await respond(declined,'decline');
    await assert.rejects(respond(revoked,'accept'), /private_invite_unavailable/);
    const privateBooking = await respond(direct,'accept');
    assert.equal(await respond(direct,'accept'),privateBooking);
    await assert.rejects(respond(linkId,'accept',named,linkToken), /vendor_already_booked/);
    assert.equal((await dashboard(toolsMarket)).openings.some(ad => ad.id === privateBooking), false);

    await as(newcomer);
    const data = JSON.stringify({ name: 'Quiosque novo', category: 'food', city_id: 3550308, phone: '5511912340045',
      published: true, owner_name: 'Pessoa Responsável' });
    const register = (id, token, request) => value('select public.circuito_register_invited_vendor($1,$2,$3,$4) value',[data,id,token,request]);
    const outcome = vendor => value('select public.circuito_invite_registration_outcome($1) value',[vendor]);
    const registration = randomUUID();
    const newVendor = await register(linkId,linkToken,registration);
    assert.equal(await outcome(newVendor),'confirmed');
    assert.equal(await register(linkId,linkToken,registration),newVendor);
    assert.equal((await openLink(linkToken)).status,'accepted');
    const expiredVendor = await register(expiredId,expiredToken,randomUUID());
    assert.equal(await outcome(expiredVendor),'private_invite_unavailable');
    assert.equal((await vendorPage(expiredVendor)).published,true);
    await as(otherBusiness);
    assert.equal(await openLink(linkToken),null);
    await assert.rejects(respond(linkId,'accept',other,linkToken), /private_invite_unavailable/);
    await as(owner);
    const roster = await value('select public.circuito_date_roster($1) value',[dateOne.id]);
    assert.ok(roster.some(item => item.invite_only && item.status==='confirmed' && item.vendor.id===named));
    assert.ok(!roster.some(item => item.invite_only && item.status==='open'));
    assert.equal((await invitations(toolsMarket)).find(i => i.id===declined).status,'declined');
    assert.equal((await invitations(toolsMarket)).find(i => i.id===revoked).status,'revoked');
    assert.equal((await dashboard(toolsMarket)).openings.find(ad => ad.id===burgerAd).spots_remaining,5);

    const deferredToken = '4'.repeat(64);
    const deferredInvite = await makeInvite(randomUUID(),null,deferredToken,[dateTwo.id]);
    await as(newcomer);
    const deferred = await value('select public.circuito_register_invited_vendor($1,$2,$3,$4) value', [
      JSON.stringify({ ...JSON.parse(data), name:'Negócio aguardando publicação', published:false }),
      deferredInvite,deferredToken,randomUUID(),
    ]);
    assert.equal(await outcome(deferred),'pending');
    await db.exec('reset role');
    await db.query('update circuito.vendors set published=true where id=$1',[deferred]);
    await as(newcomer);
    assert.equal(await outcome(deferred),'confirmed');

    await as(owner);
    const recurringToken = '3'.repeat(64);
    const recurringInvite = await makeInvite(randomUUID(),null,recurringToken,[dateTwo.id],true);
    await as(newcomer);
    const recurringBooking = await respond(recurringInvite,'accept',newVendor,recurringToken);
    assert.equal(await respond(recurringInvite,'accept',newVendor,recurringToken),recurringBooking);
    await as(owner);
    // Replacing the accepted weekday adds dates that require explicit reconfirmation.
    await value("select public.circuito_save_schedule($1,$2,$3,null,'10:00','16:00')",[toolsMarket,[(days.weekday+1)%7],days.start]);
    await db.exec('reset role');
    assert.ok(await value("select count(*)::integer value from circuito.participations p join circuito.openings o on o.id=p.opening_id where o.series_opening_id=$1 and p.status='invited' and p.date_change='added'", [recurringBooking]));
  }

  // General links reuse private roster applications: no confirmation before organizer approval.
  {
    await as(owner);
    const generalMarket = await profile('market', { name: 'Feira de convites gerais', address: 'Praça dos convites' });
    await value("select public.circuito_save_schedule($1,$2,$3,null,'08:00','09:00')", [generalMarket,[days.weekday],days.start]);
    const selected = (await marketManagement(generalMarket)).dates.slice(0,2);
    const [userA,userB,userC] = [randomUUID(),randomUUID(),randomUUID()];
    await db.exec('reset role');
    await db.query('insert into auth.users values ($1,now()),($2,now()),($3,now())',[userA,userB,userC]);
    await as(userA);
    const vendorA=await profile('vendor',{name:'Expositor link geral A'});
    await as(userB);
    const vendorB=await profile('vendor',{name:'Expositor link geral B'});
    const make = (token,type='general',id=randomUUID(),recurring=false) => value(
      "select public.circuito_create_invite_link($1,$2,$3,$4,'any',2500,'occurrence','Trazer mesa',$5,$6) value",
      [generalMarket,id,recurring ? [selected[0].id] : selected.map(d=>d.id),recurring,token,type]);
    const respond = (id,vendor,token,action='accept') => value('select public.circuito_decide_private_invite($1,$2,$3,$4) value',[id,token,action,vendor]);
    const link = token => value('select public.circuito_private_invite($1) value',[token]);
    const entries = async () => (await dashboard(generalMarket)).entries;
    await as(owner);
    const token='a'.repeat(64), invite=await make(token);
    assert.equal(await make(token,'general',invite),invite);
    await assert.rejects(make(token,'unique',invite),/batch_request_changed/);
    await as();
    assert.equal((await link(token)).link_type,'general');
    assert.equal((await link(token)).request_status,null);
    await as(userA);
    await assert.rejects(respond(invite,vendorB,token),/profile_unavailable/);
    await assert.rejects(respond(invite,vendorA,'b'.repeat(64)),/private_invite_unavailable/);
    const bookingA=await respond(invite,vendorA,token);
    assert.equal(await respond(invite,vendorA,token),bookingA);
    assert.equal((await link(token)).request_status,'applied');
    assert.equal((await link(token)).status,'pending');
    assert.equal((await entries()).filter(p=>p.series_id===bookingA).length,2);
    assert.ok((await entries()).filter(p=>p.series_id===bookingA).every(p=>p.status==='applied'));
    const participationA=(await entries()).find(p=>p.series_id===bookingA).id;
    assert.ok((await entries()).find(p=>p.id===participationA).invite_only);
    await assert.rejects(decide(participationA,'confirm'),/participation_unavailable/);
    await as(userB);
    const bookingB=await respond(invite,vendorB,token);
    assert.notEqual(bookingA,bookingB);
    assert.equal((await link(token)).request_status,'applied');
    await assert.rejects(decide(participationA,'confirm'),/participation_unavailable/);
    await as(owner);
    assert.equal((await link(token)).pending_requests,2);
    assert.ok((await notifications()).some(n=>n.kind==='application_received' && n.listing_id===bookingA));
    assert.ok(!(await dashboard(generalMarket)).openings.some(o=>o.id===bookingA || o.id===bookingB));
    const roster=await value('select public.circuito_date_roster($1) value',[selected[0].id]);
    assert.ok(roster.some(p=>p.invite_only && p.status==='applied' && p.vendor.id===vendorA));
    await db.exec('reset role');
    await db.query("update circuito.private_invitations set expires_at=now()-interval '1 second' where id=$1",[invite]);
    await as(owner);
    await decide(participationA,'confirm');
    assert.ok((await entries()).filter(p=>p.series_id===bookingA).every(p=>p.status==='confirmed'));
    const participationB=(await entries()).find(p=>p.series_id===bookingB).id;
    await decide(participationB,'decline');
    assert.ok((await entries()).filter(p=>p.series_id===bookingB).every(p=>p.status==='declined'));
    assert.equal((await link(token)).pending_requests,0);
    await db.exec('reset role');
    await db.query("update circuito.private_invitations set expires_at=now()+interval '7 days' where id=$1",[invite]);
    await as(userA);
    assert.equal((await link(token)).request_status,'confirmed');
    assert.ok((await notifications()).some(n=>n.kind==='application_approved' && n.listing_id===bookingA));
    await as(userB);
    assert.equal((await link(token)).request_status,'declined');
    assert.equal(await respond(invite,vendorB,token),bookingB,'Retry cannot resubmit a declined request');
    await assert.rejects(value("select public.circuito_participation_send($1,$2,false,'')",[[bookingB],vendorB]),/opening_unavailable/);
    assert.ok((await value('select public.circuito_notifications(true,true,true,null) value')).some(n=>n.kind==='application_rejected' && n.listing_id===bookingB));
    // New registrations submit for approval, and the same general link remains reusable.
    await as(userC);
    const registered=await value('select public.circuito_register_invited_vendor($1,$2,$3,$4) value',[
      JSON.stringify({name:'Novo expositor geral',category:'food',city_id:3550308,phone:'5511912340051',published:true,owner_name:'Pessoa Responsável'}),
      invite,token,randomUUID()]);
    assert.equal(await value('select public.circuito_invite_registration_outcome($1) value',[registered]),'applied');
    const registrationEntry=(await entries()).find(p=>p.vendor_id===registered);
    assert.equal(registrationEntry.status,'applied');
    await as(owner);
    await respond(invite,null,null,'revoke');
    assert.ok((await entries()).filter(p=>p.vendor_id===registered).every(p=>p.status==='withdrawn'));
    assert.ok((await entries()).filter(p=>p.series_id===bookingA).every(p=>p.status==='confirmed'));
    await as(userC);
    assert.equal((await link(token)).status,'revoked');
    await assert.rejects(decide(registrationEntry.id,'confirm'),/participation_unavailable/);
    // Link expiry and cadence changes prevent new submissions and stale approvals.
    await as(owner);
    const expToken='b'.repeat(64), exp=await make(expToken);
    await db.exec('reset role');
    await db.query("update circuito.private_invitations set expires_at=now()-interval '1 second' where id=$1",[exp]);
    await as(userB);
    await assert.rejects(respond(exp,vendorB,expToken),/private_invite_unavailable/);
    await as(owner);
    const recToken='c'.repeat(64), rec=await make(recToken,'general',randomUUID(),true);
    await dateEdit(generalMarket,null,days.extra);
    await as(userB);
    const recBooking=await respond(rec,vendorB,recToken);
    const recurringEntries=(await entries()).filter(p=>p.series_id===recBooking);
    assert.ok(recurringEntries.every(p=>!p.scope_days.includes(days.extra)), 'Private invitation summaries exclude unrelated custom dates');
    await as(owner);
    const recEntry=(await entries()).find(p=>p.series_id===recBooking);
    const privateApprovals = await value('select public.circuito_organizer_approvals($1,$2) value', [generalMarket,selected[0].day]);
    const privateApproval = privateApprovals.items.find(p=>p.series_id===recBooking);
    assert.equal(privateApproval.invite_only, true, 'Roster approvals identify private bookings');
    assert.deepEqual(privateApproval.scope_days, recEntry.scope_days, 'Roster and notification approval screens show the same actual dates');
    const customApprovals = await value('select public.circuito_organizer_approvals($1,$2) value', [generalMarket,days.extra]);
    assert.ok(!customApprovals.items.some(p=>p.series_id===recBooking), 'Unrelated custom dates do not show private approval requests');
    await decide(recEntry.id,'confirm');
    assert.ok((await entries()).filter(p=>p.series_id===recBooking).every(p=>p.status==='confirmed'));
    const staleToken='d'.repeat(64), stale=await make(staleToken,'general',randomUUID(),true);
    await as(userC);
    const staleBooking=await respond(stale,registered,staleToken);
    await as(owner);
    const staleEntry=(await entries()).find(p=>p.series_id===staleBooking);
    await value("select public.circuito_save_schedule($1,$2,$3,null,'08:30','09:30')",[generalMarket,[days.weekday],days.start]);
    await assert.rejects(decide(staleEntry.id,'confirm'),/private_invite_unavailable/);
    await as(userB);
    await assert.rejects(value("select * from circuito.general_invite_requests"),/permission denied/);
    await assert.rejects(value("select circuito.decide_participation_base($1,'confirm','')",[staleEntry.id]),/permission denied/);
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
