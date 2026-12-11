import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { appendFile, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

export const PROJECT_ID = 'f2415387-f3bf-4a92-8999-5b12d8fda160';
const APP_ID = '6842752748';
const wrapper = fileURLToPath(new URL('./eas-ci.cjs', import.meta.url));

export function validateTargets(config) {
  assert.equal(config.cli.appVersionSource, 'remote');
  assert.equal(config.build.beta.distribution, 'store');
  assert.equal(config.build.beta.environment, 'preview');
  assert.equal(config.build.beta.autoIncrement, true);
  assert.equal(config.submit['closed-testing'].ios.ascAppId, APP_ID);
  assert.deepEqual(config.submit['closed-testing'].ios.groups, ['ComaBem iPhone QA']);
  assert.equal(config.submit['closed-testing'].android.track, 'alpha');
  assert.equal(config.submit['closed-testing'].android.releaseStatus, 'completed');
}

export function verifyBuild(build, platform, sha) {
  assert.match(build.id, /^[0-9a-f-]{36}$/i);
  assert.equal(build.app?.id, PROJECT_ID, 'Wrong Expo project');
  assert.equal(build.appIdentifier, 'app.circuito.feiras', 'Wrong application identifier');
  assert.equal(build.platform, platform.toUpperCase(), 'Wrong platform');
  assert.equal(build.status, 'FINISHED', 'Build is not finished');
  assert.equal(build.distribution, 'STORE', 'Not a store build');
  assert.equal(build.buildProfile, 'beta', 'Wrong build profile');
  assert.equal(build.gitCommitHash, sha, 'Build does not match the tested GitHub commit');
  assert.ok(build.appVersion && build.appBuildVersion, 'Missing native version');
  return build;
}

export function findTestFlightBuild(status, build) {
  assert.equal(status.ios?.ascAppIdentifier, APP_ID, 'Wrong Apple app');
  return status.ios.testFlightBuilds.find(item =>
    item.buildNumber === build.appBuildVersion && item.appVersion === build.appVersion);
}

// Capture CLI output in memory: raw JSON can contain signed download URLs.
// Only emit selected identifiers/status fields to Actions logs and summaries.
async function eas(args, json = false) {
  const result = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [wrapper, ...args], {
      env: process.env, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    let errors = '';
    child.stdout.on('data', data => { output += data; });
    child.stderr.on('data', data => { errors = (errors + data).slice(-32_000); });
    child.on('error', reject);
    child.on('close', code => resolve({ code, output, errors }));
  });
  if (result.code !== 0) {
    const hint = /401|NOT_AUTHORIZED/.test(result.errors) ? ' Apple API authentication failed.'
      : /PERMISSION_DENIED/.test(result.errors) ? ' Store permission was denied.'
        : /EXPO_TOKEN|not logged in|access token/i.test(result.errors) ? ' Check the EXPO_TOKEN secret.' : '';
    throw new Error(`EAS ${args[0]} failed (exit ${result.code}).${hint} Check the job in Expo; do not blindly rebuild after a failed submission.`);
  }
  return json ? JSON.parse(result.output) : undefined;
}

async function report(message) {
  console.log(message);
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `${message}\n\n`);
}

async function appleStatus() {
  return eas(['submit:status', '-p', 'ios', '-e', 'closed-testing', '--non-interactive', '--json'], true);
}

async function main(mode) {
  assert.ok(process.env.EXPO_TOKEN, 'EXPO_TOKEN is required. Store it as a GitHub Actions secret.');
  validateTargets(JSON.parse(await readFile('eas.json', 'utf8')));
  if (mode === 'preflight') {
    const status = await appleStatus();
    assert.equal(status.ios?.ascAppIdentifier, APP_ID);
    await report('Apple API authentication verified. Destinations: ComaBem iPhone QA and Google Play closed Alpha.');
    return;
  }
  assert.ok(['ios', 'android'].includes(mode), 'Expected preflight, ios, or android');
  const sha = process.env.GITHUB_SHA;
  assert.match(sha ?? '', /^[0-9a-f]{40}$/i, 'GITHUB_SHA is required');
  await report(`Building ${mode} from commit ${sha}.`);
  const builds = await eas(['build', '-p', mode, '--profile', 'beta', '--freeze-credentials',
    '--non-interactive', '--no-wait', '--json', '--message', `GitHub testing ${sha}`], true);
  assert.equal(builds.length, 1, 'Expected exactly one build');
  const id = builds[0].id;
  assert.match(id, /^[0-9a-f-]{36}$/i);
  const url = `https://expo.dev/accounts/comabem/projects/thiago20022002/builds/${id}`;
  await report(`Build queued: [${id}](${url}).`);
  let build;
  const deadline = Date.now() + 5 * 60 * 60 * 1000;
  let previous;
  while (Date.now() < deadline) {
    build = await eas(['build:view', id, '--json'], true);
    if (build.status !== previous) {
      await report(`${mode}: ${build.status}`);
      previous = build.status;
    }
    if (['FINISHED', 'ERRORED', 'CANCELED'].includes(build.status)) break;
    await new Promise(resolve => setTimeout(resolve, 30_000));
  }
  verifyBuild(build, mode, sha);
  await report(`Verified ${mode} ${build.appVersion} (${build.appBuildVersion}), commit ${sha}.`);
  await eas(['submit', '-p', mode, '--profile', 'closed-testing', '--id', id,
    '--non-interactive', '--no-auto-testflight-setup', '--wait']);
  if (mode === 'android') {
    await report('Android upload and closed Alpha release submission completed. Google review/processing may still delay tester availability.');
    return;
  }
  const appleDeadline = Date.now() + 30 * 60 * 1000;
  while (Date.now() < appleDeadline) {
    const item = findTestFlightBuild(await appleStatus(), build);
    if (item?.expired || ['FAILED', 'INVALID'].includes(item?.processingState)) {
      throw new Error('Apple rejected or expired this build. Inspect TestFlight before retrying.');
    }
    if (item?.processingState === 'VALID' && item.internalState === 'IN_BETA_TESTING') {
      await report('Apple processing complete; internal TestFlight testing is active. Submission targeted ComaBem iPhone QA.');
      return;
    }
    await new Promise(resolve => setTimeout(resolve, 30_000));
  }
  throw new Error('Upload completed, but TestFlight availability was not confirmed within 30 minutes. Inspect the existing build; do not rebuild.');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv[2]).catch(error => { console.error(error.message); process.exitCode = 1; });
}
