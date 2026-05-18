export type WatchStatus = "unverified" | "active" | "canceled" | "expired";

export interface WatchRequest {
  email: string;
  addressInput: string;
  normalizedAddress: string;
  latitude: number;
  longitude: number;
  geohash: string;
  radiusMeters: number;
  vehicleNotes: string | null;
  status: WatchStatus;
  emailVerifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
  expiresAt: string | null;
}
