export interface Place {
  id: string;
  circleId: string;
  name: string;
  lat: number;
  lng: number;
  radiusMeters: number;
  createdAt: string;
}

export interface CreatePlaceInput {
  circleId: string;
  name: string;
  lat: number;
  lng: number;
  radiusMeters?: number;
}
