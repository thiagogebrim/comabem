import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import ts from 'typescript';

const source = await readFile(new URL('../src/circuito-geocoding.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const boston = { id: 102507000, name: 'Boston', state: 'MA', country: 'US' };
const city = { id: 5208707, name: 'Goiânia', state: 'GO' };
const nashua = { id: 103350260, name: 'Nashua', state: 'NH', country: 'US' };
const brasilia = { id: 5300108, name: 'Brasília', state: 'DF' };
const cities = { MA: [boston], NH: [nashua], GO: [city], DF: [brasilia] };
const usStateNames = { MA: 'Massachusetts', NH: 'New Hampshire', NY: 'New York' };
function geocoder(fetch, env = {}, {
  censusLocalityAtPoint = async () => undefined,
  ibgeLocalityAtPoint = async () => undefined,
  localityAtDevicePoint = () => undefined,
  timers = { setTimeout, clearTimeout },
} = {}) {
  const exports = {};
  runInNewContext(compiled, { exports, URL, fetch, AbortController, ...timers, process: { env }, require: name => {
    if (name === './census-locality') return { censusLocalityAtPoint, usStateNames };
    if (name === './df-regions') return { dfRegions: [{ id: 6, name: 'Planaltina' }, { id: 20, name: 'Águas Claras' }], federalDistrictCityId: brasilia.id };
    if (name === './ibge-locality') return { ibgeLocalityAtPoint };
    if (name === './locations') return { loadDeviceLocality: async point => localityAtDevicePoint(point), loadCityCatalog: async () => {}, localCities: state => cities[state] ?? [] };
    if (name === './model') return { cityCountry: value => value?.country ?? 'BR', cityDisplayName: value => value.name,
      normalizeSearch: text => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim(),
      validPoint: ({ lat, lng }, country) => Number.isFinite(lat) && Number.isFinite(lng) &&
        (country === 'BR' ? lat >= -35 && lat <= 6 && lng >= -75 && lng <= -28 : Math.abs(lat) <= 90 && Math.abs(lng) <= 180) };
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
    return { ok: true, json: async () => ({ features: [{ properties: { street: 'Rua 10', countrycode: 'BR', state: 'GO', city: 'Goiânia' } }] }) };
  });
  assert.equal((await api.reverseAddress({ lat: -16.68, lng: -49.25 })).address, 'Rua 10');
  await api.reverseAddress({ lat: -16.68, lng: -49.25 });
  assert.equal(calls, 1);
});

test('unavailable address lookup reports an error for manual entry', async () => {
  await assert.rejects(geocoder(async () => ({ ok: false })).reverseAddress({ lat: 0, lng: 0 }), /address_unavailable/);
});

test('GPS locality uses only rounded coordinates and locality layers and keeps uncataloged cities', async () => {
  const requests = [];
  const api = geocoder(async (url, { signal }) => {
    requests.push({ url: new URL(url), signal });
    return { ok: true, json: async () => ({ features: [{ properties: {
      name: 'Cambridge', osm_key: 'place', osm_value: 'city', countrycode: 'us', state: 'Massachusetts',
    } }] }) };
  }, { EXPO_PUBLIC_REVERSE_GEOCODER_URL: 'https://example.com/reverse?layer=house' });
  const controller = new AbortController();
  assert.equal(await api.reverseLocality({ lat: 42.367247, lng: -71.106287 }, controller.signal), 'Cambridge · MA');
  assert.equal(await api.reverseLocality({ lat: 42.367119, lng: -71.106318 }), 'Cambridge · MA');
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url.host, 'example.com');
  assert.equal(requests[0].url.searchParams.get('lat'), '42.367');
  assert.equal(requests[0].url.searchParams.get('lon'), '-71.106');
  assert.deepEqual(requests[0].url.searchParams.getAll('layer'), ['city', 'district', 'locality']);
  assert.equal(requests[0].signal, controller.signal);
});

test('official locality lookup uses approximate points and caches labels without querying Photon on success', async () => {
  let censusCalls = 0;
  let ibgeCalls = 0;
  let photonCalls = 0;
  const api = geocoder(async () => { photonCalls++; return { ok: false }; }, {}, {
    censusLocalityAtPoint: async point => {
      censusCalls++;
      if (point.lat < 0) return;
      assert.deepEqual({ ...point }, { lat: 40.713, lng: -74.006 });
      return 'New York City · NY';
    },
    ibgeLocalityAtPoint: async point => {
      ibgeCalls++;
      assert.deepEqual({ ...point }, { lat: -23.551, lng: -46.633 });
      return 'São Paulo · SP';
    },
  });
  assert.equal(await api.reverseLocality({ lat: 40.7128, lng: -74.0061 }), 'New York City · NY');
  assert.equal(await api.reverseLocality({ lat: 40.713, lng: -74.006 }), 'New York City · NY');
  assert.equal(await api.reverseLocality({ lat: -23.55052, lng: -46.633308 }), 'São Paulo · SP');
  assert.equal(censusCalls, 2);
  assert.equal(ibgeCalls, 1);
  assert.equal(photonCalls, 0);
});

test('canceling the active GPS lookup cancels the official request and skips the worldwide provider', async () => {
  const controller = new AbortController();
  let photonCalls = 0;
  const api = geocoder(async () => { photonCalls++; return { ok: false }; }, {}, {
    censusLocalityAtPoint: async (_point, signal) => {
      controller.abort();
      assert.equal(signal.aborted, true);
    },
  });
  assert.equal(await api.reverseLocality({ lat: 40.713, lng: -74.006 }, controller.signal), undefined);
  assert.equal(photonCalls, 0);
});

test('a stalled official request leaves time for the worldwide provider', async () => {
  const timeout = Promise.withResolvers();
  const api = geocoder(async () => ({
    ok: true, json: async () => ({ features: [{ properties: { city: 'Toronto', state: 'Ontario', countrycode: 'CA' } }] }),
  }), {}, {
    censusLocalityAtPoint: async (_point, signal) => new Promise(resolve => {
      signal.addEventListener('abort', () => resolve('An expired response'), { once: true });
    }),
    timers: {
      setTimeout(callback, delay) { assert.equal(delay, 3_000); timeout.resolve(callback); return 1; },
      clearTimeout(id) { assert.equal(id, 1); },
    },
  });
  const lookup = api.reverseLocality({ lat: 43.653, lng: -79.383 });
  (await timeout.promise)();
  assert.equal(await lookup, 'Toronto · Ontario');
});

test('GPS locality shows a Federal District region when identified by the provider', async () => {
  const lookup = properties => geocoder(async () => ({
    ok: true, json: async () => ({ features: [{ properties }] }),
  })).reverseLocality({ lat: -15.63, lng: -47.65 });
  assert.equal(await lookup({ district: 'Aguas Claras', city: 'Brasília', countrycode: 'BR', state: 'Distrito Federal' }), 'Águas Claras · DF');
  assert.equal(await lookup({ type: 'district', name: 'Planaltina', city: 'Brasília', countrycode: 'BR', state: 'DF' }), 'Planaltina · DF');
  assert.equal(await lookup({ city: 'Planaltina', countrycode: 'BR', state: 'Goiás' }), 'Planaltina · GO');
  assert.equal(await lookup({ city: 'Brasília', type: 'locality', name: 'Buritis', countrycode: 'BR', state: 'Distrito Federal' }), 'Brasília · DF');
});

test('GPS locality omits street-only responses, ignores invalid and aborted requests, and allows retry', async () => {
  const point = { lat: 42.367, lng: -71.106 };
  const street = { type: 'street', name: 'Main Street', street: 'Main Street' };
  const cityProperties = { type: 'district', name: 'Riverside', city: 'Cambridge', countrycode: 'US', state: 'MA' };
  const controller = new AbortController();
  let calls = 0;
  const api = geocoder(async (url, { signal }) => ({ ok: true, json: async () => {
    calls++;
    if (signal) controller.abort();
    return { features: [{ properties: calls === 2 ? street : cityProperties }] };
  } }));
  assert.equal(await api.reverseLocality({ lat: 91, lng: -71.106 }), undefined);
  assert.equal(await api.reverseLocality(point, controller.signal), undefined);
  assert.equal(await api.reverseLocality(point, controller.signal), undefined);
  assert.equal(await api.reverseLocality(point), undefined);
  assert.equal(await api.reverseLocality(point), 'Cambridge · MA');
  assert.equal(calls, 3);
  assert.equal(await geocoder(async () => { throw new Error('offline'); }).reverseLocality(point), undefined);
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

test('Nashua GPS returns a U.S. street and its canonical municipality without the voting ward', async () => {
  const properties = { countrycode: 'US', state: 'New Hampshire', city: 'Nashua',
    street: 'Winnwood Street', housenumber: '7', district: 'Ward 7' };
  const api = geocoder(async () => ({ ok: true, json: async () => ({ features: [{ properties }] }) }));
  const result = await api.reverseAddress({ lat: 42.7503, lng: -71.4588 });
  assert.equal(result.address, '7 Winnwood Street');
  assert.equal(result.city, nashua);
});

test('a street without a city uses the known municipality of the selected point', async () => {
  const properties = { countrycode: 'US', district: 'Ward 7', street: 'Winnwood Street', housenumber: '7' };
  const api = geocoder(async () => ({ ok: true, json: async () => ({ features: [{ properties }] }) }),
    {}, { localityAtDevicePoint: () => 'Nashua · NH' });
  const result = await api.reverseAddress({ lat: 42.7503, lng: -71.4588 });
  assert.equal(result.address, '7 Winnwood Street');
  assert.equal(result.city, nashua);
});

test('a DF address retains the Brazilian district and selects the administrative region', () => {
  const result = geocoder().parseAddress({ countrycode: 'BR', state: 'Distrito Federal', city: 'Brasília',
    street: 'Avenida Central', housenumber: '7', district: 'Planaltina' });
  assert.equal(result.address, 'Avenida Central, 7 - Planaltina');
  assert.equal(result.city.id, brasilia.id);
  assert.equal(result.city.dfRegionId, 6);
});

test('forward address lookup accepts a validated U.S. city outside Boston', async () => {
  const api = geocoder(async () => ({ ok: true, json: async () => ({ features: [{
    geometry: { coordinates: [-71.4588, 42.7503] },
    properties: { countrycode: 'US', state: 'NH', city: 'Nashua', street: 'Winnwood Street', housenumber: '7' },
  }] }) }));
  assert.equal((await api.findAddress('7 Winnwood Street', nashua)).city, nashua);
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
