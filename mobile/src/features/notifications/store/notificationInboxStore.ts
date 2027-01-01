import { create } from "zustand";

import { getUnreadNotificationCount } from "../services/inbox";
import type { PendingMapFocus } from "../types";

interface NotificationInboxState {
  unreadCount: number;
  pendingMapFocus: PendingMapFocus | null;
  sosMutedUntil: string | null;
  refreshUnreadCount: () => Promise<number>;
  setUnreadCount: (count: number) => void;
  incrementUnread: () => void;
  decrementUnread: (by?: number) => void;
  setPendingMapFocus: (target: PendingMapFocus | null) => void;
  consumePendingMapFocus: () => PendingMapFocus | null;
  setSosMutedUntil: (iso: string | null) => void;
  reset: () => void;
}

export const useNotificationInboxStore = create<NotificationInboxState>(
  (set, get) => ({
    unreadCount: 0,
    pendingMapFocus: null,
    sosMutedUntil: null,
    refreshUnreadCount: async () => {
      const count = await getUnreadNotificationCount().catch(() => get().unreadCount);
      set({ unreadCount: count });
      return count;
    },
    setUnreadCount: (count) =>
      set({ unreadCount: Math.max(0, Math.floor(count)) }),
    incrementUnread: () =>
      set((state) => ({ unreadCount: state.unreadCount + 1 })),
    decrementUnread: (by = 1) =>
      set((state) => ({ unreadCount: Math.max(0, state.unreadCount - by) })),
    setPendingMapFocus: (target) => set({ pendingMapFocus: target }),
    consumePendingMapFocus: () => {
      const current = get().pendingMapFocus;
      if (current) set({ pendingMapFocus: null });
      return current;
    },
    setSosMutedUntil: (iso) => set({ sosMutedUntil: iso }),
    reset: () => set({ unreadCount: 0, pendingMapFocus: null, sosMutedUntil: null }),
  })
);
