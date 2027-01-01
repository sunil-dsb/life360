export interface ProfileDto {
  id: string;
  displayName: string;
  phone: string | null;
  avatarUrl: string | null;
  sharingEnabled: boolean;
  batterySharingEnabled?: boolean;
  speedSharingEnabled?: boolean;
  email: string | null;
  googlePhotoUrl: string | null;
  googleConnected: boolean;
  updatedAt?: string;
}

export interface UpdateProfileInput {
  displayName?: string;
  phone?: string | null;
  avatarUrl?: string | null;
}

export interface EmergencyContactDto {
  id: string;
  name: string;
  phone: string;
  relationship: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UpsertEmergencyContactInput {
  id?: string | null;
  name: string;
  phone: string;
  relationship?: string | null;
}

export interface DataExportProfile {
  id: string;
  displayName: string | null;
  phone: string | null;
  avatarUrl: string | null;
  sharingEnabled: boolean;
  batterySharingEnabled?: boolean;
  speedSharingEnabled?: boolean;
  email: string | null;
  googleLinked: boolean;
  updatedAt: string | null;
}

export interface DataExportCircle {
  id: string;
  name: string;
  icon: string | null;
  role: string;
  joinedAt: string | null;
  createdAt: string | null;
}

export interface DataExportPlace {
  id: string;
  circleId: string;
  name: string;
  lat: number;
  lng: number;
  radiusMeters: number;
  createdBy: string | null;
  createdAt: string | null;
  assignedToAll: boolean;
  assignedMemberIds: string[];
}

export interface DataExportEmergencyContact {
  id: string;
  name: string;
  phone: string;
  relationship: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface DataExportNotificationPreferences {
  placeAlerts: boolean;
  lowBatteryAlerts: boolean;
  quietHoursEnabled: boolean;
  quietStart: string | null;
  quietEnd: string | null;
  timezone: string | null;
  updatedAt: string | null;
}

export interface DataExportDevice {
  id: string;
  deviceName: string;
  platform: string;
  osVersion: string | null;
  appVersion: string | null;
  lastActiveAt: string | null;
  revokedAt: string | null;
  createdAt: string | null;
}

export interface DataExportLiveLocation {
  lat: number;
  lng: number;
  batteryLevel: number | null;
  isCharging: boolean;
  accuracyMeters: number | null;
  speedMps: number | null;
  recordedAt: string | null;
  updatedAt: string | null;
}

export interface DataExportHistoryPoint {
  lat: number;
  lng: number;
  batteryLevel: number | null;
  recordedAt: string;
}

export interface AccountDataExport {
  exportedAt: string;
  retentionDays: number;
  profile: DataExportProfile;
  circles: DataExportCircle[];
  places: DataExportPlace[];
  emergencyContacts: DataExportEmergencyContact[];
  notificationPreferences: DataExportNotificationPreferences | null;
  devices: DataExportDevice[];
  liveLocation: DataExportLiveLocation | null;
  locationHistory: DataExportHistoryPoint[];
}

export interface DataExportSummary {
  circles: number;
  places: number;
  emergencyContacts: number;
  devices: number;
  historyPoints: number;
  historyFrom: string | null;
  historyTo: string | null;
}

export interface NotificationPreferencesDto {
  userId: string;
  placeAlerts: boolean;
  lowBatteryAlerts: boolean;
  quietHoursEnabled: boolean;
  /** Local time in "HH:MM" format. */
  quietStart: string;
  /** Local time in "HH:MM" format. */
  quietEnd: string;
  timezone: string;
  /** ISO timestamp when the daily SOS alarm mute expires (null when active). */
  sosMutedUntil: string | null;
  /** Local calendar date ("YYYY-MM-DD") when today's single pause was used. */
  sosMuteDay: string | null;
  updatedAt: string;
}

export interface UpdateNotificationPreferencesInput {
  placeAlerts: boolean;
  lowBatteryAlerts: boolean;
  quietHoursEnabled: boolean;
  quietStart: string;
  quietEnd: string;
}

export interface UserDeviceDto {
  id: string;
  userId: string;
  deviceKey: string;
  deviceName: string;
  platform: "android" | "ios" | "web" | "unknown";
  osVersion: string | null;
  appVersion: string | null;
  lastActiveAt: string;
  revokedAt: string | null;
  createdAt: string;
  isCurrent: boolean;
}
