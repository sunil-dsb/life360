import type { CircleIcon } from "./constants/circleIcons";

export interface Circle {
  id: string;
  name: string;
  inviteCode: string;
  icon?: CircleIcon;
  createdBy: string;
  createdAt: string;
  members?: { userId: string }[];
}

export interface CreateCircleInput {
  name: string;
}

export interface JoinCircleInput {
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
  userId: string;
  placeId: string;
  isInside: boolean;
  lastTransitionAt: string;
}
