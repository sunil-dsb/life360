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
}

function mapPlaceRow(data: any): PlaceDto {
  return {
    id: data.id,
    circleId: data.circle_id,
    name: data.name,
    lat: Number(data.lat),
    lng: Number(data.lng),
    radiusMeters: Number(data.radius_meters),
    createdBy: data.created_by ?? null,
    createdAt: data.created_at,
  };
}

export async function createPlace(
  circleId: string,
  name: string,
  lat: number,
  lng: number,
  radiusMeters = 150
): Promise<PlaceDto> {
  const userId = await requireUserId();
  const { data, error } = await supabase
    .from("places")
    .insert({
      circle_id: circleId,
      name: name.trim(),
      lat,
      lng,
      radius_meters: radiusMeters,
      created_by: userId,
    })
    .select("*")
    .single();
  throwIfError(error);

  return mapPlaceRow(data);
}

export async function updatePlace(
  placeId: string,
  name: string,
  lat: number,
  lng: number,
  radiusMeters: number
): Promise<PlaceDto> {
  await requireUserId();
  const { data, error } = await supabase.rpc("update_place", {
    p_place_id: placeId,
    p_name: name.trim(),
    p_lat: lat,
    p_lng: lng,
    p_radius_meters: radiusMeters,
  });
  throwIfError(error);
  return mapPlaceRow(data);
}

export type MemberHistoryPlaceDto = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  radiusMeters: number;
};

/**
 * Saved Places the caller and `userId` share. Used to label history stops
 * ("Home", "School") before falling back to reverse geocoding. Returns an
 * empty list when the member shares no circle with the caller.
 */
export async function getPlacesForMember(
  userId: string,
): Promise<MemberHistoryPlaceDto[]> {
  const me = await requireUserId();

  const { data: mine, error: mineError } = await supabase
    .from("circle_members")
    .select("circle_id")
    .eq("user_id", me);
  throwIfError(mineError);
  const myCircleIds = Array.from(
    new Set((mine ?? []).map((row: any) => String(row.circle_id))),
  );
  if (myCircleIds.length === 0) return [];

  let sharedCircleIds = myCircleIds;
  if (me !== userId) {
    const { data: theirs, error: theirsError } = await supabase
      .from("circle_members")
      .select("circle_id")
      .eq("user_id", userId)
      .in("circle_id", myCircleIds);
    throwIfError(theirsError);
    sharedCircleIds = Array.from(
      new Set((theirs ?? []).map((row: any) => String(row.circle_id))),
    );
    if (sharedCircleIds.length === 0) return [];
  }

  const { data, error } = await supabase
    .from("places")
    .select("id, name, lat, lng, radius_meters")
    .in("circle_id", sharedCircleIds);
  throwIfError(error);

  return (data ?? []).map((row: any) => ({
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
