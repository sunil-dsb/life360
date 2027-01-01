import { Linking } from "react-native";

/**
 * Coordinates are usable when both values are finite and not the (0, 0)
 * placeholder stored for members whose location is not known yet.
 */
export function hasValidCoordinates(
  lat: number | null | undefined,
  lng: number | null | undefined
): lat is number {
  if (lat == null || lng == null) return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  return !(lat === 0 && lng === 0);
}

/**
 * Official Google Maps directions URL. `origin` is intentionally omitted so
 * Google Maps starts the route from the user's live location, and the HTTPS
 * link opens the Google Maps app on Android/iOS with a browser fallback.
 */
export function buildGoogleMapsDirectionsUrl(lat: number, lng: number): string {
  const destination = encodeURIComponent(`${lat},${lng}`);
  return `https://www.google.com/maps/dir/?api=1&destination=${destination}&travelmode=driving`;
}

export async function openGoogleMapsDirections(
  lat: number,
  lng: number
): Promise<void> {
  if (!hasValidCoordinates(lat, lng)) {
    throw new Error("Invalid destination coordinates");
  }
  await Linking.openURL(buildGoogleMapsDirectionsUrl(lat, lng));
}
