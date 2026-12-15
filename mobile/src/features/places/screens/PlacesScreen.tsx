import { useRouter } from "expo-router";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Alert, StyleSheet, Text, TouchableOpacity, View, FlatList } from "react-native";
import { StatusBar } from "expo-status-bar";
import { Map, Camera, Marker } from "@maplibre/maplibre-react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import * as Location from "expo-location";

import { APP_CONFIG } from "@/lib/config";
import { createPlace, deletePlace, updatePlace } from "../services/places";
import { getCircle } from "@/features/circles/services/circles";
import { ErrorNotice } from "@/shared/components/ErrorNotice";
import { useLocationStore } from "@/features/locations/store/locationStore";
import { useAuthStore } from "@/features/auth/store/authStore";
import { getCircleId } from "@/lib/db";
import {
  SolidSurface,
  GlassTextField,
  GlassButton,
  GlassIconButton,
} from "@/shared/components";
import {
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_PURPLE,
  GLASS_RED,
  GLASS_RADIUS_MD,
} from "@/shared/theme/glass";

type PlaceRow = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  radiusMeters: number;
  createdBy?: string | null;
  createdAt?: string;
};

const RADIUS_OPTIONS = [100, 150, 250, 500];
type Coords = { lat: number; lng: number };

export default function PlacesScreen() {
  const router = useRouter();
  const [places, setPlaces] = useState<PlaceRow[]>([]);
  const [placeName, setPlaceName] = useState("");
  const [circleId, setCircleId] = useState<string | null>(null);
  const [selectedCoords, setSelectedCoords] = useState<Coords | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<Error | null>(null);
  const [myRole, setMyRole] = useState<"admin" | "member" | null>(null);
  const [radiusMeters, setRadiusMeters] = useState(150);
  const [editingPlaceId, setEditingPlaceId] = useState<string | null>(null);
  const cameraRef = useRef<React.ComponentRef<typeof Camera>>(null);

  const { members } = useLocationStore();
  const currentUserId = useAuthStore((s) => s.userId);

  const membersArray = Object.values(members).filter(Boolean);

  const placeMarkers = places.map((place) => (
    <Marker
      key={`place-${place.id}`}
      id={`place-${place.id}`}
      lngLat={[place.lng, place.lat]}
      anchor="bottom"
    >
      <View style={styles.pin}>
        <Text style={styles.pinText}>{(place.name ?? "?").charAt(0).toUpperCase()}</Text>
      </View>
    </Marker>
  ));

  const memberMarkers = membersArray.map((member: any) => (
    <Marker
      key={member.userId}
      id={member.userId}
      lngLat={[member.lng, member.lat]}
      anchor="bottom"
    >
      <View style={styles.pin}>
        <Text style={styles.pinText}>
          {(member.displayName ?? member.userId ?? "?").charAt(0).toUpperCase()}
        </Text>
      </View>
    </Marker>
  ));

  const defaultCenter: [number, number] = selectedCoords
    ? [selectedCoords.lng, selectedCoords.lat]
    : membersArray.length > 0
      ? [membersArray[0].lng, membersArray[0].lat]
      : [77.2090, 28.6139]; // fallback: New Delhi

  const loadCircle = useCallback(async () => {
    const savedCircleId = await getCircleId();
    if (!savedCircleId) return;
    setCircleId(savedCircleId);
    try {
      const circle = await getCircle(savedCircleId);
      if (circle?.places) {
        setPlaces(
          circle.places.map((p: any) => ({
            id: p.id,
            name: p.name,
            lat: p.lat,
            lng: p.lng,
            radiusMeters: p.radiusMeters,
            createdBy: p.createdBy ?? null,
            createdAt: p.createdAt,
          }))
        );
        setMyRole((circle.callerRole === "admin" ? "admin" : "member") as "admin" | "member");
      }
      setLoadError(null);
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      setLoadError(err);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => void loadCircle(), 0);
    return () => clearTimeout(t);
  }, [loadCircle]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (selectedCoords) return;
      try {
        const perm = await Location.requestForegroundPermissionsAsync();
        if (perm.status === "granted") {
          const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
          if (!cancelled) {
            setSelectedCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
            return;
          }
        }
      } catch {
        // fall through to member location
      }
      if (cancelled) return;
      const self = currentUserId ? members[currentUserId] : undefined;
      const first = self ?? membersArray[0];
      if (first?.lat && first?.lng) {
        setSelectedCoords({ lat: first.lat, lng: first.lng });
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUserId]);

  function canManagePlace(place: PlaceRow) {
    return place.createdBy != null && place.createdBy === currentUserId
      ? true
      : myRole === "admin";
  }

  function addedLabel(place: PlaceRow) {
    let creator = "Circle member";
    if (place.createdBy && place.createdBy === currentUserId) {
      creator = "You";
    } else if (place.createdBy) {
      creator =
        membersArray.find((m: any) => m.userId === place.createdBy)?.displayName ??
        "Circle member";
    }
    if (!place.createdAt) return `Added by ${creator}`;
    const date = new Date(place.createdAt).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
    return `Added by ${creator} · ${date}`;
  }

  function cancelEdit() {
    setEditingPlaceId(null);
    setPlaceName("");
    setRadiusMeters(150);
  }

  function startEditPlace(place: PlaceRow) {
    setError(null);
    setEditingPlaceId(place.id);
    setPlaceName(place.name);
    setRadiusMeters(place.radiusMeters);
    setSelectedCoords({ lat: place.lat, lng: place.lng });
    cameraRef.current?.flyTo({ center: [place.lng, place.lat], zoom: 15, duration: 600 });
  }

  async function handleSavePlace() {
    if (!placeName.trim() || !circleId) return;
    if (!selectedCoords) {
      setError("Tap the map or wait for your current location, then save the place.");
      return;
    }
    setLoading(true);
    setError(null);

    try {
      if (editingPlaceId) {
        const result = await updatePlace(
          editingPlaceId,
          placeName.trim(),
          selectedCoords.lat,
          selectedCoords.lng,
          radiusMeters
        );
        setPlaces((prev) => prev.map((p) => (p.id === result.id ? (result as PlaceRow) : p)));
        setEditingPlaceId(null);
      } else {
        const result = await createPlace(
          circleId,
          placeName.trim(),
          selectedCoords.lat,
          selectedCoords.lng,
          radiusMeters
        );
        setPlaces((prev) => [...prev, result as PlaceRow]);
      }
      setPlaceName("");
      setRadiusMeters(150);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save place.");
    } finally {
      setLoading(false);
    }
  }

  function handleDeletePlace(place: PlaceRow) {
    Alert.alert(`Delete "${place.name}"?`, "Circle members will no longer get alerts for this place.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          setError(null);
          try {
            await deletePlace(place.id);
            setPlaces((prev) => prev.filter((p) => p.id !== place.id));
            if (editingPlaceId === place.id) cancelEdit();
          } catch (e) {
            setError(e instanceof Error ? e.message : "Failed to delete place.");
          }
        },
      },
    ]);
  }

  return (
    <View style={styles.container}>
      <StatusBar style="dark" />
      <View style={styles.header}>
        <Text style={styles.title}>Places</Text>
        <GlassIconButton
          icon="close-outline"
          size={20}
          tint={GLASS_INK}
          wash="none"
          buttonSize={40}
          accessibilityLabel="Close"
          onPress={() => router.back()}
        />
      </View>

      <Map
        style={styles.map}
        mapStyle={APP_CONFIG.mapStyleUrl}
        logo={false}
        attribution
        onPress={(event: any) => {
          const lngLat = event?.nativeEvent?.lngLat;
          if (Array.isArray(lngLat) && lngLat.length >= 2) {
            setSelectedCoords({ lng: lngLat[0], lat: lngLat[1] });
          }
        }}
      >
        <Camera ref={cameraRef} initialViewState={{ center: defaultCenter, zoom: 14 }} />
        {memberMarkers}
        {placeMarkers}
        {selectedCoords && (
          <Marker id="selected-place" lngLat={[selectedCoords.lng, selectedCoords.lat]} anchor="bottom">
            <View style={styles.pin}>
              <Text style={styles.pinText}>+</Text>
            </View>
          </Marker>
        )}
      </Map>

      <SolidSurface style={styles.card} washColor="#FFFFFF">
        <View style={styles.cardInner}>
          <GlassTextField
            label="Place name"
            icon="location-outline"
            placeholder="Place name (e.g., Home)"
            value={placeName}
            onChangeText={setPlaceName}
            autoCapitalize="words"
            maxLength={50}
            returnKeyType="done"
            onSubmitEditing={handleSavePlace}
            helper={selectedCoords ? "Tap the map to move the pin. This pin will be saved." : "Tap the map to choose this place."}
          />
          {selectedCoords && (
            <Text style={styles.coordsText}>
              {selectedCoords.lat.toFixed(5)}, {selectedCoords.lng.toFixed(5)}
            </Text>
          )}
          <View style={styles.radiusRow}>
            <Text style={styles.radiusLabel}>Radius</Text>
            {RADIUS_OPTIONS.map((option) => (
              <TouchableOpacity
                key={option}
                onPress={() => setRadiusMeters(option)}
                style={[styles.radiusChip, radiusMeters === option && styles.radiusChipSelected]}
                accessibilityLabel={`${option} metres radius`}
              >
                <Text
                  style={[
                    styles.radiusChipText,
                    radiusMeters === option && styles.radiusChipTextSelected,
                  ]}
                >
                  {option}m
                </Text>
              </TouchableOpacity>
            ))}
          </View>
          <GlassButton
            variant="primary"
            loading={loading}
            disabled={loading || !placeName.trim() || !circleId || !selectedCoords}
            onPress={handleSavePlace}
            fullWidth
          >
            {loading ? "Saving…" : editingPlaceId ? "Save Changes" : "Save Place"}
          </GlassButton>
          {editingPlaceId && (
            <GlassButton variant="secondary" onPress={cancelEdit} fullWidth height={44}>
              Cancel editing
            </GlassButton>
          )}
        </View>
      </SolidSurface>

      {error && (
        <View style={styles.errorBanner}>
          <View style={styles.errorBannerIcon}>
            <Ionicons name="alert-circle-outline" size={16} color={GLASS_RED} />
          </View>
          <Text style={styles.errorBannerText}>{error}</Text>
        </View>
      )}
      {loadError && (
        <View style={styles.errorNoticeWrap}>
          <ErrorNotice
            title="Couldn't load places"
            message={loadError.message}
            onRetry={() => {
              setLoadError(null);
              void loadCircle();
            }}
          />
        </View>
      )}

      <Text style={styles.listTitle}>Saved Places</Text>
      <FlatList
        data={places}
        keyExtractor={(item) => item.id}
        renderItem={({ item }: { item: PlaceRow }) => (
          <SolidSurface style={styles.placeRow} washColor="#FFFFFF">
            <View style={styles.placeRowInner}>
              <View style={styles.placeInfo}>
                <Text style={styles.placeName}>{item.name}</Text>
                <Text style={styles.placeRadius}>{item.radiusMeters}m radius</Text>
                <Text style={styles.placeAdded}>{addedLabel(item)}</Text>
              </View>
              {canManagePlace(item) && (
                <View style={styles.placeActions}>
                  <GlassIconButton
                    icon="pencil-outline"
                    size={16}
                    tint={GLASS_PURPLE}
                    wash="none"
                    buttonSize={36}
                    accessibilityLabel={`Edit ${item.name}`}
                    onPress={() => startEditPlace(item)}
                  />
                  <GlassIconButton
                    icon="trash-outline"
                    size={16}
                    tint={GLASS_RED}
                    wash="none"
                    buttonSize={36}
                    accessibilityLabel={`Delete ${item.name}`}
                    onPress={() => handleDeletePlace(item)}
                  />
                </View>
              )}
            </View>
          </SolidSurface>
        )}
        ItemSeparatorComponent={() => <View style={styles.separator} />}
      />

      {loading && <Text style={styles.loading}>Saving...</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#fff",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 8,
    backgroundColor: "#fff",
  },
  title: {
    fontSize: 18,
    fontWeight: "600",
    color: "#111",
    textAlign: "center",
  },
  map: {
    height: 200,
    marginBottom: 16,
  },
  pin: {
    alignItems: "center",
    justifyContent: "center",
  },
  pinText: {
    fontSize: 11,
    fontWeight: "bold",
    color: "#fff",
    backgroundColor: GLASS_PURPLE,
    paddingHorizontal: 5,
    paddingVertical: 3,
    borderRadius: 10,
  },
  card: {
    marginHorizontal: 16,
    marginBottom: 12,
    overflow: "hidden",
  },
  cardInner: {
    padding: 16,
  },
  coordsText: {
    fontSize: 12,
    color: GLASS_INK_MUTED,
    marginBottom: 8,
  },
  errorBanner: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(239, 68, 68, 0.08)",
    borderRadius: GLASS_RADIUS_MD,
    padding: 12,
    marginHorizontal: 16,
    marginBottom: 12,
    width: "100%",
  },
  errorBannerIcon: {
    marginRight: 8,
  },
  errorBannerText: {
    fontSize: 13,
    color: GLASS_RED,
    fontWeight: "600",
    flex: 1,
    lineHeight: 18,
  },
  errorNoticeWrap: {
    marginHorizontal: 16,
    marginVertical: 12,
    height: 220,
  },
  listTitle: {
    paddingHorizontal: 16,
    fontSize: 16,
    fontWeight: "600",
    color: GLASS_INK,
    marginTop: 8,
  },
  placeRow: {
    marginHorizontal: 16,
    marginBottom: 8,
    overflow: "hidden",
  },
  placeRowInner: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    padding: 12,
  },
  placeName: {
    fontSize: 16,
    fontWeight: "500",
    color: GLASS_INK,
  },
  placeRadius: {
    fontSize: 14,
    color: GLASS_INK_MUTED,
  },
  radiusRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  radiusLabel: {
    fontSize: 13,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
    marginRight: 2,
  },
  radiusChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "rgba(26, 26, 30, 0.18)",
    backgroundColor: "#FFFFFF",
  },
  radiusChipSelected: {
    backgroundColor: GLASS_PURPLE,
    borderColor: GLASS_PURPLE,
  },
  radiusChipText: {
    fontSize: 13,
    fontWeight: "600",
    color: GLASS_INK,
  },
  radiusChipTextSelected: {
    color: "#FFFFFF",
  },
  placeInfo: {
    flex: 1,
  },
  placeAdded: {
    fontSize: 12,
    color: GLASS_INK_MUTED,
    marginTop: 2,
  },
  placeActions: {
    flexDirection: "row",
    alignItems: "center",
  },
  separator: {
    height: 1,
    backgroundColor: "#f2f2f2",
    marginHorizontal: 16,
  },
  loading: {
    padding: 16,
    color: GLASS_INK_MUTED,
    fontSize: 14,
    textAlign: "center",
  },
});
