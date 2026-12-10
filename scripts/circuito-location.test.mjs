import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const source = await readFile(new URL('../src/circuito-location.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText;
const coords = { latitude: 42.36, longitude: -71.06 };
const expectedPoint = { lat: coords.latitude, lng: coords.longitude };

function locationReader(platform, { window, navigator, native, timers = { setTimeout, clearTimeout } } = {}) {
  const exports = {};
  runInNewContext(compiled, { exports, window, navigator, ...timers, require: name => {
    if (name === 'expo-location') return native;
    if (name === 'react-native') return { Platform: { OS: platform } };
    throw new Error(name);
  } });
  return exports.readDevicePoint;
}

test('a stalled native position fix releases discovery so the user can choose a city', async () => {
  const timeout = Promise.withResolvers();
  const read = locationReader('android', {
    native: {
      Accuracy: { Balanced: 3 },
      getForegroundPermissionsAsync: async () => ({ granted: true }),
      hasServicesEnabledAsync: async () => true,
      getCurrentPositionAsync: () => new Promise(() => {}),
    },
    timers: {
      setTimeout(callback, delay) { assert.equal(delay, 12_000); timeout.resolve(callback); return 1; },
      clearTimeout(id) { assert.equal(id, 1); },
    },
  });
  const pending = read();
  (await timeout.promise)();
  await assert.rejects(pending, /Não foi possível localizar/);
});

function browserReader(navigator, secure = true) {
  return locationReader('web', { window: { isSecureContext: secure }, navigator });
}

test('browser location can ask normally and preserves the permission and unavailable errors', async () => {
  const browser = browserReader({
    permissions: { query: () => assert.fail('Explicit location should use the browser prompt directly') },
    geolocation: { getCurrentPosition: (resolve, _reject, options) => {
      assert.equal(options.maximumAge, 0);
      assert.equal(options.timeout, 12_000);
      resolve({ coords });
    } },
  });
  assert.deepEqual({ ...await browser() }, expectedPoint);

  for (const [code, message] of [[1, /Permita o acesso/], [3, /Não foi possível localizar/]]) {
    const refused = browserReader({ geolocation: { getCurrentPosition: (_resolve, reject) => reject({ code }) } });
    await assert.rejects(refused(), message);
  }
  await assert.rejects(browserReader({}, false)(), /precisa de uma página HTTPS/);
});

test('browser refresh skips geolocation unless its permission is already granted', async () => {
  const geolocation = { getCurrentPosition: () => assert.fail('A refresh must not trigger the permission prompt') };
  const unknownPermission = [undefined, ...['prompt', 'denied'].map(state => ({ query: async () => ({ state }) })), {
    query: async () => { throw new Error('Permission descriptor unavailable'); },
  }];
  for (const permissions of unknownPermission) {
    assert.equal(await browserReader({ geolocation, permissions })({ requestPermission: false }), undefined);
  }
  assert.equal(await browserReader({ geolocation }, false)({ requestPermission: false }), undefined);
});

test('browser refresh reads a fresh fix when granted and returns no replacement on failure', async () => {
  let failed = false;
  const browser = browserReader({
    permissions: { query: async ({ name }) => {
      assert.equal(name, 'geolocation');
      return { state: 'granted' };
    } },
    geolocation: { getCurrentPosition: (resolve, reject, options) => {
      assert.equal(options.maximumAge, 0);
      assert.equal(options.timeout, 12_000);
      if (failed) reject({ code: 3 });
      else resolve({ coords });
    } },
  });
  assert.deepEqual({ ...await browser({ requestPermission: false }) }, expectedPoint);
  failed = true;
  assert.equal(await browser({ requestPermission: false }), undefined);
});

function nativeReader({ granted, canAskAgain = false, servicesEnabled = true, askGrants = granted, fails = false }) {
  const calls = [];
  const native = {
    Accuracy: { Balanced: 3 },
    getForegroundPermissionsAsync: async () => {
      calls.push('check');
      return { granted, canAskAgain };
    },
    requestForegroundPermissionsAsync: async () => {
      calls.push('request');
      return { granted: askGrants };
    },
    hasServicesEnabledAsync: async () => {
      calls.push('services');
      return servicesEnabled;
    },
    getCurrentPositionAsync: async options => {
      assert.equal(options.accuracy, native.Accuracy.Balanced);
      calls.push(['read', options.mayShowUserSettingsDialog]);
      if (fails) throw new Error('No provider fix');
      return { coords };
    },
  };
  return { read: locationReader('android', { native }), calls };
}

test('native initial location requests permission only when it can still be granted', async () => {
  const initial = nativeReader({ granted: false, canAskAgain: true, askGrants: true });
  assert.deepEqual({ ...await initial.read() }, expectedPoint);
  assert.deepEqual(initial.calls, ['check', 'request', 'services', ['read', true]]);

  const alreadyGranted = nativeReader({ granted: true });
  assert.deepEqual({ ...await alreadyGranted.read() }, expectedPoint);
  assert.deepEqual(alreadyGranted.calls, ['check', 'services', ['read', true]]);

  const permanentlyDenied = nativeReader({ granted: false });
  await assert.rejects(permanentlyDenied.read(), /Permita o acesso/);
  assert.deepEqual(permanentlyDenied.calls, ['check']);
});

test('native refresh avoids both permission and provider prompts', async () => {
  const canPrompt = nativeReader({ granted: false, canAskAgain: true });
  assert.equal(await canPrompt.read({ requestPermission: false }), undefined);
  assert.deepEqual(canPrompt.calls, ['check']);

  const granted = nativeReader({ granted: true });
  assert.deepEqual({ ...await granted.read({ requestPermission: false }) }, expectedPoint);
  assert.deepEqual(granted.calls, ['check', 'services', ['read', false]]);

  const disabled = nativeReader({ granted: true, servicesEnabled: false });
  assert.equal(await disabled.read({ requestPermission: false }), undefined);
  assert.deepEqual(disabled.calls, ['check', 'services']);
  await assert.rejects(disabled.read(), /Ative a localização/);

  const unavailable = nativeReader({ granted: true, fails: true });
  assert.equal(await unavailable.read({ requestPermission: false }), undefined);
  await assert.rejects(unavailable.read(), /Não foi possível localizar/);
});
