import { useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { StyleSheet, Text, View, TouchableOpacity } from "react-native";
import { StatusBar } from "expo-status-bar";
import { Map, Camera, Marker, GeoJSONSource, Layer } from "@maplibre/maplibre-react-native";

import { APP_CONFIG } from "@/lib/config";
import { ErrorNotice } from "@/shared/components/ErrorNotice";
import { getDeviceHistory } from "../services/locations";

export default function MemberHistoryScreen() {
  const { deviceId } = useLocalSearchParams();
  const [history, setHistory] = useState<Array<{ lat: number; lng: number; recordedAt: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      if (!deviceId) {
        if (!cancelled) setLoading(false);
        return;
      }
      try {
        const result = await getDeviceHistory(deviceId as string, 24);
        if (!cancelled) setHistory(Array.isArray(result) ? result : []);
      } catch (e) {
        const err = e instanceof Error ? e : new Error(String(e));
        console.error("Failed to load history:", err.message);
        if (!cancelled) {
          setError(err);
          setHistory([]);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [deviceId, reloadKey]);

  if (loading) {
    return (
      <View style={styles.container}>
        <StatusBar style="dark" />
        <Text>Loading history...</Text>
      </View>
    );
  }

  if (error) {
    return (
      <View style={styles.container}>
        <StatusBar style="dark" />
        <ErrorNotice
          title="Couldn't load history"
          message={error.message}
          onRetry={() => setReloadKey((k) => k + 1)}
        />
      </View>
    );
  }

  if (history.length === 0) {
    return (
      <View style={styles.container}>
        <StatusBar style="dark" />
        <View style={styles.emptyCard}>
          <Text style={styles.emptyTitle}>No movement history</Text>
          <Text style={styles.emptyText}>
            No location points recorded in the last 24 hours.
          </Text>
        </View>
      </View>
    );
  }

  const last = history[history.length - 1];
  const first = history[0];

  // Default center on the last known point (longitude, latitude)
  const center: [number, number] = [last.lng, last.lat];

  const polylineCoords = history.map((p) => [p.lng, p.lat]);

  return (
    <View style={styles.container}>
      <StatusBar style="dark" />
      <View style={styles.header}>
        <Text style={styles.title}>Movement History (24h)</Text>
        <TouchableOpacity style={styles.closeButton} onPress={() => {}}>
          <Text style={styles.closeText}>Close</Text>
        </TouchableOpacity>
      </View>
      <Map style={styles.map} mapStyle={APP_CONFIG.mapStyleUrl} logo={false} attribution>
        <Camera initialViewState={{ center, zoom: 14 }} />
        <GeoJSONSource
          id="history"
          data={{
            type: "Feature",
            properties: {},
            geometry: { type: "LineString", coordinates: polylineCoords },
          }}
        >
          <Layer
            type="line"
            id="history-line"
            source="history"
            paint={{ "line-color": "#007AFF", "line-width": 4 }}
          />
        </GeoJSONSource>
        <Marker id="start" lngLat={[first.lng, first.lat]} anchor="bottom">
          <View style={styles.pinStart}>
            <Text style={styles.pinText}>Start</Text>
          </View>
        </Marker>
        <Marker id="last" lngLat={[last.lng, last.lat]} anchor="bottom">
          <View style={styles.pinLast}>
            <Text style={styles.pinText}>Last</Text>
          </View>
        </Marker>
      </Map>
      <Text style={styles.count}>
        {history.length} points in last 24 hours
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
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
    ...StyleSheet.absoluteFill,
    marginTop: 56,
  },
  emptyCard: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 32,
    backgroundColor: "#fff",
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: "600",
    color: "#333",
    marginBottom: 8,
    textAlign: "center",
  },
  emptyText: {
    fontSize: 14,
    color: "#666",
    textAlign: "center",
    lineHeight: 20,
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
  pinStart: {
    backgroundColor: "#4caf50",
  },
  pinLast: {
    backgroundColor: "#f44336",
  },
  count: {
    position: "absolute",
    bottom: 16,
    left: 16,
    backgroundColor: "rgba(255, 255, 255, 0.9)",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 6,
    fontSize: 14,
    color: "#333",
  },
});
