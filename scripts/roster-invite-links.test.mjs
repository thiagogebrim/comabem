import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const compiled = ts.transpileModule(await readFile(new URL('../src/roster-invite-links.ts', import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText;
const token = 'a'.repeat(64);
function harness(platform = 'web') {
  const exports = {}, storage = new Map();
  const store = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) };
  runInNewContext(compiled, { exports, URL, Date, window: { sessionStorage: store }, require: name => {
    if (name === 'react-native') return { Platform: { OS: platform } };
    if (name === '@react-native-async-storage/async-storage') return store;
    throw new Error(name);
  } });
  return { api: exports, storage };
}

test('invite scanner accepts official HTTPS links and rejects unrelated origins and malformed tokens', () => {
  const { api } = harness();
  const link = api.inviteUrl(token);
  assert.equal(api.inviteToken(link), token);
  assert.equal(api.inviteToken(link + '/'), token);
  for (const bad of [link.replace('https:', 'http:'), link.replace('.pages.dev', '.pages.dev.evil.example'),
    link.replace('/convites/', '/other/'), link.slice(0, -1), 'javascript:alert(1)', token, link + '/extra']) {
    assert.equal(api.inviteToken(bad), undefined, bad);
  }
  assert.equal(api.inviteToken('http://127.0.0.1:4321/convites/' + token, 'http://127.0.0.1:4321'), token);
});

for (const platform of ['web', 'android', 'ios']) {
  test(`${platform} preserves an invite through sign-in and discards expired or invalid saved links`, async () => {
    const { api, storage } = harness(platform);
    await api.rememberInviteLink(token);
    assert.equal(await api.restoreInviteLink(), token);
    const key = [...storage.keys()][0];
    storage.set(key, JSON.stringify({ token, until: Date.now() - 1 }));
    assert.equal(await api.restoreInviteLink(), undefined);
    assert.equal(storage.size, 0);
    storage.set(key, JSON.stringify({ token: 'invalid', until: Date.now() + 60000 }));
    assert.equal(await api.restoreInviteLink(), undefined);
    storage.set(key, 'broken-json');
    assert.equal(await api.restoreInviteLink(), undefined);
    await api.rememberInviteLink(token);
    await api.rememberInviteLink();
    assert.equal(await api.restoreInviteLink(), undefined);
  });
}
