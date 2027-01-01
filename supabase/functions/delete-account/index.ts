// SafeCordon account deletion.
//
// Verifies the caller's Supabase JWT, leaves every circle (using the existing
// leave_circle RPC so admin fallback and empty-circle cleanup still apply),
// clears avatar storage and remaining references, then deletes the auth user
// with the service-role client (all user-owned rows cascade).
//
// Deploy (from the repo root, once linked to the project):
//   supabase functions deploy delete-account
//
// Supabase automatically provides SUPABASE_URL and the service-role/secret key.

import { createClient } from "npm:@supabase/supabase-js@2";

const AVATAR_BUCKET = "avatars";
const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...CORS_HEADERS,
    },
  });
}

function env(name: string): string | null {
  const value = Deno.env.get(name);
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function resolveServiceKey(): string {
  const direct = env("SUPABASE_SERVICE_ROLE_KEY") ?? env("SUPABASE_SECRET_KEY");
  if (direct) return direct;

  const keysRaw = env("SUPABASE_SECRET_KEYS");
  if (keysRaw) {
    try {
      const parsed = JSON.parse(keysRaw);
      if (typeof parsed === "string" && parsed) return parsed;
      if (parsed && typeof parsed === "object") {
        const record = parsed as Record<string, unknown>;
        if (typeof record.default === "string" && record.default) {
          return record.default;
        }
        for (const value of Object.values(record)) {
          if (typeof value === "string" && value) return value;
        }
      }
    } catch {
      // Fall through to the configuration error below.
    }
  }

  throw new Error("Supabase service role/secret key is not configured");
}

function resolvePublishableKey(): string {
  const direct =
    env("SUPABASE_ANON_KEY") ??
    env("SUPABASE_PUBLISHABLE_KEY") ??
    env("SUPABASE_PUBLISHABLE_KEY_DEFAULT");
  if (direct) return direct;

  const keysRaw = env("SUPABASE_PUBLISHABLE_KEYS");
  if (keysRaw) {
    try {
      const parsed = JSON.parse(keysRaw);
      if (typeof parsed === "string" && parsed) return parsed;
      if (parsed && typeof parsed === "object") {
        const record = parsed as Record<string, unknown>;
        if (typeof record.default === "string" && record.default) {
          return record.default;
        }
        for (const value of Object.values(record)) {
          if (typeof value === "string" && value) return value;
        }
      }
    } catch {
      // Fall through to the service key as a last resort.
    }
  }

  // PostgREST still uses the user's Authorization header for RLS; this key is
  // only the project key accompanying the request.
  return resolveServiceKey();
}

async function deleteAvatarFolder(admin: any, userId: string): Promise<void> {
  try {
    for (let pass = 0; pass < 20; pass += 1) {
      const { data: files, error } = await admin.storage
        .from(AVATAR_BUCKET)
        .list(userId, { limit: 100 });
      if (error || !files || files.length === 0) return;

      const paths = files
        .map((file: { name?: string }) => file?.name)
        .filter((name: string | undefined): name is string => Boolean(name))
        .map((name: string) => `${userId}/${name}`);
      if (paths.length === 0) return;

      const { error: removeError } = await admin.storage
        .from(AVATAR_BUCKET)
        .remove(paths);
      if (removeError) return;
    }
  } catch (e) {
    console.warn("Avatar cleanup skipped:", e instanceof Error ? e.message : e);
  }
}

async function leaveAllCircles(userClient: any, userId: string): Promise<void> {
  const { data: memberships, error } = await userClient
    .from("circle_members")
    .select("circle_id")
    .eq("user_id", userId);
  if (error) throw new Error(`Could not load circle memberships: ${error.message}`);

  const circleIds = Array.from(
    new Set(
      ((memberships ?? []) as { circle_id?: string }[])
        .map((row) => row.circle_id)
        .filter((id): id is string => Boolean(id))
    )
  );

  for (const circleId of circleIds) {
    // Existing RPC: promotes the earliest remaining member if the caller was
    // the last admin, and deletes the circle when nobody else remains.
    const { error: leaveError } = await userClient.rpc("leave_circle", {
      p_circle_id: circleId,
    });
    if (leaveError) {
      throw new Error(`Could not leave circle: ${leaveError.message}`);
    }
  }
}

async function cleanCreatorReferences(admin: any, userId: string): Promise<void> {
  // Reassign circles created by this user to an existing member so deleting
  // the auth user never cascades a circle that still has other members.
  try {
    const { data: createdCircles } = await admin
      .from("circles")
      .select("id")
      .eq("created_by", userId);

    for (const circle of (createdCircles ?? []) as { id: string }[]) {
      const { data: successor } = await admin
        .from("circle_members")
        .select("user_id")
        .eq("circle_id", circle.id)
        .order("joined_at", { ascending: true })
        .limit(1)
        .maybeSingle();

      if (successor?.user_id) {
        await admin
          .from("circles")
          .update({ created_by: successor.user_id })
          .eq("id", circle.id)
          .eq("created_by", userId);
      } else {
        await admin
          .from("circles")
          .delete()
          .eq("id", circle.id)
          .eq("created_by", userId);
      }
    }
  } catch (e) {
    console.warn("Circle creator cleanup skipped:", e instanceof Error ? e.message : e);
  }

  // Places in circles that still have other members remain; drop attribution
  // to the deleted user so the FK can clear cleanly.
  try {
    await admin.from("places").update({ created_by: null }).eq("created_by", userId);
  } catch (e) {
    console.warn("Place creator cleanup skipped:", e instanceof Error ? e.message : e);
  }

  // Revoke any active Live Links immediately before auth deletion.
  try {
    await admin
      .from("live_links")
      .update({
        revoked_at: new Date().toISOString(),
        revoked_reason: "account_deleted",
      })
      .eq("user_id", userId)
      .is("revoked_at", null);
  } catch (e) {
    console.warn("Live link cleanup skipped:", e instanceof Error ? e.message : e);
  }

  // Remove device push tokens before auth deletion so no stale alerts target
  // this device for a deleted account.
  try {
    await admin.from("push_tokens").delete().eq("user_id", userId);
  } catch (e) {
    console.warn("Push token cleanup skipped:", e instanceof Error ? e.message : e);
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }

  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.toLowerCase().startsWith("bearer ")) {
    return jsonResponse({ error: "Please sign in again." }, 401);
  }

  let url: string;
  let serviceKey: string;
  let publishableKey: string;
  try {
    url = env("SUPABASE_URL") ?? "";
    if (!url) throw new Error("SUPABASE_URL is not set");
    url = url.replace(/\/+$/, "");
    serviceKey = resolveServiceKey();
    publishableKey = resolvePublishableKey();
  } catch (e) {
    console.error("Delete account configuration error:", e);
    return jsonResponse({ error: "Account deletion is not configured." }, 500);
  }

  try {
    const admin = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const token = authHeader.slice("bearer ".length).trim();
    const { data: userData, error: userError } = await admin.auth.getUser(token);
    if (userError || !userData?.user?.id) {
      return jsonResponse({ error: "Please sign in again." }, 401);
    }
    const userId = userData.user.id;

    const userClient = createClient(url, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: authHeader } },
    });

    await leaveAllCircles(userClient, userId);
    await deleteAvatarFolder(admin, userId);
    await cleanCreatorReferences(admin, userId);

    const { error: deleteError } = await admin.auth.admin.deleteUser(userId);
    if (deleteError) {
      console.error("Auth user deletion failed:", deleteError.message);
      return jsonResponse(
        {
          error:
            "Could not delete your account. Please try again or contact support.",
        },
        500,
      );
    }

    return jsonResponse({ success: true });
  } catch (e) {
    console.error("Delete account failed:", e instanceof Error ? e.message : e);
    return jsonResponse(
      {
        error:
          "Could not delete your account right now. Please try again or contact support.",
      },
      500,
    );
  }
});
