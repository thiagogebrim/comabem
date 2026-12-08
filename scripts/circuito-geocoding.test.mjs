import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import ts from 'typescript';

const source = await readFile(new URL('../src/circuito-geocoding.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const boston = { id: 102507000, name: 'Boston', state: 'MA', country: 'US' };
const city = { id: 5208707, name: 'Goiânia', state: 'GO' };
function geocoder(fetch) {
  const exports = {};
  runInNewContext(compiled, { exports, URL, fetch, process: { env: {} }, require: name => {
    if (name === './locations') return { localCities: (state, country) => country === 'US' ? (state === 'MA' ? [boston] : []) : state === 'GO' ? [city] : [] };
    if (name === './model') return { cityCountry: value => value?.country ?? 'BR', cityDisplayName: value => value.name,
      normalizeSearch: text => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim() };
    throw new Error(name);
  } });
  return exports;
}

test('reverse address identifies Brazilian city with accents and formats the street number', () => {
  const result = geocoder().parseAddress({ countrycode: 'br', state: 'Goias', city: 'Goiania', street: 'Rua 10', housenumber: '25', district: 'Centro' });
  assert.equal(result.city.id, 5208707);
  assert.equal(result.address, 'Rua 10, 25 - Centro');
  assert.equal(geocoder().parseAddress({ countrycode: 'US', state: 'GO', city: 'Goiania' }).city, undefined);
});

test('reverse lookup uses the selected coordinates and caches repeated requests', async () => {
  let calls = 0;
  const api = geocoder(async url => {
    calls++;
    assert.equal(new URL(url).searchParams.get('lat'), '-16.68');
    assert.equal(new URL(url).searchParams.get('lon'), '-49.25');
    return { ok: true, json: async () => ({ features: [{ properties: { street: 'Rua 10' } }] }) };
  });
  assert.equal((await api.reverseAddress({ lat: -16.68, lng: -49.25 })).address, 'Rua 10');
  await api.reverseAddress({ lat: -16.68, lng: -49.25 });
  assert.equal(calls, 1);
});

test('unavailable address lookup reports an error for manual entry', async () => {
  await assert.rejects(geocoder(async () => ({ ok: false })).reverseAddress({ lat: 0, lng: 0 }), /address_unavailable/);
});

test('typed address lookup includes the selected city and returns map coordinates', async () => {
  const api = geocoder(async url => {
    const parsed = new URL(url);
    assert.match(parsed.searchParams.get('q'), /Rua 10, 25, Goiânia, GO, Brasil/);
    assert.equal(parsed.searchParams.has('lang'), false);
    return { ok: true, json: async () => ({ features: [{
      geometry: { coordinates: [-49.25, -16.68] },
      properties: { countrycode: 'br', state: 'Goiás', city: 'Goiânia', street: 'Rua 10', housenumber: '25' },
    }] }) };
  });
  const result = await api.findAddress('Rua 10, 25', city);
  assert.equal(result.point.lat, -16.68);
  assert.equal(result.point.lng, -49.25);
  assert.equal(result.city.id, 5208707);
});

test('typed address retries without the selected city when the first search has no match', async () => {
  const queries = [];
  const api = geocoder(async url => {
    queries.push(new URL(url).searchParams.get('q'));
    if (queries.length === 1) return { ok: true, json: async () => ({ features: [] }) };
    return { ok: true, json: async () => ({ features: [{
      geometry: { coordinates: [-47.6518061, -15.6308504] },
      properties: { countrycode: 'br', state: 'Distrito Federal', city: 'Planaltina', name: 'Avenida Erasmo Castro' },
    }] }) };
  });
  const result = await api.findAddress('Avenida Erasmo Castro - Buritis', city);
  assert.equal(queries.length, 2);
  assert.equal(queries[1], 'Avenida Erasmo Castro - Buritis, Brasil');
  assert.equal(result.point.lat, -15.6308504);
});

test('Boston address lookup selects the United States and formats the street number first', async () => {
  const api = geocoder(async url => {
    assert.match(new URL(url).searchParams.get('q'), /100 Hanover Street, Boston, MA, United States/);
    return { ok: true, json: async () => ({ features: [{
      geometry: { coordinates: [-71.057, 42.362] },
      properties: { countrycode: 'US', state: 'Massachusetts', city: 'Boston', street: 'Hanover Street', housenumber: '100' },
    }] }) };
  });
  const result = await api.findAddress('100 Hanover Street', boston);
  assert.equal(result.city.id, boston.id);
  assert.equal(result.address, '100 Hanover Street');
});
