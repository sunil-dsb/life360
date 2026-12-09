import { APP_CONFIG, requestJson } from "@/lib/config";

export interface CircleDto {
  id: string;
  name: string;
  inviteCode: string;
  members?: { deviceId: string }[];
  callerRole?: string | null;
}

export interface JoinResult {
  circle: CircleDto;
  message?: string;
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

export async function createCircle(name: string, createdBy: string) {
  const res = await requestJson<CircleDto>(`${APP_CONFIG.apiBase}/api/circles`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, createdBy }),
  });
  return res;
}

export async function joinCircle(deviceId: string, inviteCode: string) {
  const res = await requestJson<JoinResult>(
    `${APP_CONFIG.apiBase}/api/circles/join`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deviceId, inviteCode }),
    }
  );
  return res;
}
