import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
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

test('A used Google callback is cleared and prompts a fresh sign-in', () => {
  const { api, replaced } = browser('http://localhost:4826/?error=invalid_request&error_code=flow_state_already_used&error_description=State+has+already+been+used');
  assert.match(api.consumeOAuthError(), /Continuar com Google/);
  assert.equal(replaced(), '/');
  assert.equal(api.oauthRedirectTo(), 'http://localhost:4826/');
});

test('web Google login keeps the current origin and account chooser', async () => {
  const { api } = browser('https://comabem.example/app/?profile=market');
  let request;
  await api.startGoogleSignIn({ signInWithOAuth: async options => { request = options; return { error: null }; } });
  assert.equal(request.provider, 'google');
  assert.equal(request.options.redirectTo, 'https://comabem.example/app/');
  assert.equal(request.options.queryParams.prompt, 'select_account');
  assert.equal(request.options.skipBrowserRedirect, undefined);
});

const apiSource = await readFile(new URL('../src/circuito-api.ts', import.meta.url), 'utf8');
const apiCompiled = ts.transpileModule(apiSource, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;

function signInSettings(response) {
  const exports = {};
  const signal = new AbortController().signal;
  runInNewContext(apiCompiled, {
    exports, process: { env: {
      EXPO_PUBLIC_CIRCUITO_SUPABASE_URL: 'https://auth.example/',
      EXPO_PUBLIC_CIRCUITO_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
    } },
    require: name => ({
      '@supabase/supabase-js': { createClient: () => ({}) },
      'react-native': { Platform: { OS: 'ios' } },
    })[name] ?? {},
    fetch: async (url, options) => {
      assert.equal(url, 'https://auth.example/auth/v1/settings');
      assert.equal(options.headers.apikey, 'sb_publishable_fixture');
      assert.equal(options.signal, signal);
      return response;
    },
  });
  return exports.api.signInMethods(signal);
}

test('the login screen receives only the auth methods enabled on its backend', async () => {
  const qa = await signInSettings({ ok: true, json: async () => ({ external: { email: true, google: false, apple: false } }) });
  assert.deepEqual({ ...qa }, { email: true, google: false, apple: false });
  const production = await signInSettings({ ok: true, json: async () => ({ external: { email: true, google: true, apple: true } }) });
  assert.deepEqual({ ...production }, { email: true, google: true, apple: true });
});

test('invalid auth settings are reported for retry rather than enabling a provider', async () => {
  await assert.rejects(signInSettings({ ok: false }), /sign_in_methods_unavailable/);
  await assert.rejects(signInSettings({ ok: true, json: async () => ({ external: { google: true } }) }), /sign_in_methods_unavailable/);
});

const nativeSource = await readFile(new URL('../src/circuito-oauth.native.ts', import.meta.url), 'utf8');
const nativeCompiled = ts.transpileModule(nativeSource, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const nativeRedirect = 'app.circuito.feiras://auth/callback';
const { expo } = JSON.parse(await readFile(new URL('../app.json', import.meta.url), 'utf8'));
const googleUrl = 'https://comabem.example/auth/v1/authorize?provider=google';

function nativeApp({ initialUrl = null, browserResult, exchangeError = null }) {
  const api = {};
  const calls = { authorize: [], browser: [], exchange: [] };
  const modules = {
    'expo-crypto': {
      CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
      digest: (algorithm, bytes) => webcrypto.subtle.digest(algorithm, bytes),
      getRandomValues: values => webcrypto.getRandomValues(values),
    },
    'expo-web-browser': {
      openAuthSessionAsync: async (...args) => { calls.browser.push(args); return browserResult; },
    },
    'react-native': { Linking: { getInitialURL: async () => initialUrl } },
  };
  const sandbox = { exports: api, URL, URLSearchParams, TextEncoder, require: key => modules[key] };
  runInNewContext(nativeCompiled, sandbox);
  const auth = {
    signInWithOAuth: async options => {
      calls.authorize.push(options);
      const input = new TextEncoder().encode('test');
      const expected = await webcrypto.subtle.digest('SHA-256', input);
      assert.deepEqual(await sandbox.crypto.subtle.digest('SHA-256', input), expected);
      assert.equal(sandbox.crypto.getRandomValues(new Uint32Array(56)).length, 56);
      return { data: { url: googleUrl }, error: null };
    },
    exchangeCodeForSession: async (code, options) => {
      calls.exchange.push([code, options.flowId]);
      return { error: exchangeError };
    },
  };
  return { api, auth, calls };
}

test('Native Google login uses a browser callback and exchanges the PKCE code once', async () => {
  const url = nativeRedirect + '?code=test-code&sb_flow_id=flow-id-1';
  const { api, auth, calls } = nativeApp({ initialUrl: url, browserResult: { type: 'success', url } });
  assert.equal(expo.scheme, new URL(nativeRedirect).protocol.slice(0, -1));
  assert.equal(api.oauthAuthOptions.detectSessionInUrl, false);
  assert.equal(api.oauthAuthOptions.flowType, 'pkce');
  await api.startGoogleSignIn(auth);
  await api.restoreGoogleSignIn(auth);
  assert.equal(calls.authorize[0].provider, 'google');
  assert.equal(calls.authorize[0].options.redirectTo, nativeRedirect);
  assert.equal(calls.authorize[0].options.skipBrowserRedirect, true);
  assert.deepEqual(calls.browser, [[googleUrl, nativeRedirect]]);
  assert.deepEqual(calls.exchange, [['test-code', 'flow-id-1']]);
});

test('Native recovers a Google callback when the app starts from the redirect', async () => {
  const { api, auth, calls } = nativeApp({ initialUrl: nativeRedirect + '?code=restart-code' });
  await Promise.all([api.restoreGoogleSignIn(auth), api.restoreGoogleSignIn(auth)]);
  assert.deepEqual(calls.exchange, [['restart-code', undefined]]);
  assert.equal(calls.authorize.length, 0);
});

test('Native Google cancellation and unrelated URLs do not exchange a code', async () => {
  const canceled = nativeApp({ browserResult: { type: 'cancel' } });
  await assert.rejects(canceled.api.startGoogleSignIn(canceled.auth), /google_sign_in_canceled/);
  assert.deepEqual(canceled.calls.exchange, []);
  const consent = nativeApp({ browserResult: { type: 'success', url: nativeRedirect + '#error=access_denied' } });
  await assert.rejects(consent.api.startGoogleSignIn(consent.auth), /google_sign_in_canceled/);
  assert.deepEqual(consent.calls.exchange, []);
  const foreignUrl = 'app.circuito.feiras://auth/callback2?code=unrelated';
  const unrelated = nativeApp({ initialUrl: foreignUrl, browserResult: { type: 'success', url: foreignUrl } });
  await unrelated.api.restoreGoogleSignIn(unrelated.auth);
  await assert.rejects(unrelated.api.startGoogleSignIn(unrelated.auth), /google_sign_in_failed/);
  assert.deepEqual(unrelated.calls.exchange, []);
});

test('Native presents a retryable error when exchanging an expired callback', async () => {
  const url = nativeRedirect + '?code=expired-code';
  const { api, auth, calls } = nativeApp({
    browserResult: { type: 'success', url },
    exchangeError: { message: 'Expired auth code' },
  });
  await assert.rejects(api.startGoogleSignIn(auth), { message: 'google_sign_in_failed' });
  assert.deepEqual(calls.exchange, [['expired-code', undefined]]);
});
