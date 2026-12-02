export interface Circle {
  id: string;
  name: string;
  inviteCode: string;
  createdBy: string;
  createdAt: string;
  members?: { deviceId: string }[];
}

export interface CreateCircleInput {
  name: string;
  createdBy: string;
}

export interface JoinCircleInput {
  deviceId: string;
  inviteCode: string;
}

export interface Place {
  id: string;
  circleId: string;
  name: string;
  lat: number;
  lng: number;
  radiusMeters: number;
  createdAt: string;
}

export interface PlaceState {
  deviceId: string;
  placeId: string;
  isInside: boolean;
  lastTransitionAt: string;
}
