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

export async function deletePlace(placeId: string) {
  await requireUserId();
  const { error } = await supabase.rpc("delete_place", { p_place_id: placeId });
  throwIfError(error);
}
