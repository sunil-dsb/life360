import { signOutUser } from "@/features/auth/services/auth";
import { useLocationStore } from "@/features/locations/store/locationStore";
import { clearAllLocalData } from "@/lib/db";
import { supabase } from "@/lib/supabase";

async function functionErrorMessage(error: unknown): Promise<string> {
  const fallback =
    "Could not delete your account. Please try again or contact support.";
  if (!error || typeof error !== "object") return fallback;

  const err = error as {
    message?: string;
    context?: { json?: () => Promise<unknown> };
  };

  if (err.context && typeof err.context.json === "function") {
    try {
      const body = (await err.context.json()) as { error?: unknown } | null;
      if (body && typeof body.error === "string" && body.error.trim()) {
        return body.error;
      }
    } catch {
      // Fall through to the generic message below.
    }
  }

  if (
    typeof err.message === "string" &&
    err.message.trim() &&
    !/non-2xx/i.test(err.message)
  ) {
    return err.message;
  }
  return fallback;
}

/**
 * Permanently deletes the account on the server, then clears all local
 * device data and ends the session. Throws before local cleanup if the
 * server refuses/fails so the user can retry safely.
 */
export async function deleteMyAccount(): Promise<void> {
  const { data, error } = await supabase.functions.invoke("delete-account", {
    method: "POST",
  });

  if (error) {
    throw new Error(await functionErrorMessage(error));
  }

  const payload = (data ?? {}) as { success?: boolean; error?: string };
  if (payload.error) {
    throw new Error(payload.error);
  }
  if (payload.success !== true) {
    throw new Error("Account deletion did not complete. Please try again.");
  }

  // Server account is gone. Everything below is best-effort local cleanup.
  await signOutUser().catch(() => undefined);
  try {
    await supabase.auth.signOut({ scope: "local" });
  } catch {
    // Local session cleanup is also covered by clearAllLocalData below.
  }
  useLocationStore.getState().clear();
  await clearAllLocalData().catch(() => undefined);
}
