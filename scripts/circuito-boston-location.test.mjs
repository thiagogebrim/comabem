import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

test('GPS resolves points inside Boston without assigning adjacent or distant cities to Boston', async () => {
  const source = await readFile(new URL('../src/locations.ts', import.meta.url), 'utf8');
  const boundary = JSON.parse(await readFile(new URL('../src/boston-boundary.json', import.meta.url), 'utf8'));
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText;
  const boston = { id: 102507000, name: 'Boston', state: 'MA', country: 'US' };
  const exports = {};
  runInNewContext(compiled, { exports, require: name => {
    if (name === './boston-boundary.json') return boundary;
    if (name === './municipalities.json') return [];
    if (name === './model') return { bostonCity: boston };
    throw new Error(name);
  } });
  assert.equal(exports.cityAtDevicePoint({ lat: 42.355, lng: -71.065 }), boston);
  assert.equal(exports.cityAtDevicePoint({ lat: 42.375, lng: -71.033 }), boston);
  assert.equal(exports.cityAtDevicePoint({ lat: 42.374, lng: -71.110 }), undefined);
  assert.equal(exports.cityAtDevicePoint({ lat: 40.713, lng: -74.006 }), undefined);
});
