// Browser-only OAuth configuration; native builds use circuito-oauth.ts.
export const oauthAuthOptions = { detectSessionInUrl: true, flowType: 'pkce' as const };
export function oauthRedirectTo() {
  return window.location.origin + window.location.pathname;
}
export function consumeOAuthError() {
  const url = new URL(window.location.href);
  const hash = new URLSearchParams(url.hash.slice(1));
  const error = url.searchParams.get('error') ?? hash.get('error');
  if (!error) return undefined;
  ['error', 'error_code', 'error_description'].forEach(key => url.searchParams.delete(key));
  if (hash.has('error')) url.hash = '';
  window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  return error === 'access_denied'
    ? 'O acesso com Google foi cancelado. Você pode tentar novamente.'
    : 'Não foi possível entrar com Google. Tente novamente.';
}
