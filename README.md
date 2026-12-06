# ComaBem

ComaBem is a Brazilian Portuguese app for discovering nearby feiras, browsing their date-specific vendor lineups, and coordinating vendor participation. See [the ComaBem setup and beta checklist](circuito/README.md).

## Legacy Eventos project

The sections below document the archived Eventos app and its separate database.

Eventos is a Brazilian Portuguese app for finding, requesting, and offering services. Browsing is open and publishing requires a business or professional profile registered in the app. The same Expo app and Supabase project serve iPhone and Android.

## Run locally

Use Node 24. Copy the public configuration template from the project folder, then fill in the Supabase project URL, publishable key, and public links in the new file.

```sh
npm ci
cp .env.example .env.local
```

Run `npm start` and scan the Expo QR code for iPhone or Android, or run `npm run web` for the browser. Keep privileged keys in server-side configuration.

For a local database on this computer, start Docker, then run `npx supabase start`. Set `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` in `.env.local` using the local API URL and publishable key reported by `npx supabase status`. Start the web app and use **Abrir caixa de entrada local** after requesting a code. Local data and emails stay on this computer.

In `Meus cadastros`, save offered and requested services and choose how you use Eventos. Explore opens on offers for a seeker and requests for a provider. An ad can import the corresponding list from its selected business. Ads can carry an hourly or daily rate, or a price without a time unit. Signed-in visitors can open the business profile from an ad.

```sh
npm run typecheck
npm test
npx expo export --platform ios --platform android
```

The database test applies the migrations to an embedded Postgres instance and checks authorization, expiry, filtering, reporting, blocking, deletion, and contact limits. Email delivery, WhatsApp and the store-installed builds still need physical-device testing.

## Set up the shared beta

1. Create or select the Eventos Supabase project. Link its project reference with `npx supabase link --project-ref <ref>`, then run `npx supabase db push`. This applies the marketplace schema, saved profiles, photo support, and official IBGE catalog.
2. Enable email sign-up and confirmations with six-digit one-time codes, a 10-minute expiry, and custom SMTP. Set the Supabase confirmation and magic-link templates to `supabase/email-otp.html`. Verify delivery to actual tester domains.
3. Choose a public HTTPS origin for the privacy and deletion pages. Configure the variables in `.env.local` and set `EVENTOS_OPERATOR` to the operator’s name. Run `npm run build:legal`, then host the contents of `dist/legal` on that origin. Set the privacy URL to its `privacy.html` and deletion URL to the index page. Use a monitored support address and review the privacy text against the operator’s actual data handling.
4. Set `EVENTOS_LEGAL_ORIGIN` in Supabase to the exact public origin, with no path or trailing slash. If the web app uses a different origin, set `EVENTOS_WEB_ORIGIN` to that origin as well. Deploy the deletion function with `npx supabase functions deploy delete-account --no-verify-jwt`. The function authenticates the caller directly with Supabase Auth before using the server-only service role to delete that account. Test in-app deletion and website deletion with separate test accounts.
5. Register a dedicated Expo project with `npx eas-cli init`. If the proposed app identifier `app.eventosfeiras.mobile` is unavailable, set the owner’s registered identifier in `app.json` before the first store upload. Provide the public variables from `.env.example` in the EAS `preview` environment. The `beta` build profile uses that environment for both stores.
6. Run `npx eas-cli build --platform all --profile beta` with the owner’s Apple Developer and Google Play signing setup. Upload iOS to App Store Connect and invite the TestFlight group after external beta approval. Upload the Android App Bundle to the Google Play internal testing track and invite the Android testers. Use the published privacy and deletion URLs in Play Console and complete the store's data disclosures when required. Keep store access and signing credentials in the owner’s accounts.

Before inviting testers, verify on a physical iPhone and Android phone that a real email code works, a listing created on one platform appears on the other, and WhatsApp opens with the correct draft. Verify the no-WhatsApp browser handoff, report intake, and account deletion. Repeat the listing and contact flow with the platforms reversed.

## Operate moderation

Ads appear automatically in Explore during their active dates, including ads with photos. Reports can target the listing or the advertiser.

```sql
select r.*, l.owner_id, l.title, l.description
from marketplace.reports r join marketplace.listings l on l.id = r.listing_id
where r.resolved_at is null order by r.created_at;
```

For photo review, load the listing's JPEGs using the SQL Editor or an administrative connection. The rows are ordered as they appear in the app. The queries return JPEG data URLs for manual viewing.

```sql
select position, 'data:image/jpeg;base64,' || replace(encode(photo, 'base64'), chr(10), '') as jpeg
from marketplace.listing_photos where listing_id = '<listing-uuid>' order by position;

select 'data:image/jpeg;base64,' || replace(encode(avatar_data, 'base64'), chr(10), '') as profile_photo
from marketplace.listings where id = '<listing-uuid>' and avatar_data is not null;
```

To remove a listing from browse, set its status to `hidden`. For an abusive advertiser, insert the authenticated user ID and reason into `marketplace.suspensions`. Set a handled report’s `resolved_at` timestamp to `now()`.

Refresh the city snapshot when needed with `node scripts/import-locations.mjs`. The checked-in snapshot is for initial deployment. Apply later city changes as a new migration in an existing project.


## Map and profile behavior

Use **Conta → Meus cadastros** to register a business or professional profile. The app requires a registered profile for either listing type, fills in details from a single available profile, and prompts the user to select one if there are several. A business registration needs at least one photo or an Instagram handle. Details filled from the profile are read-only in the ad, except for the ad location. Edit shared details under Meus cadastros. Listing fields are editable afterwards. Choose a standard category and an optional subcategory. In the location picker, choose a city, then enter a public address or mark a point on the map. The location picker suggests addresses from the account's business profiles. Street and CEP suggestions for the selected city come from ViaCEP. The user can still type an address manually. For addresses, the map link searches for the address and city in Google Maps. A profile can save up to three service photos. New service offers can reuse those photos, and imported photos are managed in the profile. The title, description, and activity dates belong to the individual listing.

The map defaults to OpenStreetMap for the low-traffic beta. Set `EXPO_PUBLIC_MAP_TILE_URL` with `{z}`, `{x}`, and `{y}` placeholders plus the provider attribution variables from `.env.example` if switching providers or preparing for higher traffic. The bundled IBGE municipal seats are sourced from [Infra S.A.](https://geo.infrasa.gov.br/server/rest/services/Hosted/Sede_Municipal/FeatureServer/0). Regenerate the app catalog with `node scripts/import-map-centers.mjs` after refreshing the location snapshot. Municipalities without a seat coordinate start on a wider state map.

## Instagram profile photos and ad pricing

Registration separates the profile avatar from the Services section. A business can list up to ten services, one per line, and upload service photos in that section. The business can upload a dedicated profile photo or import an Instagram photo. The first service photo is the fallback avatar. The avatar is shown on ad cards. Gallery photos remain available on the details view for ads that include them. Ads with a new avatar or gallery photo go to moderation. The ad form accepts an optional offer price or request budget in Brazilian reais, stored in integer centavos.

For live Instagram profile import, configure [Meta Business Discovery](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/business_discovery) for a professional Instagram account. Set the Supabase function secrets EVENTOS_META_ACCESS_TOKEN and EVENTOS_META_IG_USER_ID, and optionally EVENTOS_META_GRAPH_VERSION. Run npx supabase functions deploy instagram-avatar --no-verify-jwt. The function validates the signed-in user through the Supabase API before calling Meta. The function limits signed-in accounts to five imports per hour. Imports require an eligible Instagram Business or Creator profile. The import can fill in the business name, biography, and profile photo when Meta supplies those fields. Manual uploads work without Meta configuration.


## Exploring by location and contact privacy

Explore defaults to the unique cities in the signed-in account's business profiles. Users can select multiple cities or entire states, search nationwide, or extend the city search by 25, 50, 100, or 200 km across state lines. The default is 50 km. Search uses straight-line distance and municipality centers when a pin is unavailable. Guest searches use municipality centers. Use scripts/import-nearby-centers.mjs with Node to prepare the coordinate seed from the bundled catalog. Create a new migration for updates to an already deployed catalog.

Guest listing responses show category, cities, dates, and price. Verified accounts can see the listing text, advertiser, social link, exact location, and photos. An optional business contact email is also visible only to verified accounts. WhatsApp contact requires an authenticated request. The guest restrictions apply to the original and current listing endpoints and to direct photo requests.

The connected build keeps the privacy and operator contact links under Regras de publicação. The Conta screen does not show those as standalone buttons.

## Ad activity dates

Every request and offer requires a start date. Without an end date, the listing stays active for 24 hours from publication if it starts today, or from local midnight on a future start date. An explicit end date can be up to six calendar days after the start and ends at local midnight. The schedule is fixed once it starts, and expiry never depends on a background job. Explore queries return ads only during their active window. Existing ads without dates receive a seven-day window starting on their original creation date, and longer legacy windows are capped at seven days.

For Instagram import in the local preview, copy `supabase/functions/.env.example` to `supabase/functions/.env`, fill in the Meta token and Instagram professional account ID, and run `npx supabase functions serve instagram-avatar --env-file supabase/functions/.env --no-verify-jwt`. Keep this file on the server side. The Expo public environment variables are used by the client and must never contain the Meta token.


## Temporary remote test sign-in

The isolated Safari preview can use a shared six-digit test code. Enable it only when building against the dedicated local test stack on port 55321. Set `EXPO_PUBLIC_EVENTOS_TEST_SIGN_IN=1` for that web export and supply the six-digit `EVENTOS_REMOTE_TEST_CODE` when starting `scripts/remote-preview.py <public-https-origin> <export-directory>`. The code opens a separate disposable Supabase account for each browser. The upstream OTP and the test inbox stay on the PC.

Before deploying real email sign-in, remove both flags and rebuild against the hosted Supabase project. Configure custom SMTP and the Portuguese confirmation and magic-link templates from `supabase/email-otp.html` so Supabase sends the six-digit code to each user's address. The temporary preview proxy is unnecessary for hosted deployment.
