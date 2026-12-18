# SafeCordon , Backlog & Decisions

Last updated: 2026-12-16

Everything not yet built, grouped by phase. Check items off as they ship.

## Phase A , Push notifications (FCM) [code built, deploy + rebuild pending]

- [x] Firebase project (reuse existing Google Cloud project); `google-services.json` added and wired via `expo.android.googleServicesFile`
- [x] Switch push-token registration from Expo token to FCM device token (`getDevicePushTokenAsync`, type `android`); store in `push_tokens.token` (renamed from `expo_push_token` in migration 0011)
- [x] Supabase Edge Function (`send-push`) to send FCM HTTP v1 messages, authenticated with a service-account key kept only as a Supabase secret
- [x] Wire delivery via migration 0011:
  - `place_events` rows → arrival/left alerts to circle members
  - `sos_events` (new persisted table) → immediate high-priority FCM to all circle members, with cron retry and per-token delivery ledger
- [x] Android notification channels (`sos`, `places`, `default`), foreground display handler, cold-start notification tap deep link
- [ ] Deploy: run migration 0011, deploy `send-push --no-verify-jwt`, set `FCM_SERVICE_ACCOUNT` + `PUSH_WEBHOOK_SECRET`, configure `private.push_delivery_config` (see `docs/FCM_PUSH_SETUP.md`)
- [ ] Rebuild Android (`npx expo prebuild --clean` then `npx expo run:android`) for the Firebase native config
- [ ] iOS later: FCM/APNs setup (Android-first for now)

## Phase B , Runtime testing [not started]

- [ ] Rebuild dev app (`npx expo run:android` from `mobile/`) and install fresh (new package `com.safecordon.app`)
- [ ] Test with 2 real Google accounts: sign-in, create circle, join with 8-char code
- [ ] Foreground: live pins move for both phones; SOS banner; place arrival banner
- [ ] Background/swiped-away: location keeps updating for the other phone; arrival event appears in `place_events` within ~1–3 min (cron 1 min + 2 min confirmation)
- [ ] Pause sharing: toggle off in Circle Settings → member goes offline after ~10 min; resume restores
- [ ] Sign out → back to onboarding; second account on same device sees no leaked queue/circle
- [ ] Background-permission rationale: deny → chip shows; revoke in Settings → chip returns; grant via Settings works
- [ ] Places: B edits A’s place → denied; admin edits member’s place → allowed; “Added by” labels correct

## Phase C , Play Store submission [not started]

- [ ] Local release signing: create upload keystore, back it up securely (never commit), build signed `.aab` via Gradle (no EAS)
- [ ] Privacy Policy + Terms pages hosted (public URLs required)
- [ ] Play Console: store listing (title, screenshots, icon, description), category, content rating questionnaire
- [ ] Data safety form (location data collected/shared, retention = 30 days per Phase D policy)
- [ ] Background location declaration + demo video (foreground-service notification + rationale screen exist to support this)
- [ ] Account deletion URL (Play generally requires one even though in-app delete is deferred , see Phase D)
- [ ] Add Play App Signing SHA-1 as a second Android OAuth client for Google Sign-In in production builds
- [ ] Internal testing track first, then production rollout

## Phase D , Deferred product items (decided later, not blockers for testing)

- [ ] Delete account + export my data (in-app) , deferred; may be forced by Play at submission
- [x] Battery tuning: background cadence is 30s moving / 60s stationary with adaptive switching (built; needs on-device battery validation)
- [ ] iOS build (needs iOS Google Sign-In URL scheme + APNs)
- [ ] Minors 13–17 with parent-confirmed flow (adult/parent-controlled only for now)
- [ ] Monetization (ads/subscriptions) , free for now by decision

## Phase E , Housekeeping / ops

- [ ] Fix Expo patch version mismatches (`npx expo install --fix`; doctor currently 19/20, pre-existing)
- [ ] Clear 5 pre-existing lint warnings (unused var, hook deps)
- [ ] Supabase Free tier pauses after inactivity , upgrade plan or add keep-alive before real users
- [ ] Commit checkpoint: the Supabase migration + SafeCordon rename + Google Sign-In + geofence/retention/places work is still uncommitted

## Phase F , Circle invites (code + link + QR) [built, needs deploy]

- [x] `circle_invites`: one active 7-day invite per circle; code, link token, and QR resolve to the same row (`supabase/migrations/0004_circle_invites.sql`). Existing circles are backfilled with their legacy code + a fresh 7-day expiry; new circles auto-create an invite via trigger.
- [x] Admins can generate/revoke invites (revoking kills code + link + QR instantly); any member can share the active invite. Legacy permanent-code join now only accepts active invite codes.
- [x] Public invite redirect Edge Function (`supabase/functions/invite`) at `/functions/v1/invite/<token>` → `safecordon://join/<token>` (Android uses an `intent://` redirect that falls back to the Play Store). Supabase rewrites HTML responses on the default domain to `text/plain`, so redirecting is the no-domain approach.
- [x] Mobile: invite sheet (QR display, share link, copy code/link), join-by-code/link screens, in-app QR scanner (`expo-camera`), deep links resume after sign-in/name via a persisted pending token.
- [ ] Deploy: run migration 0004 in the SQL Editor, then `supabase functions deploy invite --no-verify-jwt` (optional secret `PLAY_STORE_URL` overrides the Android Play Store fallback)
- [ ] Rebuild the dev app (new native module: `expo-camera`) and test: share link cold/warm, scan QR signed-out and signed-in, expired/revoked invite, join by code from onboarding and from the map menu

## Decisions log

- **App identity:** SafeCordon, package `com.safecordon.app`, scheme `safecordon`. No EAS (local builds only).
- **Auth:** Native Google Sign-In → Supabase `signInWithIdToken` only. First sign-in creates the account (profile via `handle_new_user` trigger); email/password fallback removed from the app. Optional server hardening: disable the Email provider in Supabase Dashboard.
- **Geofence engine:** Server-side in Supabase. `evaluate_geofences()` via pg_cron every minute; entry = radius + capped GPS accuracy; exit deadband = radius × 1.25; changes must persist 2 minutes to confirm; first observation per user+place is a silent baseline. Events land in `place_events` (circle-readable, server-written); delivery via FCM is Phase A.
- **History retention:** 30 days (mobile history UI reads 24–48h today). Daily pg_cron batch delete of 5,000-row chunks. Retune by changing the day count only.
- **Places permissions:** Creator or circle admin can edit/delete; other members view-only. Enforced in `update_place`/`delete_place` RPCs (`supabase/migrations/0003_places_rpc.sql`).
- **Sharing pause:** Local flag; pauses stop the background task entirely and drop that user’s queued points. No server schema change.
- **Circle invites:** One active 7-day revocable invite per circle (`circle_invites`). The manual code, the Supabase-hosted link (`/functions/v1/invite/<token>`), and the QR all resolve to it, so revoke/expiry disables every path at once. Admins mint/revokes; any member may share. Links opened before sign-in park a pending token locally and resume at a "Join _Circle_?" confirmation after sign-in + display name. Invite base URL overridable via `EXPO_PUBLIC_INVITE_BASE_URL`.

## Supabase SQL , run order

Run in Dashboard → SQL Editor, in order, then verify with the queries in each file header:

1. `supabase/migrations/0001_geofence_engine.sql`
2. `supabase/migrations/0002_history_retention.sql`
3. `supabase/migrations/0003_places_rpc.sql`
4. `supabase/migrations/0004_circle_invites.sql`, then `supabase functions deploy invite --no-verify-jwt`
5. `supabase/migrations/0005_circle_settings.sql`
6. `supabase/migrations/0006_profile_devices_settings.sql`
7. `supabase/migrations/0007_location_ingest.sql` — atomic, idempotent location batch RPC
8. `supabase/migrations/0008_device_health_and_status.sql` — background health + member tracking status RPC
9. `supabase/migrations/0009_realtime_private_channels.sql` — private circle channels + server-side SOS RPC. Also disable **Allow public access** in Supabase Dashboard → Realtime → Settings so private channels are enforced.
10. `supabase/migrations/0010_push_tokens.sql` — device token registration/sync RPCs
11. `supabase/migrations/0011_fcm_push_delivery.sql` — FCM-only push delivery (place events + persisted SOS), then follow `docs/FCM_PUSH_SETUP.md` to deploy `send-push` and configure secrets/triggers
