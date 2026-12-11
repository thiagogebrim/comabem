import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const compiled = ts.transpileModule(await readFile(new URL('../src/rating-push.native.ts', import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText;
function harness({ granted = false, canAskAgain = true, grantOnRequest = false } = {}) {
  const exports = {}, stored = new Map(), calls = { requests: 0, tokens: 0, channels: [], saves: [] };
  let permission = { granted, canAskAgain };
  const modules = {
    'react-native': { Platform: { OS: 'android' }, AppState: {} },
    '@react-native-async-storage/async-storage': {
      getItem: async key => stored.get(key) ?? null, setItem: async (key, value) => stored.set(key, value),
      removeItem: async key => stored.delete(key),
    },
    'expo-constants': { expoConfig: { extra: { androidRatingPush: true, eas: { projectId: 'qa' } } } },
    'expo-crypto': { randomUUID: () => 'qa-installation' },
    'expo-notifications': {
      AndroidImportance: { HIGH: 4 }, setNotificationHandler() {},
      getPermissionsAsync: async () => permission,
      requestPermissionsAsync: async () => { calls.requests++; return permission = { granted: grantOnRequest, canAskAgain: false }; },
      setNotificationChannelAsync: async (id, options) => calls.channels.push({ id, ...options }),
      getExpoPushTokenAsync: async () => { calls.tokens++; return { data: 'qa-push-token' }; },
    },
    './circuito-api': { api: {
      configurePushAlerts: async (...args) => calls.saves.push(args),
      pushAlertPreferences: async () => [],
    } },
  };
  runInNewContext(compiled, { exports, require: name => {
    if (!(name in modules)) throw new Error(name);
    return modules[name];
  } });
  return { api: exports, calls };
}

test('denied alert permission permits setup to continue without registering a push token', async () => {
  const { api, calls } = harness();
  assert.equal(await api.savePushAlerts('vendor', 'vendor', 'en', ['application_approved'], true), false);
  assert.equal(calls.requests, 1);
  assert.equal(calls.tokens, 0);
  assert.equal(calls.saves.length, 0);
});
test('permanently denied alerts do not repeat the device prompt', async () => {
  const { api, calls } = harness({ canAskAgain: false });
  assert.equal(await api.savePushAlerts('admin', 'admin', 'pt-BR', ['application_received'], true), false);
  assert.equal(calls.requests, 0);
});
test('enabling alerts configures the selected Android channels and saves the recipient and role', async () => {
  const { api, calls } = harness({ grantOnRequest: true });
  assert.equal(await api.savePushAlerts('admin', 'admin', 'pt-BR', ['application_received'], true), true);
  assert.equal(calls.requests, 1);
  assert.equal(calls.channels[0].id, 'application-received');
  assert.equal(calls.channels[0].name, 'Inscrições pendentes');
  assert.equal(calls.tokens, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(calls.saves)), [['qa-installation', 'admin', 'admin', 'pt-BR', ['application_received'], 'qa-push-token']]);
});
test('turning off alerts never asks for device permission or obtains another push token', async () => {
  const { api, calls } = harness();
  assert.equal(await api.savePushAlerts('vendor', 'vendor', 'en', [], false), true);
  assert.equal(calls.requests, 0);
  assert.equal(calls.tokens, 0);
  assert.equal(calls.saves.length, 1);
  assert.equal(calls.saves[0][5], null);
});
