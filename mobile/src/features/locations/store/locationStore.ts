import { create } from "zustand";
import { MemberLocation } from "../types";

const DEV_DUMMY_ID_PREFIX = "dev-dummy-";

interface LocationState {
  members: Record<string, MemberLocation>;
  setMember: (member: MemberLocation) => void;
  setMembers: (members: MemberLocation[]) => void;
  removeMember: (userId: string) => void;
  removeDevDummyMembers: () => void;
  clear: () => void;
}

export const useLocationStore = create<LocationState>((set) => ({
  members: {},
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
      return { members: next };
    }),
  removeMember: (userId) =>
    set((state) => {
      const { [userId]: _, ...rest } = state.members;
      return { members: rest };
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
  clear: () => set({ members: {} }),
}));
