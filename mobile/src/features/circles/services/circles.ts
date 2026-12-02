import { apiRequest } from "@/shared/services/api";

export async function getCircle(circleId: string, deviceId?: string) {
  const url = deviceId
    ? `/api/circles/${circleId}?deviceId=${encodeURIComponent(deviceId)}`
    : `/api/circles/${circleId}`;
  const res = await apiRequest(url);
  return res.json();
}

export async function renameCircle(
  circleId: string,
  name: string,
  deviceId: string
) {
  const res = await apiRequest(`/api/circles/${circleId}`, {
    method: "PATCH",
    body: JSON.stringify({ name, deviceId }),
  });
  return res.json();
}

export async function setMemberRole(
  circleId: string,
  targetDeviceId: string,
  actorDeviceId: string,
  role: "admin" | "member"
) {
  const res = await apiRequest(
    `/api/circles/${circleId}/members/${targetDeviceId}/role`,
    {
      method: "POST",
      body: JSON.stringify({ actorDeviceId, role }),
    }
  );
  return res.json();
}

export async function removeMember(
  circleId: string,
  targetDeviceId: string,
  actorDeviceId: string
) {
  const res = await apiRequest(
    `/api/circles/${circleId}/members/${targetDeviceId}`,
    {
      method: "DELETE",
      body: JSON.stringify({ actorDeviceId }),
    }
  );
  return res.json();
}

export async function leaveCircle(circleId: string, deviceId: string) {
  const res = await apiRequest(`/api/circles/${circleId}/leave`, {
    method: "POST",
    body: JSON.stringify({ deviceId }),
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
