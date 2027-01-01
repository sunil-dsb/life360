// SafeCordon public Live Link viewer API.
//
// Serves temporary expiring live location links (TTL 15m to 8h) created by
// authenticated 18+ adults via create_live_link(). Raw tokens are NEVER stored
// in the database; only their SHA-256 hash is looked up.
//
// Preferred transport (keeps secret token & viewer id out of URL query logs):
//   GET /functions/v1/live-link
//   Headers:
//     x-live-link-token: <64-char hex token>
//     x-viewer-id: <optional anonymous browser UUID>
//
// Fallback transport (for direct testing):
//   GET /functions/v1/live-link/<64-char hex token>
//
// IMPORTANT: Supabase rewrites text/html on *.supabase.co to text/plain, so
// this function returns JSON only. The HTML MapLibre viewer lives in web/ and
// is hosted on Vercel.
//
// Deploy (from repo root):
//   supabase functions deploy live-link --no-verify-jwt
//
// Optional env:
//   LIVE_LINK_ALLOWED_ORIGINS - comma-separated list of allowed viewer origins
//                               (e.g. https://safecordon-live.vercel.app).
//                               Defaults to "*" when unset so preview deploys work.

import { createClient } from "npm:@supabase/supabase-js@2";

export const TOKEN_RE = /^[a-f0-9]{64}$/i;
export const VIEWER_ID_RE = /^[A-Za-z0-9._-]{16,128}$/;

export const IP_RATE_LIMIT_PER_MIN = 60;
export const TOKEN_RATE_LIMIT_PER_MIN = 240;

const BASE_SECURITY_HEADERS: Record<string, string> = {
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "content-type, apikey, x-live-link-token, x-viewer-id",
};

function env(name: string): string | null {
  if (typeof Deno === "undefined") return null;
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
      // Fall through to error.
    }
  }

  throw new Error("Supabase service role/secret key is not configured");
}

export function resolveCorsOrigin(
  requestOrigin: string | null,
  allowedOriginsEnv: string | null,
): string {
  if (!allowedOriginsEnv || !allowedOriginsEnv.trim()) {
    return "*";
  }
  const allowlist = allowedOriginsEnv
    .split(",")
    .map((item) => item.trim().replace(/\/+$/, ""))
    .filter(Boolean);
  if (allowlist.length === 0) return "*";
  if (allowlist.includes("*")) return "*";

  const normalized = (requestOrigin ?? "").trim().replace(/\/+$/, "");
  if (normalized && allowlist.includes(normalized)) {
    return normalized;
  }
  return allowlist[0];
}

function responseHeaders(origin: string, extra?: Record<string, string>): Record<string, string> {
  return {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": origin,
    Vary: "Origin",
    ...BASE_SECURITY_HEADERS,
    ...extra,
  };
}

function jsonResponse(
  body: unknown,
  status: number,
  origin: string,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: responseHeaders(origin, extraHeaders),
  });
}

export function extractTokenFromRequest(
  urlPathname: string,
  headerToken: string | null,
): string | null {
  const fromHeader = (headerToken ?? "").trim();
  if (fromHeader) {
    return TOKEN_RE.test(fromHeader) ? fromHeader.toLowerCase() : null;
  }

  const segments = urlPathname.split("/").filter(Boolean);
  const last = segments[segments.length - 1] ?? "";
  if (last === "live-link") return null;
  return TOKEN_RE.test(last) ? last.toLowerCase() : null;
}

export function extractViewerId(headerViewerId: string | null): string | null {
  const trimmed = (headerViewerId ?? "").trim();
  if (!trimmed) return null;
  return VIEWER_ID_RE.test(trimmed) ? trimmed : null;
}

/**
 * Returns a stable anonymous viewer identifier for unique-viewer caps.
 * Prefers the browser's random `x-viewer-id`; falls back to IP + User-Agent
 * when missing (e.g. curl or blocked storage) so callers cannot bypass
 * `max_viewers` simply by omitting the header.
 */
export function resolveViewerKey(headers: Headers): string {
  const headerId = extractViewerId(headers.get("x-viewer-id"));
  if (headerId) return `vid:${headerId}`;
  const ip = extractClientIp(headers);
  const ua = (headers.get("user-agent") ?? "unknown").trim().slice(0, 160);
  return `ipua:${ip}|${ua}`;
}

export function extractClientIp(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = headers.get("cf-connecting-ip") ?? headers.get("x-real-ip");
  if (realIp?.trim()) return realIp.trim();
  return "unknown";
}

export async function sha256Hex(value: string): Promise<string> {
  const data = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function mapPublicStateToHttp(state: unknown): {
  status: number;
  body: Record<string, unknown>;
} {
  const record =
    state && typeof state === "object" && !Array.isArray(state)
      ? (state as Record<string, unknown>)
      : {};
  const kind = record.status;

  if (kind === "active") {
    return {
      status: 200,
      body: {
        status: "active",
        firstName: typeof record.firstName === "string" ? record.firstName : "Someone",
        expiresAt: record.expiresAt ?? null,
        serverTime: record.serverTime ?? new Date().toISOString(),
        destination: record.destination ?? null,
        location: record.location ?? null,
        remainingDistanceM:
          typeof record.remainingDistanceM === "number" ? record.remainingDistanceM : null,
        arrived: record.arrived === true,
      },
    };
  }

  if (kind === "ended") {
    return {
      status: 410,
      body: {
        status: "ended",
        error: "This live link has ended.",
      },
    };
  }

  if (kind === "viewer_limit") {
    return {
      status: 403,
      body: {
        status: "viewer_limit",
        error: "This live link has reached its viewer limit.",
      },
    };
  }

  return {
    status: 404,
    body: {
      status: "invalid",
      error: "This live link is not valid.",
    },
  };
}

if (typeof Deno !== "undefined" && typeof Deno.serve === "function") {
  Deno.serve(async (req: Request) => {
    const allowedOrigins = env("LIVE_LINK_ALLOWED_ORIGINS");
    const corsOrigin = resolveCorsOrigin(req.headers.get("origin"), allowedOrigins);

    if (req.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": corsOrigin,
          Vary: "Origin",
          ...BASE_SECURITY_HEADERS,
        },
      });
    }

    if (req.method !== "GET") {
      return jsonResponse({ status: "error", error: "Method not allowed." }, 405, corsOrigin);
    }

    const url = new URL(req.url);
    const token = extractTokenFromRequest(url.pathname, req.headers.get("x-live-link-token"));
    if (!token) {
      return jsonResponse(
        { status: "invalid", error: "This live link is not valid." },
        400,
        corsOrigin,
      );
    }

    let supabaseUrl: string;
    let serviceKey: string;
    try {
      supabaseUrl = (env("SUPABASE_URL") ?? "").replace(/\/+$/, "");
      if (!supabaseUrl) throw new Error("SUPABASE_URL is not set");
      serviceKey = resolveServiceKey();
    } catch (e) {
      console.error("Live link configuration error:", e);
      return jsonResponse(
        { status: "error", error: "Live links are not configured." },
        500,
        corsOrigin,
      );
    }

    try {
      const admin = createClient(supabaseUrl, serviceKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });

      const tokenHash = await sha256Hex(token);
      const viewerHash = await sha256Hex(resolveViewerKey(req.headers));
      const ipHash = await sha256Hex(extractClientIp(req.headers));
      const minuteBucket = Math.floor(Date.now() / 60_000);

      const [ipAllowedRes, tokAllowedRes] = await Promise.all([
        admin.rpc("check_live_link_rate_limit", {
          p_bucket_key: `ip:${ipHash.slice(0, 24)}:${minuteBucket}`,
          p_limit: IP_RATE_LIMIT_PER_MIN,
          p_window_seconds: 120,
        }),
        admin.rpc("check_live_link_rate_limit", {
          p_bucket_key: `tok:${tokenHash.slice(0, 16)}:${minuteBucket}`,
          p_limit: TOKEN_RATE_LIMIT_PER_MIN,
          p_window_seconds: 120,
        }),
      ]);

      if (ipAllowedRes.data === false || tokAllowedRes.data === false) {
        return jsonResponse(
          { status: "rate_limited", error: "Too many requests. Please wait a moment." },
          429,
          corsOrigin,
          { "Retry-After": "60" },
        );
      }

      const { data: state, error: rpcError } = await admin.rpc("get_public_live_link_state", {
        p_token_hash: tokenHash,
        p_viewer_hash: viewerHash,
      });

      if (rpcError) {
        console.error("Live link lookup failed:", rpcError.message);
        return jsonResponse(
          { status: "error", error: "Could not load live location right now." },
          500,
          corsOrigin,
        );
      }

      const mapped = mapPublicStateToHttp(state);
      return jsonResponse(mapped.body, mapped.status, corsOrigin);
    } catch (e) {
      console.error("Live link unexpected error:", e instanceof Error ? e.message : e);
      return jsonResponse(
        { status: "error", error: "Could not load live location right now." },
        500,
        corsOrigin,
      );
    }
  });
}
