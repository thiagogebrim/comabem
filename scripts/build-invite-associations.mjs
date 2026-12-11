import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const team = process.env.COMABEM_APPLE_TEAM_ID?.trim();
const fingerprints = process.env.COMABEM_ANDROID_APP_SIGNING_SHA256?.split(',').map(value => value.trim().toUpperCase());
if (!team || !/^[A-Z0-9]{10}$/.test(team)) throw new Error('Set COMABEM_APPLE_TEAM_ID to the Apple Developer team ID.');
if (!fingerprints?.length || fingerprints.some(value => !/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(value))) {
  throw new Error('Set COMABEM_ANDROID_APP_SIGNING_SHA256 to the Play app-signing certificate fingerprint.');
}

const app = 'app.circuito.feiras';
const directory = resolve(process.argv[2] ?? 'dist', '.well-known');
await mkdir(directory, { recursive: true });
await Promise.all([
  writeFile(resolve(directory, 'apple-app-site-association'), JSON.stringify({
    applinks: { apps: [], details: [{ appID: team + '.' + app, paths: ['/convites/*'] }] },
  }, null, 2) + '\n'),
  writeFile(resolve(directory, 'assetlinks.json'), JSON.stringify([{
    relation: ['delegate_permission/common.handle_all_urls'],
    target: { namespace: 'android_app', package_name: app, sha256_cert_fingerprints: [...new Set(fingerprints)] },
  }], null, 2) + '\n'),
]);
