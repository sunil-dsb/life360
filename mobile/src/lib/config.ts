const API_BASE = process.env.EXPO_PUBLIC_API_BASE || "http://localhost:3000";

export const APP_CONFIG = {
  apiBase: API_BASE,
  maxOfflineQueueSize: 200,
  backgroundLocationDistanceInterval: 30, // meters
  backgroundLocationTimeInterval: 30000, // ms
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
} as const;

export type AppConfig = typeof APP_CONFIG;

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
