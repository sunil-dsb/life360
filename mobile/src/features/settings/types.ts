export interface ProfileDto {
  id: string;
  displayName: string;
  phone: string | null;
  avatarUrl: string | null;
  sharingEnabled: boolean;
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
