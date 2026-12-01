import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const organizer = '00000000-0000-4000-8000-000000000001';
const vendor = '00000000-0000-4000-8000-000000000002';
const visitor = '00000000-0000-4000-8000-000000000003';

test('marketplace migrations enforce visibility, ownership, moderation and contact privacy', async () => {
  await using db = await PGlite.create();
  await db.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    create table auth.users (id uuid primary key, email_confirmed_at timestamptz);
    create function auth.uid() returns uuid stable language sql as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    insert into auth.users values ('${organizer}', now()), ('${vendor}', now()), ('${visitor}', null);
  `);
  for (const migration of ['20261001000000_marketplace', '20261001000001_locations', '20261001000002_profiles_and_listing_details', '20261001000003_addresses_categories_profile_photos']) {
    await db.exec(await readFile(new URL(`../supabase/migrations/${migration}.sql`, import.meta.url), 'utf8'));
  }
  const query = async (sql, args) => (await db.query(sql, args)).rows;
  const actAs = async (id, role = id ? 'authenticated' : 'anon') => {
    await db.exec(`reset role; set role ${role}`);
    await query("select set_config('request.jwt.claim.sub', $1, false)", [id ?? '']);
  };
  async function save({
    id = null, phone = '5511912345678', category = 'burger', kind = 'opening',
    cities = [3550308], description = 'Buscamos um fornecedor para nossa feira de sábado.',
    accept = true,
  } = {}) {
    const [row] = await query(`select public.save_listing($1::uuid, $2::text, $3::text,
      'Anúncio para a feira', 'Feira do Largo', $4::text, '',
      current_date + 14, current_date + 15, $5::integer[], $6::text, $7::boolean) ad`,
    [id, kind, category, description, cities, phone, accept]);
    return row.ad;
  }
  await actAs(organizer);
  const ad = await save();
  assert.equal(ad.status, 'published');
  assert.equal(ad.phone, '5511912345678');
  const profileSql = "select public.save_profile($1, 'opening', 'Feira do Largo', '5511912345678', 'feira.largo', 'burger', 'Largo', array[3550308], -23.55, -46.63) profile";
  const [savedProfile] = await query(profileSql, [null]);
  const profile = savedProfile.profile;
  assert.equal(profile.instagram, 'feira.largo');
  assert.equal(profile.cities[0].id, 3550308);
  assert.deepEqual(profile.point, { lat: -23.55, lng: -46.63 });
  assert.equal((await query('select public.my_profiles() p'))[0].p.phone, ad.phone);
  const photo = Buffer.from('ffd8ffe000ffd9', 'hex').toString('base64');
  const publicAddress = 'Rua do Largo, 123 - 70000-000';
  const profileForm = (id, category = 'food', subcategory = 'hotdog', address = publicAddress) => query(
    `select public.save_profile_form($1, 'offer', 'Lanches do Largo', '5561912345678', 'lanches.largo',
      $2, $3, array[5300108], 5300108, $4, null, null, array[$5]::text[]) profile`,
    [id, category, subcategory, address, photo]);
  const [{ profile: withProfilePhoto }] = await profileForm(null);
  assert.equal(withProfilePhoto.subcategory, 'hotdog');
  assert.equal(withProfilePhoto.location.address, publicAddress);
  assert.equal(withProfilePhoto.photoCount, 1);
  assert.deepEqual((await query('select public.profile_photos($1) photo', [withProfilePhoto.id])).map(row => row.photo), [photo]);
  await assert.rejects(profileForm(withProfilePhoto.id, 'retail'), /invalid_subcategory/);
  await assert.rejects(profileForm(withProfilePhoto.id, 'food', 'hotdog', 'Fale no (61) 91234-5678'), /invalid_address/);
  const saveForm = (subcategory, city = 5300108, address = publicAddress) => query(
    `select public.save_listing_form(null, 'opening', 'food', $1, 'Vaga na feira', 'Feira de Brasília',
      'Procuramos um fornecedor para a feira.', current_date + 14, current_date + 15,
      array[5300108], '5561912345678', true, null, $2, $3, null, null, array[]::text[]) ad`,
    [subcategory, city, address]);
  const [{ ad: withAddress }] = await saveForm('hotdog');
  assert.deepEqual(withAddress.location, { cityId: 5300108, address: publicAddress, point: null });
  await assert.rejects(saveForm('music'), /invalid_subcategory/);
  await assert.rejects(saveForm('hotdog', 3550308), /invalid_cities/);
  const saveDetails = (photos, id = null) => query(
    `select public.save_listing_details($1, 'offer', 'food', 'Doces da feira', 'Casa de doces',
      'Oferecemos doces artesanais para feiras.', '', null, null, array[3550308], '5511912345678',
      true, 'casa.doces', -23.55, -46.63, $2::text[]) detail`, [id, photos]);
  await assert.rejects(saveDetails(['abcd']), /invalid_photos/);
  const [withPhoto] = await saveDetails([photo]);
  assert.equal(withPhoto.detail.status, 'review');
  assert.equal(withPhoto.detail.instagram, 'casa.doces');
  assert.equal(withPhoto.detail.photoCount, 1);
  assert.equal((await query('select public.listing_photos($1) photo', [withPhoto.detail.id]))[0].photo, photo);
  assert.equal((await saveDetails([photo], withPhoto.detail.id))[0].detail.status, 'review');
  const flagged = await save({ description: 'Venha conhecer nosso cassino neste sábado.' });
  assert.equal(flagged.status, 'review');
  await assert.rejects(save({ description: 'Para participar, telefone para (11) 91234-5678.' }), /public_contact/);
  await assert.rejects(save({ cities: [3550308, 3550308] }), /invalid_cities/);
  await assert.rejects(save({ accept: false }), /rules_required/);
  await actAs(null);
  assert.equal((await query('select public.listing_photos($1) photo', [withPhoto.detail.id])).length, 0);
  await assert.rejects(query('select public.my_profiles()'), /permission denied/);
  const hotdogs = await query("select public.browse_listing_categories('opening', 'food', 'hotdog', 'DF', 5300108) ad");
  assert.deepEqual(hotdogs.map(row => row.ad.id), [withAddress.id]);
  const food = await query("select public.browse_listing_categories('opening', 'food') ad");
  assert.deepEqual(new Set(food.map(row => row.ad.id)), new Set([ad.id, withAddress.id]));
  await assert.rejects(query('select public.profile_photos($1)', [withProfilePhoto.id]), /permission denied/);
  const feed = await query("select public.browse_listings('opening', 'burger', 'SP', 3550308) ad");
  assert.deepEqual(feed.map(row => row.ad.id), [ad.id]);
  assert.equal('phone' in feed[0].ad, false);
  assert.equal((await query('select public.listing_detail($1) ad', [flagged.id]))[0].ad, null);
  assert.equal((await query("select count(distinct state)::int count from public.municipalities"))[0].count, 27);
  await assert.rejects(query('select public.contact_listing($1)', [ad.id]), /permission denied/);
  await assert.rejects(query('select phone from marketplace.contacts'), /permission denied/);
  await actAs(visitor);
  await assert.rejects(query('select public.contact_listing($1)', [ad.id]), /account_unavailable/);
  await actAs(vendor);
  assert.equal((await query('select public.my_profiles()')).length, 0);
  await assert.rejects(query(profileSql, [profile.id]), /profile_unavailable/);
  await assert.rejects(profileForm(withProfilePhoto.id), /profile_unavailable/);
  assert.equal((await query('select public.profile_photos($1)', [withProfilePhoto.id])).length, 0);
  await assert.rejects(saveDetails([photo], withPhoto.detail.id), /listing_unavailable/);
  await query('select public.delete_profile($1)', [profile.id]);
  await assert.rejects(save({ id: ad.id }), /listing_unavailable/);
  const offer = await save({ kind: 'offer', category: 'music', cities: [3509502, 3304557] });
  assert.equal(offer.startDate, null);
  assert.equal(offer.cities.length, 2);
  for (let count = 0; count < 30; count++) {
    assert.equal((await query('select public.contact_listing($1) phone', [ad.id]))[0].phone, ad.phone);
  }
  await assert.rejects(query('select public.contact_listing($1)', [ad.id]), /contact_limit/);
  await query("select public.report_listing($1, 'account', 'spam')", [ad.id]);
  await query('select public.block_advertiser($1)', [ad.id]);
  assert.equal((await query('select public.listing_detail($1) ad', [ad.id]))[0].ad, null);
  await assert.rejects(query('select public.contact_listing($1)', [ad.id]), /listing_unavailable/);
  await actAs(organizer);
  assert.equal((await query('select public.my_profiles()')).length, 2);
  assert.equal((await query("select public.browse_listings('offer') ad")).length, 0);
  await query('select public.close_listing($1)', [ad.id]);
  assert.equal((await query('select public.listing_detail($1) ad', [ad.id]))[0].ad.status, 'closed');
  await assert.rejects(save({ id: ad.id }), /listing_unavailable/);
  const expiring = await save();
  await db.exec('reset role');
  assert.equal((await query('select count(*)::int count from marketplace.reports'))[0].count, 1);
  await query("update marketplace.listings set closes_at = now() - interval '1 second' where id = $1", [expiring.id]);
  await actAs(null);
  assert.equal((await query('select public.listing_detail($1) ad', [expiring.id]))[0].ad, null);
  await db.exec('reset role');
  await query("update marketplace.listings set status = 'published', review_reason = null where id = $1", [withPhoto.detail.id]);
  await actAs(null);
  assert.equal((await query('select public.listing_photos($1) photo', [withPhoto.detail.id]))[0].photo, photo);
  await db.exec('reset role');
  await query('delete from auth.users where id = $1', [organizer]);
  assert.equal((await query('select count(*)::int count from marketplace.contacts'))[0].count, 1);
  assert.equal((await query('select count(*)::int count from marketplace.listing_photos'))[0].count, 0);
  assert.equal((await query('select count(*)::int count from marketplace.profiles'))[0].count, 0);
  assert.equal((await query('select count(*)::int count from marketplace.profile_photos'))[0].count, 0);
  // Apply the service migration over data created by earlier app versions.
  await db.exec(await readFile(new URL('../supabase/migrations/20261001000004_service_businesses.sql', import.meta.url), 'utf8'));
  await actAs(null);
  const existingOffer = (await query('select public.listing_detail($1) ad', [offer.id]))[0].ad;
  assert.equal(existingOffer.id, offer.id);
  assert.equal('businessId' in existingOffer, false);

  const serviceAd = (businessId, kind = 'opening', id = null) => query(
    `select public.save_service_ad($1, $2, $3, 'home', 'electrical', 'Instalação de luminárias',
      'Precisamos instalar luminárias e revisar interruptores.', null, null, array[3550308], '5511912345678',
      true, null, null, '', null, null, array[]::text[]) ad`,
    [id, businessId, kind]);
  await actAs(vendor);
  await assert.rejects(serviceAd(null), /business_required/);
  await assert.rejects(save({ kind: 'offer' }), /business_required/);
  const [{ profile: business }] = await query(
    "select public.save_profile_form(null, 'offer', 'Elétrica Horizonte', '5511912345678', null, 'home', 'electrical', array[3550308], null, '', null, null, array[]::text[]) profile");
  const [{ ad: request }] = await serviceAd(business.id);
  const [{ ad: service }] = await serviceAd(business.id, 'offer');
  assert.equal(request.name, 'Elétrica Horizonte');
  assert.equal(request.businessId, business.id);
  assert.equal(request.startDate, null);
  assert.equal(service.businessId, business.id);
  assert.equal((await query("select public.browse_listing_categories('opening', 'home', 'electrical') ad"))[0].ad.id, request.id);

  await db.exec('reset role');
  await query('update auth.users set email_confirmed_at = now() where id = $1', [visitor]);
  await actAs(visitor);
  await assert.rejects(serviceAd(business.id), /business_required/);
  await actAs(vendor);
  await query('select public.delete_profile($1)', [business.id]);
  await assert.rejects(serviceAd(business.id), /business_required/);
  const mine = await query('select public.my_listings() ad');
  assert.equal(mine.find(row => row.ad.id === service.id).ad.businessId, null);

  await db.exec('reset role');
  await db.exec(await readFile(new URL('../supabase/migrations/20261001000005_profile_media_and_listing_defaults.sql', import.meta.url), 'utf8'));
  await actAs(vendor);
  const register = (instagram, photos, id = null) => query(
    `select public.save_profile_form($1, 'offer', 'Elétrica Horizonte', '5511912345678', $2, 'home',
      'electrical', array[3550308], null, '', null, null, $3::text[]) profile`,
    [id, instagram, photos]);
  await assert.rejects(register(null, []), /profile_media_required/);
  await assert.rejects(query(profileSql, [null]), /permission denied/);
  await assert.rejects(save({ kind: 'offer' }), /permission denied/);
  const [{ profile: instagramOnly }] = await register('eletrica.horizonte', []);
  assert.equal(instagramOnly.photoCount, 0);
  assert.equal(instagramOnly.instagram, 'eletrica.horizonte');
  const [{ profile: photoOnly }] = await register(null, [photo]);
  assert.equal(photoOnly.photoCount, 1);
  assert.equal(photoOnly.instagram, null);
  await assert.rejects(register(null, [], photoOnly.id), /profile_media_required/);
  await register('eletrica.horizonte', [photo], photoOnly.id);
  const [{ ad: locked }] = await query(
    `select public.save_service_ad(null, $1, 'offer', 'food', 'hotdog', 'Instalação de luminárias',
      'Instalamos luminárias e fazemos pequenos reparos.', null, null, array[5300108], '5561912345678',
      true, 'outra.conta', 5300108, 'Rua do Largo, 123', null, null, array[]::text[]) ad`,
    [photoOnly.id]);
  assert.equal(locked.category, 'home');
  assert.equal(locked.subcategory, 'electrical');
  assert.equal(locked.instagram, 'eletrica.horizonte');
  assert.equal(locked.phone, '5511912345678');
  assert.equal(locked.photoCount, 1);
  assert.equal(locked.location.address, 'Rua do Largo, 123');
  assert.equal(locked.location.cityId, 5300108);
  assert.equal(locked.status, 'review');

  await db.exec('reset role');
  await db.exec(await readFile(new URL('../supabase/migrations/20261001000006_profile_avatars_and_prices.sql', import.meta.url), 'utf8'));
  await actAs(vendor);
  const withAvatar = (await query(
    `select public.save_business_profile($1, 'offer', 'Elétrica Horizonte', '5511912345678', 'eletrica.horizonte',
      'home', 'electrical', array[3550308], null, '', null, null, array[$2]::text[], $2, 'photo') profile`,
    [photoOnly.id, photo]))[0].profile;
  assert.equal(withAvatar.avatar, photo);
  assert.equal(withAvatar.avatarSource, 'photo');
  const priced = (kind, cents) => query(
    `select public.save_priced_service_ad(null, $1, $2, 'home', 'electrical', 'Instalação de luminárias',
      'Instalamos luminárias e fazemos pequenos reparos.', null, null, array[5300108], '5561912345678',
      true, null, null, '', null, null, array[]::text[], $3) ad`,
    [withAvatar.id, kind, cents]);
  await assert.rejects(priced('offer', -10), /invalid_price/);
  const [{ ad: pricedOffer }] = await priced('offer', 12550);
  assert.equal(pricedOffer.priceCents, 12550);
  assert.equal(pricedOffer.avatar, photo);
  assert.equal(pricedOffer.status, 'review');
  const [{ ad: pricedRequest }] = await priced('opening', 0);
  assert.equal(pricedRequest.status, 'review');
  assert.equal(pricedRequest.priceCents, 0);
  assert.equal(pricedRequest.photoCount, 0);
  assert.equal(pricedRequest.avatar, photo);
  for (let attempt = 0; attempt < 5; attempt++) await query('select public.claim_instagram_import()');
  await assert.rejects(query('select public.claim_instagram_import()'), /instagram_import_limit/);
  await actAs(null);
  assert.equal((await query('select public.listing_detail($1) ad', [pricedOffer.id]))[0].ad, null);
  await db.exec('reset role');
  await query("update marketplace.listings set status = 'published', review_reason = null where id = $1", [pricedOffer.id]);
  await actAs(null);
  const published = (await query('select public.listing_detail($1) ad', [pricedOffer.id]))[0].ad;
  assert.equal(published.avatar, photo);
  assert.equal(published.priceCents, 12550);
  assert.equal('phone' in published, false);

  await db.exec('reset role');
  await db.exec(await readFile(new URL('../supabase/migrations/20261001000007_uploaded_profile_avatar.sql', import.meta.url), 'utf8'));
  await actAs(vendor);
  const uploadAvatar = (picture, source) => query(
    `select public.save_business_profile(null, 'offer', 'Perfil com foto', '5511912345678', null,
      'home', 'electrical', array[3550308], null, '', null, null, array[]::text[], $1, $2) profile`,
    [picture, source]);
  await assert.rejects(uploadAvatar(null, null), /profile_media_required/);
  const [{ profile: uploaded }] = await uploadAvatar(photo, 'upload');
  assert.equal(uploaded.avatar, photo);
  assert.equal(uploaded.avatarSource, 'upload');
  assert.equal(uploaded.photoCount, 0);
  assert.equal(uploaded.instagram, null);

  await db.exec('reset role');
  await db.exec(await readFile(new URL('../supabase/migrations/20261001000008_business_services.sql', import.meta.url), 'utf8'));
  await actAs(vendor);
  const saveServices = (id, names) => query(
    `select public.save_business_profile_services($1, 'offer', 'Perfil com foto', '5511912345678', null,
      'home', 'electrical', array[3550308], null, '', null, null, array[]::text[], $2, 'upload', $3::text[]) profile`,
    [id, photo, names]);
  assert.deepEqual((await query('select public.my_profiles() p')).find(row => row.p.id === uploaded.id).p.services, []);
  await assert.rejects(saveServices(uploaded.id, ['Pintura', 'pintura']), /duplicate_services/);
  await assert.rejects(saveServices(uploaded.id, ['a'.repeat(81)]), /invalid_services/);
  const [{ profile: savedServices }] = await saveServices(uploaded.id, ['  Pintura ', 'Instalação de luminárias']);
  assert.deepEqual(savedServices.services, ['Pintura', 'Instalação de luminárias']);
  assert.equal(savedServices.avatar, photo);
  const [{ profile: clearedServices }] = await saveServices(uploaded.id, []);
  assert.deepEqual(clearedServices.services, []);

  await db.exec('reset role');
  for (const migration of ['20261001000009_nearby_municipality_centers', '20261001000010_nearby_feed_and_contact_privacy']) {
    await db.exec(await readFile(new URL('../supabase/migrations/' + migration + '.sql', import.meta.url), 'utf8'));
  }
  await actAs(vendor);
  const borderAd = async (city, address, lat, lng) => (await query(
    `select public.save_priced_service_ad(null, $1, 'offer', 'home', 'electrical', 'Serviço da Elétrica Horizonte',
      'Procure a Elétrica Horizonte para instalar suas luminárias.', null, null, array[$2::integer], '5511912345678',
      true, 'eletrica.horizonte', $2, $3, $4, $5, array[$6]::text[], 25000) ad`,
    [withAvatar.id, city, address, lat, lng, photo]))[0].ad;
  const sc = await borderAd(4213609, 'Rua do Centro, 145', -26.23, -51.0816);
  const sp = await borderAd(3550308, 'Avenida Paulista, 123', -23.56, -46.65);
  await actAs(null);
  await db.exec('reset role');
  await query("update marketplace.listings set status = 'published', review_reason = null where id = any($1::uuid[])", [[sc.id, sp.id]]);
  await actAs(null);
  const nearby = (ids, states, radius) => query(
    "select public.browse_nearby_listings('offer', 'home', 'electrical', $1, $2, $3) ad", [ids, states, radius]);
  const union = await nearby([4128203, 3550308], [], 25);
  assert(union.some(row => row.ad.id === sc.id) && union.some(row => row.ad.id === sp.id));
  assert.equal((await nearby([4128203], [], 0)).some(row => row.ad.id === sc.id), false);
  assert.equal((await nearby([], ['SC'], 0)).some(row => row.ad.id === sc.id), true);
  assert.equal((await nearby([4128203], [], 25)).some(row => row.ad.id === sp.id), false);
  for (const guest of [union.find(row => row.ad.id === sc.id).ad,
    (await query('select public.listing_detail($1) ad', [sc.id]))[0].ad,
    (await query("select public.browse_listing_categories('offer','home','electrical','SC') ad")).find(row => row.ad.id === sc.id).ad]) {
    assert.equal(guest.restricted, true);
    assert.equal(guest.name, '');
    assert.equal(guest.title, '');
    assert.equal(guest.description, '');
    assert.equal(guest.venue, '');
    assert.equal(guest.location, null);
    assert.equal(guest.instagram, null);
    assert.equal(guest.avatar, null);
    assert.equal(guest.photoCount, 0);
    assert.equal('phone' in guest, false);
    assert.equal(guest.priceCents, 25000);
  }
  await assert.rejects(query('select public.listing_photos($1)', [sc.id]), /permission denied/);
  await assert.rejects(query('select public.contact_listing($1)', [sc.id]), /permission denied/);
  await actAs(visitor);
  const signedIn = (await query('select public.listing_detail($1) ad', [sc.id]))[0].ad;
  assert.equal(signedIn.restricted, false);
  assert.equal(signedIn.name, 'Elétrica Horizonte');
  assert.equal(signedIn.instagram, 'eletrica.horizonte');
  assert.equal(signedIn.location.address, 'Rua do Centro, 145');
  assert.equal(signedIn.avatar, photo);
  assert.equal((await query('select public.listing_photos($1) photo', [sc.id]))[0].photo, photo);
  assert.equal((await query('select public.contact_listing($1) phone', [sc.id]))[0].phone, '5511912345678');

  await db.exec('reset role');
  await db.exec(await readFile(new URL('../supabase/migrations/20261001000011_business_contact_email.sql', import.meta.url), 'utf8'));
  await actAs(vendor);
  const saveEmail = (id, email) => query(
    `select public.save_business_profile_contact($1, 'offer', 'Elétrica Horizonte', '5511912345678',
      'eletrica.horizonte', 'home', 'electrical', array[3550308], null, '', null, null,
      array[$2]::text[], $2, 'photo', array[]::text[], $3) profile`, [id, photo, email]);
  await assert.rejects(saveEmail(withAvatar.id, 'agenda'), /invalid_contact_email/);
  assert.equal((await saveEmail(withAvatar.id, '   '))[0].profile.contactEmail, null);
  const savedEmail = (await saveEmail(withAvatar.id, ' Agenda+Servicos@Example.com '))[0].profile;
  assert.equal(savedEmail.contactEmail, 'agenda+servicos@example.com');
  const withContact = await borderAd(4213609, 'Rua do Centro, 145', -26.23, -51.0816);
  assert.equal(withContact.contactEmail, 'agenda+servicos@example.com');
  assert.equal((await query('select public.listing_detail($1) ad', [sc.id]))[0].ad.contactEmail, null);
  await actAs(null);
  await db.exec('reset role');
  await query("update marketplace.listings set status = 'published', review_reason = null where id = $1", [withContact.id]);
  await actAs(null);
  assert.equal((await query('select public.listing_detail($1) ad', [withContact.id]))[0].ad.contactEmail, null);
  await actAs(visitor);
  assert.equal((await query('select public.listing_detail($1) ad', [withContact.id]))[0].ad.contactEmail, 'agenda+servicos@example.com');

  await db.exec('reset role');
  await db.exec(await readFile(new URL('../supabase/migrations/20261001000012_ad_activity_windows.sql', import.meta.url), 'utf8'));
  const [day] = await query("select (now() at time zone 'America/Sao_Paulo')::date::text as today");
  const shift = (date, amount) => {
    const utc = new Date(date + 'T00:00:00Z');
    utc.setUTCDate(utc.getUTCDate() + amount);
    return utc.toISOString().slice(0, 10);
  };
  await actAs(vendor);
  const schedule = (kind, start, end, id = null) => query(
    `select public.save_priced_service_ad($1, $2, $3, 'home', 'electrical', 'Manutenção elétrica',
      'Fazemos manutenção elétrica em lojas e escritórios.', $4::date, $5::date, array[3550308], '5511912345678',
      true, null, null, '', null, null, array[]::text[], null) ad`,
    [id, instagramOnly.id, kind, start, end]);
  for (const kind of ['opening', 'offer']) await assert.rejects(schedule(kind, null, null), /start_date_required/);
  await assert.rejects(schedule('offer', day.today, shift(day.today, 7)), /listing_duration/);
  await assert.rejects(schedule('opening', day.today, shift(day.today, -1)), /listing_duration/);
  const [{ ad: active }] = await schedule('offer', day.today, null);
  const [{ ad: upcoming }] = await schedule('offer', shift(day.today, 1), null);
  const [{ ad: oneDay }] = await schedule('opening', day.today, day.today);
  assert.equal(active.status, 'published');
  assert.equal(active.endDate, shift(day.today, 6));
  assert.equal(upcoming.status, 'scheduled');
  assert.equal(oneDay.endDate, day.today);
  await assert.rejects(schedule('offer', shift(day.today, 1), null, active.id), /listing_start_locked/);
  const [{ ad: rescheduled }] = await schedule('offer', shift(day.today, 2), null, upcoming.id);
  assert.equal(rescheduled.startDate, shift(day.today, 2));
  await actAs(null);
  const feedAfterSchedule = await query("select public.browse_nearby_listings('offer') ad");
  assert(feedAfterSchedule.some(row => row.ad.id === active.id));
  assert(!feedAfterSchedule.some(row => row.ad.id === upcoming.id));
  assert.equal((await query('select public.listing_detail($1) ad', [upcoming.id]))[0].ad, null);
  await db.exec('reset role');
  await query(`update marketplace.listings set start_date = $2::date, end_date = $3::date,
    opens_at = $2::date::timestamp at time zone schedule_zone,
    closes_at = ($3::date + 1)::timestamp at time zone schedule_zone where id = $1`,
    [active.id, shift(day.today, -7), shift(day.today, -1)]);
  await actAs(null);
  assert(!(await query("select public.browse_nearby_listings('offer') ad")).some(row => row.ad.id === active.id));
  assert.equal((await query('select public.listing_detail($1) ad', [active.id]))[0].ad, null);
  await actAs(vendor);
  assert.equal((await query('select public.listing_detail($1) ad', [active.id]))[0].ad.status, 'expired');
  await assert.rejects(schedule('offer', day.today, null, active.id), /listing_unavailable/);
  const old = (await query('select public.listing_detail($1) ad', [sc.id]))[0].ad;
  assert.equal(old.endDate, shift(old.startDate, 6));

  await db.exec('reset role');
  for (const migration of ['20261001000013_rate_types_and_service_intent', '20261001000014_business_profiles_and_requests']) {
    await db.exec(await readFile(new URL('../supabase/migrations/' + migration + '.sql', import.meta.url), 'utf8'));
  }
  await actAs(vendor);
  const saveFull = (intent, requests) => query(
    `select public.save_business_profile_full($1, 'offer', 'Elétrica Horizonte', '5511912345678',
      'eletrica.horizonte', 'home', 'electrical', array[3550308], 3550308, 'Rua Comercial, 1', null, null,
      array[$2]::text[], null, null, array['Troca de tomadas', 'Instalação elétrica'], null, $3, $4, 'Atendemos em São Paulo.') profile`,
    [instagramOnly.id, photo, intent, requests]);
  await assert.rejects(saveFull('unknown', []), /invalid_service_intent/);
  await assert.rejects(saveFull('seek', ['Design', ' design ']), /duplicate_services/);
  const [{ profile: full }] = await saveFull('seek', [' Fotografia de produtos ', 'Design gráfico']);
  assert.equal(full.serviceIntent, 'seek');
  assert.deepEqual(full.requestedServices, ['Fotografia de produtos', 'Design gráfico']);
  assert.deepEqual(full.services, ['Troca de tomadas', 'Instalação elétrica']);
  const saveRate = (price, rate, id = oneDay.id) => query(
    `select public.save_service_ad_rate($1, $2, 'opening', 'home', 'electrical', 'Manutenção elétrica',
      'Buscamos manutenção elétrica para o escritório.', $3::date, $3::date, array[3550308], '5511912345678',
      true, null, null, '', null, null, array[]::text[], $4, $5) ad`,
    [id, instagramOnly.id, day.today, price, rate]);
  await assert.rejects(saveRate(100, 'weekly'), /invalid_price_rate/);
  await assert.rejects(saveRate(null, 'daily'), /invalid_price_rate/);
  assert.equal((await saveRate(12000, 'daily'))[0].ad.priceRate, 'daily');
  assert.equal((await saveRate(4000, 'hourly'))[0].ad.priceRate, 'hourly');
  assert.equal((await schedule('opening', day.today, day.today, oneDay.id))[0].ad.priceRate, null);
  assert.equal((await saveRate(0, null))[0].ad.priceCents, 0);
  assert.equal((await saveRate(4000, 'hourly'))[0].ad.priceRate, 'hourly');
  await actAs(null);
  const [{ ad: restrictedRate }] = await query('select public.listing_detail($1) ad', [oneDay.id]);
  assert.equal(restrictedRate.priceRate, 'hourly');
  assert.equal(restrictedRate.businessId, null);
  assert.equal(restrictedRate.name, '');
  await assert.rejects(query('select public.business_profile($1)', [full.id]), /permission denied/);
  await actAs(visitor);
  assert.equal((await query('select public.listing_detail($1) ad', [oneDay.id]))[0].ad.businessId, full.id);
  const [{ profile: visitedBusiness }] = await query('select public.business_profile($1) profile', [full.id]);
  assert.equal(visitedBusiness.name, full.name);
  assert.equal(visitedBusiness.biography, 'Atendemos em São Paulo.');
  assert.equal(visitedBusiness.phone, undefined);
  assert.equal(visitedBusiness.location, undefined);
  assert.deepEqual(visitedBusiness.requestedServices, full.requestedServices);
  assert.deepEqual(visitedBusiness.services, full.services);
  assert(visitedBusiness.listings.some(ad => ad.id === oneDay.id && ad.priceRate === 'hourly'));
  assert(!visitedBusiness.listings.some(ad => [active.id, upcoming.id].includes(ad.id)));
  assert.deepEqual(await query('select public.business_profile_photos($1) photo', [full.id]), [{ photo }]);
  await query('select public.block_advertiser($1)', [oneDay.id]);
  assert.equal((await query('select public.business_profile($1) profile', [full.id]))[0].profile, null);
  assert.deepEqual(await query('select public.business_profile_photos($1) photo', [full.id]), []);

  await db.exec('reset role');
  await db.exec(await readFile(new URL('../supabase/migrations/20261001000015_service_cards.sql', import.meta.url), 'utf8'));
  await actAs(vendor);
  const saveCards = cards => query(
    `select public.save_business_profile_cards($1, 'offer', 'Elétrica Horizonte', '5511912345678',
      'eletrica.horizonte', 'home', 'electrical', array[3550308,5300108], null, '', null, null,
      array[]::text[], null, null, array[]::text[], null, 'both', array[]::text[], null, $2::jsonb) profile`,
    [full.id, JSON.stringify(cards)]);
  const entries = [
    { kind: 'offer', name: 'Instalação elétrica', description: 'Instalações comerciais', category: 'home', city: { id: 3550308 } },
    { kind: 'opening', name: 'Fotografia', description: 'Fotos de catálogo', category: 'professional', city: { id: 5300108 } },
  ];
  const [{ profile: cardProfile }] = await saveCards(entries);
  assert.equal(cardProfile.category, null);
  assert.deepEqual(cardProfile.serviceCards.map(card => [card.kind, card.city.state]), [['offer', 'SP'], ['opening', 'DF']]);
  await assert.rejects(saveCards([{ ...entries[0], kind: 'both' }]), /invalid_service_cards/);
  await assert.rejects(saveCards([{ ...entries[0], city: { id: 3304557 } }]), /invalid_service_cards/);
  assert.deepEqual((await query('select public.my_profiles() profile')).find(row => row.profile.id === full.id).profile.serviceCards,
    cardProfile.serviceCards);

  await db.exec('reset role');
  await query("update marketplace.listings set status = 'review', review_reason = 'Fotos: teste' where id = any($1::uuid[])", [[oneDay.id, upcoming.id]]);
  await db.exec(await readFile(new URL('../supabase/migrations/20261001000016_publish_without_approval.sql', import.meta.url), 'utf8'));
  await actAs(vendor);
  const publishWithoutReview = (description, start) => query(
    `select public.save_service_ad_rate(null, $1, 'opening', 'home', 'electrical', 'Manutenção elétrica',
      $2, $3::date, $3::date, array[3550308], '5511912345678',
      true, null, null, '', null, null, array[$4]::text[], 12000, 'daily') ad`,
    [withAvatar.id, description, start, photo]);
  const [{ ad: withAllPhotos }] = await publishWithoutReview('Precisamos revisar a instalação elétrica do escritório.', day.today);
  assert.equal(withAllPhotos.status, 'published');
  assert.equal(withAllPhotos.photoCount, 1);
  assert.ok(withAllPhotos.avatar);
  const [{ ad: futureWithPhotos }] = await publishWithoutReview('Precisamos revisar a instalação elétrica do escritório.', shift(day.today, 1));
  assert.equal(futureWithPhotos.status, 'scheduled');
  await assert.rejects(publishWithoutReview('Mais informações em https://example.com sobre o serviço.', day.today), /public_contact/);
  await actAs(null);
  const visibleAds = await query("select public.browse_nearby_listings('opening') ad");
  assert(visibleAds.some(row => row.ad.id === withAllPhotos.id));
  assert(visibleAds.some(row => row.ad.id === oneDay.id));
  assert.equal((await query('select public.listing_detail($1) ad', [upcoming.id]))[0].ad, null);
  assert.equal((await query('select public.listing_detail($1) ad', [futureWithPhotos.id]))[0].ad, null);

  await db.exec('reset role');
  await db.exec(await readFile(new URL('../supabase/migrations/20261001000017_add_business_service.sql', import.meta.url), 'utf8'));
  const addService = card => query('select public.add_business_service($1, $2::jsonb) profile',
    [full.id, JSON.stringify(card)]);
  const newService = { ...entries[0], name: 'Reparos residenciais', city: { id: 3304557 } };
  await actAs(visitor);
  await assert.rejects(addService(newService), /profile_unavailable/);
  await actAs(vendor);
  const [{ profile: updatedCards }] = await addService(newService);
  assert.deepEqual(updatedCards.serviceCards.slice(0, 2), cardProfile.serviceCards);
  assert.equal(updatedCards.serviceCards[2].city.name, 'Rio de Janeiro');
  assert.equal(updatedCards.serviceIntent, 'both');
  assert.equal(updatedCards.phone, full.phone);
  assert.equal(updatedCards.instagram, full.instagram);
  await assert.rejects(addService({ ...newService, kind: 'both' }), /invalid_service_cards/);

  await db.exec('reset role');
  await db.exec(await readFile(new URL('../supabase/migrations/20261001000018_remove_business_service.sql', import.meta.url), 'utf8'));
  const removeSavedService = (index, card) => query('select public.remove_business_service($1, $2, $3::jsonb) profile',
    [full.id, index, JSON.stringify(card)]);
  await actAs(visitor);
  await assert.rejects(removeSavedService(2, updatedCards.serviceCards[2]), /profile_unavailable/);
  await actAs(vendor);
  await assert.rejects(removeSavedService(2, updatedCards.serviceCards[0]), /service_unavailable/);
  const [{ profile: removedCard }] = await removeSavedService(2, updatedCards.serviceCards[2]);
  assert.deepEqual(removedCard.serviceCards, cardProfile.serviceCards);
  assert.equal(removedCard.serviceIntent, 'both');
  await assert.rejects(removeSavedService(2, updatedCards.serviceCards[2]), /service_unavailable/);

  await db.exec('reset role');
  await db.exec(await readFile(new URL('../supabase/migrations/20261001000019_edit_business_service.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../supabase/migrations/20261001000020_active_listing_counts.sql', import.meta.url), 'utf8'));
  await query(`with copies as (
    insert into marketplace.listings (owner_id, kind, category, title, name, description,
      start_date, end_date, opens_at, closes_at, schedule_zone, status)
    select owner_id, kind, category, title, name, description, start_date,
      end_date, opens_at, closes_at, schedule_zone, status
    from marketplace.listings cross join generate_series(1, 21) where id = $1
    returning id
  )
  insert into marketplace.listing_cities (listing_id, city_id) select id, 3550308 from copies`, [withAllPhotos.id]);
  const countsFor = () => query("select public.active_listing_counts('home', null, array[3550308]) counts");
  await actAs(null);
  const [{ counts: guestCounts }] = await countsFor();
  assert(guestCounts.opening > 20);
  assert.equal((await query("select public.browse_nearby_listings('opening','home',null,array[3550308]) ad")).length, 20);
  const [{ counts: emptyCounts }] = await query("select public.active_listing_counts('home', null, array[9999999]) counts");
  assert.deepEqual(emptyCounts, { opening: 0, offer: 0 });
  await actAs(visitor);
  const [{ counts: blockedCounts }] = await countsFor();
  assert(blockedCounts.opening < guestCounts.opening);

  await db.exec('reset role');
  await db.exec(await readFile(new URL('../supabase/migrations/20261001000021_editable_listing_photos.sql', import.meta.url), 'utf8'));
  await actAs(vendor);
  const offerWithPhotos = (id, photos) => query(
    `select public.save_service_ad_rate($1, $2, 'offer', 'home', 'electrical', 'Reparos elétricos',
      'Atendemos pequenos negócios na região.', $3::date, $3::date, array[3550308], '5511912345678',
      true, null, null, '', null, null, $4::text[], null, null) ad`,
    [id, withAvatar.id, day.today, photos]);
  const [{ ad: withoutImportedPhotos }] = await offerWithPhotos(withAllPhotos.id, []);
  assert.equal(withoutImportedPhotos.photoCount, 0);
  const replacementPhoto = Buffer.from('ffd8ff112233ffd9', 'hex').toString('base64');
  const [{ ad: updatedPhotos }] = await offerWithPhotos(withoutImportedPhotos.id, [replacementPhoto]);
  assert.equal(updatedPhotos.photoCount, 1);
  assert.deepEqual(await query('select public.listing_photos($1) photo', [updatedPhotos.id]), [{ photo: replacementPhoto }]);
  assert.deepEqual(await query('select public.profile_photos($1) photo', [withAvatar.id]), [{ photo }]);

  await db.exec('reset role');
  await db.exec(await readFile(new URL('../supabase/migrations/20261001000022_service_card_photos.sql', import.meta.url), 'utf8'));
  await actAs(vendor);
  const changeServicePhotos = (index, original, service, photos) => query(
    'select public.save_service_card_with_photos($1, $2, $3::jsonb, $4::jsonb, $5::text[]) profile',
    [full.id, index, original ? JSON.stringify(original) : null, JSON.stringify(service), photos]);
  const [{ profile: imageProfile }] = await changeServicePhotos(null, null, newService, [photo]);
  const imageIndex = imageProfile.serviceCards.length - 1;
  const imageCard = imageProfile.serviceCards[imageIndex];
  assert.equal(imageCard.photoCount, 1);
  const readServicePhotos = id => query('select public.service_card_photos($1, $2) photo', [full.id, id]);
  assert.deepEqual(await readServicePhotos(imageCard.mediaId), [{ photo }]);
  await actAs(visitor);
  assert.deepEqual(await readServicePhotos(imageCard.mediaId), []);
  await actAs(vendor);
  const [{ profile: reedited }] = await changeServicePhotos(imageIndex, imageCard, { ...imageCard, name: 'Serviço atualizado' }, [replacementPhoto]);
  const reeditedCard = reedited.serviceCards[imageIndex];
  assert.deepEqual(await readServicePhotos(reeditedCard.mediaId), [{ photo: replacementPhoto }]);
  assert.deepEqual(await readServicePhotos(imageCard.mediaId), []);
  await removeSavedService(imageIndex, reeditedCard);
  await db.exec('reset role');
  assert.deepEqual(await query('select 1 from marketplace.service_card_photos where profile_id = $1', [full.id]), []);

  await db.exec('reset role');
  await db.exec(await readFile(new URL('../supabase/migrations/20261001000023_default_one_day_ad.sql', import.meta.url), 'utf8'));
  await query("update marketplace.listings set created_at = now() - interval '2 days' where owner_id = $1", [vendor]);
  await actAs(vendor);
  const openingTime = Date.now();
  const [{ ad: defaultToday }] = await schedule('offer', day.today, null);
  assert.equal(defaultToday.status, 'published');
  assert.equal(defaultToday.defaultDuration, true);
  assert.equal(Date.parse(defaultToday.activeUntil) - Date.parse(defaultToday.activeFrom), 86_400_000);
  assert(Math.abs(Date.parse(defaultToday.activeFrom) - openingTime) < 10_000);
  const [{ ad: editedDefault }] = await schedule('offer', day.today, null, defaultToday.id);
  assert.equal(editedDefault.activeUntil, defaultToday.activeUntil);
  const tomorrow = shift(day.today, 1);
  const [{ ad: futureDefault }] = await schedule('offer', tomorrow, null);
  assert.equal(futureDefault.status, 'scheduled');
  assert.equal(futureDefault.endDate, tomorrow);
  assert.equal(Date.parse(futureDefault.activeUntil) - Date.parse(futureDefault.activeFrom), 86_400_000);
  const [{ ad: longest }] = await schedule('offer', day.today, shift(day.today, 6));
  assert.equal(longest.endDate, shift(day.today, 6));
  assert.equal(longest.defaultDuration, false);
  await assert.rejects(schedule('offer', day.today, shift(day.today, 7)), /listing_duration/);

  await db.exec('reset role');
  await db.exec(await readFile(new URL('../supabase/migrations/20261001000024_business_ratings.sql', import.meta.url), 'utf8'));
  const reviewer = '00000000-0000-4000-8000-000000000005';
  const otherReviewer = '00000000-0000-4000-8000-000000000006';
  await query('insert into auth.users values ($1, now()), ($2, now())', [reviewer, otherReviewer]);
  const rateBusiness = stars => query('select public.rate_business($1, $2) rating', [full.id, stars]);
  await actAs(null);
  await assert.rejects(rateBusiness(5), /permission denied/);
  await actAs(vendor);
  await assert.rejects(rateBusiness(5), /own_rating/);
  await actAs(visitor);
  await assert.rejects(rateBusiness(5), /profile_unavailable/);
  await actAs(reviewer);
  const [{ profile: unrated }] = await query('select public.business_profile($1) profile', [full.id]);
  assert.deepEqual(unrated.rating, { average: null, count: 0, myRating: null, canRate: true });
  await assert.rejects(rateBusiness(6), /invalid_rating/);
  const [{ rating: firstRating }] = await rateBusiness(5);
  assert.deepEqual(firstRating, { average: 5, count: 1, myRating: 5, canRate: false });
  await assert.rejects(rateBusiness(1), /rating_exists/);
  await actAs(otherReviewer);
  const [{ rating: secondRating }] = await rateBusiness(2);
  assert.deepEqual(secondRating, { average: 3.5, count: 2, myRating: 2, canRate: false });
  await actAs(vendor);
  const ratedProfile = (await query('select public.my_profiles() profile')).find(row => row.profile.id === full.id).profile;
  assert.deepEqual(ratedProfile.rating, { average: 3.5, count: 2, myRating: null, canRate: false });

  await db.exec('reset role');
  await db.exec(await readFile(new URL('../supabase/migrations/20261001000025_service_ratings.sql', import.meta.url), 'utf8'));
  await actAs(vendor);
  const serviceProfile = (await query('select public.my_profiles() profile')).find(row => row.profile.id === full.id).profile;
  const serviceCard = serviceProfile.serviceCards[0];
  assert.ok(serviceCard.serviceId);
  const serviceAdForRating = (id, title, start = day.today) => query(
    `select public.save_rated_service_listing($1, $2, 'offer', 'home', null, $3,
      'Atendemos pequenos negócios na região.', $4::date, $4::date, array[3550308], '5511912345678',
      true, null, null, '', null, null, array[]::text[], null, null, $5) ad`,
    [id, full.id, title, start, serviceCard.serviceId]);
  const [{ ad: adForRating }] = await serviceAdForRating(null, 'Manutenção para empresas');
  const [{ ad: otherAdForRating }] = await serviceAdForRating(null, 'Manutenção para escritórios');
  const [{ ad: scheduledForRating }] = await serviceAdForRating(null, 'Manutenção agendada', tomorrow);
  const rateService = (id, stars) => query('select public.rate_listing_service($1, $2) rating', [id, stars]);
  await assert.rejects(rateService(adForRating.id, 4), /own_rating/);
  await actAs(null);
  await assert.rejects(rateService(adForRating.id, 4), /permission denied/);
  await actAs(reviewer);
  await assert.rejects(rateService(scheduledForRating.id, 4), /service_unavailable/);
  const [{ rating: serviceReview }] = await rateService(adForRating.id, 4);
  assert.deepEqual(serviceReview, { average: 4, count: 1, myRating: 4, canRate: false });
  await assert.rejects(rateService(otherAdForRating.id, 5), /rating_exists/);
  await actAs(vendor);
  const [{ profile: renamed }] = await changeServicePhotos(0, serviceCard, { ...serviceCard, name: 'Nova descrição do serviço' }, []);
  assert.equal(renamed.serviceCards[0].serviceId, serviceCard.serviceId);
  await actAs(otherReviewer);
  const [{ rating: afterRename }] = await query('select public.listing_service_rating($1) rating', [otherAdForRating.id]);
  assert.deepEqual(afterRename, { average: 4, count: 1, myRating: null, canRate: true });
  const [{ profile: businessAfterServiceRating }] = await query('select public.business_profile($1) profile', [full.id]);
  assert.equal(businessAfterServiceRating.rating.count, 2);
  assert.equal(businessAfterServiceRating.rating.average, 3.5);

  await db.exec('reset role');
  await db.exec(await readFile(new URL('../supabase/migrations/20261001000026_combined_business_ratings.sql', import.meta.url), 'utf8'));
  await actAs(otherReviewer);
  const [{ profile: combined }] = await query('select public.business_profile($1) profile', [full.id]);
  assert.deepEqual(combined.rating, { average: 3.7, count: 2, myRating: 2, canRate: false });
  const [{ rating: independentServiceRating }] = await query('select public.listing_service_rating($1) rating', [otherAdForRating.id]);
  assert.equal(independentServiceRating.average, 4);
  const serviceOnlyReviewer = '00000000-0000-4000-8000-000000000007';
  await db.exec('reset role');
  await query('insert into auth.users values ($1, now())', [serviceOnlyReviewer]);
  await actAs(serviceOnlyReviewer);
  await rateService(adForRating.id, 5);
  const [{ profile: withServiceOnly }] = await query('select public.business_profile($1) profile', [full.id]);
  assert.deepEqual(withServiceOnly.rating, { average: 4, count: 3, myRating: null, canRate: true });
  const [{ rating: alsoRatedBusiness }] = await rateBusiness(5);
  assert.deepEqual(alsoRatedBusiness, { average: 4.2, count: 3, myRating: 5, canRate: false });

  await db.exec('reset role');
  await db.exec(await readFile(new URL('../supabase/migrations/20261001000027_count_all_business_ratings.sql', import.meta.url), 'utf8'));
  await actAs(serviceOnlyReviewer);
  const [{ profile: totalRatings }] = await query('select public.business_profile($1) profile', [full.id]);
  assert.deepEqual(totalRatings.rating, { average: 4.2, count: 5, myRating: 5, canRate: false });

});
