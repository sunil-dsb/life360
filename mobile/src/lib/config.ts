const API_BASE = process.env.EXPO_PUBLIC_API_BASE || "http://10.0.2.2:3000";

export const APP_CONFIG = {
  apiBase: API_BASE,
  maxOfflineQueueSize: 200,
  backgroundLocationDistanceInterval: 0, // meters — time-based, live feel
  backgroundLocationTimeInterval: 3000, // ms — 3s sampling
  geofenceCooldownMinutes: 2,
  defaultPlaceRadiusMeters: 150,
  sseHeartbeatSeconds: 25,
  fetchTimeoutMs: 8000,
  mapStyleUrl:
    process.env.EXPO_PUBLIC_MAP_STYLE_URL ||
    "https://tiles.openfreemap.org/styles/liberty",
  defaultMapZoom: 15,
  presencePollMs: 60_000,
  presenceStaleSeconds: 600,
  healthCheckIntervalMs: 20_000,
  healthCheckOfflineIntervalMs: 5_000,
} as const;

export type AppConfig = typeof APP_CONFIG;

/**
 * Kind of API failure used to surface user-facing messages without leaking
 * internals. `network` / `timeout` mean the backend is unreachable; `server`
 * / `client` mean it answered but the request was bad.
 */
export type ApiErrorKind = "network" | "timeout" | "server" | "client";

export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly status?: number;
  readonly cause?: Error;
  readonly devHint?: string;

  constructor(
    message: string,
    opts: {
      kind: ApiErrorKind;
      status?: number;
      cause?: Error;
      devHint?: string;
    }
  ) {
    super(message);
    this.name = "ApiError";
    this.kind = opts.kind;
    this.status = opts.status;
    this.cause = opts.cause;
    this.devHint = opts.devHint;
  }
}

function userMessage(kind: ApiErrorKind, status?: number): string {
  switch (kind) {
    case "network":
      return "Can't reach the server. Check your connection.";
    case "timeout":
      return "The server took too long to respond.";
    case "server":
      return `Server error (${status ?? "unknown"}). Please try again later.`;
    case "client":
      return `Request failed (${status ?? "unknown"}).`;
  }
}

/**
 * Map any fetch failure to an ApiError so every caller can show a consistent
 * message instead of swallowing console output.
 */
function toApiError(err: unknown, devBase?: string): ApiError {
  if (err instanceof ApiError) return err;
  const cause = err instanceof Error ? err : new Error(String(err));
  if (cause.name === "AbortError" || /abort/i.test(cause.message)) {
    return new ApiError(userMessage("timeout"), {
      kind: "timeout",
      cause,
      devHint: devBase ? `Timed out reaching ${devBase}` : undefined,
    });
  }
  if (/network|fetch|failed to fetch/i.test(cause.message)) {
    return new ApiError(userMessage("network"), {
      kind: "network",
      cause,
      devHint: devBase ? `Unreachable: ${devBase}` : undefined,
    });
  }
  return new ApiError(cause.message || "Request failed.", {
    kind: "server",
    cause,
    devHint: devBase,
  });
}

/**
 * Parse a JSON body, falling back to a generic message when it's not JSON or
 * carries no `error` field.
 */
async function parseJsonError(res: Response, fallback: string): Promise<string> {
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return fallback;
  }
  if (body && typeof body === "object" && "error" in body && typeof (body as { error?: unknown }).error === "string") {
    return (body as { error: string }).error;
  }
  return fallback;
}

/**
 * fetch with an explicit timeout so a dead backend fails fast instead of
 * hanging the UI on "Saving…" until the OS TCP stack gives up.
 */
export async function fetchWithTimeout(
  input: string,
  init?: RequestInit & { timeoutMs?: number }
): Promise<Response> {
  const { timeoutMs = APP_CONFIG.fetchTimeoutMs, ...fetchInit } = init ?? {};
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(input, { ...fetchInit, signal: controller.signal });
    return res;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Single source of truth for every JSON request the app makes:
 * - explicit timeout (8s default)
 * - every failure maps to ApiError with a user-facing message
 * - `res.ok` is enforced so 4xx/5xx never silently resolve as data
 */
export async function requestJson<T = unknown>(
  input: string,
  init?: RequestInit & { timeoutMs?: number }
): Promise<T> {
  const devHint = __DEV__ ? `URL: ${input}` : undefined;
  let res: Response;
  try {
    res = await fetchWithTimeout(input, init);
  } catch (err) {
    throw toApiError(err, devHint);
  }

  if (!res.ok) {
    const message = await parseJsonError(res, userMessage("client", res.status));
    throw new ApiError(message, {
      kind: res.status >= 500 ? "server" : "client",
      status: res.status,
      devHint,
    });
  }

  try {
    return (await res.json()) as T;
  } catch (err) {
    throw new ApiError(userMessage("server", res.status), {
      kind: "server",
      status: res.status,
      cause: err instanceof Error ? err : new Error(String(err)),
      devHint,
    });
  }
}

/**
 * Lightweight health probe used by the connection monitor. Returns true when
 * the backend answers /health with ok status.
 */
export async function checkHealth(
  signal?: AbortSignal
): Promise<{ ok: boolean; status?: number; devHint?: string }> {
  const start = Date.now();
  const timeout = APP_CONFIG.fetchTimeoutMs;
  const controller = new AbortController();
  const abortSignal =
    signal && !signal.aborted
      ? signal
      : controller.signal;
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(`${APP_CONFIG.apiBase}/health`, {
      method: "GET",
      signal: abortSignal,
    });
    if (res.ok) {
      return { ok: true, status: res.status };
    }
    return { ok: false, status: res.status };
  } catch (err) {
    const cause = err instanceof Error ? err : new Error(String(err));
    return {
      ok: false,
      status: undefined,
      devHint: __DEV__
        ? `health probe failed after ${Date.now() - start} ms: ${cause.message}`
        : undefined,
    };
  } finally {
    clearTimeout(timer);
  }
}
