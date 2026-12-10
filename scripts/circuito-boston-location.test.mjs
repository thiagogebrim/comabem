import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

test('GPS resolves points inside Boston without assigning adjacent or distant cities to Boston', async () => {
  const source = await readFile(new URL('../src/locations.ts', import.meta.url), 'utf8');
  const boundary = JSON.parse(await readFile(new URL('../src/boston-boundary.json', import.meta.url), 'utf8'));
  const usCatalog = JSON.parse(await readFile(new URL('../src/us-municipalities.json', import.meta.url), 'utf8'));
  const usTimeZones = JSON.parse(await readFile(new URL('../src/us-city-time-zones.json', import.meta.url), 'utf8'));
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText;
  const regions = {};
  const regionsSource = await readFile(new URL('../src/df-regions.ts', import.meta.url), 'utf8');
  runInNewContext(ts.transpileModule(regionsSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText, { exports: regions });
  const geometry = {};
  const geometrySource = await readFile(new URL('../src/location-boundary.ts', import.meta.url), 'utf8');
  runInNewContext(ts.transpileModule(geometrySource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText, { exports: geometry });
  const boston = { id: 102507000, name: 'Boston', state: 'MA', country: 'US' };
  const exports = {};
  let municipalityLoads = 0;
  runInNewContext(compiled, { exports, require: name => {
    if (name === './boston-boundary.json') return boundary;
    if (name === './municipalities.json') {
      municipalityLoads++;
      return [[1, 'Zelândia', 'GO', -16, -49], [2, 'Água Boa', 'GO', -17, -50]];
    }
    if (name === './us-geography') return { usMunicipalities: () => usCatalog };
    if (name === './us-city-time-zones.json') return { default: usTimeZones, __esModule: true };
    if (name === './model') return { bostonCity: boston, cityCountry: city => city?.country ?? 'BR' };
    if (name === './df-regions') return regions;
    if (name === './location-boundary') return geometry;
    if (name === './us-localities' || name === './df-localities') return {};
    throw new Error(name);
  } });
  assert.equal(exports.cityAtDevicePoint({ lat: 42.355, lng: -71.065 }), boston);
  assert.equal(exports.cityAtDevicePoint({ lat: 42.375, lng: -71.033 }), boston);
  assert.equal(exports.cityAtDevicePoint({ lat: 42.374, lng: -71.110 }), undefined);
  assert.equal(exports.cityAtDevicePoint({ lat: 40.713, lng: -74.006 }), undefined);
  assert.equal(exports.cityCenter(boston).lat, 42.3601);
  assert.equal(exports.localCities('MA', 'US').find(city => city.name === 'Boston').id, boston.id);
  const nashua = exports.localCities('NH', 'US').find(city => city.name === 'Nashua');
  assert.equal(nashua.id, 103350260);
  assert.equal(exports.cityCenter(nashua).lat, 42.74907);
  assert.equal(exports.cityTimeZone(nashua), 'America/New_York');
  const losAngeles = exports.localCities('CA', 'US').find(city => city.name === 'Los Angeles');
  assert.equal(exports.cityTimeZone(losAngeles), 'America/Los_Angeles');
  assert.equal(municipalityLoads, 0);
  assert.equal(regions.dfRegions.length, 37);
  assert.equal(new Set(regions.dfRegions.map(region => region.id)).size, 37);
  const ponteAlta = regions.dfRegion(37);
  assert.equal(ponteAlta.name, 'Ponte Alta');
  assert.equal(exports.cityCenter({ id: regions.federalDistrictCityId, state: 'DF', dfRegionId: 37 }), ponteAlta.point);
  assert.equal(municipalityLoads, 0);

  assert.equal(exports.cityCenter({ id: 3, state: 'GO' }).lat, -16);
  assert.deepEqual(Array.from(exports.localCities('GO'), city => city.name), ['Água Boa', 'Zelândia']);
  assert.equal(municipalityLoads, 1);
});
