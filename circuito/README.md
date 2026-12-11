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
npx.cmd expo start --web --localhost --port 4826
```

Open the local inbox at `http://127.0.0.1:56324` to retrieve the test email code. Run `node --test scripts/circuito.test.mjs` for the database integration tests.

## Boston QA data

The Boston catalog entry is part of the regular schema. Load the demonstration listings into the local Docker stack from the repository root.

```powershell
npx.cmd --yes supabase db push --local --workdir circuito
python -m pip install Pillow
python scripts/seed-boston.py
```

The seed downloads and resizes public photographs into a local temporary cache and inserts 10 markets and 30 vendors. The [fixture catalog](../scripts/boston-fixtures.json) records the profile, schedule, and image sources. Market descriptions distinguish published season information from the simulated dates, lineups, fees, and ratings in the app. The telephone numbers are reserved fictional U.S. numbers. The seed is repeatable without duplicating listings.

For local web testing, point the app at `http://127.0.0.1:56321` and set `EXPO_PUBLIC_CIRCUITO_BOSTON_QA=1` before starting or exporting Expo. In **Conta → Entrar ou criar conta**, use **Organizador de teste**, **Expositor de teste**, or **Consumidor de teste**. The organizer owns all 10 QA markets. The exhibitor owns five of the demo businesses, including a pending applicant and confirmed, declined, withdrawn, and canceled examples. The shopper can browse **Estados Unidos → Massachusetts → Boston**, switch between the list and map, filter fairs, and visit photo galleries and vendor profiles.

In the same local preview, choose **Usar e-mail e senha** and enter `organizer@boston.com`, `exhibitor@boston.com`, or `consumer@boston.com` with the password `TEST`. Run `python scripts/seed-boston.py --accounts-only` to refresh these logins and reset their starting roles in the local database.

The fixtures also cover overlapping and multi-date market listings, recurring vacancies, varying lineups, closed and removed vacancies, canceled dates, free and paid options, and unrated and rated profiles.

## Hosted HTTPS beta

1. Create a new Supabase project for ComaBem. Link and push from the repository root with `--workdir circuito` and confirm the target project reference before pushing. Deploy the `delete-account` Edge Function from that same work directory.
2. Configure Google OAuth using [GOOGLE-LOGIN.md](GOOGLE-LOGIN.md). Hosted web sign-in uses Google; no SMTP sender is required for this method. Local email codes remain available through Mailpit for development.
3. Configure the hosted Supabase URL and public publishable key using the `EXPO_PUBLIC_CIRCUITO_*` variables in `.env.example`. Configure the Edge Function's `CIRCUITO_WEB_ORIGIN` to match the HTTPS web origin, and configure the Supabase Auth Site URL to the same address.
4. Run `node scripts/check-beta.mjs --web`, then `npx expo export --platform web --output-dir dist/circuito`. Publish that folder to HTTPS hosting.
5. From physical iPhone Safari and Android Chrome, verify Google sign-in and cancellation, session restoration after reload, market publishing, vendor acceptance, location permission and manual city selection, and a different confirmed lineup on two dates. Share the beta only after these checks pass.


## Profile moderation

New vendor and market profiles publish on save. Moderators review user reports in **Account → Moderation**. A report does not change profile visibility by itself. Moderators can dismiss it, remove the profile, or suspend the account. If the owner corrects a removed profile, the corrected submission returns to moderation for approval.

## Vendor invitation links

Organizers choose **Link de uso único** (one vendor, direct confirmation) or **Link geral** (reusable, organizer approval required). Both expire after seven days and use the same WhatsApp/QR entry. General-link requests appear in the existing pending roster and notification inbox; approval or rejection applies to all dates in that request. Revoking a general link withdraws pending requests but preserves confirmed bookings. The migration `20261211000101_general_invite_links.sql` must be applied before releasing this UI.

ComaBem shares HTTPS links under `/convites/` on `comabem-3dm.pages.dev`. Apply the Circuito migrations before publishing the updated web export. Cloudflare Pages uses the export's `_redirects` file to load the app at that URL.

After the web export, set `COMABEM_APPLE_TEAM_ID` to the Apple Developer team ID and `COMABEM_ANDROID_APP_SIGNING_SHA256` to the **Play app-signing** certificate SHA-256 from Play Console. Run `node scripts/build-invite-associations.mjs dist/circuito` to write both association files into the export. To support a separately signed Android test build, include its SHA-256 in the comma-separated list.

Publish the web export and verify both files are served as JSON from `/.well-known/` without redirects. Then distribute new signed iOS and Android builds so their native link settings match the published files. Test the same invite URL with the app installed and in a browser.
