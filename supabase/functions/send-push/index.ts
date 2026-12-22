// SafeCordon FCM-only push sender (Firebase Cloud Messaging HTTP v1).
//
// Called by Supabase database triggers/cron through pg_net for persisted
// public.sos_events and public.place_events. Uses a Firebase service account
// kept only in Supabase secrets; does NOT use Expo Push Service.
//
// Deploy (from the repo root, once linked to the project):
//   supabase functions deploy send-push --no-verify-jwt
//
// Required secrets:
//   FCM_SERVICE_ACCOUNT   Raw Firebase service-account JSON
//   PUSH_WEBHOOK_SECRET   Shared secret also stored in
//                         private.push_delivery_config.webhook_secret
//
// Supabase automatically provides SUPABASE_URL and a service-role/secret key
// to Edge Functions. No client token is accepted or trusted here.

const FCM_SCOPE = "https://www.googleapis.com/auth/firebase.messaging";
const DEFAULT_TOKEN_URI = "https://oauth2.googleapis.com/token";
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type PushKind = "sos" | "place_event" | "sos_cancel" | "low_battery";

type ServiceAccount = {
  project_id: string;
  client_email: string;
  private_key: string;
  token_uri: string;
};

type ClaimedEvent = {
  kind: PushKind;
  id: string;
  circle_id: string | null;
  user_id: string;
  actor_id?: string | null;
  actor_name?: string;
  display_name?: string | null;
  place_name?: string;
  event_type?: "arrived" | "left";
  battery_level?: number | null;
  is_charging?: boolean;
  lat?: number | null;
  lng?: number | null;
  created_at?: string;
};

type RecipientTarget = {
  userId: string;
  circleId: string | null;
};

type NotificationPrefRow = {
  user_id: string;
  place_alerts?: boolean | null;
  low_battery_alerts?: boolean | null;
  quiet_hours_enabled?: boolean | null;
  quiet_start?: string | null;
  quiet_end?: string | null;
  timezone?: string | null;
};

type TokenRow = {
  user_id: string;
  token: string;
  circle_id: string | null;
};

type FcmResult = {
  ok: boolean;
  status: number;
  errorCode?: string;
  errorStatus?: string;
  message?: string;
  networkError?: boolean;
};

type DeliverySummary = {
  sent: number;
  alreadySent: number;
  invalidTokens: number;
  transientFailures: number;
};

let cachedAccount: ServiceAccount | null = null;
let cachedAccessToken: { value: string; expiresAt: number } | null = null;

function env(name: string): string | null {
  const value = Deno.env.get(name);
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

function clip(value: unknown, max: number): string {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1))}…`;
}

function timingSafeEqual(a: string, b: string): boolean {
  const left = new TextEncoder().encode(a);
  const right = new TextEncoder().encode(b);
  let diff = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i += 1) {
    diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  }
  return diff === 0;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64Url(input: Uint8Array | string): string {
  const bytes =
    typeof input === "string" ? new TextEncoder().encode(input) : input;
  return bytesToBase64(bytes)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function loadServiceAccount(): ServiceAccount {
  if (cachedAccount) return cachedAccount;

  const raw = env("FCM_SERVICE_ACCOUNT");
  if (!raw) {
    throw new Error("FCM_SERVICE_ACCOUNT secret is not set");
  }

  let parsed: any;
  try {
    parsed = JSON.parse(raw);
    if (typeof parsed === "string") parsed = JSON.parse(parsed);
  } catch {
    throw new Error("FCM_SERVICE_ACCOUNT is not valid JSON");
  }

  const projectId = typeof parsed?.project_id === "string" ? parsed.project_id.trim() : "";
  const clientEmail =
    typeof parsed?.client_email === "string" ? parsed.client_email.trim() : "";
  const privateKey =
    typeof parsed?.private_key === "string" ? parsed.private_key.trim() : "";
  const tokenUri =
    typeof parsed?.token_uri === "string" && parsed.token_uri.trim()
      ? parsed.token_uri.trim()
      : DEFAULT_TOKEN_URI;

  if (!projectId || !clientEmail || !privateKey) {
    throw new Error(
      "FCM_SERVICE_ACCOUNT is missing project_id, client_email, or private_key",
    );
  }

  cachedAccount = {
    project_id: projectId,
    client_email: clientEmail,
    private_key: privateKey,
    token_uri: tokenUri,
  };
  return cachedAccount;
}

async function getGoogleAccessToken(forceRefresh = false): Promise<string> {
  if (
    !forceRefresh &&
    cachedAccessToken &&
    Date.now() < cachedAccessToken.expiresAt - 60_000
  ) {
    return cachedAccessToken.value;
  }

  const account = loadServiceAccount();
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = base64Url(
    JSON.stringify({
      iss: account.client_email,
      scope: FCM_SCOPE,
      aud: account.token_uri,
      iat: now,
      exp: now + 3600,
    }),
  );
  const signingInput = `${header}.${claims}`;

  const pemBody = account.private_key
    .replace(/\\n/g, "\n")
    .replace(/-----BEGIN PRIVATE KEY-----/g, "")
    .replace(/-----END PRIVATE KEY-----/g, "")
    .replace(/\s+/g, "");

  let der: Uint8Array<ArrayBuffer>;
  try {
    const binary = atob(pemBody);
    const buffer = new ArrayBuffer(binary.length);
    der = new Uint8Array(buffer);
    for (let i = 0; i < binary.length; i += 1) {
      der[i] = binary.charCodeAt(i);
    }
  } catch {
    throw new Error("FCM_SERVICE_ACCOUNT private_key is not valid PEM");
  }

  const key = await crypto.subtle.importKey(
    "pkcs8",
    der,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    new TextEncoder().encode(signingInput),
  );
  const assertion = `${signingInput}.${base64Url(new Uint8Array(signature))}`;

  const form = new URLSearchParams({
    grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
    assertion,
  });
  const response = await fetch(account.token_uri, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form.toString(),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(
      `Google OAuth failed (${response.status}): ${clip(text, 300)}`,
    );
  }

  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error("Google OAuth returned invalid JSON");
  }
  if (typeof json?.access_token !== "string" || !json.access_token) {
    throw new Error("Google OAuth response did not include an access token");
  }

  const expiresIn =
    typeof json.expires_in === "number" && json.expires_in > 0
      ? json.expires_in
      : 3600;
  cachedAccessToken = {
    value: json.access_token,
    expiresAt: Date.now() + expiresIn * 1000,
  };
  return cachedAccessToken.value;
}

function supabaseUrl(): string {
  const url = env("SUPABASE_URL");
  if (!url) throw new Error("SUPABASE_URL is not set");
  return url.replace(/\/+$/, "");
}

function serviceKey(): string {
  const direct =
    env("SUPABASE_SERVICE_ROLE_KEY") ?? env("SUPABASE_SECRET_KEY");
  if (direct) return direct;

  // Newer Supabase projects can expose SUPABASE_SECRET_KEYS as a JSON object
  // of secret keys rather than the legacy SUPABASE_SERVICE_ROLE_KEY.
  const keysRaw = env("SUPABASE_SECRET_KEYS");
  if (keysRaw) {
    try {
      const parsed = JSON.parse(keysRaw);
      if (typeof parsed === "string" && parsed) return parsed;
      if (parsed && typeof parsed === "object") {
        const record = parsed as Record<string, unknown>;
        if (typeof record.default === "string" && record.default) {
          return record.default;
        }
        for (const value of Object.values(record)) {
          if (typeof value === "string" && value) return value;
        }
      }
    } catch {
      // Fall through to the configuration error below.
    }
  }

  throw new Error("Supabase service role/secret key is not configured");
}

function restUrl(path: string): string {
  return `${supabaseUrl()}/rest/v1/${path}`;
}

async function restFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const key = serviceKey();
  const headers = new Headers(init.headers);
  headers.set("apikey", key);
  headers.set("Authorization", `Bearer ${key}`);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  return await fetch(restUrl(path), { ...init, headers });
}

async function restJson<T = any>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await restFetch(path, init);
  const text = await response.text();
  if (!response.ok) {
    throw new Error(
      `Supabase REST ${path.split("?")[0]} failed (${response.status}): ${clip(text, 300)}`,
    );
  }
  if (!text) return null as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null as T;
  }
}

async function rpc<T = any>(name: string, args: Record<string, unknown>): Promise<T> {
  return await restJson<T>(`rpc/${name}`, {
    method: "POST",
    body: JSON.stringify(args),
  });
}

/** Parses `"HH:MM"` or `"HH:MM:SS"` into minutes since midnight `[0, 1439]`. */
export function parseClockMinutes(clock: string | null | undefined): number | null {
  if (typeof clock !== "string") return null;
  const match = clock.trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return null;
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return hours * 60 + minutes;
}

/** Returns current local minutes since midnight in an IANA timezone, falling back to UTC. */
export function localMinutesInTimezone(
  now: Date,
  timeZone: string | null | undefined,
): number {
  const candidates =
    typeof timeZone === "string" && timeZone.trim() ? [timeZone.trim(), "UTC"] : ["UTC"];
  for (const tz of candidates) {
    try {
      const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone: tz,
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).formatToParts(now);
      const hourRaw = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
      const minuteRaw = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
      if (Number.isFinite(hourRaw) && Number.isFinite(minuteRaw)) {
        return (hourRaw % 24) * 60 + (minuteRaw % 60);
      }
    } catch {
      // Invalid IANA timezone string: fall through to UTC.
    }
  }
  return now.getUTCHours() * 60 + now.getUTCMinutes();
}

/** Evaluates whether `now` falls inside a user's configured quiet-hours window. */
export function isWithinQuietHours(
  pref: NotificationPrefRow | null | undefined,
  now = new Date(),
): boolean {
  if (!pref?.quiet_hours_enabled) return false;
  const start = parseClockMinutes(pref.quiet_start);
  const end = parseClockMinutes(pref.quiet_end);
  if (start === null || end === null || start === end) return false;

  const current = localMinutesInTimezone(now, pref.timezone);
  if (start < end) {
    return current >= start && current < end;
  }
  // Overnight wrap (for example 22:00 to 07:00).
  return current >= start || current < end;
}

/**
 * Determines whether a recipient receives an inbox item and/or live FCM push.
 * Emergency SOS and cancellations always bypass toggles and quiet hours.
 */
export function classifyRecipientDelivery(
  kind: PushKind,
  pref: NotificationPrefRow | null | undefined,
  now = new Date(),
): { allowInbox: boolean; allowPush: boolean } {
  if (kind === "sos" || kind === "sos_cancel") {
    return { allowInbox: true, allowPush: true };
  }

  const enabled =
    kind === "place_event"
      ? pref?.place_alerts !== false
      : kind === "low_battery"
        ? pref?.low_battery_alerts !== false
        : true;

  if (!enabled) {
    return { allowInbox: false, allowPush: false };
  }

  return {
    allowInbox: true,
    allowPush: !isWithinQuietHours(pref, now),
  };
}

async function getRecipientTargets(event: ClaimedEvent): Promise<RecipientTarget[]> {
  if (event.kind === "low_battery") {
    const actorCircles = await restJson<{ circle_id: string }[]>(
      `circle_members?user_id=eq.${encodeURIComponent(event.user_id)}&select=circle_id&order=joined_at.asc`,
    );
    const circleIds = Array.from(
      new Set(
        (actorCircles ?? [])
          .map((row) => row.circle_id)
          .filter((id): id is string => typeof id === "string" && id.length > 0),
      ),
    );
    if (circleIds.length === 0) return [];

    const members = await restJson<{ user_id: string; circle_id: string }[]>(
      `circle_members?circle_id=in.(${circleIds.join(",")})&select=user_id,circle_id&order=joined_at.asc`,
    );
    const byUser = new Map<string, string>();
    for (const member of members ?? []) {
      if (
        typeof member.user_id === "string" &&
        member.user_id.length > 0 &&
        member.user_id !== event.user_id &&
        typeof member.circle_id === "string" &&
        !byUser.has(member.user_id)
      ) {
        byUser.set(member.user_id, member.circle_id);
      }
    }
    return Array.from(byUser.entries()).map(([userId, circleId]) => ({
      userId,
      circleId,
    }));
  }

  if (!event.circle_id) return [];
  const members = await restJson<{ user_id: string }[]>(
    `circle_members?circle_id=eq.${encodeURIComponent(event.circle_id)}&select=user_id`,
  );
  const excludeUserId = event.kind === "sos_cancel" ? null : event.user_id;
  const seen = new Set<string>();
  const targets: RecipientTarget[] = [];
  for (const member of members ?? []) {
    const uid = member.user_id;
    if (
      typeof uid === "string" &&
      uid.length > 0 &&
      (excludeUserId === null || uid !== excludeUserId) &&
      !seen.has(uid)
    ) {
      seen.add(uid);
      targets.push({ userId: uid, circleId: event.circle_id });
    }
  }
  return targets;
}

async function getNotificationPreferencesByUser(
  userIds: string[],
): Promise<Map<string, NotificationPrefRow>> {
  const map = new Map<string, NotificationPrefRow>();
  if (userIds.length === 0) return map;

  const rows = await restJson<NotificationPrefRow[]>(
    `notification_preferences?user_id=in.(${userIds.join(",")})&select=user_id,place_alerts,low_battery_alerts,quiet_hours_enabled,quiet_start,quiet_end,timezone`,
  );
  for (const row of rows ?? []) {
    if (row?.user_id) map.set(row.user_id, row);
  }
  return map;
}

async function getTokensForTargets(targets: RecipientTarget[]): Promise<TokenRow[]> {
  if (targets.length === 0) return [];
  const circleByUser = new Map<string, string | null>();
  for (const t of targets) {
    if (!circleByUser.has(t.userId)) circleByUser.set(t.userId, t.circleId);
  }
  const userIds = Array.from(circleByUser.keys());
  const tokens = await restJson<{ user_id: string; token: string }[]>(
    `push_tokens?provider=eq.fcm&user_id=in.(${userIds.join(",")})&select=user_id,token`,
  );
  return (tokens ?? [])
    .filter(
      (row) =>
        row &&
        typeof row.user_id === "string" &&
        typeof row.token === "string" &&
        row.token.length > 0,
    )
    .map((row) => ({
      user_id: row.user_id,
      token: row.token,
      circle_id: circleByUser.get(row.user_id) ?? null,
    }));
}

async function getDeliveredTokens(kind: PushKind, id: string): Promise<Set<string>> {
  const rows = await restJson<{ token: string }[]>(
    `push_deliveries?event_kind=eq.${encodeURIComponent(kind)}&event_id=eq.${encodeURIComponent(id)}&select=token`,
  );
  return new Set((rows ?? []).map((row) => row.token).filter(Boolean));
}

async function recordDeliveries(
  kind: PushKind,
  id: string,
  tokens: string[],
): Promise<void> {
  if (tokens.length === 0) return;
  const response = await restFetch("push_deliveries", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Prefer: "resolution=merge-duplicates,return=minimal",
    },
    body: JSON.stringify(
      tokens.map((token) => ({
        event_kind: kind,
        event_id: id,
        token,
      })),
    ),
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(
      `Recording push deliveries failed (${response.status}): ${clip(text, 300)}`,
    );
  }
}

async function deleteInvalidToken(token: string): Promise<void> {
  const response = await restFetch(
    `push_tokens?provider=eq.fcm&token=eq.${encodeURIComponent(token)}`,
    { method: "DELETE" },
  );
  if (!response.ok) {
    const text = await response.text();
    console.warn(
      `Failed to remove invalid FCM token (${response.status}): ${clip(text, 200)}`,
    );
  }
}

export function buildFcmMessage(
  recipient: TokenRow | string,
  event: ClaimedEvent,
): Record<string, unknown> {
  const token = typeof recipient === "string" ? recipient : recipient.token;
  const targetCircleId =
    (typeof recipient === "string" ? event.circle_id : recipient.circle_id) ??
    event.circle_id ??
    "";

  if (event.kind === "sos_cancel") {
    // Data-only, high priority: wakes the Android app's native FCM handler in
    // foreground/background and stops any ringing SOS alarm without showing a
    // new notification.
    return {
      token,
      data: {
        type: "sos_cancelled",
        event_id: event.id,
        circle_id: targetCircleId,
        user_id: event.user_id,
        actor_id: event.actor_id ?? "",
        url: "safecordon://map",
      },
      android: {
        priority: "high",
        ttl: "300s",
      },
    };
  }

  const isSos = event.kind === "sos";
  const isLowBattery = event.kind === "low_battery";
  const name = isSos
    ? clip(event.display_name || "Someone", 80)
    : clip(event.actor_name || "Someone", 80);
  const place = clip(event.place_name || "a place", 120);
  const batteryLevel =
    typeof event.battery_level === "number" && Number.isFinite(event.battery_level)
      ? Math.max(0, Math.min(100, Math.round(event.battery_level)))
      : null;

  let title: string;
  let body: string;
  const data: Record<string, string> = {
    type: isSos ? "sos" : isLowBattery ? "low_battery" : "place_event",
    event_id: event.id,
    circle_id: targetCircleId,
    user_id: event.user_id,
    url: "safecordon://map",
  };

  if (isSos) {
    title = `SOS from ${name}`;
    body = `${name} needs help. Tap to see their location.`;
    data.lat = String(event.lat ?? "");
    data.lng = String(event.lng ?? "");
  } else if (isLowBattery) {
    title = "Low battery alert";
    body =
      batteryLevel !== null
        ? `${name}'s phone battery is at ${batteryLevel}%`
        : `${name}'s phone battery is below 15%`;
    data.battery_level = batteryLevel !== null ? String(batteryLevel) : "";
    data.lat = String(event.lat ?? "");
    data.lng = String(event.lng ?? "");
  } else {
    title = "Place alert";
    body =
      event.event_type === "left"
        ? `${name} left ${place}`
        : `${name} arrived at ${place}`;
    data.place_name = place;
    data.event_type = event.event_type ?? "";
  }

  // Include the display text and sender name in `data`: the Android app's
  // native FCM handler uses these for the notification and spoken SOS alert.
  if (isSos) {
    data.display_name = name;
    data.title = clip(title, 100);
    data.body = clip(body, 220);
  }

  const channelId = isSos ? "sos_ring" : isLowBattery ? "battery" : "places";

  return {
    token,
    notification: {
      title: clip(title, 100),
      body: clip(body, 220),
    },
    data,
    android: {
      priority: "high",
      ttl: isSos ? "1800s" : "3600s",
      notification: {
        channel_id: channelId,
        sound: isSos ? "sos_alarm" : "default",
        tag: `${event.kind}:${event.id}`,
        notification_priority: isSos ? "PRIORITY_MAX" : "PRIORITY_HIGH",
        visibility: "PUBLIC",
      },
    },
  };
}

function classifyFcmFailure(result: FcmResult): {
  invalidToken: boolean;
  detail: string;
} {
  if (result.networkError) {
    return { invalidToken: false, detail: "network error" };
  }

  const statusText = String(result.errorStatus ?? "");
  const errorCode = String(result.errorCode ?? "");
  const message = String(result.message ?? "");

  const invalidToken =
    result.status === 404 ||
    statusText === "NOT_FOUND" ||
    errorCode === "UNREGISTERED" ||
    (result.status === 400 && /registration token/i.test(message));

  const detail = clip(
    `${result.status} ${errorCode || statusText} ${message}`.trim(),
    220,
  );
  return { invalidToken, detail };
}

async function sendFcmMessage(
  projectId: string,
  accessToken: string,
  message: Record<string, unknown>,
): Promise<FcmResult> {
  const url = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/messages:send`;
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ message }),
    });
    const rawText = await response.text();
    if (response.ok) {
      return { ok: true, status: response.status };
    }

    let parsed: any = null;
    try {
      parsed = rawText ? JSON.parse(rawText) : null;
    } catch {
      // Keep raw text for classification/logging.
    }
    const error = parsed?.error;
    const details = Array.isArray(error?.details) ? error.details : [];
    const errorCode =
      details
        .map((detail: any) => detail?.errorCode)
        .find((code: unknown) => typeof code === "string") ?? undefined;
    return {
      ok: false,
      status: response.status,
      errorCode,
      errorStatus:
        typeof error?.status === "string" ? error.status : undefined,
      message: clip(error?.message ?? rawText, 300),
    };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      message: error instanceof Error ? error.message : String(error),
      networkError: true,
    };
  }
}

export function buildInboxEntry(
  event: ClaimedEvent,
  recipientUserId: string,
  recipientCircleId: string | null = event.circle_id,
): Record<string, unknown> | null {
  const circleId = recipientCircleId ?? event.circle_id ?? null;

  if (event.kind === "sos") {
    const name = clip(event.display_name || "Someone", 80);
    return {
      user_id: recipientUserId,
      circle_id: circleId,
      kind: "sos",
      category: "sos",
      title: clip(`SOS from ${name}`, 100),
      body: clip(`${name} needs help. Tap to see their location.`, 220),
      actor_user_id: event.user_id,
      actor_name: name,
      event_ref: event.id,
      action_url: "safecordon://map",
      dedupe_key: `sos:${event.id}`,
      payload: {
        event_id: event.id,
        circle_id: circleId,
        user_id: event.user_id,
        lat: event.lat ?? null,
        lng: event.lng ?? null,
      },
      created_at: event.created_at ?? new Date().toISOString(),
    };
  }

  if (event.kind === "sos_cancel") {
    if (event.actor_id && event.actor_id === recipientUserId) {
      return null;
    }
    const name = clip(event.actor_name || "Someone", 80);
    return {
      user_id: recipientUserId,
      circle_id: circleId,
      kind: "sos_cancel",
      category: "sos",
      title: "SOS cancelled",
      body: clip(`${name} cancelled the SOS alert.`, 220),
      actor_user_id: event.actor_id ?? event.user_id,
      actor_name: name,
      event_ref: event.id,
      action_url: "safecordon://map",
      dedupe_key: `sos_cancel:${event.id}`,
      payload: {
        event_id: event.id,
        circle_id: circleId,
        user_id: event.user_id,
        actor_id: event.actor_id ?? null,
      },
      created_at: event.created_at ?? new Date().toISOString(),
    };
  }

  if (event.kind === "place_event") {
    const name = clip(event.actor_name || "Someone", 80);
    const place = clip(event.place_name || "a place", 120);
    const eventType = event.event_type === "left" ? "left" : "arrived";
    return {
      user_id: recipientUserId,
      circle_id: circleId,
      kind: "place_event",
      category: "places",
      title: "Place alert",
      body: clip(
        eventType === "left" ? `${name} left ${place}` : `${name} arrived at ${place}`,
        220,
      ),
      actor_user_id: event.user_id,
      actor_name: name,
      event_ref: event.id,
      action_url: "safecordon://map",
      dedupe_key: `place_event:${event.id}`,
      payload: {
        event_id: event.id,
        circle_id: circleId,
        user_id: event.user_id,
        place_name: place,
        event_type: eventType,
      },
      created_at: event.created_at ?? new Date().toISOString(),
    };
  }

  if (event.kind === "low_battery") {
    const name = clip(event.actor_name || "Someone", 80);
    const batteryLevel =
      typeof event.battery_level === "number" && Number.isFinite(event.battery_level)
        ? Math.max(0, Math.min(100, Math.round(event.battery_level)))
        : null;
    return {
      user_id: recipientUserId,
      circle_id: circleId,
      kind: "low_battery",
      category: "battery",
      title: "Low battery alert",
      body: clip(
        batteryLevel !== null
          ? `${name}'s phone battery is at ${batteryLevel}%`
          : `${name}'s phone battery is below 15%`,
        220,
      ),
      actor_user_id: event.user_id,
      actor_name: name,
      event_ref: event.id,
      action_url: "safecordon://map",
      dedupe_key: `low_battery:${event.id}`,
      payload: {
        event_id: event.id,
        circle_id: circleId,
        user_id: event.user_id,
        battery_level: batteryLevel,
        lat: event.lat ?? null,
        lng: event.lng ?? null,
      },
      created_at: event.created_at ?? new Date().toISOString(),
    };
  }

  return null;
}

async function recordUserNotifications(
  event: ClaimedEvent,
  targets: RecipientTarget[],
): Promise<void> {
  const seen = new Set<string>();
  const rows: Record<string, unknown>[] = [];
  for (const target of targets) {
    if (seen.has(target.userId)) continue;
    seen.add(target.userId);
    const entry = buildInboxEntry(event, target.userId, target.circleId);
    if (entry) rows.push(entry);
  }

  if (rows.length === 0) return;

  try {
    const response = await restFetch(
      "user_notifications?on_conflict=user_id,dedupe_key",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Prefer: "resolution=ignore-duplicates,return=minimal",
        },
        body: JSON.stringify(rows),
      },
    );
    if (!response.ok) {
      const text = await response.text();
      console.warn(
        `Recording user notifications skipped (${response.status}): ${clip(text, 200)}`,
      );
    }
  } catch (error) {
    console.warn(
      "Recording user notifications failed:",
      error instanceof Error ? error.message : error,
    );
  }
}

async function deliverEvent(event: ClaimedEvent): Promise<DeliverySummary> {
  const targets = await getRecipientTargets(event);
  if (targets.length === 0) {
    return { sent: 0, alreadySent: 0, invalidTokens: 0, transientFailures: 0 };
  }

  const requiresPrefs =
    event.kind === "place_event" || event.kind === "low_battery";
  const prefsByUser = requiresPrefs
    ? await getNotificationPreferencesByUser(targets.map((t) => t.userId))
    : new Map<string, NotificationPrefRow>();

  const now = new Date();
  const inboxTargets: RecipientTarget[] = [];
  const pushTargets: RecipientTarget[] = [];

  for (const target of targets) {
    const verdict = classifyRecipientDelivery(
      event.kind,
      prefsByUser.get(target.userId),
      now,
    );
    if (verdict.allowInbox) inboxTargets.push(target);
    if (verdict.allowPush) pushTargets.push(target);
  }

  // Record inbox entries for all eligible recipients (including quiet-hours
  // recipients, who stay silent on push but still see activity inside the app).
  if (inboxTargets.length > 0) {
    await recordUserNotifications(event, inboxTargets);
  }

  if (pushTargets.length === 0) {
    return { sent: 0, alreadySent: 0, invalidTokens: 0, transientFailures: 0 };
  }

  const tokens = await getTokensForTargets(pushTargets);
  if (tokens.length === 0) {
    return { sent: 0, alreadySent: 0, invalidTokens: 0, transientFailures: 0 };
  }

  const delivered = await getDeliveredTokens(event.kind, event.id);
  const pending = tokens.filter((row) => !delivered.has(row.token));
  const alreadySent = tokens.length - pending.length;
  if (pending.length === 0) {
    return {
      sent: 0,
      alreadySent,
      invalidTokens: 0,
      transientFailures: 0,
    };
  }

  const account = loadServiceAccount();
  let accessToken = await getGoogleAccessToken();
  let sent = 0;
  let invalidTokens = 0;
  let transientFailures = 0;

  // Small batches keep latency low without blasting FCM for large circles.
  for (let offset = 0; offset < pending.length; offset += 10) {
    const batch = pending.slice(offset, offset + 10);
    const results = await Promise.all(
      batch.map(async (recipient) => {
        let result = await sendFcmMessage(
          account.project_id,
          accessToken,
          buildFcmMessage(recipient, event),
        );
        if (result.status === 401) {
          accessToken = await getGoogleAccessToken(true);
          result = await sendFcmMessage(
            account.project_id,
            accessToken,
            buildFcmMessage(recipient, event),
          );
        }
        return { recipient, result };
      }),
    );

    const successfulRecipients: TokenRow[] = [];
    for (const { recipient, result } of results) {
      if (result.ok) {
        successfulRecipients.push(recipient);
        continue;
      }

      const failure = classifyFcmFailure(result);

      if (failure.invalidToken) {
        invalidTokens += 1;
        await deleteInvalidToken(recipient.token);
      } else {
        transientFailures += 1;
        console.warn(`FCM send failed: ${failure.detail}`);
      }
    }

    if (successfulRecipients.length > 0) {
      await recordDeliveries(
        event.kind,
        event.id,
        successfulRecipients.map((r) => r.token),
      );
      sent += successfulRecipients.length;
    }
  }

  return { sent, alreadySent, invalidTokens, transientFailures };
}

async function handlePushRequest(request: Request): Promise<Response> {
  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  const expectedSecret = env("PUSH_WEBHOOK_SECRET");
  if (!expectedSecret) {
    console.error("PUSH_WEBHOOK_SECRET is not set");
    return jsonResponse({ error: "Server is not configured" }, 500);
  }
  const providedSecret = request.headers.get("x-push-webhook-secret") ?? "";
  if (!timingSafeEqual(providedSecret, expectedSecret)) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }

  let payload: any;
  try {
    payload = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON" }, 400);
  }

  const kind = payload?.kind;
  const id = String(payload?.id ?? "");
  if (
    kind !== "sos" &&
    kind !== "place_event" &&
    kind !== "sos_cancel" &&
    kind !== "low_battery"
  ) {
    return jsonResponse({ error: "Unsupported push kind" }, 400);
  }
  const validId =
    kind === "place_event" ? /^[0-9]+$/.test(id) : UUID_RE.test(id);
  if (!validId) {
    return jsonResponse({ error: "Invalid event id" }, 400);
  }

  let claimed: ClaimedEvent | null = null;
  try {
    claimed = await rpc<ClaimedEvent | null>("claim_push_event", {
      p_kind: kind,
      p_id: id,
    });
    if (!claimed) {
      return jsonResponse({ ok: true, skipped: "not_claimed" });
    }

    const summary = await deliverEvent(claimed);
    const retryable = summary.transientFailures > 0;
    await rpc("complete_push_event", {
      p_kind: kind,
      p_id: id,
      p_success: !retryable,
    });

    return jsonResponse({
      ok: true,
      kind,
      id,
      ...summary,
      retryable,
    });
  } catch (error) {
    if (claimed) {
      // Release the claim immediately so cron can retry instead of waiting for
      // the two-minute stale-claim timeout.
      await rpc("complete_push_event", {
        p_kind: kind,
        p_id: id,
        p_success: false,
      }).catch(() => undefined);
    }
    console.error(
      "send-push failed:",
      error instanceof Error ? error.message : error,
    );
    return jsonResponse({ error: "Push dispatch failed" }, 500);
  }
}

if (typeof Deno !== "undefined" && typeof Deno.serve === "function") {
  Deno.serve(handlePushRequest);
}
