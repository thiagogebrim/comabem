import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { validateTargets, verifyBuild, findTestFlightBuild, PROJECT_ID } from './mobile-release.mjs';
const { limitAppleTokenLifetime } = createRequire(import.meta.url)('./eas-ci.cjs');
const sha = 'a'.repeat(40);
const build = { id: 'cf2d3abd-14be-4320-98e3-70841b6908a8', app: { id: PROJECT_ID }, appIdentifier: 'app.circuito.feiras',
  platform: 'IOS', status: 'FINISHED', distribution: 'STORE', buildProfile: 'beta',
  gitCommitHash: sha, appVersion: '1.0.1', appBuildVersion: '28' };

test('testing release refuses production track and unexpected tester groups', () => {
  const config = JSON.parse(readFileSync(new URL('../eas.json', import.meta.url)));
  validateTargets(config);
  config.submit['closed-testing'].android.track = 'production';
  assert.throws(() => validateTargets(config));
  config.submit['closed-testing'].android.track = 'alpha';
  config.submit['closed-testing'].ios.groups = ['Another group'];
  assert.throws(() => validateTargets(config));
});
test('submission only accepts a finished store build of the tested commit and project', () => {
  assert.equal(verifyBuild(build, 'ios', sha), build);
  for (const change of [{ gitCommitHash: 'b'.repeat(40) }, { status: 'IN_QUEUE' },
    { app: { id: 'other' } }, { appIdentifier: 'wrong.app' }, { platform: 'ANDROID' }, { distribution: 'INTERNAL' }]) {
    assert.throws(() => verifyBuild({ ...build, ...change }, 'ios', sha));
  }
});
test('TestFlight lookup matches both app version and build number', () => {
  const wanted = { appVersion: '1.0.1', buildNumber: '28' };
  const status = { ios: { ascAppIdentifier: '6842752748', testFlightBuilds: [
    { appVersion: '1.0.0', buildNumber: '28' }, wanted] } };
  assert.equal(findTestFlightBuild(status, build), wanted);
  assert.throws(() => findTestFlightBuild({ ios: { ascAppIdentifier: 'other' } }, build));
});
test('Apple token compatibility fix preserves credentials and shortens only long lifetimes', async () => {
  class Token { static async sign(options) { return options; } }
  limitAppleTokenLifetime(Token);
  const options = { key: 'test-only', issuerId: 'issuer', keyId: 'id', duration: 1200 };
  assert.deepEqual(await Token.sign(options), { ...options, duration: 300 });
  assert.equal(options.duration, 1200);
  assert.equal((await Token.sign({ ...options, duration: 60 })).duration, 60);
});
