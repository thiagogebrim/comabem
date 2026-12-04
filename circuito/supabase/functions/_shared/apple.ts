const appleOrigin = 'https://appleid.apple.com';
const clientId = 'app.circuito.feiras';
const encode = new TextEncoder();

function base64Url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const jwtPart = (data: unknown) => base64Url(encode.encode(JSON.stringify(data)));

async function clientSecret() {
  const teamId = Deno.env.get('CIRCUITO_APPLE_TEAM_ID');
  const keyId = Deno.env.get('CIRCUITO_APPLE_KEY_ID');
  const privateKey = Deno.env.get('CIRCUITO_APPLE_SIGNING_KEY');
  if (!teamId || !keyId || !privateKey) throw new Error('Apple credentials are incomplete');
  const key = await crypto.subtle.importKey(
    'pkcs8', Uint8Array.from(atob(privateKey), byte => byte.charCodeAt(0)),
    { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'],
  );
  const now = Math.floor(Date.now() / 1000);
  const header = jwtPart({ alg: 'ES256', kid: keyId });
  const payload = jwtPart({ iss: teamId, sub: clientId, aud: appleOrigin, iat: now, exp: now + 300 });
  const data = header + '.' + payload;
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, encode.encode(data));
  return data + '.' + base64Url(new Uint8Array(signature));
}

async function appleRequest(endpoint: 'token' | 'revoke', data: Record<string, string>) {
  return fetch(appleOrigin + '/auth/' + endpoint, {
    method: 'POST',
    body: new URLSearchParams({ client_id: clientId, client_secret: await clientSecret(), ...data }),
    signal: AbortSignal.timeout(10000),
  });
}

export async function appleRefreshToken(code: string, subjects: string[]) {
  const response = await appleRequest('token', { grant_type: 'authorization_code', code });
  if (!response.ok) throw new Error('Apple authorization exchange failed');
  const { id_token: idToken, refresh_token: refreshToken } = await response.json();
  if (typeof idToken !== 'string' || typeof refreshToken !== 'string' || !refreshToken) {
    throw new Error('Apple authorization is incomplete');
  }
  // The ID token comes directly from Apple's token endpoint, never from the caller.
  const payload = idToken.split('.')[1]?.replace(/-/g, '+').replace(/_/g, '/');
  if (!payload) throw new Error('Apple authorization is invalid');
  const claims = JSON.parse(atob(payload));
  if (claims.iss !== appleOrigin || claims.aud !== clientId ||
      typeof claims.sub !== 'string' || !subjects.includes(claims.sub)) {
    throw new Error('Apple authorization does not match this account');
  }
  return refreshToken;
}

export async function revokeAppleAuthorization(token: string) {
  const response = await appleRequest('revoke', { token, token_type_hint: 'refresh_token' });
  if (!response.ok) throw new Error('Apple authorization revocation failed');
}
