import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

async function compile(file) {
  const source = await readFile(new URL(`../src/${file}`, import.meta.url), 'utf8');
  return ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
}

const [localityModule, geometryModule, data] = await Promise.all([
  compile('us-localities.ts'),
  compile('location-boundary.ts'),
  readFile(new URL('../src/us-locality-boundaries.json', import.meta.url), 'utf8').then(JSON.parse),
]);

function loadLocalities(readBoundaries = () => data) {
  const geometry = {};
  runInNewContext(geometryModule, { exports: geometry });
  const exports = {};
  runInNewContext(localityModule, { exports, require: name => {
    if (name === './location-boundary') return geometry;
    if (name === './us-geography') return { usBoundaries: readBoundaries };
    throw new Error(`Unexpected import ${name}`);
  } });
  return exports.usLocalityAtPoint;
}

test('GPS resolves Massachusetts and New Hampshire municipalities from Census polygons', () => {
  const locate = loadLocalities();
  assert.equal(locate({ lat: 42.7602, lng: -71.4647 }), 'Nashua · NH');
  assert.equal(locate({ lat: 42.764, lng: -71.427 }), 'Hudson · NH');
  assert.equal(locate({ lat: 42.675, lng: -71.482 }), 'Dunstable · MA');
  assert.equal(locate({ lat: 42.367, lng: -71.106 }), 'Cambridge · MA');
  assert.equal(locate({ lat: 42.360, lng: -71.058 }), 'Boston · MA');
  assert.equal(locate({ lat: 42.982, lng: -71.454 }), 'Manchester · NH');
  assert.equal(locate({ lat: 42.052, lng: -70.185 }), 'Provincetown · MA');
});

test('GPS leaves points outside covered municipalities for the next location provider', () => {
  let loads = 0;
  const locate = loadLocalities(() => { loads++; return data; });
  assert.equal(locate({ lat: -15.795, lng: -47.882 }), undefined);
  assert.equal(locate({ lat: NaN, lng: -71.465 }), undefined);
  assert.equal(loads, 0);
  assert.equal(locate({ lat: 44.477, lng: -73.212 }), undefined);
  assert.equal(locate({ lat: 42.35, lng: -70.5 }), undefined);
  assert.equal(loads, 2);
});
