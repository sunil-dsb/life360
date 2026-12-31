import {
  GoogleSignin,
  isErrorWithCode,
  statusCodes,
} from "@react-native-google-signin/google-signin";

import { APP_CONFIG } from "@/lib/config";
import {
  clearLastSentLocation,
  clearOfflineQueueForUser,
  setBatterySharingPaused,
  setCircleId,
  setMetricSharingSyncPending,
  setSharingPaused,
  setSpeedSharingPaused,
} from "@/lib/db";
import { stopBackgroundSharing } from "@/features/locations/services/sharing";
import { clearLocalGeofenceForSignOut } from "@/features/locations/services/localGeofence";
import { unregisterDevicePushToken } from "@/features/notifications/services/pushTokens";
import {
  revokeCurrentDeviceOnSignOut,
  syncCurrentDevice,
  withDeviceLoginSync,
} from "@/features/settings/services/devices";
import {
  getCurrentUserId,
  requireUserId,
  supabase,
  throwIfError,
} from "@/lib/supabase";

export interface CircleDto {
  id: string;
  name: string;
  inviteCode: string;
  members?: { userId: string }[];
  callerRole?: string | null;
}

export interface JoinResult {
  circle: CircleDto;
  message?: string;
}

function mapCircleRow(row: any): CircleDto {
  return {
    id: row.id,
    name: row.name,
    inviteCode: row.invite_code,
  };
}

let googleConfigured = false;

function configureGoogleSignIn() {
  if (googleConfigured) return;
  const webClientId = APP_CONFIG.googleAuthWebClientId;
  if (!webClientId) {
    throw new Error("Google sign-in is not configured yet.");
  }
  GoogleSignin.configure({ webClientId });
  googleConfigured = true;
}

/**
 * Native Google sign-in -> Supabase session via ID token exchange.
 * Returns null when the user cancels the Google picker (stay silent in UI).
 */
export async function signInWithGoogle() {
  configureGoogleSignIn();

  const playServicesAvailable = await GoogleSignin.hasPlayServices({
    showPlayServicesUpdateDialog: true,
  });
  if (!playServicesAvailable) {
    throw new Error("Google Play Services is unavailable on this device.");
  }

  let response;
  try {
    response = await GoogleSignin.signIn();
  } catch (error) {
    if (
      isErrorWithCode(error) &&
      (error.code === statusCodes.SIGN_IN_CANCELLED ||
        error.code === statusCodes.IN_PROGRESS)
    ) {
      return null;
    }
    throw error instanceof Error
      ? error
      : new Error("Google sign-in failed. Try again.");
  }

  if (response.type === "cancelled") return null;

  const idToken = response.data.idToken;
  if (!idToken) {
    throw new Error(
      "Could not get a Google ID token. Check the sign-in configuration."
    );
  }

  return await withDeviceLoginSync(async () => {
    const { data, error } = await supabase.auth.signInWithIdToken({
      provider: "google",
      token: idToken,
    });
    throwIfError(error);
    await syncCurrentDevice({ isLogin: true }).catch(() => undefined);
    return data;
  });
}

/**
 * Email & password sign-in only (no self-serve sign-up).
 * Intended for pre-created Supabase Auth accounts (e.g. testing / review).
 */
export async function signInWithEmailPassword(email: string, password: string) {
  const normalizedEmail = email.trim().toLowerCase();
  if (!normalizedEmail || !/\S+@\S+\.\S+/.test(normalizedEmail)) {
    throw new Error("Please enter a valid email address.");
  }
  if (!password) {
    throw new Error("Please enter your password.");
  }

  return await withDeviceLoginSync(async () => {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: normalizedEmail,
      password,
    });
    if (error) {
      const msg = error.message?.trim() || "";
      if (/invalid login credentials/i.test(msg)) {
        throw new Error("Invalid email or password.");
      }
      if (/email not confirmed/i.test(msg)) {
        throw new Error("Please confirm this email address in Supabase Auth first.");
      }
      throw new Error(msg || "Could not sign in. Try again.");
    }
    await syncCurrentDevice({ isLogin: true }).catch(() => undefined);
    return data;
  });
}

let signOutInFlight: Promise<void> | null = null;

/**
 * Sign out this device only: stop background sharing, revoke this device row,
 * end the Google native session (best effort), end only the local Supabase
 * session (preserving the user's other active devices), and clear local state
 * so nothing leaks to the next account on this phone.
 */
export async function signOutUser(): Promise<void> {
  if (signOutInFlight) return signOutInFlight;
  signOutInFlight = (async () => {
    const userId = await getCurrentUserId();

    await unregisterDevicePushToken().catch(() => undefined);
    await stopBackgroundSharing();
    await revokeCurrentDeviceOnSignOut().catch(() => undefined);

    try {
      configureGoogleSignIn();
      await GoogleSignin.signOut();
    } catch {
      // Email-only users have no native Google session , ignore.
    }

    try {
      // Scope MUST be 'local': Supabase's default 'global' scope signs out
      // all other active phones and refuses to clear local state offline.
      await supabase.auth.signOut({ scope: "local" });
    } catch {
      // Local session is cleared below regardless of network state.
    }

    await setSharingPaused(false).catch(() => undefined);
    await setBatterySharingPaused(false).catch(() => undefined);
    await setSpeedSharingPaused(false).catch(() => undefined);
    await setMetricSharingSyncPending(false).catch(() => undefined);
    await setCircleId(null).catch(() => undefined);
    await clearLastSentLocation().catch(() => undefined);
    await clearLocalGeofenceForSignOut().catch(() => undefined);
    if (userId) {
      await clearOfflineQueueForUser(userId).catch(() => undefined);
    }
  })().finally(() => {
    signOutInFlight = null;
  });
  return signOutInFlight;
}

export async function updateDisplayName(displayName: string) {
  const userId = await requireUserId();
  const { data, error } = await supabase
    .from("profiles")
    .update({ display_name: displayName.trim() })
    .eq("id", userId)
    .select("id, display_name")
    .single();
  throwIfError(error);
  return data;
}

export async function createCircle(name: string): Promise<CircleDto> {
  const { data, error } = await supabase.rpc("create_circle", { p_name: name.trim() });
  throwIfError(error);
  return mapCircleRow(data);
}

export async function joinCircle(inviteCode: string): Promise<JoinResult> {
  const { data, error } = await supabase.rpc("join_circle_by_invite_code", {
    p_invite_code: inviteCode.trim().toUpperCase(),
  });
  throwIfError(error);
  return { circle: mapCircleRow(data), message: "Joined circle" };
}
