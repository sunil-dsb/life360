import { create } from "zustand";

import { getCircleId } from "@/lib/db";
import { supabase, syncRealtimeAuth } from "@/lib/supabase";
import {
  isDeviceLoginSyncInProgress,
  syncCurrentDevice,
} from "@/features/settings/services/devices";
import { clearEmergencyContactsCache } from "@/features/settings/services/emergencyContacts";
import { signOutUser } from "../services/auth";
import type { UserIdentity } from "../types";

interface AuthState {
  userId: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  activeCircleId: string | null;
  status: "idle" | "loading" | "ready";
  isAuthenticated: boolean;
  hasCompletedOnboarding: boolean;
  mapReady: boolean;
  setUserIdentity: (identity: UserIdentity) => void;
  setDisplayName: (displayName: string) => void;
  setAvatarUrl: (avatarUrl: string | null) => void;
  setActiveCircleId: (circleId: string | null) => void;
  clearAuth: () => void;
  bootstrap: () => Promise<void>;
  markMapReady: () => void;
}

let authSubscriptionStarted = false;

/**
 * Name Google sends with the ID token (Supabase stores it in user_metadata).
 * This is the fallback when profiles.display_name is empty (e.g. the
 * handle_new_user trigger did not copy it), so Google users are never
 * forced to re-type a name Google already gave us.
 */
function googleDisplayName(user: { user_metadata?: Record<string, unknown> } | null | undefined): string | null {
  const meta = user?.user_metadata ?? {};
  const candidate = meta.full_name ?? meta.name ?? meta.given_name;
  return typeof candidate === "string" && candidate.trim() ? candidate.trim() : null;
}

async function resolveUserState(
  userId: string,
  user?: { user_metadata?: Record<string, unknown> } | null
) {
  const [{ data: profile }, { data: memberships }, savedCircleId] = await Promise.all([
    supabase.from("profiles").select("display_name, avatar_url").eq("id", userId).maybeSingle(),
    supabase
      .from("circle_members")
      .select("circle_id")
      .eq("user_id", userId)
      .order("joined_at", { ascending: true })
      .limit(10),
    getCircleId(),
  ]);

  const membershipIds = (memberships ?? []).map((m: any) => m.circle_id as string);
  const activeCircleId =
    savedCircleId && membershipIds.includes(savedCircleId)
      ? savedCircleId
      : membershipIds[0] ?? null;

  const profileName = (profile as any)?.display_name as string | null | undefined;
  const trimmedProfileName =
    typeof profileName === "string" && profileName.trim() ? profileName.trim() : null;
  const fallbackName = googleDisplayName(user);

  // One-time persist: if the DB profile has no name but Google provided one,
  // save it so circle members see it. Best-effort , never block sign-in.
  if (!trimmedProfileName && fallbackName) {
    void supabase
      .from("profiles")
      .update({ display_name: fallbackName })
      .eq("id", userId)
      .then(() => undefined);
  }

  const displayName = trimmedProfileName ?? fallbackName;
  const profileAvatar = (profile as any)?.avatar_url as string | null | undefined;
  const metaPhoto = user?.user_metadata?.avatar_url ?? user?.user_metadata?.picture;
  const avatarUrl =
    (typeof profileAvatar === "string" && profileAvatar.trim()) ||
    (typeof metaPhoto === "string" && metaPhoto.trim()) ||
    null;

  return {
    userId,
    displayName,
    avatarUrl,
    activeCircleId,
    isAuthenticated: true,
    hasCompletedOnboarding: !!displayName && !!activeCircleId,
  };
}

export const useAuthStore = create<AuthState>((set, get) => ({
  userId: null,
  displayName: null,
  avatarUrl: null,
  activeCircleId: null,
  status: "idle",
  isAuthenticated: false,
  hasCompletedOnboarding: false,
  mapReady: false,

  setUserIdentity: (identity) =>
    set({
      userId: identity.userId,
      displayName: identity.displayName,
      isAuthenticated: true,
      hasCompletedOnboarding: !!identity.displayName && !!get().activeCircleId,
    }),

  setDisplayName: (displayName) =>
    set((state) => ({
      displayName,
      hasCompletedOnboarding: !!displayName && !!state.activeCircleId,
    })),

  setAvatarUrl: (avatarUrl) => set({ avatarUrl }),

  setActiveCircleId: (activeCircleId) =>
    set((state) => ({
      activeCircleId,
      hasCompletedOnboarding: !!state.displayName && !!activeCircleId,
    })),

  clearAuth: () => {
    clearEmergencyContactsCache();
    set({
      userId: null,
      displayName: null,
      avatarUrl: null,
      activeCircleId: null,
      status: "ready",
      isAuthenticated: false,
      hasCompletedOnboarding: false,
      mapReady: false,
    });
  },

  bootstrap: async () => {
    set({ status: "loading" });

    if (!authSubscriptionStarted) {
      authSubscriptionStarted = true;
      supabase.auth.onAuthStateChange(async (_event, session) => {
        const userId = session?.user.id ?? null;
        // Use the token from the callback directly: calling getSession() or
        // other Supabase auth methods inside onAuthStateChange can deadlock.
        if (session?.access_token) void supabase.realtime.setAuth(session.access_token);
        if (!userId) {
          set({
            userId: null,
            displayName: null,
            avatarUrl: null,
            activeCircleId: null,
            status: "ready",
            isAuthenticated: false,
            hasCompletedOnboarding: false,
          });
          return;
        }

        try {
          if (!isDeviceLoginSyncInProgress()) {
            const dev = await syncCurrentDevice({ isLogin: false });
            if (dev.revoked) {
              await signOutUser();
              get().clearAuth();
              return;
            }
          }
          const resolved = await resolveUserState(userId, session?.user);
          // Ignore stale auth events if another sign-in/out happened meanwhile.
          if (get().status === "loading" || get().userId !== userId) {
            set({ ...resolved, status: "ready" });
          }
        } catch {
          set({ userId, status: "ready", isAuthenticated: true });
        }
      });
    }

    try {
      const { data } = await supabase.auth.getSession();
      const userId = data.session?.user.id ?? null;
      if (!userId) {
        set({
          userId: null,
          displayName: null,
          avatarUrl: null,
          activeCircleId: null,
          status: "ready",
          isAuthenticated: false,
          hasCompletedOnboarding: false,
        });
        return;
      }

      void syncRealtimeAuth();
      if (!isDeviceLoginSyncInProgress()) {
        const dev = await syncCurrentDevice({ isLogin: false });
        if (dev.revoked) {
          await signOutUser();
          get().clearAuth();
          return;
        }
      }

      const resolved = await resolveUserState(userId, data.session?.user);
      set({ ...resolved, status: "ready" });
    } catch {
      set({ status: "ready" });
    }
  },

  markMapReady: () => set({ mapReady: true }),
}));
