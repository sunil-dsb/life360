/**
 * Pure helpers for device identity transitions and remote revocation checks.
 * Kept dependency-free so Node unit tests can exercise all branches directly.
 */

export interface DeviceKeyTransition {
  nextKey: string | null;
  legacyKeyToRetire: string | null;
  needsPersist: boolean;
}

/**
 * Formats a persistent per-app Android ID into a canonical `device_key`.
 * Returns null on non-Android platforms or when no valid ID is available.
 */
export function formatHardwareDeviceKey(
  platform: string,
  rawAndroidId: string | null | undefined
): string | null {
  if (platform !== "android") return null;
  const trimmed = typeof rawAndroidId === "string" ? rawAndroidId.trim().toLowerCase() : "";
  return trimmed.length > 0 ? `android:${trimmed}` : null;
}

/**
 * Resolves the target device key while preserving any legacy SQLite UUID so the
 * server session for the previous install key can be retired cleanly once.
 */
export function resolveDeviceKeyTransition(
  existingSqlKey: string | null,
  hardwareKey: string | null
): DeviceKeyTransition {
  const existing = existingSqlKey && existingSqlKey.trim().length > 0 ? existingSqlKey.trim() : null;

  if (hardwareKey) {
    return {
      nextKey: hardwareKey,
      legacyKeyToRetire: existing && existing !== hardwareKey ? existing : null,
      needsPersist: existing !== hardwareKey,
    };
  }

  if (existing) {
    return {
      nextKey: existing,
      legacyKeyToRetire: null,
      needsPersist: false,
    };
  }

  return {
    nextKey: null,
    legacyKeyToRetire: null,
    needsPersist: true,
  };
}

/** Returns true when a passive sync confirms another session revoked this device. */
export function isPassiveSyncRevoked(
  mapped: { revokedAt: string | null },
  isLogin: boolean
): boolean {
  return !isLogin && mapped.revokedAt !== null;
}

/**
 * Evaluates a `user_devices` Realtime row payload to detect whether the
 * currently running device session has just been revoked.
 */
export function isDeviceRowRevokedForClient(
  row:
    | {
        user_id?: string | null;
        device_key?: string | null;
        revoked_at?: string | null;
      }
    | null
    | undefined,
  currentUserId: string | null,
  currentDeviceKey: string | null
): boolean {
  if (!row || !currentUserId || !currentDeviceKey) return false;
  if (row.user_id !== currentUserId) return false;
  if (row.device_key !== currentDeviceKey) return false;
  return typeof row.revoked_at === "string" && row.revoked_at.trim().length > 0;
}

const ANDROID_API_TO_RELEASE: Record<number, string> = {
  26: "8",
  27: "8.1",
  28: "9",
  29: "10",
  30: "11",
  31: "12",
  32: "12L",
  33: "13",
  34: "14",
  35: "15",
  36: "16",
  37: "17",
};

/**
 * Converts stored Android API levels (e.g. "Android 37") into user-facing OS
 * version labels (e.g. "Android 17"). Leaves already-readable values intact.
 */
export function formatOsVersionLabel(osVersion: string | null | undefined): string | null {
  if (!osVersion) return null;
  const trimmed = osVersion.trim();
  if (!trimmed) return null;
  const match = /^Android\s+(\d+)$/i.exec(trimmed);
  if (match) {
    const api = Number(match[1]);
    const release = ANDROID_API_TO_RELEASE[api];
    if (release) return `Android ${release}`;
    if (api >= 21) return `Android (API ${api})`;
  }
  return trimmed;
}
