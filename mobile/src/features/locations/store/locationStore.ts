import { create } from "zustand";
import { MemberLocation } from "../types";

interface LocationState {
  members: Record<string, MemberLocation>;
  setMember: (member: MemberLocation) => void;
  setMembers: (members: MemberLocation[]) => void;
  removeMember: (userId: string) => void;
  clear: () => void;
}

export const useLocationStore = create<LocationState>((set) => ({
  members: {},
  setMember: (member) =>
    set((state) => ({
      members: { ...state.members, [member.userId]: member },
    })),
  setMembers: (members) =>
    set((state) => ({
      members: Object.fromEntries(
        members
          .filter(Boolean)
          .filter((m) => m && m.userId)
          .map((m) => [m.userId, m])
      ),
    })),
  removeMember: (userId) =>
    set((state) => {
      const { [userId]: _, ...rest } = state.members;
      return { members: rest };
    }),
  clear: () => set({ members: {} }),
}));
