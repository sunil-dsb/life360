export interface Place {
  id: string;
  circleId: string;
  name: string;
  lat: number;
  lng: number;
  radiusMeters: number;
  createdAt: string;
  assignedToAll: boolean;
  assignedMemberIds: string[];
}

export interface CreatePlaceInput {
  circleId: string;
  name: string;
  lat: number;
  lng: number;
  radiusMeters?: number;
  assignedToAll?: boolean;
  assignedMemberIds?: string[];
}
