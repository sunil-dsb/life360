import { useCallback, useEffect, useRef, useState } from "react";
import * as Location from "expo-location";

import {
  getCachedGeocode,
  geocodeKey,
  setCachedGeocode,
} from "@/lib/db";

/**
 * Reverse-geocodes a coordinate to a short address, cached in SQLite for 7 days.
 * Only the selected member is geocoded, so this stays cheap.
 */
export function useReverseGeocode(lat: number | null, lng: number | null) {
  const [address, setAddress] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const mountedRef = useRef(true);

  const geocode = useCallback(async () => {
    if (lat == null || lng == null) {
      setAddress(null);
      return;
    }
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      setAddress(null);
      return;
    }

    const key = geocodeKey(lat, lng);
    let cached: string | null = null;
    try {
      cached = await getCachedGeocode(key);
    } catch {
      cached = null;
    }
    if (cached) {
      if (mountedRef.current) setAddress(cached);
      return;
    }

    // The platform geocoder requires foreground location permission. Skip it
    // quietly when the user has not granted access instead of logging a failure.
    try {
      const permission = await Location.getForegroundPermissionsAsync();
      if (permission.status !== "granted") {
        if (mountedRef.current) setAddress(null);
        return;
      }
    } catch {
      if (mountedRef.current) setAddress(null);
      return;
    }

    setLoading(true);
    try {
      const results = await Location.reverseGeocodeAsync({
        latitude: lat,
        longitude: lng,
      });
      const first = results?.[0];
      if (!first) {
        if (mountedRef.current) setAddress(null);
        return;
      }

      const parts = [first.street, first.city, first.district, first.region].filter(Boolean);
      const formatted = parts.length > 0 ? parts.join(", ") : first.country || null;
      if (formatted) {
        await setCachedGeocode(key, formatted).catch(() => undefined);
        if (mountedRef.current) setAddress(formatted);
      } else {
        if (mountedRef.current) setAddress(null);
      }
    } catch (e) {
      console.warn("Reverse geocode failed:", e instanceof Error ? e.message : e);
      if (mountedRef.current) setAddress(null);
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [lat, lng]);

  useEffect(() => {
    mountedRef.current = true;
    // Defer so setState isn't invoked synchronously inside the effect body.
    const timer = setTimeout(() => {
      void geocode();
    }, 0);
    return () => {
      mountedRef.current = false;
      clearTimeout(timer);
    };
  }, [geocode]);

  return { address, loading };
}
