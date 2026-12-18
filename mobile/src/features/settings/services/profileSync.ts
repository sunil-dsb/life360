import { getCurrentUserId, supabase } from "@/lib/supabase";

/**
 * Best-effort server sync for `profiles.sharing_enabled` when the user toggles
 * sharing pause. Kept separate from profile.ts so location services can call it
 * without importing the auth store (which would create a require cycle).
 */
export async function syncServerSharingEnabled(enabled: boolean): Promise<void> {
  const userId = await getCurrentUserId();
  if (!userId) return;
  await supabase
    .from("profiles")
    .update({ sharing_enabled: enabled, updated_at: new Date().toISOString() })
    .eq("id", userId);
}
