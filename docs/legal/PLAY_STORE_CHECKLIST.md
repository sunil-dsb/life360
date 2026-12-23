# Google Play Store Legal & Launch Checklist (SafeCordon)

This checklist covers everything needed to turn the sample legal files into live URLs and pass Google Play Console review for `com.safecordon.app`.

## 1. Replace Sample Placeholders

Search for each placeholder below across:
- `mobile/src/features/settings/constants/legalContent.ts`
- `docs/legal/privacy-policy.html`
- `docs/legal/terms-of-service.html`
- `docs/legal/delete-account.html`

Replace with your real details:
- `[Your Company / Developer Name]` -> Your legal business name or Play Console developer name
- `[City, State, Country]` -> Your jurisdiction / city & country (e.g., `Gurugram, Haryana, India`)
- `[Grievance Officer Name]` -> Required name for India DPDP / complaint contact (can be the founder/admin)
- `support@safecordon.app` -> A real monitored inbox you control
- `https://[your-domain.example]/delete-account.html` -> Your real hosted URL after Step 2

Also update the `Last updated` date whenever you make edits.

## 2. Host the 3 HTML Pages (Free, Takes ~2 Minutes)

Pick any static host (all support HTTPS automatically):
- **GitHub Pages:** create a public repo (or `/docs` folder), push `docs/legal/*`, enable Pages -> URLs look like `https://<username>.github.io/<repo>/privacy-policy.html`
- **Cloudflare Pages / Netlify / Vercel:** drag-and-drop `docs/legal/` -> instant HTTPS URLs

Verify all 3 URLs load over `https://` without login:
- `https://<your-domain>/privacy-policy.html`
- `https://<your-domain>/terms-of-service.html`
- `https://<your-domain>/delete-account.html`

## 3. Set Mobile App Environment Variables

Add these to `mobile/.env` (and EAS build secrets / CI env) before creating the production AAB:

```env
EXPO_PUBLIC_SUPPORT_EMAIL=your-real-email@yourdomain.com
EXPO_PUBLIC_PRIVACY_POLICY_URL=https://<your-domain>/privacy-policy.html
EXPO_PUBLIC_TERMS_URL=https://<your-domain>/terms-of-service.html
```

Note: In `legalContent.ts`, `DELETION_URL_TEXT` automatically derives `delete-account.html` from `EXPO_PUBLIC_PRIVACY_POLICY_URL` when it ends in `privacy-policy.html`.

## 4. Google Play Console URL Fields

- **App content -> Privacy Policy:** `https://<your-domain>/privacy-policy.html`
- **App content -> Data safety -> Account deletion URL:** `https://<your-domain>/delete-account.html`
- **Store listing -> Contact email:** your real support email

## 5. Google Play Data Safety Form Answers

Use these answers (matches the current codebase):

- Does your app collect or share required user data types? **Yes**
- Is all user data encrypted in transit? **Yes** (HTTPS/TLS for Supabase, FCM, map tiles, Photon)
- Do you provide a way for users to request that their data is deleted? **Yes** (in-app **Settings -> Delete Account** plus `delete-account.html`)
- Is data sold or shared with third-party advertisers/data brokers? **No** (mark **Collected** only; mark **Not shared** for third-party ad/marketing purposes. Infrastructure processors like Supabase and Google Sign-In/FCM operate as service providers.)

Data types to declare as **Collected**:

| Play Store Category | Data Type | Collected | Optional? | Purposes |
| --- | --- | --- | --- | --- |
| Location | Approximate location | Yes | No (core feature, can be paused) | App functionality |
| Location | Precise location | Yes | No (core feature, can be paused) | App functionality |
| Personal info | Name | Yes | No (Google profile / display name) | App functionality, Account management |
| Personal info | Email address | Yes | No (Google Sign-In) | App functionality, Account management |
| Personal info | Phone number | Yes | Yes (optional profile field + up to 5 manual emergency contacts) | App functionality |
| Personal info | User IDs | Yes | No (account UUID + Google ID) | App functionality, Account management |
| Photos and videos | Photos | Yes | Yes (only when user uploads avatar; camera QR is on-device only) | App functionality |
| App activity | Other user-generated content / actions | Yes | No (circles, places, place events, SOS events, notification inbox) | App functionality |
| App info and performance | Diagnostics | Yes | No (1 latest `device_health` snapshot for tracking reliability) | App functionality, Analytics (internal reliability only) |
| Device or other IDs | Device or other IDs | Yes | No (Android `ANDROID_ID` for session/device management + FCM push token) | App functionality, Account management, Security |

Types to mark **NOT collected**:
- Contacts (manual entry only; no `READ_CONTACTS` permission)
- Audio / Microphone
- SMS / MMS / Call logs
- Financial info, Health & fitness, Web browsing history, Advertising ID

## 6. Background Location Declaration (Critical for Play Store Review)

In **App content -> Sensitive permissions -> Location permissions**:
- Confirm **Background location** is required for core functionality.
- Link to your hosted `privacy-policy.html` (Section 3 has the Prominent Disclosure).
- Upload a **short screen recording (30 to 60 seconds)** showing:
  1. Opening SafeCordon and reaching the in-app **Prominent Disclosure** modal explaining background location before the Android system permission prompt appears.
  2. Granting "Allow all the time" location access.
  3. Creating/viewing a circle live pin or saved place arrival/departure alert + ongoing notification ("SafeCordon Location Tracking").
- Short justification text you can adapt:
  > SafeCordon is a private family and circle safety app. It requires background location so trusted circle members can view each other's live pin on the map, receive saved-place arrival/departure alerts detected on the device, receive low-battery safety alerts (< 15%) alongside updates, and attach accurate coordinates during emergency SOS alerts even when the app is closed.

## 7. Pre-Launch Code Check (Recommended Before Uploading AAB)

- **Remove unused `RECORD_AUDIO` permission:** `mobile/android/app/src/main/AndroidManifest.xml` currently lists `android.permission.RECORD_AUDIO` even though the app never records audio (it only uses offline TTS playback for SOS). Removing unused `RECORD_AUDIO` avoids extra Google Play privacy/permission review questions.
- **Keep legal copy in sync:** If you later change `SupportScreen.tsx` FAQ wording (for example, place events are now detected on-device via migration `0025_phone_geofence.sql` rather than server cron), keep both `SupportScreen.tsx` and the legal docs aligned.
- **Do NOT include real developer/tester emails or database URLs** in public HTML pages; only use your public support email.
- **Verify `app.json` version & signing:** Confirm `com.safecordon.app` keystore, target SDK required by Play Store, and Google Sign-In SHA-1/SHA-256 fingerprints for your Play App Signing key.
- **Test in-app flows on a fresh install:** Google Sign-In -> Prominent Disclosure -> Background Location -> Pause sharing -> Data Export -> Delete Account.
