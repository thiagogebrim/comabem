import { appleRefreshToken } from '../_shared/apple.ts';

const baseUrl = Deno.env.get('SUPABASE_URL');
const publicKey = Deno.env.get('SUPABASE_ANON_KEY');
const secret = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

Deno.serve(async request => {
  if (request.method !== 'POST') return new Response(null, { status: 405 });
  if (!baseUrl || !publicKey || !secret) return new Response(null, { status: 503 });
  const bearer = request.headers.get('authorization');
  if (!bearer?.startsWith('Bearer ')) return new Response(null, { status: 401 });
  const body = await request.json().catch(() => null);
  const code = body?.code;
  if (typeof code !== 'string' || !code || code.length > 4096) return new Response(null, { status: 400 });

  try {
    const userResponse = await fetch(baseUrl + '/auth/v1/user', {
      headers: { apikey: publicKey, Authorization: bearer },
    });
    if (!userResponse.ok) return new Response(null, { status: 401 });
    const user = await userResponse.json();
    const subjects = (user.identities ?? []).flatMap((identity: {
      provider: string; identity_data?: { sub?: string };
    }) => identity.provider === 'apple' && identity.identity_data?.sub ? [identity.identity_data.sub] : []);
    if (typeof user.id !== 'string' || !user.email_confirmed_at || subjects.length === 0) {
      return new Response(null, { status: 403 });
    }
    const token = await appleRefreshToken(code, subjects);
    const saved = await fetch(baseUrl + '/rest/v1/rpc/circuito_save_apple_authorization', {
      method: 'POST',
      headers: { apikey: secret, Authorization: 'Bearer ' + secret, 'content-type': 'application/json' },
      body: JSON.stringify({ p_user: user.id, p_token: token }),
    });
    return new Response(null, { status: saved.ok ? 204 : 503 });
  } catch {
    return new Response(null, { status: 503 });
  }
});
