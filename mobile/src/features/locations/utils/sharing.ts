import { sinceLabel } from "./geo";
import type { MemberLocation, MemberPresence } from "../types";

export const SHARING_PAUSED_LABEL = "Sharing paused";

type PausedMember = Pick<MemberLocation, "sharingPaused"> | null | undefined;
type PausedPresence = Pick<MemberPresence, "sharingPaused"> | null | undefined;

/**
 * Member store state is authoritative because it is updated immediately by
 * Realtime broadcasts and server polls; presence is only a fallback.
 */
export function isSharingPaused(
  member: PausedMember,
  presence?: PausedPresence
): boolean {
  if (member?.sharingPaused !== undefined) return member.sharingPaused;
  return presence?.sharingPaused === true;
}

export function lastSeenText(lastSeenAt: string | null | undefined): string | null {
  const time = sinceLabel(lastSeenAt ?? null);
  return time ? `Last seen ${time}` : null;
}
