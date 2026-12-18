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

const SUPPORT_EMAIL = APP_CONFIG.supportEmail;

export const PRIVACY_POLICY: LegalDocument = {
  title: "Privacy Policy",
  lastUpdated: "December 18, 2026",
  sections: [
    {
      heading: "Overview",
      paragraphs: [
        `SafeCordon helps you share your location with a private circle of people you choose. This policy explains what information we collect, how it is used, and the choices you have. Contact us at ${SUPPORT_EMAIL} with any questions.`,
      ],
    },
    {
      heading: "Information we collect",
      bullets: [
        "Account details: your Google account email, name, and profile photo used to sign in.",
        "Profile details: display name, phone number, and profile photo you add in the app.",
        "Location data: precise and approximate location, including background location while sharing is on, plus speed, accuracy, battery level, and charging state.",
        "Circle and place data: circles you create or join, your role, places saved in your circles, and invite activity.",
        "Emergency contacts: names, phone numbers, and optional relationship labels you add.",
        "Notification preferences: alert toggles, quiet-hours settings, and device timezone.",
        "Device and diagnostic data: device name, platform, OS/app version, active session timestamps, and push token data used to deliver alerts.",
      ],
    },
    {
      heading: "How we use your information",
      bullets: [
        "Show your live location and status to members of your circles.",
        "Send alerts such as place arrivals and departures, low-battery notices, and SOS alerts.",
        "Manage your account, circles, saved places, emergency contacts, and signed-in devices.",
        "Keep the service secure, prevent abuse, and diagnose reliability issues.",
      ],
    },
    {
      heading: "Sharing with your circle",
      paragraphs: [
        "Your location, display name, profile photo, battery level, and place status are visible to people in your circles. When you pause sharing, circle members see that sharing is paused along with your last shared location until you resume.",
        "Places saved in a circle are visible to that circle's members. Emergency contacts and notification preferences are private to your account.",
      ],
    },
    {
      heading: "Service providers",
      paragraphs: [
        "We use trusted providers to run SafeCordon, including Supabase for authentication, database, storage, and realtime services; Google for sign-in; and map data providers for map tiles. These providers process data on our behalf to deliver the service.",
      ],
    },
    {
      heading: "Retention",
      bullets: [
        "Location history is retained for up to 30 days and then automatically deleted.",
        "Live location is replaced as new updates arrive and is removed with your account data.",
        "Emergency contacts, saved places, and preferences remain until you update or delete them.",
        "Account data is kept while your account is active. You can request deletion from Settings.",
      ],
    },
    {
      heading: "Your choices and rights",
      bullets: [
        "Pause location sharing at any time from Settings, or stop sharing from your device settings.",
        "Export a copy of your account and location data from Settings.",
        "Update or delete emergency contacts, places, and profile details in the app.",
        "Delete your account from Settings, which removes your account and associated data.",
        "Control notifications and quiet hours in Settings and in your device's system settings.",
      ],
    },
    {
      heading: "Security",
      paragraphs: [
        "We use access controls so you can only reach your own account data, while circle members can only see data you share within the circle. No method of transmission or storage is completely secure, so please protect your Google account and device.",
      ],
    },
    {
      heading: "Children",
      paragraphs: [
        "SafeCordon is not intended for children under 13. If you believe a child has provided personal information, contact us and we will help remove it.",
      ],
    },
    {
      heading: "Changes to this policy",
      paragraphs: [
        "We may update this policy as the app evolves. We will update the date above and, where required, notify you in the app.",
      ],
    },
    {
      heading: "Contact",
      paragraphs: [
        `For privacy questions or requests, email ${SUPPORT_EMAIL}.`,
      ],
    },
  ],
};

export const TERMS_OF_SERVICE: LegalDocument = {
  title: "Terms of Service",
  lastUpdated: "December 18, 2026",
  sections: [
    {
      heading: "Acceptance of these terms",
      paragraphs: [
        "By creating an account or using SafeCordon, you agree to these Terms of Service and to our Privacy Policy. If you do not agree, please do not use the app.",
      ],
    },
    {
      heading: "Who can use SafeCordon",
      paragraphs: [
        "You must be at least 13 years old and legally able to enter into these terms. You are responsible for the activity on your account and for keeping your Google account and device secure.",
      ],
    },
    {
      heading: "Location sharing and circles",
      bullets: [
        "SafeCordon shows your location to members of the circles you join. Only share location with people you trust.",
        "Location accuracy depends on GPS, network conditions, battery optimization, and device hardware and is not guaranteed.",
        "If you pause sharing, members may still see your last shared location with a paused indicator.",
        "Circle admins can manage circle settings, remove members, and delete the circle.",
      ],
    },
    {
      heading: "Emergency features and SOS",
      paragraphs: [
        "SOS alerts and emergency contacts are helpful tools, but SafeCordon is not a replacement for emergency services. In a real emergency, contact local emergency services directly. Delivery of alerts depends on network connectivity, notification permissions, and device settings.",
      ],
    },
    {
      heading: "Notifications",
      paragraphs: [
        "You can choose alert preferences and quiet hours in Settings. SOS alerts are always delivered and are not subject to quiet hours. You can manage notification permissions in your device's system settings.",
      ],
    },
    {
      heading: "Acceptable use",
      bullets: [
        "Do not use SafeCordon to harass, stalk, monitor without consent, or harm others.",
        "Do not attempt to access another person's account or data, interfere with the service, or reverse engineer it except as allowed by law.",
        "Do not share invite links or codes publicly if you do not want others to join your circle.",
      ],
    },
    {
      heading: "Your content",
      paragraphs: [
        "You keep ownership of the profile details, places, contacts, and other content you provide. You grant us permission to store and process that content only as needed to operate SafeCordon for you.",
      ],
    },
    {
      heading: "Termination and deletion",
      paragraphs: [
        "You can stop using SafeCordon at any time and delete your account from Settings. We may suspend or terminate access if these terms are violated or if required for security or legal reasons.",
      ],
    },
    {
      heading: "Disclaimers and limitation of liability",
      paragraphs: [
        "SafeCordon is provided on an as-is and as-available basis. To the fullest extent permitted by law, we are not liable for indirect, incidental, or consequential damages, or for losses arising from inaccurate location data, delayed alerts, or unavailable networks or services.",
      ],
    },
    {
      heading: "Changes to these terms",
      paragraphs: [
        "We may update these terms as the app changes. We will update the date above and, where required, notify you in the app. Continued use after an update means you accept the revised terms.",
      ],
    },
    {
      heading: "Contact",
      paragraphs: [
        `For questions about these terms, email ${SUPPORT_EMAIL}.`,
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
