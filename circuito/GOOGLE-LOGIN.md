# Google login for ComaBem

## Hosted setup

1. Create a fresh Supabase project for ComaBem. Apply the migrations in this directory and deploy delete-account; leave the existing local database alone.
2. Create a Google Cloud project and configure Google Auth Platform branding as ComaBem. Choose External audience. Request only openid, email, and profile. Add your Google account as a test user while configuring the project.
3. Create an OAuth client of type Web application. Add the eventual HTTPS app origin under Authorized JavaScript origins. Copy the exact callback URL from Supabase Authentication > Sign In / Providers > Google into Authorized redirect URIs (normally https://PROJECT_REF.supabase.co/auth/v1/callback).
4. Enable Google in that Supabase provider page. Enter the client ID and client secret there. Never put the client secret into EXPO_PUBLIC variables, source code, or a frontend build.
5. Set Supabase Site URL and allowed Redirect URLs to the exact deployed app URL, including its path if any. Use a stable HTTPS hostname. The browser redirects back to its current origin and pathname.
6. Build using the hosted EXPO_PUBLIC_CIRCUITO_SUPABASE_URL and publishable key and EXPO_PUBLIC_CIRCUITO_GOOGLE_AUTH=1. Keep EXPO_PUBLIC_CIRCUITO_GUEST_PREVIEW off. Deploy the web output and verify the actual hostname in both provider configurations.
7. Test first sign-in, existing account sign-in, account chooser, canceled consent, refresh persistence, sign-out, role selection, and ownership on Safari/iPhone and Chrome/Android. Google testing audience rules apply until publishing the consent configuration.

No Gmail inbox permission is requested. Google accounts can use Gmail or other email addresses. Passwords stay with Google. No app-side email code is sent for this login method.

## Android and iPhone previews

1. Add the exact redirect URL **app.circuito.feiras://auth/callback** in the hosted ComaBem project's Supabase Authentication URL configuration. Google returns first to the existing hosted Supabase callback, and Supabase then opens ComaBem on iPhone or Android.
2. Set the hosted `EXPO_PUBLIC_CIRCUITO_SUPABASE_URL` and `EXPO_PUBLIC_CIRCUITO_SUPABASE_PUBLISHABLE_KEY` for the Expo project's **preview** environment.
3. For Android, run `npx eas-cli@latest build --platform android --profile preview` and install the signed APK from its Expo build page.
4. For iPhone, use the Apple Developer Program team that owns `app.circuito.feiras`. Register the test iPhone with `npx eas-cli@latest device:create`, then run `npx eas-cli@latest build --platform ios --profile preview` and open its install link on the registered iPhone.
5. Test Google sign-in on both installed apps, including cancellation and reopening the app after sign-in. The app uses the same Google accounts and data as the hosted website.

## Local development

Google login is enabled for the local database at http://127.0.0.1:56321. Open the local app at http://127.0.0.1:4321. The current Google OAuth client must allow http://127.0.0.1:56321/auth/v1/callback in addition to the hosted callback. A dedicated development OAuth client can also be used with the same local settings.

Credentials are read from circuito/supabase/.env (ignored by Git): COMABEM_GOOGLE_CLIENT_ID and COMABEM_GOOGLE_CLIENT_SECRET. Never put the secret in an EXPO_PUBLIC variable. Restart local Supabase after changing the provider configuration; regular stop/start preserves local data. EXPO_PUBLIC_CIRCUITO_GOOGLE_AUTH=1 in .env.local exposes the Google button alongside local Mailpit code login. Local sign-ins create or link accounts in the local database only; hosted registrations remain separate.

The browser-specific PKCE options and redirects live in src/circuito-oauth.web.ts. iPhone and Android open their native browser sessions and exchange the callback code in src/circuito-oauth.native.ts.

References:
- https://supabase.com/docs/guides/auth/social-sign-in/auth-google
- https://supabase.com/docs/guides/auth/redirect-urls
