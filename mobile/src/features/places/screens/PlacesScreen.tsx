import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { StyleSheet, Text, View, TextInput, TouchableOpacity, FlatList } from "react-native";
import { StatusBar } from "expo-status-bar";
import { Map, Camera, Marker } from "@maplibre/maplibre-react-native";

import { APP_CONFIG } from "@/lib/config";
import { createPlace, deletePlace } from "../services/places";
import { useLocationStore } from "@/features/locations/store/locationStore";
import { getCircleId, getDeviceId } from "@/lib/db";

export default function PlacesScreen() {
  const router = useRouter();
  const [places, setPlaces] = useState<Array<{ id: string; name: string; lat: number; lng: number; radiusMeters: number }>>([]);
  const [placeName, setPlaceName] = useState("");
  const [circleId, setCircleId] = useState<string | null>(null);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
          const res = await fetch(
            `${APP_CONFIG.apiBase}/api/circles/${savedCircleId}`
          );
          const circle = await res.json();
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
          console.error("Failed to load circle places:", e);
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
        setPlaces([...places, result]);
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
      <StatusBar style="auto" />
      <View style={styles.header}>
        <Text style={styles.title}>Places</Text>
        <TouchableOpacity style={styles.closeButton} onPress={() => router.back()}>
          <Text style={styles.closeText}>Close</Text>
        </TouchableOpacity>
      </View>

      <Map style={styles.map} mapStyle={APP_CONFIG.mapStyleUrl} logo={false} attribution>
        <Camera initialViewState={{ center: defaultCenter, zoom: 14 }} />
        {memberMarkers}
      </Map>

      <View style={styles.form}>
        <TextInput
          style={styles.input}
          placeholder="Place name (e.g., Home)"
          value={placeName}
          onChangeText={setPlaceName}
          autoCapitalize="words"
        />
        <TouchableOpacity style={styles.saveButton} onPress={handleSavePlace} disabled={!circleId}>
          <Text style={styles.saveText}>Save Place</Text>
        </TouchableOpacity>
      </View>

      <Text style={styles.listTitle}>Saved Places</Text>
      <FlatList
        data={places}
        keyExtractor={(item) => item.id}
        renderItem={({ item }: { item: { id: string; name: string; lat: number; lng: number; radiusMeters: number } }) => (
          <View style={styles.placeRow}>
            <View>
              <Text style={styles.placeName}>{item.name}</Text>
              <Text style={styles.placeRadius}>{item.radiusMeters}m radius</Text>
            </View>
            <TouchableOpacity
              style={styles.deleteButton}
              onPress={() => handleDeletePlace(item.id)}
            >
              <Text style={styles.deleteText}>Delete</Text>
            </TouchableOpacity>
          </View>
        )}
      />

      {loading && <Text style={styles.loading}>Saving...</Text>}
      {error && <Text style={styles.error}>{error}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    padding: 16,
    backgroundColor: "rgba(255, 255, 255, 0.95)",
  },
  title: {
    fontSize: 18,
    fontWeight: "600",
    color: "#333",
  },
  closeButton: {
    padding: 8,
  },
  closeText: {
    fontSize: 14,
    color: "#007AFF",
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
    backgroundColor: "#666",
    paddingHorizontal: 5,
    paddingVertical: 3,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#fff",
  },
  form: {
    padding: 16,
    flexDirection: "row",
    gap: 8,
  },
  input: {
    flex: 1,
    height: 50,
    borderColor: "#ddd",
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    fontSize: 16,
  },
  saveButton: {
    backgroundColor: "#007AFF",
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderRadius: 8,
  },
  saveText: {
    color: "#fff",
    fontWeight: "600",
  },
  listTitle: {
    paddingHorizontal: 16,
    fontSize: 16,
    fontWeight: "600",
    color: "#333",
    marginTop: 8,
  },
  placeRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    padding: 12,
    borderBottomWidth: 1,
    borderBottomColor: "#eee",
  },
  placeName: {
    fontSize: 16,
    fontWeight: "500",
    color: "#333",
  },
  placeRadius: {
    fontSize: 14,
    color: "#666",
  },
  deleteButton: {
    padding: 8,
  },
  deleteText: {
    fontSize: 14,
    color: "#ff3b30",
  },
  loading: {
    padding: 16,
    color: "#666",
    fontSize: 14,
  },
  error: {
    padding: 16,
    color: "#dc2626",
    fontSize: 14,
    textAlign: "center",
  },
});
