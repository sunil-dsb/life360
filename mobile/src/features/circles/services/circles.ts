import { getCurrentUserId, requireUserId, supabase } from "@/lib/supabase";
import {
  isCircleIcon,
  normalizeCircleIcon,
  type CircleIcon,
} from "../constants/circleIcons";

export const CIRCLE_NAME_MIN_LENGTH = 1;
export const CIRCLE_NAME_MAX_LENGTH = 50;

export interface CircleMemberDto {
  userId: string;
  role: "admin" | "member";
  joinedAt: string;
  displayName?: string | null;
  avatarUrl?: string | null;
  lastLat?: number | null;
  lastLng?: number | null;
  batteryLevel?: number | null;
  isCharging?: boolean;
  lastSeenAt?: string | null;
  /** True when the member paused location sharing on their device. */
  sharingPaused?: boolean;
  /** True when the member paused battery sharing. */
  batterySharingPaused?: boolean;
  /** True when the member paused speed sharing. */
  speedSharingPaused?: boolean;
}

export interface CirclePlaceDto {
  id: string;
  circleId: string;
  name: string;
  lat: number;
  lng: number;
  radiusMeters: number;
  createdBy?: string | null;
  createdAt?: string;
  assignedToAll: boolean;
  /** Effective assignees (all circle members when assignedToAll is true). */
  assignedMemberIds: string[];
}

export interface CircleDto {
  id: string;
  name: string;
  inviteCode: string;
  icon: CircleIcon;
  createdBy?: string;
  createdAt?: string;
  members: CircleMemberDto[];
  places: CirclePlaceDto[];
  callerRole?: "admin" | "member" | null;
}

export interface CircleSummaryDto {
  id: string;
  name: string;
  inviteCode: string;
  icon: CircleIcon;
  role: "admin" | "member";
  memberCount: number;
}

export interface UpdatedCircleDto {
  id: string;
  name: string;
  inviteCode: string;
  icon: CircleIcon;
}

export interface UpdateCircleSettingsInput {
  name?: string;
  icon?: CircleIcon;
}

function toCircleError(error: { code?: string; message: string }): Error {
  const message = error.message?.trim() || "Circle request failed.";
  switch (error.code) {
    case "42501":
      return new Error(message || "You do not have permission for this action.");
    case "P0002":
      return new Error(message || "Circle or member was not found.");
    case "22023":
      return new Error(message || "Invalid circle input.");
    default:
      return new Error(message);
  }
}

function requireNonEmptyId(value: string, label: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new Error(`${label} is required.`);
  }
  return trimmed;
}

/** Validates and trims a circle name before hitting the network. */
export function validateCircleName(rawName: string): string {
  const trimmed = rawName.trim();
  if (trimmed.length < CIRCLE_NAME_MIN_LENGTH) {
    throw new Error("Circle name cannot be empty.");
  }
  if (trimmed.length > CIRCLE_NAME_MAX_LENGTH) {
    throw new Error(`Circle name cannot exceed ${CIRCLE_NAME_MAX_LENGTH} characters.`);
  }
  return trimmed;
}

/** Validates a preset circle icon key before hitting the network. */
export function validateCircleIcon(rawIcon: string): CircleIcon {
  const normalized = rawIcon.trim().toLowerCase();
  if (!isCircleIcon(normalized)) {
    throw new Error("Please select a valid circle icon.");
  }
  return normalized;
}

async function callCircleRpc<T>(
  fnName: string,
  params?: Record<string, unknown>
): Promise<T> {
  const { data, error } = await supabase.rpc(fnName, params);
  if (error) {
    throw toCircleError(error);
  }
  return data as T;
}

function mapUpdatedCircle(row: any): UpdatedCircleDto {
  const record = Array.isArray(row) ? row[0] : row;
  if (!record?.id) {
    throw new Error("Circle update did not return a record.");
  }
  return {
    id: record.id,
    name: record.name,
    inviteCode: record.invite_code ?? "",
    icon: normalizeCircleIcon(record.icon),
  };
}

/**
 * Fetches all circles the current user belongs to in a single SQL round-trip,
 * ordered by when they joined.
 */
export async function getMyCircles(): Promise<CircleSummaryDto[]> {
  const userId = await getCurrentUserId();
  if (!userId) return [];

  const rows = await callCircleRpc<any[] | null>("get_my_circles");
  return (rows ?? []).map((row) => ({
    id: row.id,
    name: row.name,
    inviteCode: row.invite_code ?? "",
    icon: normalizeCircleIcon(row.icon),
    role: row.role === "admin" ? "admin" : "member",
    memberCount: Number(row.member_count ?? 0),
  }));
}

/** Fetches full circle details (metadata, members, places) in two parallel batches. */
export async function getCircle(circleId: string): Promise<CircleDto> {
  const id = requireNonEmptyId(circleId, "Circle ID");
  const userId = await getCurrentUserId();

  const [
    { data: circle, error: circleError },
    { data: memberships, error: memberError },
    { data: places, error: placeError },
    { data: assignments, error: assignmentError },
  ] = await Promise.all([
    supabase
      .from("circles")
      .select("id, name, invite_code, icon, created_by, created_at")
      .eq("id", id)
      .maybeSingle(),
    supabase
      .from("circle_members")
      .select("circle_id, user_id, role, joined_at")
      .eq("circle_id", id)
      .order("joined_at", { ascending: true }),
    supabase
      .from("places")
      .select(
        "id, circle_id, name, lat, lng, radius_meters, created_by, created_at, assigned_to_all"
      )
      .eq("circle_id", id)
      .order("created_at", { ascending: true }),
    supabase
      .from("place_assignments")
      .select("place_id, user_id")
      .eq("circle_id", id),
  ]);

  if (circleError) throw toCircleError(circleError);
  if (memberError) throw toCircleError(memberError);
  if (placeError) throw toCircleError(placeError);
  if (assignmentError) throw toCircleError(assignmentError);
  if (!circle) throw new Error("Circle not found.");

  const userIds = (memberships ?? []).map((m: any) => m.user_id as string);
  const [{ data: profiles, error: profilesError }, statusResult] =
    userIds.length > 0
      ? await Promise.all([
          supabase
            .from("profiles")
            .select("id, display_name, avatar_url, sharing_enabled")
            .in("id", userIds),
          supabase.rpc("get_circle_member_status", { p_circle_id: id }),
        ])
      : [
          { data: [], error: null },
          { data: null, error: null },
        ];

  if (profilesError) throw toCircleError(profilesError);

  const statusRows = Array.isArray(statusResult.data) ? statusResult.data : null;
  const statusByUserId = new Map(
    (statusRows ?? []).map((row: any) => [row.user_id as string, row])
  );

  // Fallback strictly if get_circle_member_status RPC has not been deployed yet.
  let fallbackLiveByUserId = new Map<string, any>();
  if (userIds.length > 0 && statusResult.error) {
    const msg = statusResult.error.message ?? "";
    const missingRpc =
      statusResult.error.code === "PGRST202" ||
      /could not find the function|schema cache/i.test(msg);
    if (!missingRpc) {
      throw toCircleError(statusResult.error);
    }
    const { data: liveRows, error: liveError } = await supabase
      .from("live_locations")
      .select("*")
      .in("user_id", userIds);
    if (liveError) throw toCircleError(liveError);
    fallbackLiveByUserId = new Map((liveRows ?? []).map((l: any) => [l.user_id, l]));
  }

  const profileById = new Map((profiles ?? []).map((p: any) => [p.id, p]));

  const members: CircleMemberDto[] = (memberships ?? []).map((m: any) => {
    const profile: any = profileById.get(m.user_id);
    const status: any = statusByUserId.get(m.user_id);
    if (status) {
      const paused = status.tracking_reason === "sharing_paused";
      return {
        userId: m.user_id,
        role: m.role === "admin" ? "admin" : "member",
        joinedAt: m.joined_at,
        displayName: status.display_name ?? profile?.display_name ?? null,
        avatarUrl: status.avatar_url ?? profile?.avatar_url ?? null,
        lastLat: status.lat ?? null,
        lastLng: status.lng ?? null,
        batteryLevel: status.battery_level ?? null,
        isCharging: status.is_charging ?? false,
        lastSeenAt: status.updated_at ?? status.recorded_at ?? null,
        sharingPaused: paused,
        batterySharingPaused: status.battery_sharing_paused === true,
        speedSharingPaused: status.speed_sharing_paused === true,
      };
    }
    const live: any = fallbackLiveByUserId.get(m.user_id);
    return {
      userId: m.user_id,
      role: m.role === "admin" ? "admin" : "member",
      joinedAt: m.joined_at,
      displayName: profile?.display_name ?? null,
      avatarUrl: profile?.avatar_url ?? null,
      lastLat: live?.lat ?? null,
      lastLng: live?.lng ?? null,
      batteryLevel: live?.battery_level ?? null,
      isCharging: live?.is_charging ?? false,
      lastSeenAt: live?.updated_at ?? live?.recorded_at ?? null,
      sharingPaused: profile?.sharing_enabled === false,
      batterySharingPaused: false,
      speedSharingPaused: false,
    };
  });

  const caller = userId ? members.find((m) => m.userId === userId) : undefined;

  const assignmentsByPlace = new Map<string, string[]>();
  for (const row of assignments ?? []) {
    const placeId = String((row as any).place_id ?? "");
    const memberId = String((row as any).user_id ?? "");
    if (!placeId || !memberId) continue;
    const list = assignmentsByPlace.get(placeId) ?? [];
    list.push(memberId);
    assignmentsByPlace.set(placeId, list);
  }
  const allMemberIds = members.map((m) => m.userId);

  return {
    id: circle.id,
    name: circle.name,
    inviteCode: circle.invite_code,
    icon: normalizeCircleIcon((circle as any).icon),
    createdBy: circle.created_by,
    createdAt: circle.created_at,
    members,
    places: (places ?? []).map((p: any) => {
      const assignedToAll = p.assigned_to_all !== false;
      return {
        id: p.id,
        circleId: p.circle_id,
        name: p.name,
        lat: Number(p.lat),
        lng: Number(p.lng),
        radiusMeters: Number(p.radius_meters),
        createdBy: p.created_by ?? null,
        createdAt: p.created_at,
        assignedToAll,
        assignedMemberIds: assignedToAll
          ? allMemberIds
          : Array.from(new Set(assignmentsByPlace.get(String(p.id)) ?? [])),
      };
    }),
    callerRole: caller?.role ?? null,
  };
}

/** Admin only: updates circle name and/or preset icon in a single round-trip. */
export async function updateCircleSettings(
  circleId: string,
  input: UpdateCircleSettingsInput
): Promise<UpdatedCircleDto> {
  await requireUserId();
  const id = requireNonEmptyId(circleId, "Circle ID");
  const nextName = input.name !== undefined ? validateCircleName(input.name) : null;
  const nextIcon = input.icon !== undefined ? validateCircleIcon(input.icon) : null;

  if (nextName === null && nextIcon === null) {
    throw new Error("Provide a circle name or icon to update.");
  }

  const row = await callCircleRpc<any>("update_circle_settings", {
    p_circle_id: id,
    p_name: nextName,
    p_icon: nextIcon,
  });
  return mapUpdatedCircle(row);
}

/** Admin only: renames the circle and returns the updated circle record. */
export async function renameCircle(
  circleId: string,
  name: string
): Promise<UpdatedCircleDto> {
  return updateCircleSettings(circleId, { name });
}

/** Admin only: updates the circle's preset icon and returns the updated record. */
export async function updateCircleIcon(
  circleId: string,
  icon: CircleIcon
): Promise<UpdatedCircleDto> {
  return updateCircleSettings(circleId, { icon });
}

/** Admin only: promotes or demotes a circle member (blocks demoting the last admin). */
export async function setMemberRole(
  circleId: string,
  targetUserId: string,
  role: "admin" | "member"
): Promise<void> {
  await requireUserId();
  const id = requireNonEmptyId(circleId, "Circle ID");
  const targetId = requireNonEmptyId(targetUserId, "Member ID");
  if (role !== "admin" && role !== "member") {
    throw new Error("Role must be 'admin' or 'member'.");
  }

  await callCircleRpc<void>("set_circle_member_role", {
    p_circle_id: id,
    p_user_id: targetId,
    p_role: role,
  });
}

/** Admin only: removes another member from the circle (does not remove self or last admin). */
export async function removeMember(
  circleId: string,
  targetUserId: string
): Promise<void> {
  await requireUserId();
  const id = requireNonEmptyId(circleId, "Circle ID");
  const targetId = requireNonEmptyId(targetUserId, "Member ID");

  await callCircleRpc<void>("remove_circle_member", {
    p_circle_id: id,
    p_user_id: targetId,
  });
}

/** Removes the signed-in caller from the circle (auto-promotes next admin or deletes empty circle). */
export async function leaveCircle(circleId: string): Promise<void> {
  await requireUserId();
  const id = requireNonEmptyId(circleId, "Circle ID");

  await callCircleRpc<void>("leave_circle", { p_circle_id: id });
}

/** Admin only: permanently deletes the circle and cascades its child records. */
export async function deleteCircle(circleId: string): Promise<boolean> {
  await requireUserId();
  const id = requireNonEmptyId(circleId, "Circle ID");

  return Boolean(await callCircleRpc<boolean>("delete_circle", { p_circle_id: id }));
}

/** Returns the next remaining circle ID for smooth switching after leaving or deleting a circle. */
export async function getFallbackCircleId(
  excludeCircleId?: string | null
): Promise<string | null> {
  const circles = await getMyCircles();
  const next = circles.find((c) => c.id !== excludeCircleId);
  return next?.id ?? null;
}
