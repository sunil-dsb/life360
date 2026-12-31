import { ImageManipulator, SaveFormat } from "expo-image-manipulator";

import { requireUserId, supabase } from "@/lib/supabase";
import { useAuthStore } from "@/features/auth/store/authStore";
import type { ProfileDto, UpdateProfileInput } from "../types";

export const PROFILE_NAME_MAX_LENGTH = 50;
const PHONE_RE = /^[+]?[0-9 ()-]{6,20}$/;
const AVATAR_BUCKET = "avatars";

export function validateProfileName(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error("Display name cannot be empty.");
  }
  if (trimmed.length > PROFILE_NAME_MAX_LENGTH) {
    throw new Error(`Display name cannot exceed ${PROFILE_NAME_MAX_LENGTH} characters.`);
  }
  return trimmed;
}

export function validateProfilePhone(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!PHONE_RE.test(trimmed)) {
    throw new Error("Enter a valid phone number (6–20 digits).");
  }
  return trimmed;
}

function googlePhotoFromUser(
  user: { user_metadata?: Record<string, unknown> } | null | undefined
): string | null {
  const meta = user?.user_metadata ?? {};
  const candidate = meta.avatar_url ?? meta.picture;
  return typeof candidate === "string" && /^https?:\/\//i.test(candidate.trim())
    ? candidate.trim()
    : null;
}

function isGoogleLinked(
  user: {
    app_metadata?: Record<string, unknown>;
    identities?: { provider?: string }[];
  } | null | undefined
): boolean {
  if (!user) return false;
  if (user.app_metadata?.provider === "google") return true;
  if (Array.isArray(user.app_metadata?.providers) && user.app_metadata.providers.includes("google")) {
    return true;
  }
  return Array.isArray(user.identities)
    ? user.identities.some((i) => i.provider === "google")
    : false;
}

function mapProfile(
  row: any,
  user: {
    email?: string | null;
    user_metadata?: Record<string, unknown>;
    app_metadata?: Record<string, unknown>;
    identities?: { provider?: string }[];
  } | null
): ProfileDto {
  const fallbackGooglePhoto = googlePhotoFromUser(user);
  return {
    id: row.id,
    displayName: row.display_name ?? "",
    phone: row.phone ?? null,
    avatarUrl: row.avatar_url ?? fallbackGooglePhoto,
    sharingEnabled: row.sharing_enabled !== false,
    batterySharingEnabled: row.share_battery_enabled !== false,
    speedSharingEnabled: row.share_speed_enabled !== false,
    email: user?.email ?? null,
    googlePhotoUrl: fallbackGooglePhoto,
    googleConnected: isGoogleLinked(user),
    updatedAt: row.updated_at,
  };
}

/** Loads the signed-in user's profile together with linked Google account details. */
export async function getMyProfile(): Promise<ProfileDto> {
  const userId = await requireUserId();
  let [{ data: profile, error }, { data: authData }] = await Promise.all([
    supabase
      .from("profiles")
      .select(
        "id, display_name, phone, avatar_url, sharing_enabled, share_battery_enabled, share_speed_enabled, updated_at"
      )
      .eq("id", userId)
      .maybeSingle(),
    supabase.auth.getUser(),
  ]);

  // Fallback gracefully if migration 0034 has not been applied yet.
  if (
    error &&
    /share_battery_enabled|share_speed_enabled|column .* does not exist/i.test(
      error.message ?? ""
    )
  ) {
    const legacy = await supabase
      .from("profiles")
      .select("id, display_name, phone, avatar_url, sharing_enabled, updated_at")
      .eq("id", userId)
      .maybeSingle();
    profile = legacy.data as any;
    error = legacy.error;
  }

  if (error) throw new Error(error.message);
  if (!profile) throw new Error("Profile not found.");

  const mapped = mapProfile(profile, authData.user);
  const store = useAuthStore.getState();
  if (mapped.displayName && mapped.displayName !== store.displayName) {
    store.setDisplayName(mapped.displayName);
  }
  if (mapped.avatarUrl !== store.avatarUrl) {
    store.setAvatarUrl(mapped.avatarUrl);
  }
  return mapped;
}

/** Validates and updates profile fields in one RPC call, keeping authStore synced. */
export async function updateMyProfile(input: UpdateProfileInput): Promise<ProfileDto> {
  await requireUserId();
  const nextName =
    input.displayName !== undefined ? validateProfileName(input.displayName) : null;
  const hasPhone = input.phone !== undefined;
  const nextPhone = hasPhone ? validateProfilePhone(input.phone) : null;
  const hasAvatar = input.avatarUrl !== undefined;
  const trimmedAvatar = hasAvatar ? (input.avatarUrl?.trim() ?? "") : null;

  const [{ data, error }, { data: authData }] = await Promise.all([
    supabase.rpc("update_my_profile", {
      p_display_name: nextName,
      p_phone: nextPhone,
      p_clear_phone: hasPhone && nextPhone === null,
      p_avatar_url: trimmedAvatar || null,
      p_clear_avatar: hasAvatar && !trimmedAvatar,
    }),
    supabase.auth.getUser(),
  ]);

  if (error) throw new Error(error.message);
  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.id) throw new Error("Could not update profile.");

  const mapped = mapProfile(row, authData.user);
  const store = useAuthStore.getState();
  if (mapped.displayName) store.setDisplayName(mapped.displayName);
  store.setAvatarUrl(mapped.avatarUrl);
  return mapped;
}

const AVATAR_MAX_DIMENSION = 512;
const AVATAR_MAX_BYTES = 5 * 1024 * 1024;

async function readUriBytes(uri: string): Promise<ArrayBuffer> {
  const response = await fetch(uri);
  const buffer = await response.arrayBuffer();
  if (!buffer || buffer.byteLength === 0) {
    throw new Error("Could not read selected image.");
  }
  return buffer;
}

async function compressAvatarToJpeg(localUri: string): Promise<ArrayBuffer> {
  const imageRef = await ImageManipulator.manipulate(localUri, {
    maxWidth: AVATAR_MAX_DIMENSION,
    maxHeight: AVATAR_MAX_DIMENSION,
  }).renderAsync();
  const primary = await imageRef.saveAsync({
    compress: 0.78,
    format: SaveFormat.JPEG,
  });
  const primaryBytes = await readUriBytes(primary.uri);
  if (primaryBytes.byteLength <= AVATAR_MAX_BYTES) {
    return primaryBytes;
  }

  // Extra fallback pass if an unusual image still exceeds 5 MB.
  const shrunkRef = await ImageManipulator.manipulate(primary.uri, {
    maxWidth: 256,
    maxHeight: 256,
  }).renderAsync();
  const fallback = await shrunkRef.saveAsync({
    compress: 0.55,
    format: SaveFormat.JPEG,
  });
  const fallbackBytes = await readUriBytes(fallback.uri);
  if (fallbackBytes.byteLength > AVATAR_MAX_BYTES) {
    throw new Error("Image is still larger than 5 MB after compression.");
  }
  return fallbackBytes;
}

/**
 * Downscales and compresses a picked image (turning >5 MB modern camera photos
 * into a crisp <=512px JPEG) before uploading to `avatars/<userId>/...`.
 */
export async function uploadProfileAvatar(localUri: string): Promise<ProfileDto> {
  const userId = await requireUserId();
  const arrayBuffer = await compressAvatarToJpeg(localUri);
  const fileName = `avatar-${Date.now()}.jpg`;
  const path = `${userId}/${fileName}`;

  const { error: uploadError } = await supabase.storage
    .from(AVATAR_BUCKET)
    .upload(path, arrayBuffer, { contentType: "image/jpeg", upsert: true });

  if (uploadError) throw new Error(uploadError.message);

  const { data: urlData } = supabase.storage.from(AVATAR_BUCKET).getPublicUrl(path);
  const publicUrl = urlData.publicUrl;
  if (!publicUrl) throw new Error("Failed to get uploaded avatar URL.");

  const updated = await updateMyProfile({ avatarUrl: publicUrl });

  // Best-effort cleanup of older avatar files in this user's folder.
  void supabase.storage
    .from(AVATAR_BUCKET)
    .list(userId)
    .then(({ data: files }) => {
      const stale = (files ?? [])
        .map((f) => f.name)
        .filter((name) => name !== fileName)
        .map((name) => `${userId}/${name}`);
      if (stale.length > 0) {
        return supabase.storage.from(AVATAR_BUCKET).remove(stale);
      }
      return undefined;
    })
    .catch(() => undefined);

  return updated;
}
