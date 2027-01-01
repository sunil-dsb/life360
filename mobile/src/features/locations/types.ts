export type TrackingStatus = "live" | "stale" | "stopped_updating" | "offline";

export type TrackingReason =
  | "sharing_paused"
  | "permission_denied"
  | "service_stopped"
  | "no_recent_location"
  | null;

export interface MemberLocation {
  userId: string;
  displayName: string;
  avatarUrl?: string | null;
  lat: number;
  lng: number;
  batteryLevel: number | null;
  isCharging: boolean;
  lastSeenAt: string;
  /** Optional place the member is currently inside (from live location / presence). */
  placeName?: string | null;
  placeId?: string | null;
  distanceMeters?: number | null;
  /** Online / moving / idle / offline status. */
  status?: "at_place" | "moving" | "idle" | "offline";
  /** True when this member intentionally paused sharing on their device. */
  sharingPaused?: boolean;
  /** True when this member paused battery sharing. */
  batterySharingPaused?: boolean;
  /** True when this member paused speed sharing. */
  speedSharingPaused?: boolean;
  trackingStatus?: TrackingStatus;
  trackingReason?: TrackingReason;
}

export interface LocationPoint {
  /** Client-generated UUID; makes retries idempotent on the server. */
  pointId?: string;
  lat: number;
  lng: number;
  batteryLevel?: number | null;
  isCharging?: boolean;
  accuracy?: number | null;
  speed?: number | null;
  recordedAt?: string;
}

export interface HistoryPoint {
  id: number;
  userId: string;
  lat: number;
  lng: number;
  batteryLevel: number | null;
  /** GPS speed in metres per second, when reported. */
  speedMps: number | null;
  /** Horizontal GPS accuracy in metres, when reported. */
  accuracyMeters: number | null;
  /** Charging state when recorded (null for legacy rows). */
  isCharging: boolean | null;
  recordedAt: string;
}

export interface PlaceEvent {
  id: number;
  userId: string;
  placeId: string;
  placeName: string;
  eventType: "arrived" | "left";
  createdAt: string;
}

export type ActivityEventKind = "arrived" | "left" | "sos";

/** One row from get_circle_activity: a place arrival/departure or SOS alert. */
export interface CircleActivityItem {
  eventKey: string;
  eventKind: ActivityEventKind;
  userId: string;
  actorName: string;
  actorAvatarUrl: string | null;
  placeId: string | null;
  placeName: string | null;
  occurredAt: string;
  resolvedAt: string | null;
  resolvedByName: string | null;
  lat: number | null;
  lng: number | null;
  sourceEventId: string;
}

export interface LiveLocationRow {
  user_id: string;
  lat: number;
  lng: number;
  battery_level: number | null;
  is_charging: boolean;
  accuracy_meters: number | null;
  speed_mps: number | null;
  recorded_at: string;
  updated_at: string;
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

export interface MemberPresence {
  userId: string;
  status: "at_place" | "moving" | "idle" | "offline";
  place: Place | null;
  since: string | null;
  durationMinutes: number;
  speedMps: number;
  batteryLevel: number | null;
  isCharging: boolean;
  lastSeenAt: string | null;
  isStale: boolean;
  /** Server-computed tracking health (migration 0008). */
  trackingStatus?: TrackingStatus;
  trackingReason?: TrackingReason;
  lastHealthAt?: string | null;
  samplingMode?: "moving" | "stationary" | null;
  /** True when this member intentionally paused sharing on their device. */
  sharingPaused?: boolean;
  /** True when this member paused battery sharing. */
  batterySharingPaused?: boolean;
  /** True when this member paused speed sharing. */
  speedSharingPaused?: boolean;
}
