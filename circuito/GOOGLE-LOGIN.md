# Google login for ComaBem web

Status: app code is prepared. Google and hosted Supabase projects have not been created yet. No public deployment or real Google sign-in has been tested.

## Hosted setup

1. Create a fresh Supabase project for ComaBem. Apply the migrations in this directory and deploy delete-account; leave the existing local database alone.
2. Create a Google Cloud project and configure Google Auth Platform branding as ComaBem. Choose External audience. Request only openid, email, and profile. Add your Google account as a test user while configuring the project.
3. Create an OAuth client of type Web application. Add the eventual HTTPS app origin under Authorized JavaScript origins. Copy the exact callback URL from Supabase Authentication > Sign In / Providers > Google into Authorized redirect URIs (normally https://PROJECT_REF.supabase.co/auth/v1/callback).
4. Enable Google in that Supabase provider page. Enter the client ID and client secret there. Never put the client secret into EXPO_PUBLIC variables, source code, or a frontend build.
5. Set Supabase Site URL and allowed Redirect URLs to the exact deployed app URL, including its path if any. Use a stable HTTPS hostname. The browser redirects back to its current origin and pathname.
6. Build using the hosted EXPO_PUBLIC_CIRCUITO_SUPABASE_URL and publishable key and EXPO_PUBLIC_CIRCUITO_GOOGLE_AUTH=1. Keep EXPO_PUBLIC_CIRCUITO_GUEST_PREVIEW off. Deploy the web output and verify the actual hostname in both provider configurations.
7. Test first sign-in, existing account sign-in, account chooser, canceled consent, refresh persistence, sign-out, role selection, and ownership on Safari/iPhone and Chrome/Android. Google testing audience rules apply until publishing the consent configuration.

No Gmail inbox permission is requested. Google accounts can use Gmail or other email addresses. Passwords stay with Google. No app-side email code is sent for this login method.

## Local development

Local Mailpit code login remains available. To test real Google locally, create a separate development Google web OAuth client. Use http://127.0.0.1:4321 as the origin and http://127.0.0.1:56321/auth/v1/callback as the redirect URI. Supabase CLI Google provider configuration must be enabled with its client ID and client secret held in local environment variables, not committed files. Set EXPO_PUBLIC_CIRCUITO_GOOGLE_AUTH=1 and rebuild. Do not reuse development-only URLs in the production OAuth client.

The browser-specific PKCE options and redirects live in src/circuito-oauth.web.ts. Native builds do not launch the web OAuth flow and will need their own integration later.

References:
- https://supabase.com/docs/guides/auth/social-sign-in/auth-google
- https://supabase.com/docs/guides/auth/redirect-urls
