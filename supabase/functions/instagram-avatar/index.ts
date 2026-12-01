const supabaseUrl = Deno.env.get('SUPABASE_URL');
const publicKey = Deno.env.get('SUPABASE_ANON_KEY');
const metaToken = Deno.env.get('EVENTOS_META_ACCESS_TOKEN');
const metaAccount = Deno.env.get('EVENTOS_META_IG_USER_ID');
const metaVersion = Deno.env.get('EVENTOS_META_GRAPH_VERSION') ?? 'v27.0';
const allowedImageTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
const maxImageBytes = 2_000_000;
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Cache-Control': 'no-store',
};

const fail = (status: number, error: string) => Response.json({ error }, { status, headers: cors });

async function readImage(response: Response) {
  if (Number(response.headers.get('content-length')) > maxImageBytes || !response.body) throw new Error('image_size');
  const reader = response.body.getReader();
  let length = 0;
  const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      length += chunk.value.length;
      if (length > maxImageBytes) throw new Error('image_size');
      chunks.push(chunk.value);
    }
  } catch (failure) {
    await reader.cancel().catch(() => undefined);
    throw failure;
  } finally {
    reader.releaseLock();
  }
  if (!length) throw new Error('image_size');
  const output = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  let binary = '';
  for (let index = 0; index < output.length; index += 8192) binary += String.fromCharCode(...output.subarray(index, index + 8192));
  return btoa(binary);
}

async function fetchAvatar(address: unknown) {
  if (typeof address !== 'string') return;
  const url = new URL(address);
  const host = url.hostname.toLowerCase();
  if (url.protocol !== 'https:' || url.port || url.username || url.password ||
      !['cdninstagram.com', 'fbcdn.net'].some(domain => host === domain || host.endsWith('.' + domain))) return;
  const avatar = await fetch(url, { signal: AbortSignal.timeout(8_000), redirect: 'error' });
  const mime = avatar.headers.get('content-type')?.split(';', 1)[0].toLowerCase() ?? '';
  if (!avatar.ok || !allowedImageTypes.has(mime)) return;
  return 'data:' + mime + ';base64,' + await readImage(avatar);
}

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (request.method !== 'POST') return fail(405, 'method_not_allowed');
  const bearer = request.headers.get('authorization');
  if (!bearer?.startsWith('Bearer ')) return fail(401, 'authentication_required');
  if (!supabaseUrl || !publicKey || !metaToken || !metaAccount || !/^\d+$/.test(metaAccount) || !/^v\d+\.\d+$/.test(metaVersion)) {
    return fail(503, 'instagram_import_unconfigured');
  }
  const body = await request.json().catch(() => null);
  const username = body?.username;
  if (typeof username !== 'string' || !/^[A-Za-z0-9._]{1,30}$/.test(username)) return fail(400, 'invalid_instagram');
  try {
    const claim = await fetch(supabaseUrl + '/rest/v1/rpc/claim_instagram_import', {
      method: 'POST', body: '{}',
      headers: { apikey: publicKey, Authorization: bearer, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(5_000),
    });
    if (!claim.ok) {
      const result = await claim.json().catch(() => null);
      if (result?.message === 'instagram_import_limit') return fail(429, 'instagram_import_limit');
      return fail(403, 'account_unavailable');
    }

    const graph = new URL('https://graph.facebook.com/' + metaVersion + '/' + metaAccount);
    graph.searchParams.set('fields', 'business_discovery.username(' + username + '){name,biography,profile_picture_url}');
    const discovery = await fetch(graph, {
      headers: { Authorization: 'Bearer ' + metaToken }, signal: AbortSignal.timeout(8_000), redirect: 'error',
    });
    if (!discovery.ok) return fail(422, 'instagram_profile_unavailable');
    const { business_discovery: profile } = await discovery.json();
    const name = typeof profile?.name === 'string' ? profile.name.replace(/\s+/g, ' ').trim().slice(0, 80) : '';
    const biography = typeof profile?.biography === 'string' ? profile.biography.trim().slice(0, 1000) : '';
    const image = await fetchAvatar(profile?.profile_picture_url).catch(() => undefined);
    if (!image && !name && !biography) return fail(422, 'instagram_profile_unavailable');
    return Response.json({ name: name || undefined, biography: biography || undefined, image }, { headers: cors });
  } catch {
    return fail(422, 'instagram_profile_unavailable');
  }
});
