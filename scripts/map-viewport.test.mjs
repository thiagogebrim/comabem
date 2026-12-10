import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const source = await readFile(new URL('../src/map-viewport.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
const exports = {};
runInNewContext(outputText, { exports });
const { fitMarketPins, project, unproject, mapTileSize, maxMapZoom } = exports;
const boston = { lat: 42.36, lng: -71.06 };

const modelSource = await readFile(new URL('../src/model.ts', import.meta.url), 'utf8');
const model = {};
runInNewContext(ts.transpileModule(modelSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports: model, require: name => {
  if (name === './circuito-language' || name === './df-regions') return {};
  throw new Error(name);
} });
const { bostonCity, clampMapCenter, mapsUrl, validPoint } = model;

test('the map uses the tightest zoom that fits every pin with padding', () => {
  const width = 320;
  const height = 246;
  const pins = [boston, { lat: 42.48, lng: -71.19 }, { lat: 42.32, lng: -71.02 }];
  const { center, zoom } = fitMarketPins(pins, width, height);
  const scale = mapTileSize * 2 ** zoom;
  const origin = project(center, scale);
  const markers = pins.map(pin => project(pin, scale));
  for (const marker of markers) {
    const x = marker.x - origin.x + width / 2;
    const y = marker.y - origin.y + height / 2;
    assert.ok(x >= 23.999 && x <= width - 23.999);
    assert.ok(y >= 39.999 && y <= height - 11.999);
  }
  const horizontalSpan = Math.max(...markers.map(pin => pin.x)) - Math.min(...markers.map(pin => pin.x));
  const verticalSpan = Math.max(...markers.map(pin => pin.y)) - Math.min(...markers.map(pin => pin.y));
  assert.ok(Math.abs(horizontalSpan - (width - 48)) < 1e-6 || Math.abs(verticalSpan - (height - 52)) < 1e-6);
  assert.ok(fitMarketPins(pins.slice(0, 2), width, height).zoom > zoom);
});

test('one pin is centered at maximum zoom and an empty list has no frame', () => {
  const { center, zoom } = fitMarketPins([boston], 320, 246);
  assert.equal(zoom, maxMapZoom);
  assert.ok(Math.abs(center.lat - boston.lat) < 1e-9);
  assert.ok(Math.abs(center.lng - boston.lng) < 1e-9);
  assert.equal(fitMarketPins([], 320, 246), null);
});

test('address-picker panning and pin selection work in Boston and retain Brazilian limits', () => {
  const scale = mapTileSize * 2 ** 14;
  const centerPixel = project(boston, scale);
  const movedPoint = unproject(centerPixel.x - 76, centerPixel.y + 24, scale);
  const movedCenter = clampMapCenter(movedPoint, 'US');
  assert.ok(Math.abs(movedCenter.lat - boston.lat) < 0.01);
  assert.notEqual(movedCenter.lng, boston.lng);
  assert.ok(validPoint(movedPoint, 'US'));
  assert.ok(validPoint(boston));

  const brasilia = { lat: -15.79, lng: -47.88 };
  assert.ok(validPoint(brasilia, 'BR'));
  assert.ok(!validPoint(boston, 'BR'));
  assert.deepEqual({ ...clampMapCenter(boston, 'BR') }, { lat: 6, lng: -71.06 });
  assert.deepEqual({ ...clampMapCenter({ lat: 90, lng: 185 }) }, { lat: 85, lng: 180 });
  assert.ok(!validPoint({ lat: NaN, lng: -71.06 }));
  assert.ok(!validPoint({ lat: 42.36, lng: Infinity }, 'US'));
  assert.ok(!validPoint({ lat: 42.36, lng: 181 }));
});

test('directions use the market country without changing coordinate-based links', () => {
  const brasiliaCity = { id: 5300108, name: 'Brasília', state: 'DF' };
  const cities = [bostonCity, brasiliaCity];
  const query = (cityId, address, point = null) =>
    new URL(mapsUrl({ cityId, address, point }, cities)).searchParams.get('query');

  assert.equal(query(bostonCity.id, '100 Hanover Street'), '100 Hanover Street, Boston, MA, United States');
  assert.equal(query(brasiliaCity.id, 'Praça dos Três Poderes'), 'Praça dos Três Poderes, Brasília, DF, Brasil');
  assert.equal(query(bostonCity.id, '100 Hanover Street', boston), '42.36,-71.06');
});
