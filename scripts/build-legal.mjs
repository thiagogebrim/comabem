import { cp, mkdir, writeFile } from 'node:fs/promises';

const {
  EXPO_PUBLIC_SUPABASE_URL: rawUrl,
  EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: publishableKey,
  EXPO_PUBLIC_SUPPORT_EMAIL: supportEmail,
  EVENTOS_OPERATOR: operator,
} = process.env;
const parsed = rawUrl && new URL(rawUrl);
const isAnon = publishableKey?.startsWith('sb_publishable_') ||
  (publishableKey?.startsWith('ey') &&
    JSON.parse(Buffer.from(publishableKey.split('.')[1], 'base64url')).role === 'anon');
if (!parsed || parsed.protocol !== 'https:' || !isAnon || !operator || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(supportEmail ?? '')) {
  throw new Error('Set the HTTPS Supabase URL, publishable key, support email, and EVENTOS_OPERATOR.');
}
const output = new URL('../dist/legal/', import.meta.url);
await mkdir(output, { recursive: true });
await cp(new URL('../legal/', import.meta.url), output, { recursive: true });
await writeFile(new URL('config.json', output), JSON.stringify({
  supabaseUrl: parsed.origin, publishableKey, supportEmail, operator,
}));

