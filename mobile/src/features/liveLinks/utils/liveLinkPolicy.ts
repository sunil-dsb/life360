export const LIVE_LINK_MIN_TTL_MINUTES = 15;
export const LIVE_LINK_MAX_TTL_MINUTES = 480;
export const DEFAULT_LIVE_LINK_TTL_MINUTES = 60;
export const DEFAULT_LIVE_LINK_MAX_VIEWERS = 20;
export const MAX_ACTIVE_LIVE_LINKS = 5;

export interface LiveLinkTtlOption {
  minutes: number;
  label: string;
}

export const LIVE_LINK_TTL_OPTIONS: readonly LiveLinkTtlOption[] = [
  { minutes: 15, label: "15m" },
  { minutes: 30, label: "30m" },
  { minutes: 60, label: "1h" },
  { minutes: 120, label: "2h" },
  { minutes: 240, label: "4h" },
  { minutes: 480, label: "8h" },
];

export const MONTH_OPTIONS: readonly { value: number; shortLabel: string; label: string }[] = [
  { value: 1, shortLabel: "Jan", label: "January" },
  { value: 2, shortLabel: "Feb", label: "February" },
  { value: 3, shortLabel: "Mar", label: "March" },
  { value: 4, shortLabel: "Apr", label: "April" },
  { value: 5, shortLabel: "May", label: "May" },
  { value: 6, shortLabel: "Jun", label: "June" },
  { value: 7, shortLabel: "Jul", label: "July" },
  { value: 8, shortLabel: "Aug", label: "August" },
  { value: 9, shortLabel: "Sep", label: "September" },
  { value: 10, shortLabel: "Oct", label: "October" },
  { value: 11, shortLabel: "Nov", label: "November" },
  { value: 12, shortLabel: "Dec", label: "December" },
];

export type LiveLinkErrorCode =
  | "AGE_UNVERIFIED"
  | "AGE_MINOR"
  | "AGE_LOCKED"
  | "SHARING_PAUSED"
  | "MAX_ACTIVE_LINKS"
  | "RATE_LIMITED"
  | "UNKNOWN";

export function parseLiveLinkErrorCode(error: unknown): LiveLinkErrorCode {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "";
  if (message.includes("AGE_UNVERIFIED")) return "AGE_UNVERIFIED";
  if (message.includes("AGE_MINOR")) return "AGE_MINOR";
  if (message.includes("AGE_LOCKED")) return "AGE_LOCKED";
  if (message.includes("SHARING_PAUSED")) return "SHARING_PAUSED";
  if (message.includes("MAX_ACTIVE_LINKS")) return "MAX_ACTIVE_LINKS";
  if (message.includes("RATE_LIMITED")) return "RATE_LIMITED";
  return "UNKNOWN";
}

export function stripLiveLinkErrorPrefix(message: string): string {
  return message.replace(
    /^(AGE_UNVERIFIED|AGE_MINOR|AGE_LOCKED|SHARING_PAUSED|MAX_ACTIVE_LINKS|RATE_LIMITED):\s*/,
    "",
  );
}

/**
 * Builds the share URL with the raw token placed in the URL `#fragment` so
 * browsers never transmit the secret in server logs or Referer headers.
 */
export function buildLiveLinkShareUrl(baseUrl: string, token: string): string {
  const cleanBase = baseUrl.trim().replace(/\/+$/, "").replace(/#.*$/, "");
  const cleanToken = token.trim().toLowerCase();
  if (!cleanBase || !/^[a-f0-9]{64}$/.test(cleanToken)) {
    throw new Error("Live link viewer URL is not configured yet.");
  }
  return `${cleanBase}/#${cleanToken}`;
}

export function formatDurationLabel(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const hrs = Math.floor(minutes / 60);
  const mins = minutes % 60;
  if (mins === 0) return hrs === 1 ? "1 hour" : `${hrs} hours`;
  return `${hrs}h ${mins}m`;
}

export function formatRemainingTime(expiresAtIso: string, nowMs = Date.now()): string {
  const expMs = Date.parse(expiresAtIso);
  if (!Number.isFinite(expMs)) return "Active";
  const remainingSec = Math.max(0, Math.floor((expMs - nowMs) / 1000));
  if (remainingSec === 0) return "Expired";
  const hrs = Math.floor(remainingSec / 3600);
  const mins = Math.floor((remainingSec % 3600) / 60);
  const secs = remainingSec % 60;
  if (hrs > 0) return `${hrs}h ${String(mins).padStart(2, "0")}m left`;
  if (mins > 0) return `${mins}m ${String(secs).padStart(2, "0")}s left`;
  return `${secs}s left`;
}

export function formatViewerSummary(viewerCount: number, maxViewers: number): string {
  const safeCount = Math.max(0, Math.floor(viewerCount));
  const safeMax = Math.max(1, Math.floor(maxViewers));
  return `${safeCount} / ${safeMax} viewer${safeMax === 1 ? "" : "s"}`;
}

export function validateBirthMonthYear(
  yearInput: string,
  month: number | null,
  now = new Date(),
): { ok: true; birthYear: number; birthMonth: number } | { ok: false; error: string } {
  if (month == null || month < 1 || month > 12) {
    return { ok: false, error: "Select your birth month." };
  }
  const trimmed = yearInput.trim();
  if (!/^\d{4}$/.test(trimmed)) {
    return { ok: false, error: "Enter a 4-digit birth year." };
  }
  const birthYear = Number(trimmed);
  const currentYear = now.getUTCFullYear();
  const currentMonth = now.getUTCMonth() + 1;
  if (birthYear < 1900 || birthYear > currentYear) {
    return { ok: false, error: `Enter a year between 1900 and ${currentYear}.` };
  }
  if (birthYear === currentYear && month > currentMonth) {
    return { ok: false, error: "Birth month cannot be in the future." };
  }
  return { ok: true, birthYear, birthMonth: month };
}

export function deduplicateDestinations<T extends { name: string; lat: number; lng: number }>(
  places: T[],
): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const p of places) {
    const key = `${p.name.trim().toLowerCase()}:${p.lat.toFixed(4)}:${p.lng.toFixed(4)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(p);
  }
  return out;
}
