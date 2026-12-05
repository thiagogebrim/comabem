import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const source = await readFile(new URL('../src/circuito-lineup.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const exports = {};
runInNewContext(compiled, { exports });

test('the Bento lineup ranks first appearances before repeats and uses distinct photos', () => {
  const vendor = (id, average, categories, photos, cover = null) => ({
    id, rating: { average }, category: categories[0], categories, photos, cover,
  });
  const clothingVendor = vendor('clothes', 5, ['clothing', 'crafts', 'retail', 'other'], ['lookbook', 'lookbook', 'rack'], 'storefront');
  const foodVendor = vendor('food', 4, ['food', 'retail'], ['stall', 'menu']);
  const marketVendors = [foodVendor, vendor('unrated', null, ['other'], []), clothingVendor,
    vendor('music', 4, ['music'], ['stage']), clothingVendor];

  const tiles = exports.lineupTiles(marketVendors);
  const cards = Array.from(tiles, ({ item, category, photo }) => [item.id, category, photo]);
  assert.deepEqual(cards, [
    ['clothes', 'clothing', 'lookbook'], ['food', 'food', 'stall'], ['music', 'music', 'stage'],
    ['unrated', 'other', undefined], ['clothes', 'crafts', 'rack'], ['clothes', 'retail', 'storefront'],
    ['clothes', 'other', undefined], ['food', 'retail', 'menu'],
  ]);
});
