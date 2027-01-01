/**
 * Pure helpers for the once-a-day, max 2-hour SOS alarm mute feature.
 * Kept dependency-free so Node unit tests exercise all state transitions.
 */

export const SOS_MUTE_MAX_MINUTES = 120;

export const SOS_MUTE_PRESETS: readonly { minutes: number; label: string }[] = [
  { minutes: 30, label: "30 min" },
  { minutes: 60, label: "1 hr" },
  { minutes: 120, label: "2 hrs" },
];

export interface SosMuteStatus {
  isMuted: boolean;
  mutedUntilIso: string | null;
  mutedUntilLabel: string;
  usedToday: boolean;
  canMuteToday: boolean;
}

/** Returns local calendar date key ("YYYY-MM-DD") in the given IANA timezone. */
export function getLocalDateKey(timezone: string | null | undefined, now = new Date()): string {
  const tz = typeof timezone === "string" && timezone.trim() ? timezone.trim() : "UTC";
  try {
    const formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    const parts = formatter.formatToParts(now);
    const year = parts.find((p) => p.type === "year")?.value;
    const month = parts.find((p) => p.type === "month")?.value;
    const day = parts.find((p) => p.type === "day")?.value;
    if (year && month && day) return `${year}-${month}-${day}`;
  } catch {
    // Fall back to UTC below.
  }
  return now.toISOString().slice(0, 10);
}

/** Returns true when `sosMutedUntil` points to a valid future timestamp. */
export function isSosAlarmMutedNow(
  sosMutedUntil: string | null | undefined,
  now = new Date(),
): boolean {
  if (typeof sosMutedUntil !== "string" || !sosMutedUntil.trim()) return false;
  const ms = Date.parse(sosMutedUntil);
  return Number.isFinite(ms) && ms > now.getTime();
}

/** Formats an ISO timestamp into a compact clock time (e.g. "2:30 pm"). */
export function formatMuteUntilTime(
  sosMutedUntil: string | null | undefined,
): string {
  if (!sosMutedUntil) return "";
  const date = new Date(sosMutedUntil);
  if (Number.isNaN(date.getTime())) return "";
  try {
    return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  } catch {
    return "";
  }
}

export function getSosMuteStatus(
  input: {
    sosMutedUntil?: string | null;
    sosMuteDay?: string | null;
    timezone?: string | null;
  } | null | undefined,
  now = new Date(),
): SosMuteStatus {
  const isMuted = isSosAlarmMutedNow(input?.sosMutedUntil, now);
  const todayKey = getLocalDateKey(input?.timezone, now);
  const usedToday = Boolean(input?.sosMuteDay && input.sosMuteDay === todayKey);
  return {
    isMuted,
    mutedUntilIso: isMuted ? input?.sosMutedUntil ?? null : null,
    mutedUntilLabel: isMuted ? formatMuteUntilTime(input?.sosMutedUntil) : "",
    usedToday,
    canMuteToday: !isMuted && !usedToday,
  };
}

export function formatSosMutedNotice(
  mutedMembers: readonly { userId: string; name: string; mutedUntil: string }[],
): string | null {
  if (mutedMembers.length === 0) return null;
  if (mutedMembers.length === 1) {
    const first = mutedMembers[0];
    const until = formatMuteUntilTime(first.mutedUntil);
    return until
      ? `${first.name} has SOS alarm muted until ${until}.`
      : `${first.name} has SOS alarm muted right now.`;
  }
  return `${mutedMembers.length} members have SOS alarm muted right now.`;
}
