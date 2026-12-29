import { APP_CONFIG } from "@/lib/config";

export interface LegalSection {
  heading: string;
  paragraphs?: string[];
  bullets?: string[];
}

export interface LegalDocument {
  title: string;
  lastUpdated: string;
  sections: LegalSection[];
}

// Real operator details for Google Play Store publication.
const OPERATOR_NAME = "Designing Solutions";
const DEVELOPER_HANDLE = "DesigningSolutions06";
const OPERATOR_ADDRESS = "Mohali, Punjab, India";
const GRIEVANCE_OFFICER_NAME = "Sunil Negi";
const SUPPORT_EMAIL = APP_CONFIG.supportEmail;
const LAST_UPDATED = "December 28, 2026";
const DELETION_URL_TEXT =
  APP_CONFIG.privacyPolicyUrl
    ? APP_CONFIG.privacyPolicyUrl.replace(/privacy-policy(?:\.html)?\/?$/i, "delete-account")
    : "https://sites.google.com/view/safecordon/delete-account";

export const PRIVACY_POLICY: LegalDocument = {
  title: "Privacy Policy",
  lastUpdated: LAST_UPDATED,
  sections: [
    {
      heading: "1. Overview and Operator",
      paragraphs: [
        `SafeCordon ("we", "our", or "us"), operated by ${OPERATOR_NAME} (Google Play developer: ${DEVELOPER_HANDLE}), ${OPERATOR_ADDRESS}, provides a private family and circle safety app (Android package: com.safecordon.app) that lets you share your live location, receive place arrival/departure and low-battery alerts, and send emergency SOS alerts to people you choose.`,
        `This Privacy Policy explains what information we collect, why we collect it, how it is shared, how long we keep it, and the privacy controls available to you. For any privacy questions or data requests, contact us at ${SUPPORT_EMAIL}.`,
      ],
    },
    {
      heading: "2. Information We Collect",
      bullets: [
        "Account and sign-in information: when you sign in with Google, we receive your Google account email address, name, unique Google account identifier, and Google profile photo URL.",
        "Profile information: display name, optional phone number, and optional profile photo you choose to add or upload.",
        "Precise and approximate location (including background location): GPS coordinates, speed, horizontal accuracy, timestamps, phone battery level, and charging state collected while location sharing is enabled.",
        "Circle, place, and safety activity data: circles you create or join, per-circle location sharing choices, member roles, invite links/codes/QR data, saved circle places (with optional per-member assignments) and geofence radii, arrival and departure events (including crossing coordinates, distance from the place, and pass-through status), emergency SOS events (coordinates, optional matched place, trigger/cancellation time, and who cancelled), and your delivered notification inbox.",
        "Emergency contacts (private): up to 5 names, phone numbers, and optional relationship labels that you manually type into the app. We do NOT access, read, or upload your phone's Contacts address book.",
        "Notification preferences: alert toggles (place arrivals/departures, low-battery alerts), quiet-hours schedule, optional temporary SOS alarm mute (once per local day, up to 2 hours), and your device's IANA timezone.",
        "Device identifiers, session records, and push tokens: a persistent app-scoped device identifier (Android ANDROID_ID, or an app-generated UUID fallback on other platforms) used to recognize your phone across reinstalls and support remote sign-out, plus device model/name, platform, OS version, app version, active/revoked session timestamps, and Firebase Cloud Messaging (FCM) push tokens.",
        "Tracking health diagnostics: one latest status snapshot per account containing app state, tracking state, sampling mode, foreground service status, location/notification permission states, battery-optimization exemption status, offline upload queue count, dropped-point count, last upload/success timestamps, and the latest error message (if any).",
        "Camera and photo picker access: Camera is used solely on-device to scan circle invite QR codes (no camera images or video are uploaded or saved). Photos are accessed only when you choose a profile picture, which is compressed on your device before upload.",
        "Local on-device storage (SQLite): an offline queue of up to 200 pending GPS points when disconnected, a 7-day reverse-geocode address cache, local device/circle flags, and sharing-pause/prompt flags stored only on your phone.",
      ],
    },
    {
      heading: "3. Background Location (Prominent Disclosure)",
      paragraphs: [
        "SafeCordon collects precise and approximate location data even when the app is closed or not in use, as long as location sharing is turned on and background location permission is granted.",
        "This background location collection is strictly required for core safety features:",
      ],
      bullets: [
        "Keeping your live pin updated on the map for trusted members of your private circles.",
        "Detecting arrivals and departures for saved circle places on your device so circle members receive timely place alerts.",
        "Monitoring your phone's battery level alongside updates to send a low-battery safety alert when it drops below 15% while unplugged.",
        "Recording recent location history (up to 30 days) and attaching accurate coordinates if you trigger an SOS alert.",
      ],
    },
    {
      heading: "4. App Permissions (Android)",
      bullets: [
        "Location (ACCESS_FINE_LOCATION, ACCESS_COARSE_LOCATION, ACCESS_BACKGROUND_LOCATION, FOREGROUND_SERVICE_LOCATION): displays your live position, detects saved-place arrivals/departures, and supports SOS. While active in the background, Android displays an ongoing notification ('SafeCordon Location Tracking').",
        "Notifications (POST_NOTIFICATIONS): delivers place alerts, low-battery alerts, SOS alerts, and permission reminders.",
        "SOS Alarm & Do Not Disturb Access (ACCESS_NOTIFICATION_POLICY, FOREGROUND_SERVICE_MEDIA_PLAYBACK, WAKE_LOCK, VIBRATE): used strictly to sound urgent emergency SOS alarms, vibrate, and play an offline on-device Text-to-Speech announcement naming the sender (for example, 'Emergency! Alex needs help.'). No microphone audio is recorded or uploaded.",
        "Camera (CAMERA): used only while scanning circle invite QR codes.",
        "Photos / Media Picker: used only when you select a profile photo from your device.",
        "Ignore Battery Optimizations (REQUEST_IGNORE_BATTERY_OPTIMIZATIONS): optional exemption that helps Android avoid delaying background safety updates and SOS alerts.",
        "What we do NOT access: SafeCordon does not read your Contacts address book, does not read SMS or call logs, does not record microphone audio, and does not place silent calls. Tapping 'Call' on an emergency contact only opens your phone dialer with the number pre-filled.",
      ],
    },
    {
      heading: "5. How We Use Your Information",
      bullets: [
        "Provide core app functionality: live map sharing, circle management, saved places, history timeline, and activity feed.",
        "Deliver safety notifications: arrival/departure alerts, low-battery (< 15%) alerts with anti-spam cooldowns, and emergency SOS alerts/cancellations.",
        "Respect your alert preferences, quiet hours, and optional temporary SOS alarm mute (once per day, up to 2 hours) in your local timezone. Outside an active personal SOS mute, emergency SOS alerts always bypass quiet hours.",
        "Manage signed-in devices, prevent duplicate device entries, and enforce instant remote sign-out when you revoke a device.",
        "Provide account data export, account deletion, security protections, and service reliability diagnostics.",
        "We do NOT sell or rent your personal data, do NOT display third-party advertising, and do NOT track you across other companies' apps or websites.",
      ],
    },
    {
      heading: "6. Sharing Within Your Circle and Visibility",
      paragraphs: [
        "Information shared with your circle(s): when location sharing is enabled for a circle, its members can see your display name, profile photo, live location, battery level, charging state, saved circle places assigned to them, arrival/departure events, circle activity feed, and up to 30 days of location history. If you pause sharing for all circles or hide a specific circle, that circle sees 'Location sharing paused' with no live pin, no live updates, no new place/low-battery alerts, and no history (past activity recorded before pausing may remain visible). If another member belongs to both a shared circle and a paused circle, they can still see you in the shared circle. Emergency SOS alerts always share your location with the circle you alert.",
        "Profile photos: uploaded avatar files are stored in a cloud storage bucket accessible via a unique public URL so circle members can load your picture. Anyone holding that exact URL may view the image; you may remove or avoid uploading a photo at any time.",
        "Information kept private to your account: your email address (used for authentication only), emergency contacts, notification preferences and quiet hours, delivered Notification Inbox, signed-in devices list, and raw device health diagnostics are never shown to other circle members.",
      ],
    },
    {
      heading: "7. Third-Party Service Providers",
      paragraphs: [
        "We rely on trusted infrastructure providers only to operate SafeCordon. We do not use ad networks (such as AdMob) or third-party behavioral analytics trackers.",
      ],
      bullets: [
        "Supabase Inc.: authentication, PostgreSQL database, avatar file storage, Realtime updates, serverless Edge Functions, and scheduled retention jobs.",
        "Google LLC: Google Sign-In (OAuth authentication) and Firebase Cloud Messaging (FCM) for delivering Android push notifications.",
        "Map tile providers: OpenFreeMap (Streets and Fiord vector maps), OpenStreetMap contributors (OSM Standard tiles), and Esri / ArcGIS (Satellite imagery, boundaries, and road overlays). Loading map tiles sends standard network requests (such as IP address and requested map tile coordinates).",
        "Place search and geocoding: Photon (photon.komoot.io) and Android's built-in geocoder receive place queries or coordinates to turn map stops into readable place names (cached locally on your device for 7 days).",
      ],
    },
    {
      heading: "8. Data Retention and Automatic Deletion",
      bullets: [
        "Location history: stored at full detail for 48 hours, automatically thinned to 1 point per minute from 48 hours to 30 days, and permanently deleted after 30 days by our daily cleanup job.",
        "Notification Inbox, low-battery events, push delivery logs, and revoked signed-in devices: automatically deleted after 30 days.",
        "Live location and device health snapshot: only 1 latest row per user is stored and overwritten as new updates arrive; deleted when your account is deleted.",
        "Profile, emergency contacts, notification preferences, and active devices: retained while your account remains active or until you edit or delete them.",
        "Local phone SQLite data: offline GPS points are removed once uploaded (capped at 200 pending points); geocode cache expires after 7 days; session state is cleared on sign-out, and all local tables are wiped on account deletion.",
        "Shared circles when you delete your account: if other members remain in a circle you created, ownership transfers to the earliest remaining member and saved places remain with the circle (with your creator link cleared). Empty circles are deleted automatically.",
      ],
    },
    {
      heading: "9. Your Controls, Data Export, and Account Deletion",
      bullets: [
        "Pause sharing globally or per circle: turn off 'Share my location' in Settings to pause all circles and stop background GPS, or open Settings -> Share with to choose specific circles (defaults to all circles). Hiding a circle stops live pins, real-time updates, new place/low-battery alerts, and history for that circle. You can also pause the loud SOS siren on your own phone once per day for up to 2 hours (alerts still arrive silently).",
        "Manage devices: view all active phones under Settings -> Signed-in Devices and remotely sign out any device immediately (which also stops its push tokens and background uploads).",
        "Export your data: open Settings -> Data Export to download or share a JSON copy of your profile, circles, places, emergency contacts, preferences, devices, live location, and last 30 days of location history.",
        "Delete your account in-app: open Settings -> Delete Account to permanently delete your SafeCordon account, profile, uploaded avatar files, emergency contacts, notification inbox/preferences, push tokens, signed-in devices, live location, and location history.",
        `Delete your account outside the app: if you have already uninstalled SafeCordon, visit ${DELETION_URL_TEXT} or email ${SUPPORT_EMAIL} from your sign-in email address with the subject 'Delete my SafeCordon account'. Requests are processed within 30 days.`,
        "Legal rights (including India DPDP Act, GDPR, and US state privacy laws): you may request access, correction, export, erasure, or withdrawal of consent for your personal data by emailing us.",
      ],
    },
    {
      heading: "10. Security",
      paragraphs: [
        "Data is transmitted over encrypted HTTPS/TLS connections and protected at rest by our cloud infrastructure provider. Access is enforced through strict database Row Level Security (RLS) so accounts can only read their own private data and data shared inside circles they belong to. Internal push webhooks are protected by server-only secrets, and remote device revocation removes push tokens immediately.",
        "No online service can guarantee absolute security, so please protect your Google account and phone lock screen.",
      ],
    },
    {
      heading: "11. Children's Privacy",
      paragraphs: [
        "SafeCordon is not directed to children under 13, and we do not knowingly collect personal information from children under 13. Users under 18 (or the applicable age of digital consent in their country, including under India's Digital Personal Data Protection Act) must have verifiable consent from a parent or legal guardian. If you believe a child has used the app without required consent, email us so we can remove their account and data.",
      ],
    },
    {
      heading: "12. International Transfers",
      paragraphs: [
        "Because SafeCordon uses global cloud and push infrastructure (such as Supabase and Google/Firebase), your data may be processed on servers located outside your home country with contractual and technical safeguards in place.",
      ],
    },
    {
      heading: "13. Changes to This Policy",
      paragraphs: [
        "We may update this Privacy Policy as SafeCordon adds features or legal requirements change. The 'Last updated' date at the top will reflect the latest version, and we will provide notice in the app for material changes.",
      ],
    },
    {
      heading: "14. Contact and Grievance Officer",
      paragraphs: [
        `Operator: ${OPERATOR_NAME} (Google Play developer: ${DEVELOPER_HANDLE}), ${OPERATOR_ADDRESS}`,
        `Privacy & Support Email: ${SUPPORT_EMAIL}`,
        `Grievance Officer (India DPDP / Complaints): ${GRIEVANCE_OFFICER_NAME} (${SUPPORT_EMAIL})`,
        "We aim to acknowledge privacy and deletion requests promptly and resolve them within 30 days.",
      ],
    },
  ],
};

export const TERMS_OF_SERVICE: LegalDocument = {
  title: "Terms of Service",
  lastUpdated: LAST_UPDATED,
  sections: [
    {
      heading: "1. Acceptance of These Terms",
      paragraphs: [
        `By creating an account or using SafeCordon (operated by ${OPERATOR_NAME}, ${OPERATOR_ADDRESS}), you agree to these Terms of Service and our Privacy Policy. If you do not agree, do not use the app.`,
      ],
    },
    {
      heading: "2. Eligibility and Account Security",
      paragraphs: [
        "You must be at least 13 years old (and have parent or legal guardian consent if under 18 or the applicable digital consent age in your country). You are responsible for securing your Google account, managing your Signed-in Devices, and all activity occurring under your account.",
      ],
    },
    {
      heading: "3. Location Sharing and Circles",
      bullets: [
        "SafeCordon shares your location and safety status with members of circles you join (defaulting to all circles). You can choose specific circles under Settings -> Share with or pause all circles anytime. Only share with people you know and trust.",
        "Location accuracy, battery updates, and place arrival/departure alerts depend on GPS signals, network availability, OS battery optimization, and hardware, and are not guaranteed to be uninterrupted or exact.",
        "If you pause sharing for a circle, that circle sees a paused indicator with no live pin or new alerts, while earlier activity may remain visible. If someone is in both a shared circle and a paused circle, they can still see you in the shared circle. Circle admins can manage circle settings, assign places to specific members, invite or remove members, and delete the circle.",
      ],
    },
    {
      heading: "4. Emergency Features, SOS, and Emergency Contacts",
      paragraphs: [
        "SOS alerts, alarms, and emergency contacts are convenience safety tools and are NOT a replacement for police, ambulance, fire, or local emergency services. In any real emergency, call your local emergency number directly. Alert delivery depends on internet connectivity, device permissions, Do Not Disturb settings, and third-party push networks (such as FCM).",
        "Saved emergency contacts are private to your account and open your phone's dialer pre-filled when tapped; SafeCordon does not automatically send SMS messages or place calls without your action.",
      ],
    },
    {
      heading: "5. Notifications and Quiet Hours",
      paragraphs: [
        "You can enable or disable place alerts and low-battery alerts and configure quiet hours in Settings. You can also temporarily mute the loud SOS siren on your own phone once per calendar day (maximum 2 hours), during which SOS alerts still arrive silently without a siren or full-screen ringing modal. Outside an active personal SOS mute, emergency SOS alerts and cancellations bypass quiet hours and alert toggles.",
      ],
    },
    {
      heading: "6. Acceptable Use",
      bullets: [
        "Do not use SafeCordon to stalk, harass, secretly monitor, or track anyone without their knowledge and consent.",
        "Do not attempt to bypass authentication, spoof location/SOS alerts, access another user's private data, or disrupt our servers or APIs.",
        "Do not share private circle invite links, codes, or QR codes publicly.",
      ],
    },
    {
      heading: "7. Your Content and License",
      paragraphs: [
        "You retain ownership of the profile details, photos, places, and emergency contacts you submit. You grant us a limited license to host, store, transmit, and display that content only as needed to provide SafeCordon.",
      ],
    },
    {
      heading: "8. Termination and Account Deletion",
      paragraphs: [
        `You may stop using SafeCordon and permanently delete your account at any time under Settings -> Delete Account, or by visiting ${DELETION_URL_TEXT} / emailing ${SUPPORT_EMAIL}. We may suspend or terminate accounts that violate these terms or threaten user safety or platform security.`,
      ],
    },
    {
      heading: "9. Disclaimers and Limitation of Liability",
      paragraphs: [
        "SafeCordon is provided 'as is' and 'as available' without warranties of any kind. To the fullest extent permitted by law, we are not liable for indirect, incidental, special, or consequential damages, or for losses arising from inaccurate location data, delayed or undelivered alerts, or third-party service outages.",
      ],
    },
    {
      heading: "10. Governing Law and Changes",
      paragraphs: [
        `These Terms are governed by the laws of ${OPERATOR_ADDRESS}. We may update these Terms as the app evolves, updating the 'Last updated' date above and notifying you in the app when required.`,
      ],
    },
    {
      heading: "11. Contact",
      paragraphs: [
        `For questions about these Terms, contact ${OPERATOR_NAME} at ${SUPPORT_EMAIL}.`,
      ],
    },
  ],
};

export function getLegalDocument(section: "privacy" | "terms"): LegalDocument {
  return section === "terms" ? TERMS_OF_SERVICE : PRIVACY_POLICY;
}

export function getLegalHostedUrl(section: "privacy" | "terms"): string {
  return section === "terms"
    ? APP_CONFIG.termsOfServiceUrl
    : APP_CONFIG.privacyPolicyUrl;
}
