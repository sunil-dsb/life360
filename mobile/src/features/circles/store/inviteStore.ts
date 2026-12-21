import { create } from "zustand";

import { getPendingInviteToken, setPendingInviteToken } from "@/lib/db";

/**
 * Holds an invite token captured before the user finished signing in (e.g.
 * they opened an invite link cold). Onboarding and the join screen consume it
 * once the user is signed in with a display name. Persisted to the local DB
 * so the invite survives the app being killed mid-sign-in.
 */
interface InviteState {
  pendingToken: string | null;
  /** Invite code from a scanned QR, consumed by the join UI that opened the scanner. */
  scannedCode: string | null;
  hydrated: boolean;
  setPendingToken: (token: string | null) => void;
  setScannedCode: (code: string | null) => void;
  hydrate: () => Promise<void>;
}

export const useInviteStore = create<InviteState>((set) => ({
  pendingToken: null,
  scannedCode: null,
  hydrated: false,

  setPendingToken: (token) => {
    set({ pendingToken: token });
    void setPendingInviteToken(token).catch(() => undefined);
  },

  setScannedCode: (code) => set({ scannedCode: code }),

  hydrate: async () => {
    try {
      const token = await getPendingInviteToken();
      set({ pendingToken: token, hydrated: true });
    } catch {
      set({ hydrated: true });
    }
  },
}));
