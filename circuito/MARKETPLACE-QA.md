# Marketplace QA

The dataset contains 50 fictional businesses and 20 fictional markets, split evenly between Massachusetts and the Distrito Federal. Eight DF markets run in the evening. Locations use municipalities or administrative regions. The 105 source photos are illustrative and carry their source and license credits in the profiles.

## Load local QA

Use the ComaBem local Docker stack with all migrations applied. The fixture uses the existing Boston QA sign-in accounts. If these accounts are missing, provision them with the account-only option in `seed-boston.py`.

```powershell
python scripts/seed-marketplace-qa.py --local --start 2026-12-11
```

Choose tomorrow’s date for a later run so the upcoming cases stay in range. Add `--replace-fixtures` to refresh this dataset. The refresh matches its deterministic IDs and checks their account ownership. Other local data stays in place. Run `python scripts/seed-marketplace-qa.py --expand-local` to add gallery photos and fill the first two upcoming rosters per fixture market, without resetting applications or reviews.

| Role | Local sign-in |
| --- | --- |
| Organizer | organizer@boston.com |
| Vendor | exhibitor@boston.com |
| Visitor | consumer@boston.com |

Use the existing local QA password described in [ComaBem setup](README.md#boston-qa-data). Hosted sign-ins are assigned separately.

## Test routes

| Area | Starting state and action |
| --- | --- |
| Discovery and profiles | Browse near Boston, Cambridge and Worcester or Plano Piloto, Planaltina and Sobradinho. Compare map and list, multiple categories, distances, market dates, vendor photos, and unrated profiles. Use GPS, then choose a city manually and reopen the app. |
| Registration and editing | Create and edit a disposable vendor and market. Test address autofill, pin placement, multiple categories, custom vendor specialties, photos, weekly days and custom dates. Test Portuguese and English in the same flow. |
| Listings and application | Find **Apply here**, **Accepts any category**, a closed listing and a passed deadline. Submit a store for one or both custom dates. Verify the receipt and its pending application link. Try a mismatched category, an existing application, and a store with an availability window. |
| Organizer and roster | In **My markets**, review a pending application, open the vendor profile, approve one date and decline another. Compare confirmed and canceled rosters and the summary for the past date. Test the filled one-spot listing and invitations. |
| Schedule and recurring roster | Open a weekly series, accept a recurring commitment and test one-date cancellation versus cancel-all. Compare the default date window with Later dates. Use the isolated database to advance the rolling job and verify roster carryover. |
| Notifications | Use the organizer and vendor accounts on separate clients. Act on an application or leave a new rating while Alerts is open. Check refresh, read status, Clear all and the confirmation deep link. Enable push on a physical QA device and create a fresh event. Seeded history is not sent as push. |
| Reviews and moderation | Compare star-only, commented, pictured and unrated profiles. Open the existing vendor and market review reports as an authorized moderator. Test duplicate and non-owner reporting, remove content while preserving the rating, and test profile reporting and blocking. |
| Authentication and destructive actions | Test role switching, sign-out, session restoration and supported sign-in providers. Use disposable accounts in isolated QA for account deletion, suspension, and destructive moderation checks. |

The production schema can use the core marketplace dataset independently of the newer QA workflows. Tests for market review reports, per-date application decisions and rolling schedules require a backend that has those migrations. Data fixtures alone cannot exercise external sign-in providers or mobile push delivery.
