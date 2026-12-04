import { revokeAppleAuthorization } from '../_shared/apple.ts';

const legalOrigin = Deno.env.get('CIRCUITO_LEGAL_ORIGIN');
const webOrigin = Deno.env.get('CIRCUITO_WEB_ORIGIN');
const baseUrl = Deno.env.get('SUPABASE_URL');
const publicKey = Deno.env.get('SUPABASE_ANON_KEY');
const secret = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

Deno.serve(async request => {
  const requestOrigin = request.headers.get('origin');
  const headers = new Headers({ 'Cache-Control': 'no-store', Vary: 'Origin' });
  const allowedOrigin = requestOrigin && (requestOrigin === legalOrigin || requestOrigin === webOrigin ||
    (baseUrl === 'http://kong:8000' && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(requestOrigin)));
  if (allowedOrigin) {
    headers.set('Access-Control-Allow-Origin', requestOrigin);
    headers.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
    headers.set('Access-Control-Allow-Headers', 'authorization, apikey, content-type, x-client-info, x-supabase-api-version');
  }
  const response = (status: number, error?: string) => {
    if (error) {
      headers.set('Content-Type', 'application/json');
      return new Response(JSON.stringify({ error }), { status, headers });
    }
    return new Response(null, { status, headers });
  };
  if (requestOrigin && !allowedOrigin) return response(403, 'origin_not_allowed');
  if (request.method === 'OPTIONS') return response(204);
  if (request.method !== 'POST') return response(405, 'method_not_allowed');
  if (!baseUrl || !publicKey || !secret) return response(500, 'configuration_required');

  const bearer = request.headers.get('authorization');
  if (!bearer?.startsWith('Bearer ')) return response(401, 'authentication_required');
  const body = await request.json().catch(() => null);
  if (body?.confirm !== true) return response(400, 'confirmation_required');

  try {
    const result = await fetch(baseUrl + '/auth/v1/user', {
      headers: { apikey: publicKey, Authorization: bearer },
    });
    if (!result.ok) return response(401, 'authentication_required');
    const { id, email_confirmed_at, identities } = await result.json();
    if (typeof id !== 'string' || !email_confirmed_at) return response(401, 'authentication_required');

    const adminHeaders = { apikey: secret, Authorization: 'Bearer ' + secret, 'Content-Type': 'application/json' };
    if (Array.isArray(identities) && identities.some(identity => identity.provider === 'apple')) {
      const authorization = await fetch(baseUrl + '/rest/v1/rpc/circuito_apple_authorization', {
        method: 'POST', headers: adminHeaders, body: JSON.stringify({ p_user: id }),
      });
      if (!authorization.ok) return response(503, 'deletion_failed');
      const token = await authorization.json();
      if (typeof token === 'string' && token) await revokeAppleAuthorization(token);
    }

    const deletion = await fetch(baseUrl + '/auth/v1/admin/users/' + encodeURIComponent(id), {
      method: 'DELETE',
      headers: adminHeaders,
      body: JSON.stringify({ should_soft_delete: false }),
    });
    if (deletion.ok || deletion.status === 404) return response(204);
    console.error('Account deletion failed', deletion.status);
    return response(503, 'deletion_failed');
  } catch {
    return response(503, 'deletion_failed');
  }
});

