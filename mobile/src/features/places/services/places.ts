import { requireUserId, supabase, throwIfError } from "@/lib/supabase";

export interface PlaceDto {
  id: string;
  circleId: string;
  name: string;
  lat: number;
  lng: number;
  radiusMeters: number;
  createdBy?: string | null;
  createdAt?: string;
  /** True when every current and future circle member is assigned. */
  assignedToAll: boolean;
  /** Effective assignees (all circle members when assignedToAll is true). */
  assignedMemberIds: string[];
}

export interface PlaceAssignmentInput {
  assignedToAll: boolean;
  memberIds: string[];
}

export const DEFAULT_PLACE_ASSIGNMENT: PlaceAssignmentInput = {
  assignedToAll: true,
  memberIds: [],
};

function normalizeMemberIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return Array.from(
    new Set(value.filter((id): id is string => typeof id === "string" && id.length > 0)),
  );
}

function mapPlaceRow(data: any, assignedMemberIds: unknown = []): PlaceDto {
  return {
    id: data.id,
    circleId: data.circle_id,
    name: data.name,
    lat: Number(data.lat),
    lng: Number(data.lng),
    radiusMeters: Number(data.radius_meters),
    createdBy: data.created_by ?? null,
    createdAt: data.created_at,
    assignedToAll: data.assigned_to_all !== false,
    assignedMemberIds: normalizeMemberIds(assignedMemberIds),
  };
}

function mapPlaceMutationResult(data: any): PlaceDto {
  const row = data && typeof data === "object" && data.place ? data.place : data;
  return mapPlaceRow(row, data?.assigned_member_ids);
}

export async function createPlace(
  circleId: string,
  name: string,
  lat: number,
  lng: number,
  radiusMeters = 150,
  assignment: PlaceAssignmentInput = DEFAULT_PLACE_ASSIGNMENT,
): Promise<PlaceDto> {
  await requireUserId();
  const { data, error } = await supabase.rpc("create_place_with_assignments", {
    p_circle_id: circleId,
    p_name: name.trim(),
    p_lat: lat,
    p_lng: lng,
    p_radius_meters: radiusMeters,
    p_assign_all: assignment.assignedToAll,
    p_member_ids: assignment.assignedToAll ? null : normalizeMemberIds(assignment.memberIds),
  });
  throwIfError(error);
  return mapPlaceMutationResult(data);
}

export async function updatePlace(
  placeId: string,
  name: string,
  lat: number,
  lng: number,
  radiusMeters: number,
  assignment: PlaceAssignmentInput,
): Promise<PlaceDto> {
  await requireUserId();
  const { data, error } = await supabase.rpc("update_place_with_assignments", {
    p_place_id: placeId,
    p_name: name.trim(),
    p_lat: lat,
    p_lng: lng,
    p_radius_meters: radiusMeters,
    p_assign_all: assignment.assignedToAll,
    p_member_ids: assignment.assignedToAll ? null : normalizeMemberIds(assignment.memberIds),
  });
  throwIfError(error);
  return mapPlaceMutationResult(data);
}

export type MemberHistoryPlaceDto = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  radiusMeters: number;
};

/**
 * Saved Places the caller can access and that are assigned to `userId`.
 * Used to label history stops ("Home", "School") before falling back to
 * reverse geocoding. Returns an empty list when the member shares no circle
 * with the caller or has no accessible assigned places.
 */
export async function getPlacesForMember(
  userId: string,
): Promise<MemberHistoryPlaceDto[]> {
  await requireUserId();
  const { data, error } = await supabase.rpc("get_places_for_member", {
    p_user_id: userId,
  });
  throwIfError(error);
  return (Array.isArray(data) ? data : []).map((row: any) => ({
    id: String(row.id),
    name: String(row.name ?? "").trim(),
    lat: Number(row.lat),
    lng: Number(row.lng),
    radiusMeters: Number(row.radius_meters),
  }));
}

export async function deletePlace(placeId: string) {
  await requireUserId();
  const { error } = await supabase.rpc("delete_place", { p_place_id: placeId });
  throwIfError(error);
}
