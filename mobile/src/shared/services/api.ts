import { APP_CONFIG, fetchWithTimeout } from "@/lib/config";

export async function apiRequest(
  path: string,
  options: RequestInit = {}
): Promise<Response> {
  const res = await fetchWithTimeout(`${APP_CONFIG.apiBase}${path}`, {
    headers: {
      "Content-Type": "application/json",
      ...options.headers,
    },
    ...options,
  });
  return res;
}

export async function registerDevice(
  deviceId: string,
  displayName: string,
  pushToken?: string
) {
  const res = await apiRequest("/api/devices/register", {
    method: "POST",
    body: JSON.stringify({ deviceId, displayName, pushToken }),
  });
  return res.json();
}

export async function syncPushToken(deviceId: string, pushToken: string) {
  const res = await apiRequest(`/api/devices/${deviceId}/push-token`, {
    method: "PUT",
    body: JSON.stringify({ pushToken }),
  });
  return res.json();
}

export async function sendLocationsBatch(
  deviceId: string,
  points: {
    lat: number;
    lng: number;
    batteryLevel?: number;
    isCharging?: boolean;
    recordedAt?: string;
  }[]
) {
  const res = await apiRequest("/api/locations/batch", {
    method: "POST",
    body: JSON.stringify({ deviceId, points }),
  });
  return res.json();
}

export async function sendSOS(
  deviceId: string,
  circleId: string,
  lat: number,
  lng: number
) {
  const res = await apiRequest("/api/sos", {
    method: "POST",
    body: JSON.stringify({ deviceId, circleId, lat, lng }),
  });
  return res.json();
}

export async function getCircle(circleId: string, deviceId?: string) {
  const url = deviceId
    ? `/api/circles/${circleId}?deviceId=${encodeURIComponent(deviceId)}`
    : `/api/circles/${circleId}`;
  const res = await apiRequest(url);
  return res.json();
}

export async function createPlace(
  circleId: string,
  name: string,
  lat: number,
  lng: number,
  radiusMeters?: number
) {
  const res = await apiRequest(`/api/circles/${circleId}/places`, {
    method: "POST",
    body: JSON.stringify({ name, lat, lng, radiusMeters }),
  });
  return res.json();
}

export async function deletePlace(
  placeId: string,
  deviceId: string
) {
  const res = await apiRequest(`/api/places/${placeId}`, {
    method: "DELETE",
    body: JSON.stringify({ deviceId }),
  });
  return res.json();
}
