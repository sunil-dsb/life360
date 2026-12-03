const API_BASE = process.env.EXPO_PUBLIC_API_BASE || "http://10.0.2.2:3000";

export async function sendLocationsBatch(
  deviceId: string,
  points: LocationPoint[]
) {
  const res = await fetch(`${API_BASE}/api/locations/batch`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ deviceId, points }),
  });
  return res.json();
}

export async function getDeviceHistory(deviceId: string, hours = 24) {
  const res = await fetch(
    `${API_BASE}/api/devices/${deviceId}/history?hours=${hours}`
  );
  return res.json();
}

export async function getDevicePresence(deviceId: string, hours = 48) {
  const res = await fetch(
    `${API_BASE}/api/devices/${deviceId}/presence?hours=${hours}`
  );
  return res.json();
}

export async function getCirclePresence(circleId: string, hours = 48) {
  const res = await fetch(
    `${API_BASE}/api/circles/${circleId}/presence?hours=${hours}`
  );
  return res.json();
}

export async function sendSOS(
  deviceId: string,
  circleId: string,
  lat: number,
  lng: number
) {
  const res = await fetch(`${API_BASE}/api/sos`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ deviceId, circleId, lat, lng }),
  });
  return res.json();
}

export type LocationPoint = {
  lat: number;
  lng: number;
  batteryLevel?: number;
  isCharging?: boolean;
  recordedAt?: string;
};
