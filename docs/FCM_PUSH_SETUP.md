# FCM Push Setup (Android)

SafeCordon uses **Firebase Cloud Messaging HTTP v1 only**. It does not use the
Expo Push Service, Expo push tokens, or `getExpoPushTokenAsync()`.
`expo-notifications` is used only as the on-device SDK for FCM token retrieval
and notification display/tap handling.

## 1. Run the database migration

Run `supabase/migrations/0011_fcm_push_delivery.sql` in the Supabase SQL Editor
after migrations 0001–0010. It:

- renames `push_tokens.expo_push_token` to `push_tokens.token` and updates the
  token RPCs;
- creates `public.sos_events` and persists SOS before broadcasting/pushing;
- creates `push_deliveries` (service-role-only ledger) and the private
  `private.push_delivery_config` table;
- triggers `send-push` for new `place_events` and `sos_events`;
- retries pending events every minute via pg_cron.

## 2. Deploy the Edge Function

From the repo root, with the Supabase CLI linked to the project:

```bash
supabase functions deploy send-push --no-verify-jwt
```

`--no-verify-jwt` is required because the caller is a database trigger, not a
signed-in user. The function is still protected by `PUSH_WEBHOOK_SECRET`.

## 3. Set Supabase secrets

Make sure the **Firebase Cloud Messaging API (V1)** is enabled in the Firebase
project's Google Cloud console, then create a Firebase service account key
(Firebase Console → Project settings → Service accounts → Generate new private
key). Do not commit this file.

```bash
supabase secrets set FCM_SERVICE_ACCOUNT="$(cat /path/to/service-account.json)"
supabase secrets set PUSH_WEBHOOK_SECRET="$(openssl rand -hex 32)"
```

Required function secrets:

| Secret | Meaning |
| --- | --- |
| `FCM_SERVICE_ACCOUNT` | Raw JSON of the Firebase service account |
| `PUSH_WEBHOOK_SECRET` | Shared secret checked on every webhook call |

Supabase provides `SUPABASE_URL` and a service-role/secret key automatically.

## 4. Configure the database dispatcher

In the Supabase SQL Editor, use the **same** webhook secret you set above:

```sql
update private.push_delivery_config
set enabled = true,
    function_url = 'https://<project-ref>.supabase.co/functions/v1/send-push',
    webhook_secret = '<same PUSH_WEBHOOK_SECRET>',
    events_after = now(),
    updated_at = now()
where id = 1;
```

`events_after = now()` prevents old un-notified place events from being sent.

Check the configuration without exposing the secret:

```sql
select id, enabled, function_url, events_after, updated_at,
       (webhook_secret is not null and length(webhook_secret) > 0) as has_secret
from private.push_delivery_config;
```

## 5. Rebuild the Android app

`mobile/app.json` now points at `mobile/google-services.json` and bundles the
SOS alarm sound (`mobile/assets/sounds/sos_alarm.wav`) through the
`expo-notifications` plugin's `sounds` array. Regenerate the native project and
rebuild:

```bash
cd mobile
npx expo prebuild --clean
npx expo run:android
```

The Google Services Gradle plugin must be applied by prebuild; without a fresh
native build, `getDevicePushTokenAsync()` fails and `push_tokens` stays empty.
The fresh prebuild also copies `sos_alarm.wav` into Android `res/raw`; without
it, the SOS alarm channel falls back to the default notification sound.

## 7. Native SOS alarm + cancel SOS (migration 0015)

The mobile app includes a local Android module (`mobile/modules/sos-alarm`)
that handles SOS pushes natively:

- `SosFirebaseMessagingService` intercepts `type=sos` FCM messages before
  Expo/Firebase displays them, then starts the `mediaPlayback` foreground
  service `SosAlarmService`.
- `SosAlarmService` loops `res/raw/sos_alarm.wav` on `USAGE_ALARM`, raises the
  alarm volume if it is 0, vibrates, holds a partial wake lock, and shows a
  public alarm notification with **Dismiss alarm**. This bypasses Vibrate and
  Silent ringer modes and works while the app is backgrounded or swiped away
  (FCM cannot deliver after the user force-stops the app).
- DND: `USAGE_ALARM` plays in normal/priority DND and Alarms-only DND. Android
  15+ (targetSdk 35+) blocks apps from turning off the user's global DND, so
  Total silence (which mutes the alarm stream on the OS side) suppresses sound
  even for alarm apps. On Android 14 and older the app can request DND access
  (`ACCESS_NOTIFICATION_POLICY`) to temporarily clear total-silence DND while
  the alarm is active.
- Opening the app from the alarm notification stops the local alarm; the map
  focus effect also calls the native `stopSosAlarm()`.

Cancelling SOS:

1. Run `supabase/migrations/0015_sos_cancel.sql` in the Supabase SQL Editor.
   It adds `cancelled_at` / `cancelled_by` / cancel push columns to
   `sos_events`, adds the `cancel_sos(uuid)` RPC (callable by any circle
   member), extends `claim_push_event` / `complete_push_event` /
   `retry_pending_push_events` for `sos_cancel`, and triggers a cancel push.
2. Redeploy `send-push` with the updated code. It handles `kind: "sos_cancel"`
   by sending a high-priority data-only FCM message (`type: "sos_cancelled"`).
   `SosFirebaseMessagingService` receives it in foreground/background and calls
   `SosAlarmService.stopAlarm()`; no new notification is shown.
3. Sender: the bottom `SOS` pill becomes **Cancel SOS** while an SOS is active;
   `SosSheet` shows the active state and a **Cancel SOS** button. The active SOS
   is restored from the server on foreground/launch.
4. Receiver: `SosAlertDialog` has **Cancel SOS for everyone** in addition to
   view/dismiss, and a local **Dismiss alarm** notification action silences only
   this device. `cancel_sos` broadcasts `sos_cancelled` on
   `circle:<circle_id>:sos` so all foreground apps close the alert and the
   sender's active state clears.

## Verify

1. Sign in on an Android device and grant notifications. Confirm a row appears
   in `public.push_tokens` with `provider = 'fcm'` and a long FCM token.
2. From another account in the same circle, trigger an SOS. Confirm the
   receiver gets a high-priority notification when the app is foregrounded,
   backgrounded, and swiped away.
3. Trigger a place arrival/leave (geofence cron runs every minute, with a
   two-minute confirmation). Confirm the place notification arrives.
4. Inspect delivery state:

```sql
select id, user_id, event_type, place_name, notified_at, push_claimed_at
from public.place_events
order by created_at desc
limit 10;

select id, user_id, created_at, notified_at, push_claimed_at
from public.sos_events
order by created_at desc
limit 10;

select event_kind, event_id, count(*)
from public.push_deliveries
group by 1, 2
order by max(sent_at) desc
limit 10;
```

5. Function logs (`supabase functions logs send-push`) show per-event send
   results. Invalid/unregistered FCM tokens are deleted from `push_tokens`; the
   app re-registers its current token on next foreground resume.

## Behaviour notes

- SOS notifications use a dedicated Android `sos_ring` channel configured with
  the bundled alarm sound, `USAGE_ALARM` audio attributes, maximum importance,
  vibration, and public lockscreen visibility. Place alerts keep the normal
  `places` channel. The channel id is new because Android does not allow
  changing sound/importance of an existing channel.
- The `sos_ring` channel follows the device's ringer mode; however the mobile
  app's native `SosAlarmService` plays the same alarm directly on `USAGE_ALARM`,
  so SOS rings even when the system notification channel would be silent
  (Vibrate/Silent, normal DND and Alarms-only DND). Total silence DND (which
  mutes alarm audio in the OS) is the exception on Android 15+.
- After changing `send-push`, redeploy the Edge Function in Supabase , the
  mobile app creates channels and runs the native alarm, but the server decides
  which `channel_id` each push targets and sends the `sos_cancelled` message.
  On Android 15+ the `send-push` notification channel still matters for older
  app builds that don't have the native SOS alarm module.
- `place_events` and `sos_events` are marked `notified_at` only after every
  deliverable token succeeds or is permanently invalid. Transient failures keep
  the event pending; the cron retries and `push_deliveries` skips tokens that
  already accepted the event.
- SOS still broadcasts over private Realtime for immediate foreground banners;
  FCM covers backgrounded, swiped-away, and offline devices.
- Notification inbox rows (`user_notifications`) are written by database triggers
  at event creation (migrations `0022_notification_inbox_fanout.sql` and
  `0024_low_battery_inbox_fanout.sql`), not by `send-push` after delivery. Inbox
  rows therefore exist even when FCM fails or the recipient has no push token.
  Apply migrations `0018` through `0024` in numeric order and redeploy
  `send-push` (its SOS deep link now carries the sender/location target).
- On Android 13+, notification permission must be granted for the FCM token to
  be registered. The app syncs the token on launch, foreground resume, token
  rotation, and permission grant.
