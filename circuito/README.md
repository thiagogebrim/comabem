# ComaBem setup

ComaBem uses the existing `EXPO_PUBLIC_CIRCUITO_*` environment variables and `circuito` Supabase project ID. The Supabase stack in this folder has its own migrations and database. Keep the root `supabase/` project linked to Eventos.

## Local preview

With Node and Docker running, use PowerShell in the repository root.

```powershell
npm.cmd ci
npx.cmd --yes supabase start --workdir circuito
$circuito = npx.cmd --yes supabase status --workdir circuito --output json | Out-String | ConvertFrom-Json
$env:EXPO_PUBLIC_CIRCUITO_SUPABASE_URL = 'http://127.0.0.1:56321'
$env:EXPO_PUBLIC_CIRCUITO_SUPABASE_PUBLISHABLE_KEY = $circuito.PUBLISHABLE_KEY
npx.cmd expo start --web --port 4321
```

Open the local inbox at `http://127.0.0.1:56324` to retrieve the test email code. Run `node --test scripts/circuito.test.mjs` for the database integration tests.

## Hosted HTTPS beta

1. Create a new Supabase project for ComaBem. Link and push from the repository root with `--workdir circuito` and confirm the target project reference before pushing. Deploy the `delete-account` Edge Function from that same work directory.
2. Configure Google OAuth using [GOOGLE-LOGIN.md](GOOGLE-LOGIN.md). Hosted web sign-in uses Google; no SMTP sender is required for this method. Local email codes remain available through Mailpit for development.
3. Configure the hosted Supabase URL and public publishable key using the `EXPO_PUBLIC_CIRCUITO_*` variables in `.env.example`. Configure the Edge Function's `CIRCUITO_WEB_ORIGIN` to match the HTTPS web origin, and configure the Supabase Auth Site URL to the same address.
4. Run `node scripts/check-beta.mjs --web`, then `npx expo export --platform web --output-dir dist/circuito`. Publish that folder to HTTPS hosting.
5. From physical iPhone Safari and Android Chrome, verify Google sign-in and cancellation, session restoration after reload, market publishing, vendor acceptance, location permission and manual city selection, and a different confirmed lineup on two dates. Share the beta only after these checks pass.

