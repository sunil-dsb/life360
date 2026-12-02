const API_BASE = process.env.EXPO_PUBLIC_API_BASE || "http://10.0.2.2:3000";

export async function createPlace(
  circleId: string,
  name: string,
  lat: number,
  lng: number,
  radiusMeters?: number
) {
  const res = await fetch(`${API_BASE}/api/circles/${circleId}/places`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, lat, lng, radiusMeters }),
  });
  return res.json();
}

export async function deletePlace(
  placeId: string,
  deviceId: string
) {
  const res = await fetch(`${API_BASE}/api/places/${placeId}`, {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ deviceId }),
  });
  return res.json();
}
