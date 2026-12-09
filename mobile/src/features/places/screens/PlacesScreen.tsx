import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { StyleSheet, Text, View, FlatList } from "react-native";
import { StatusBar } from "expo-status-bar";
import { Map, Camera, Marker } from "@maplibre/maplibre-react-native";
import Ionicons from "@expo/vector-icons/Ionicons";

import { APP_CONFIG } from "@/lib/config";
import { createPlace, deletePlace } from "../services/places";
import { getCircle } from "@/shared/services/api";
import { ErrorNotice } from "@/shared/components/ErrorNotice";
import { useLocationStore } from "@/features/locations/store/locationStore";
import { getCircleId, getDeviceId } from "@/lib/db";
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

export default function PlacesScreen() {
  const router = useRouter();
  const [places, setPlaces] = useState<Array<{ id: string; name: string; lat: number; lng: number; radiusMeters: number }>>([]);
  const [placeName, setPlaceName] = useState("");
  const [circleId, setCircleId] = useState<string | null>(null);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<Error | null>(null);

  const { members } = useLocationStore();

  const membersArray = Object.values(members).filter(Boolean);

  const memberMarkers = membersArray.map((member: any) => (
    <Marker
      key={member.deviceId}
      id={member.deviceId}
      lngLat={[member.lng, member.lat]}
      anchor="bottom"
    >
      <View style={styles.pin}>
        <Text style={styles.pinText}>
          {(member.displayName ?? member.deviceId ?? "?").charAt(0).toUpperCase()}
        </Text>
      </View>
    </Marker>
  ));

  // Default center (longitude, latitude) — MapLibre expects [lng, lat]
  const defaultCenter: [number, number] = membersArray.length > 0
    ? [membersArray[0].lng, membersArray[0].lat]
    : [77.2090, 28.6139]; // fallback: New Delhi

  useEffect(() => {
    async function loadCircle() {
      const savedCircleId = await getCircleId();
      if (savedCircleId) {
        setCircleId(savedCircleId);
        const savedDeviceId = await getDeviceId();
        if (savedDeviceId) setDeviceId(savedDeviceId);
        try {
          const circle = await getCircle(savedCircleId);
          if (circle && circle.places) {
            setPlaces(
              circle.places.map((p: any) => ({
                id: p.id,
                name: p.name,
                lat: p.lat,
                lng: p.lng,
                radiusMeters: p.radiusMeters,
              }))
            );
          }
        } catch (e) {
          const err = e instanceof Error ? e : new Error(String(e));
          setLoadError(err);
        }
      }
    }
    loadCircle();
  }, []);

  async function handleSavePlace() {
    if (!placeName.trim()) return;
    if (!circleId) return;
    setLoading(true);
    setError(null);

    const lat = 0;
    const lng = 0;

    try {
      const result = await createPlace(circleId, placeName.trim(), lat, lng, 150);
      if (result) {
        setPlaces([
          ...places,
          result as {
            id: string;
            name: string;
            lat: number;
            lng: number;
            radiusMeters: number;
          },
        ]);
        setPlaceName("");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save place.");
    } finally {
      setLoading(false);
    }
  }

  async function handleDeletePlace(placeId: string) {
    setError(null);
    try {
      if (!deviceId) return;
      await deletePlace(placeId, deviceId);
      setPlaces(places.filter((p) => p.id !== placeId));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to delete place.");
    }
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

      <Map style={styles.map} mapStyle={APP_CONFIG.mapStyleUrl} logo={false} attribution>
        <Camera initialViewState={{ center: defaultCenter, zoom: 14 }} />
        {memberMarkers}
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
            helper="Give the place a name so your circle can find it."
          />
          <GlassButton
            variant="primary"
            loading={loading}
            disabled={loading || !placeName.trim() || !circleId}
            onPress={handleSavePlace}
            fullWidth
          >
            {loading ? "Saving…" : "Save Place"}
          </GlassButton>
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
              // Re-run load by toggling a key; simplest is to reload the circle.
              void (async () => {
                const savedCircleId = await getCircleId();
                if (savedCircleId) {
                  setCircleId(savedCircleId);
                  const circle = await getCircle(savedCircleId);
                  if (circle?.places) {
                    setPlaces(
                      circle.places.map((p: any) => ({
                        id: p.id,
                        name: p.name,
                        lat: p.lat,
                        lng: p.lng,
                        radiusMeters: p.radiusMeters,
                      }))
                    );
                  }
                }
              })();
            }}
          />
        </View>
      )}

      <Text style={styles.listTitle}>Saved Places</Text>
      <FlatList
        data={places}
        keyExtractor={(item) => item.id}
        renderItem={({ item }: { item: { id: string; name: string; lat: number; lng: number; radiusMeters: number } }) => (
          <SolidSurface style={styles.placeRow} washColor="#FFFFFF">
            <View style={styles.placeRowInner}>
              <View>
                <Text style={styles.placeName}>{item.name}</Text>
                <Text style={styles.placeRadius}>{item.radiusMeters}m radius</Text>
              </View>
              <GlassIconButton
                icon="trash-outline"
                size={16}
                tint={GLASS_RED}
                wash="none"
                buttonSize={36}
                accessibilityLabel={`Delete ${item.name}`}
                onPress={() => handleDeletePlace(item.id)}
              />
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
    justifyContent: "space-between",
    alignItems: "center",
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
