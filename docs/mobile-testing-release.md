# Mobile testing releases

In GitHub, open **Actions → Deploy to mobile testing → Run workflow → main**.
This is manual-only: pushing code does not automatically buy another build.
Select **validate_only** to check code and credentials without starting builds.

The workflow checks one immutable GitHub commit, runs typecheck/lint/tests,
verifies Apple API access, then builds iOS and Android in parallel using the
existing `beta` profile and EAS `preview` environment. Native build numbers
increment remotely. It verifies each finished build's project, platform,
profile, distribution and commit before submitting that exact build ID.

- iOS: App Store Connect app `6842752748`, existing **ComaBem iPhone QA** group.
- Android: existing closed **Alpha** track, preserving its countries/tester list.
- No public release, new groups, database migration, or web deployment occurs.
  Deploy compatible backend/web changes before starting a release that needs them.

## Credentials

Only `EXPO_TOKEN` is needed as a GitHub Actions repository secret. Use a scoped
token for the ComaBem account. Signing certificates, Apple submission key and
Google Play service-account key remain in EAS managed credentials. Never commit
private keys or save raw EAS job JSON as public artifacts.

EAS CLI is pinned to **28.2.0**. `scripts/eas-ci.cjs` caps Apple's JWT lifetime
at five minutes within the CLI process. On December 11, 2026, the same managed
Apple key returned HTTP 401 with a 20-minute token and HTTP 200 with a five-minute
token. The patched `submit:status` successfully reported build 28 in beta testing.
No key rotation was necessary. Revalidate this workaround before upgrading CLI.

## Results and recovery

Actions summaries include the commit, build IDs, version numbers and status.
An Android successful submission does not bypass Google review. The iOS job
waits up to 30 minutes after submission for Apple's internal testing status.

A failed platform does not cancel the other platform. Do not rerun the whole
workflow merely because a store is processing or a submission failed: rerunning
creates a new build and increments the version. Use the recorded build ID to
inspect or retry its existing submission first. If GitHub times out or is
manually canceled, EAS cloud work may still be running; inspect it before retrying.

The workflow only runs on `main`, uses read-only GitHub permissions, and exposes
the Expo secret only to the release commands. Repo contributors who can change
this workflow or its scripts are trusted release operators.
