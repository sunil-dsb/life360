export interface MemberLocation {
  deviceId: string;
  displayName: string;
  lat: number;
  lng: number;
  batteryLevel: number | null;
  isCharging: boolean;
  lastSeenAt: string;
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
}
