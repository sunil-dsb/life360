import { create } from "zustand";
import { MemberLocation } from "../types";

const DEV_DUMMY_ID_PREFIX = "dev-dummy-";

interface LocationState {
  members: Record<string, MemberLocation>;
  /** Client clock (ms) of the latest sharing-state observation per member. */
  sharingStateObservedAt: Record<string, number>;
  setMember: (member: MemberLocation) => void;
  setMembers: (members: MemberLocation[]) => void;
  removeMember: (userId: string) => void;
  /** Ignores observations older than the latest known state to prevent stale poll overwrites. */
  setMemberSharingPaused: (
    userId: string,
    sharingPaused: boolean,
    observedAt?: number
  ) => void;
  /** Updates per-member battery/speed pause flags and clears masked live battery. */
  setMemberMetricSharing: (
    userId: string,
    flags: {
      batterySharingPaused?: boolean;
      speedSharingPaused?: boolean;
    }
  ) => void;
  removeDevDummyMembers: () => void;
  clear: () => void;
}

export const useLocationStore = create<LocationState>((set) => ({
  members: {},
  sharingStateObservedAt: {},
  setMember: (member) =>
    set((state) => {
      const existing = state.members[member.userId];
      const avatarUrl =
        member.avatarUrl !== undefined ? member.avatarUrl : existing?.avatarUrl ?? null;
      return {
        members: {
          ...state.members,
          [member.userId]: { ...member, avatarUrl },
        },
      };
    }),
  setMembers: (members) =>
    set((state) => {
      const next: Record<string, MemberLocation> = {};
      if (__DEV__) {
        // Keep active dev dummy pins across real circle snapshot reloads.
        for (const [id, entry] of Object.entries(state.members)) {
          if (entry && id.startsWith(DEV_DUMMY_ID_PREFIX)) {
            next[id] = entry;
          }
        }
      }
      for (const m of members) {
        if (!m || !m.userId) continue;
        next[m.userId] = {
          ...m,
          avatarUrl:
            m.avatarUrl !== undefined ? m.avatarUrl : state.members[m.userId]?.avatarUrl ?? null,
        };
      }
      return { members: next, sharingStateObservedAt: {} };
    }),
  removeMember: (userId) =>
    set((state) => {
      const { [userId]: _, ...rest } = state.members;
      const { [userId]: __, ...restObserved } = state.sharingStateObservedAt;
      return { members: rest, sharingStateObservedAt: restObserved };
    }),
  setMemberSharingPaused: (userId, sharingPaused, observedAt = Date.now()) =>
    set((state) => {
      const existing = state.members[userId];
      if (!existing) return state;
      const lastObservedAt = state.sharingStateObservedAt[userId] ?? 0;
      if (observedAt < lastObservedAt) return state;
      if (existing.sharingPaused === sharingPaused) {
        if (observedAt === lastObservedAt) return state;
        return {
          sharingStateObservedAt: {
            ...state.sharingStateObservedAt,
            [userId]: observedAt,
          },
        };
      }
      return {
        members: {
          ...state.members,
          [userId]: sharingPaused
            ? {
                ...existing,
                sharingPaused: true,
                lat: 0,
                lng: 0,
                batteryLevel: null,
                isCharging: false,
                placeId: null,
                placeName: null,
                distanceMeters: null,
                status: undefined,
              }
            : { ...existing, sharingPaused: false },
        },
        sharingStateObservedAt: {
          ...state.sharingStateObservedAt,
          [userId]: observedAt,
        },
      };
    }),
  setMemberMetricSharing: (userId, flags) =>
    set((state) => {
      const existing = state.members[userId];
      if (!existing) return state;
      const nextBatteryPaused =
        flags.batterySharingPaused !== undefined
          ? flags.batterySharingPaused
          : existing.batterySharingPaused;
      const nextSpeedPaused =
        flags.speedSharingPaused !== undefined
          ? flags.speedSharingPaused
          : existing.speedSharingPaused;
      if (
        nextBatteryPaused === existing.batterySharingPaused &&
        nextSpeedPaused === existing.speedSharingPaused
      ) {
        return state;
      }
      return {
        members: {
          ...state.members,
          [userId]: {
            ...existing,
            batterySharingPaused: nextBatteryPaused,
            speedSharingPaused: nextSpeedPaused,
            ...(nextBatteryPaused
              ? { batteryLevel: null, isCharging: false }
              : {}),
          },
        },
      };
    }),
  removeDevDummyMembers: () =>
    set((state) => {
      const rest: Record<string, MemberLocation> = {};
      for (const [id, entry] of Object.entries(state.members)) {
        if (!id.startsWith(DEV_DUMMY_ID_PREFIX)) {
          rest[id] = entry;
        }
      }
      return { members: rest };
    }),
  clear: () => set({ members: {}, sharingStateObservedAt: {} }),
}));
