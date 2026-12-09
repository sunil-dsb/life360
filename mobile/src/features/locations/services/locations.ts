import { APP_CONFIG, requestJson } from "@/lib/config";

export async function sendLocationsBatch(
  deviceId: string,
  points: LocationPoint[]
) {
  return requestJson(`${APP_CONFIG.apiBase}/api/locations/batch`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ deviceId, points }),
  });
}

export async function getDeviceHistory(deviceId: string, hours = 24) {
  return requestJson(
    `${APP_CONFIG.apiBase}/api/devices/${deviceId}/history?hours=${hours}`
  );
}

export async function getDevicePresence(deviceId: string, hours = 48) {
  return requestJson(
    `${APP_CONFIG.apiBase}/api/devices/${deviceId}/presence?hours=${hours}`
  );
}

export async function getCirclePresence(circleId: string, hours = 48) {
  return requestJson(
    `${APP_CONFIG.apiBase}/api/circles/${circleId}/presence?hours=${hours}`
  );
}

export type LocationPoint = {
  lat: number;
  lng: number;
  batteryLevel?: number;
  isCharging?: boolean;
  recordedAt?: string;
};
