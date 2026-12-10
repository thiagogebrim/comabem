import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const source = await readFile(new URL('../src/census-locality.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const manhattan = { lat: 40.748429, lng: -73.985734 };

function loadLocality(fetch) {
  const exports = {};
  runInNewContext(compiled, { exports, URL, URLSearchParams, fetch, require: name => {
    assert.equal(name, './model');
    return { validPoint: ({ lat, lng }) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 };
  } });
  return exports.censusLocalityAtPoint;
}

function place(layerId, name, state, description, subdivisionClass) {
  return { layerId, attributes: { BASENAME: name, STATE: state, LSADC: description, COUSUBCC: subdivisionClass } };
}

function response(...results) {
  return { ok: true, json: async () => ({ results }) };
}

test('uses rounded coordinates and prefers the incorporated city over a borough', async () => {
  const requests = [];
  const controller = new AbortController();
  const find = loadLocality(async (url, options) => {
    requests.push({ parsed: new URL(url), signal: options.signal });
    return response(place(22, 'Manhattan', '36', '21', 'Z1'), place(28, 'New York', '36', '25'));
  });

  assert.equal(await find(manhattan, controller.signal), 'New York City · NY');
  assert.equal(requests.length, 1);
  const { parsed, signal } = requests[0];
  assert.equal(signal, controller.signal);
  assert.equal(parsed.origin, 'https://tigerweb.geo.census.gov');
  assert.match(parsed.pathname, /tigerWMS_Current\/MapServer\/identify$/);
  assert.equal(parsed.searchParams.get('geometry'), '-73.986,40.748');
  assert.equal(parsed.searchParams.get('mapExtent'), '-73.996,40.738,-73.976,40.758');
  assert.equal(parsed.searchParams.get('sr'), '4326');
  assert.equal(parsed.searchParams.get('layers'), 'all:28,30,22');
  assert.equal(parsed.searchParams.get('tolerance'), '0');
  assert.equal(parsed.searchParams.get('returnGeometry'), 'false');
});

test('formats incorporated places and CDPs from their response fields across U.S. regions', async () => {
  const examples = [
    [{ lat: 37.779, lng: -122.419 }, place(28, 'San Francisco', '06', '25'), 'San Francisco · CA'],
    [{ lat: 39.099, lng: -94.578 }, place(28, 'Kansas City', '29', '25'), 'Kansas City · MO'],
    [{ lat: 40.758, lng: -111.889 }, place(28, 'Salt Lake City', '49', '25'), 'Salt Lake City · UT'],
    [{ lat: 64.837, lng: -147.714 }, place(28, 'Fairbanks', '02', '25'), 'Fairbanks · AK'],
    [{ lat: 21.308, lng: -157.857 }, place(30, 'Urban Honolulu', '15', '57'), 'Urban Honolulu · HI'],
    [{ lat: 18.465, lng: -66.115 }, place(30, 'San Juan', '72', '62'), 'San Juan · PR'],
    [{ lat: 13.475, lng: 144.748 }, place(30, 'Hagåtña', '66', '57'), 'Hagåtña · GU'],
  ];
  for (const [point, result, label] of examples) {
    const find = loadLocality(async () => response(result));
    assert.equal(await find(point), label);
  }
});

test('prefers CDPs to legal subdivisions and ignores statistical divisions and boroughs', async () => {
  const lookup = (...records) => loadLocality(async () => response(...records))(manhattan);
  const district = place(22, 'Ashburn district', '51', '27', 'T1');
  const cdp = place(30, 'Ashburn', '51', '57');
  const town = place(22, 'Hudson', '33', '43', 'T1');

  assert.equal(await lookup(district, cdp), 'Ashburn · VA');
  assert.equal(await lookup(town), 'Hudson · NH');
  assert.equal(await lookup(place(22, 'Miami', '12', '22', 'Z5')), undefined);
  assert.equal(await lookup(place(22, 'Manhattan', '36', '21', 'Z1')), undefined);
  assert.equal(await lookup(place(22, 'District', '36', '27', 'T1')), undefined);
});

test('does not call the U.S. provider for invalid, aborted or clearly out-of-region points', async () => {
  const find = loadLocality(async () => assert.fail('Unexpected TIGERweb lookup'));
  for (const point of [{ lat: 91, lng: 0 }, { lat: NaN, lng: -73.985 }, { lat: -15.795, lng: -47.882 },
    { lat: 51.507, lng: -0.128 }]) {
    assert.equal(await find(point), undefined);
  }
  assert.equal(await find(manhattan, AbortSignal.abort()), undefined);
});

test('leaves missing, malformed, failed and stale results to the next provider', async () => {
  const empty = loadLocality(async () => response(null, 1, { layerId: 28 }, place(28, '', '36', '25'),
    place(28, 'North', 'XX', '25'), place(28, '42534', '36', '25')));
  assert.equal(await empty(manhattan), undefined);
  assert.equal(await loadLocality(async () => ({ ok: false }))(manhattan), undefined);
  assert.equal(await loadLocality(async () => { throw new Error('offline'); })(manhattan), undefined);
  assert.equal(await loadLocality(async () => ({ ok: true, json: async () => ({ error: { code: 400 } }) }))(manhattan), undefined);

  const controller = new AbortController();
  const stale = loadLocality(async () => ({ ok: true, json: async () => {
    controller.abort();
    return { results: [place(28, 'New York', '36', '25')] };
  } }));
  assert.equal(await stale(manhattan, controller.signal), undefined);
});
