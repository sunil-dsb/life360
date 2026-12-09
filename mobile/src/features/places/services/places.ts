import { APP_CONFIG, requestJson } from "@/lib/config";

export async function createPlace(
  circleId: string,
  name: string,
  lat: number,
  lng: number,
  radiusMeters?: number
) {
  return requestJson(
    `${APP_CONFIG.apiBase}/api/circles/${circleId}/places`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, lat, lng, radiusMeters }),
    }
  );
}

export async function deletePlace(
  placeId: string,
  deviceId: string
) {
  return requestJson(`${APP_CONFIG.apiBase}/api/places/${placeId}`, {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ deviceId }),
  });
}
