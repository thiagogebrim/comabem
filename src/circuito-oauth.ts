import type { SupabaseClient } from '@supabase/supabase-js';

type Auth = SupabaseClient['auth'];

export const oauthAuthOptions = { detectSessionInUrl: false, flowType: 'pkce' as const };
export const startGoogleSignIn: (auth: Auth) => Promise<void> = async () => {
  throw new Error('google_web_only');
};
export const restoreGoogleSignIn: (auth: Auth) => Promise<void> = async () => {};
export function consumeOAuthError(): string | undefined { return undefined; }
