import {
  GoogleSignin,
  isErrorWithCode,
  statusCodes,
} from "@react-native-google-signin/google-signin";

import { APP_CONFIG } from "@/lib/config";
import {
  clearLastSentLocation,
  clearOfflineQueueForUser,
  setCircleId,
  setSharingPaused,
} from "@/lib/db";
import { stopBackgroundSharing } from "@/features/locations/services/sharing";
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

export async function signInWithEmail(email: string, password: string) {
  const { data, error } = await supabase.auth.signInWithPassword({
    email: email.trim(),
    password,
  });
  throwIfError(error);
  return data;
}

export async function signUpWithEmail(email: string, password: string, displayName?: string) {
  const { data, error } = await supabase.auth.signUp({
    email: email.trim(),
    password,
    options: displayName?.trim()
      ? { data: { full_name: displayName.trim() } }
      : undefined,
  });
  throwIfError(error);
  return data;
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

  const { data, error } = await supabase.auth.signInWithIdToken({
    provider: "google",
    token: idToken,
  });
  throwIfError(error);
  return data;
}

/**
 * Sign out completely: stop background sharing, end the Google native
 * session (best effort), end the Supabase session, and clear this user's
 * local state so nothing leaks to the next account on this device.
 */
export async function signOutUser(): Promise<void> {
  const userId = await getCurrentUserId();

  await stopBackgroundSharing();

  try {
    configureGoogleSignIn();
    await GoogleSignin.signOut();
  } catch {
    // Email-only users have no native Google session — ignore.
  }

  try {
    await supabase.auth.signOut();
  } catch {
    // Local session is cleared below regardless of network state.
  }

  await setSharingPaused(false).catch(() => undefined);
  await setCircleId(null).catch(() => undefined);
  await clearLastSentLocation().catch(() => undefined);
  if (userId) {
    await clearOfflineQueueForUser(userId).catch(() => undefined);
  }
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

export async function syncPushToken(pushToken: string) {
  const userId = await requireUserId();
  const { error } = await supabase
    .from("push_tokens")
    .upsert(
      { user_id: userId, expo_push_token: pushToken },
      { onConflict: "user_id,expo_push_token" }
    );
  throwIfError(error);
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
