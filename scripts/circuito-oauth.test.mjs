import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import ts from 'typescript';

const source = await readFile(new URL('../src/circuito-oauth.web.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
function browser(href) {
  const url = new URL(href);
  const exports = {};
  let replaced;
  runInNewContext(compiled, { exports, URL, URLSearchParams, window: {
    location: { href, origin: url.origin, pathname: url.pathname },
    history: { replaceState: (_, __, value) => { replaced = value; } },
  } });
  return { api: exports, replaced: () => replaced };
}

test('Google redirect returns to this deployment without copying query parameters', () => {
  const { api } = browser('https://comabem.example/app/?next=https://other.example');
  assert.equal(api.oauthRedirectTo(), 'https://comabem.example/app/');
  assert.equal(api.oauthAuthOptions.flowType, 'pkce');
  assert.equal(api.oauthAuthOptions.detectSessionInUrl, true);
});

test('Google cancellation displays a friendly error and removes callback errors', () => {
  const view = browser('https://comabem.example/?error=access_denied&error_description=private&keep=1');
  assert.match(view.api.consumeOAuthError(), /cancelado/);
  assert.equal(view.replaced(), '/?keep=1');
  const hash = browser('https://comabem.example/#error=server_error&error_description=private');
  assert.match(hash.api.consumeOAuthError(), /Google/);
  assert.equal(hash.replaced(), '/');
  assert.equal(browser('https://comabem.example/?code=example').api.consumeOAuthError(), undefined);
});
