export const oauthAuthOptions = { detectSessionInUrl: false, flowType: 'pkce' as const };
export function oauthRedirectTo(): string {
  throw new Error('google_web_only');
}
export function consumeOAuthError(): string | undefined { return undefined; }
