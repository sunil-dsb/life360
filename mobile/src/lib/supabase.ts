import "react-native-url-polyfill/auto";

import AsyncStorage from "@react-native-async-storage/async-storage";
import { createClient } from "@supabase/supabase-js";

import { APP_CONFIG } from "./config";

const url = APP_CONFIG.supabaseUrl || "https://placeholder.supabase.co";
const publishableKey = APP_CONFIG.supabasePublishableKey || "placeholder";

if (!APP_CONFIG.supabaseUrl || !APP_CONFIG.supabasePublishableKey) {
  console.warn(
    "Missing Supabase env vars. Set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY."
  );
}

export const supabase = createClient(url, publishableKey, {
  auth: {
    storage: AsyncStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});

export async function getCurrentUserId(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  return data.session?.user.id ?? null;
}

export async function requireUserId(): Promise<string> {
  const userId = await getCurrentUserId();
  if (!userId) throw new Error("Please sign in again.");
  return userId;
}

export function throwIfError(error: { message: string } | null): void {
  if (error) throw new Error(error.message);
}

/**
 * Push the current JWT into the Realtime socket. Required for private
 * channels (`config: { private: true }`) so realtime.messages RLS can
 * authorize circle topics (Supabase migration 0009).
 */
export async function syncRealtimeAuth(): Promise<void> {
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (token) await supabase.realtime.setAuth(token);
  } catch {
    // Non-fatal: the channel will report CHANNEL_ERROR and retry on reconnect.
  }
}
