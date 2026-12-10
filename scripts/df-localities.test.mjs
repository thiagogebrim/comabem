import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

async function load(module, dependencies = {}) {
  const source = await readFile(new URL(`../src/${module}.ts`, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  runInNewContext(outputText, { exports, require: name => {
    assert.ok(Object.hasOwn(dependencies, name), `Missing dependency ${name}`);
    return dependencies[name];
  } });
  return exports;
}

const [regionCatalog, boundaryUtils, dataset] = await Promise.all([
  load('df-regions'), load('location-boundary'),
  readFile(new URL('../src/df-locality-boundaries.json', import.meta.url), 'utf8').then(JSON.parse),
]);
const { dfLocalityAtPoint } = await load('df-localities', {
  './df-regions': regionCatalog,
  './location-boundary': boundaryUtils,
  './df-locality-boundaries.json': dataset,
});

test('official boundaries cover every region in the app catalog', () => {
  const expected = Array.from(regionCatalog.dfRegions, region => region.id).sort((a, b) => a - b);
  assert.deepEqual(dataset.regions.map(([id]) => id), expected);
});

test('an offline lookup distinguishes adjacent and recently created DF regions', () => {
  assert.equal(dfLocalityAtPoint({ lat: -15.61819, lng: -47.65557 }), 'Planaltina · DF');
  assert.equal(dfLocalityAtPoint({ lat: -15.65005, lng: -47.78484 }), 'Sobradinho · DF');
  assert.equal(dfLocalityAtPoint({ lat: -15.64373, lng: -47.82601 }), 'Sobradinho II · DF');
  assert.equal(dfLocalityAtPoint({ lat: -15.79409, lng: -47.88790 }), 'Plano Piloto · DF');
  assert.equal(dfLocalityAtPoint({ lat: -15.76776, lng: -48.02453 }), '26 de Setembro · DF');
  assert.equal(dfLocalityAtPoint({ lat: -15.97072, lng: -48.07866 }), 'Ponte Alta · DF');
});

test('points in nearby Goiás and invalid points do not receive a DF locality', () => {
  assert.equal(dfLocalityAtPoint({ lat: -15.54094, lng: -47.33582 }), undefined);
  assert.equal(dfLocalityAtPoint({ lat: -15.73794, lng: -48.28344 }), undefined);
  assert.equal(dfLocalityAtPoint({ lat: 42.76, lng: -71.46 }), undefined);
  assert.equal(dfLocalityAtPoint({ lat: NaN, lng: -47.78 }), undefined);
});
