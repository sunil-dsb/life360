import { APP_CONFIG, fetchWithTimeout } from "@/lib/config";

export interface CircleDto {
  id: string;
  name: string;
  inviteCode: string;
  members?: { deviceId: string }[];
}

export interface JoinResult {
  circle: CircleDto;
  message?: string;
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      if (body?.error) message = body.error;
    } catch {
      // ignore parse errors, use status message
    }
    throw new Error(message);
  }
  return res.json();
}

export async function registerDevice(
  deviceId: string,
  displayName: string,
  pushToken?: string
) {
  const res = await fetchWithTimeout(`${APP_CONFIG.apiBase}/api/devices/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ deviceId, displayName, pushToken }),
  });
  return json(res);
}

export async function syncPushToken(deviceId: string, pushToken: string) {
  const res = await fetchWithTimeout(`${APP_CONFIG.apiBase}/api/devices/${deviceId}/push-token`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pushToken }),
  });
  return json(res);
}

export async function createCircle(name: string, createdBy: string) {
  const res = await fetchWithTimeout(`${APP_CONFIG.apiBase}/api/circles`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, createdBy }),
  });
  return json<CircleDto>(res);
}

export async function joinCircle(deviceId: string, inviteCode: string) {
  const res = await fetchWithTimeout(`${APP_CONFIG.apiBase}/api/circles/join`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ deviceId, inviteCode }),
  });
  return json<JoinResult>(res);
}
