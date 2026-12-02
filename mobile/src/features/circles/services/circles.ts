import { apiRequest } from "@/shared/services/api";

export async function getCircle(circleId: string) {
  const res = await apiRequest(`/api/circles/${circleId}`);
  return res.json();
}

export async function deletePlace(placeId: string) {
  const res = await apiRequest(`/api/places/${placeId}`, {
    method: "DELETE",
  });
  return res.json();
}
