import {
  APP_CONFIG,
  fetchWithTimeout,
  requestJson,
} from "@/lib/config";

export interface CircleMember {
  deviceId: string;
  displayName?: string | null;
  lastLat?: number | null;
  lastLng?: number | null;
  batteryLevel?: number | null;
  isCharging?: boolean;
  lastSeenAt?: string;
  role?: string;
  status?: string;
}

export interface CircleResponse {
  id: string;
  name: string;
  inviteCode: string;
  members?: CircleMember[];
  places?: unknown[];
  callerRole?: string | null;
}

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
  const res = await requestJson(`${APP_CONFIG.apiBase}/api/devices/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ deviceId, displayName, pushToken }),
  });
  return res;
}

export async function syncPushToken(deviceId: string, pushToken: string) {
  const res = await requestJson(
    `${APP_CONFIG.apiBase}/api/devices/${deviceId}/push-token`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pushToken }),
    }
  );
  return res;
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
  const res = await requestJson(`${APP_CONFIG.apiBase}/api/locations/batch`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ deviceId, points }),
  });
  return res;
}

export async function sendSOS(
  deviceId: string,
  circleId: string,
  lat: number,
  lng: number
) {
  const res = await requestJson(`${APP_CONFIG.apiBase}/api/sos`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ deviceId, circleId, lat, lng }),
  });
  return res;
}

export async function getCircle(
  circleId: string,
  deviceId?: string
): Promise<CircleResponse> {
  const url = deviceId
    ? `/api/circles/${circleId}?deviceId=${encodeURIComponent(deviceId)}`
    : `/api/circles/${circleId}`;
  const res = await requestJson<CircleResponse>(`${APP_CONFIG.apiBase}${url}`);
  return res;
}

export async function createPlace(
  circleId: string,
  name: string,
  lat: number,
  lng: number,
  radiusMeters?: number
) {
  const res = await requestJson(
    `${APP_CONFIG.apiBase}/api/circles/${circleId}/places`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, lat, lng, radiusMeters }),
    }
  );
  return res;
}

export async function deletePlace(
  placeId: string,
  deviceId: string
) {
  const res = await requestJson(`${APP_CONFIG.apiBase}/api/places/${placeId}`, {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ deviceId }),
  });
  return res;
}
