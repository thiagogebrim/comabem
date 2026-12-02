import type { SupabaseClient } from '@supabase/supabase-js';
import { CryptoDigestAlgorithm, digest, getRandomValues } from 'expo-crypto';
import { openAuthSessionAsync } from 'expo-web-browser';
import { Linking } from 'react-native';

type Auth = SupabaseClient['auth'];
const redirectTo = 'app.circuito.feiras://auth/callback';
export const oauthAuthOptions = { detectSessionInUrl: false, flowType: 'pkce' as const };
export function consumeOAuthError(): undefined { return undefined; }

function enablePkce() {
  // Supply the Web Crypto operations Supabase uses to generate an S256 challenge on Hermes.
  if (!globalThis.crypto) Object.defineProperty(globalThis, 'crypto', { value: {}, configurable: true });
  const crypto = globalThis.crypto;
  if (!crypto.getRandomValues) Object.defineProperty(crypto, 'getRandomValues', { value: getRandomValues, configurable: true });
  if (!crypto.subtle) Object.defineProperty(crypto, 'subtle', { value: {}, configurable: true });
  if (!crypto.subtle.digest) Object.defineProperty(crypto.subtle, 'digest', {
    value: (algorithm: string, bytes: BufferSource) => {
      if (algorithm !== 'SHA-256') throw new Error('Unsupported digest algorithm');
      return digest(CryptoDigestAlgorithm.SHA256, bytes);
    },
    configurable: true,
  });
  if (typeof TextEncoder !== 'function') throw new Error('google_sign_in_failed');
}

let lastExchange: { code: string; result: Promise<void> } | undefined;

function isGoogleCallback(url: string) {
  return url.split(/[?#]/, 1)[0] === redirectTo;
}

async function completeGoogleSignIn(auth: Auth, url: string) {
  if (!isGoogleCallback(url)) throw new Error('google_sign_in_failed');
  const { searchParams, hash } = new URL(url);
  const error = searchParams.get('error') ?? new URLSearchParams(hash.slice(1)).get('error');
  if (error) throw new Error(error === 'access_denied' ? 'google_sign_in_canceled' : 'google_sign_in_failed');

  const code = searchParams.get('code');
  if (!code) throw new Error('google_sign_in_failed');
  if (lastExchange?.code === code) return lastExchange.result;

  const flowId = searchParams.get('sb_flow_id') ?? undefined;
  const result = auth.exchangeCodeForSession(code, { flowId }).then(({ error: exchangeError }) => {
    if (exchangeError) throw new Error('google_sign_in_failed');
  });
  lastExchange = { code, result };
  return result;
}

export async function startGoogleSignIn(auth: Auth) {
  enablePkce();
  const { data, error } = await auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo, skipBrowserRedirect: true, queryParams: { prompt: 'select_account' } },
  });
  if (error) throw error;
  if (!data.url) throw new Error('google_sign_in_failed');

  const result = await openAuthSessionAsync(data.url, redirectTo);
  if (result.type === 'cancel' || result.type === 'dismiss') throw new Error('google_sign_in_canceled');
  if (result.type !== 'success') throw new Error('google_sign_in_failed');
  await completeGoogleSignIn(auth, result.url);
}

export async function restoreGoogleSignIn(auth: Auth) {
  const url = await Linking.getInitialURL();
  if (url && isGoogleCallback(url)) await completeGoogleSignIn(auth, url);
}
