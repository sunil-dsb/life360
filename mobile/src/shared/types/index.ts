// Global TypeScript types shared across features

export interface ApiResponse<T> {
  data: T;
  error?: string;
  success: boolean;
}

export interface PaginatedResponse<T> extends ApiResponse<T[]> {
  page: number;
  limit: number;
  total: number;
}

export interface LocationCoordinates {
  latitude: number;
  longitude: number;
}
