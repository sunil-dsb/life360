import { create } from "zustand";
import { MemberLocation } from "../types";

interface LocationState {
  members: Record<string, MemberLocation>;
  setMember: (member: MemberLocation) => void;
  setMembers: (members: MemberLocation[]) => void;
  removeMember: (deviceId: string) => void;
  clear: () => void;
}

export const useLocationStore = create<LocationState>((set) => ({
  members: {},
  setMember: (member) =>
    set((state) => ({
      members: { ...state.members, [member.deviceId]: member },
    })),
  setMembers: (members) =>
    set((state) => ({
      members: Object.fromEntries(
        members
          .filter(Boolean)
          .filter((m) => m && m.deviceId)
          .map((m) => [m.deviceId, m])
      ),
    })),
  removeMember: (deviceId) =>
    set((state) => {
      const { [deviceId]: _, ...rest } = state.members;
      return { members: rest };
    }),
  clear: () => set({ members: {} }),
}));
