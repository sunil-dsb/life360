export interface MemberLocation {
  deviceId: string;
  displayName: string;
  lat: number;
  lng: number;
  batteryLevel: number | null;
  isCharging: boolean;
  lastSeenAt: string;
  /** Optional place the member is currently inside (from SSE / presence). */
  placeName?: string | null;
  placeId?: string | null;
  distanceMeters?: number | null;
  /** Online / moving / idle / offline status. */
  status?: "at_place" | "moving" | "idle" | "offline";
}

export interface LocationPoint {
  lat: number;
  lng: number;
  batteryLevel?: number;
  isCharging?: boolean;
  recordedAt?: string;
}

export interface HistoryPoint {
  id: number;
  deviceId: string;
  lat: number;
  lng: number;
  batteryLevel: number | null;
  recordedAt: string;
}

export interface SSELocationUpdate {
  type: "location_update";
  deviceId: string;
  lat: number;
  lng: number;
  batteryLevel: number | null;
  isCharging: boolean;
  lastSeenAt: string;
  placeId?: string | null;
  placeName?: string | null;
  distanceMeters?: number | null;
}

export interface Place {
  id: string;
  name: string;
  kind: "home" | "work" | "school" | "fitness" | "shop" | "place";
  icon: string;
  lat: number;
  lng: number;
  radiusMeters: number;
  distanceMeters: number | null;
}

export interface DevicePresence {
  deviceId: string;
  status: "at_place" | "moving" | "idle" | "offline";
  place: Place | null;
  since: string | null;
  durationMinutes: number;
  speedMps: number;
  batteryLevel: number | null;
  isCharging: boolean;
  lastSeenAt: string | null;
  isStale: boolean;
}
