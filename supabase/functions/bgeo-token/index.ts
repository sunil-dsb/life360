// SafeCordon BGeo ingest-token mint (Stage 1B).
//
// The BGeo native uploader must NOT use the Supabase user session: giving
// the native engine a refresh token makes it race the JS client's
// auto-refresh over the same rotating refresh token, which revokes the
// session (verified on emulator — uploads stuck on HTTP 401 and the user
// signed out). Instead, the app exchanges its live user JWT here for a
// long-lived (90-day), endpoint-scoped ingest token:
//
//   POST /functions/v1/bgeo-token   Authorization: Bearer <user access token>
//   -> 200 { token, expires_at }
//
// The token is an HS256 JWT signed with the service-role key (which never
// leaves Edge Functions) carrying { sub: userId, kind: "bgeo-ingest-v1",
// iat, exp }. bgeo-ingest verifies it in verifyIngestToken. Gateway JWT
// verification can stay ON for this function (callers present a real user
// JWT; getUser below re-checks it defense-in-depth).
//
// Deploy (Dashboard: create function `bgeo-token`, paste this file, deploy
// with "Verify JWT" ON; or CLI from the repo root once linked):
//   supabase functions deploy bgeo-token

import { createClient } from "npm:@supabase/supabase-js@2";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const INGEST_TOKEN_KIND = "bgeo-ingest-v1";
const INGEST_TOKEN_TTL_SECONDS = 90 * 24 * 60 * 60;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...CORS_HEADERS,
    },
  });
}

function env(name: string): string | null {
  const value = Deno.env.get(name);
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function resolveServiceKey(): string {
  const direct = env("SUPABASE_SERVICE_ROLE_KEY") ?? env("SUPABASE_SECRET_KEY");
  if (direct) return direct;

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

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }

  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.toLowerCase().startsWith("bearer ")) {
    return jsonResponse({ error: "Please sign in again." }, 401);
  }
  const token = authHeader.slice("bearer ".length).trim();
  if (!token) {
    return jsonResponse({ error: "Please sign in again." }, 401);
  }

  let url: string;
  let serviceKey: string;
  try {
    url = env("SUPABASE_URL") ?? "";
    if (!url) throw new Error("SUPABASE_URL is not set");
    url = url.replace(/\/+$/, "");
    serviceKey = resolveServiceKey();
  } catch (e) {
    console.error("BGeo token configuration error:", e);
    return jsonResponse({ error: "Token minting is not configured." }, 500);
  }

  try {
    const admin = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userData, error: userError } = await admin.auth.getUser(
      token,
    );
    if (userError || !userData?.user?.id) {
      return jsonResponse({ error: "Please sign in again." }, 401);
    }
    const userId = userData.user.id;

    const encoder = new TextEncoder();
    const nowSec = Math.floor(Date.now() / 1000);
    const expSec = nowSec + INGEST_TOKEN_TTL_SECONDS;
    const headerB64 = base64UrlEncode(
      encoder.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })),
    );
    const payloadB64 = base64UrlEncode(
      encoder.encode(
        JSON.stringify({
          sub: userId,
          kind: INGEST_TOKEN_KIND,
          iat: nowSec,
          exp: expSec,
        }),
      ),
    );
    const signingInput = `${headerB64}.${payloadB64}`;
    const key = await crypto.subtle.importKey(
      "raw",
      encoder.encode(serviceKey),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const signature = await crypto.subtle.sign(
      "HMAC",
      key,
      encoder.encode(signingInput),
    );
    const ingestToken = `${signingInput}.${base64UrlEncode(new Uint8Array(signature))}`;

    return jsonResponse({
      token: ingestToken,
      expires_at: new Date(expSec * 1000).toISOString(),
    });
  } catch (e) {
    console.error(
      "BGeo token mint failed:",
      e instanceof Error ? e.message : e,
    );
    return jsonResponse({ error: "Token minting failed. Please retry." }, 500);
  }
});
