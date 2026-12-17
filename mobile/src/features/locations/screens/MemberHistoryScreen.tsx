import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { StatusBar } from "expo-status-bar";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import {
  Map,
  Camera,
  Marker,
  GeoJSONSource,
  Layer,
  type CameraRef,
} from "@maplibre/maplibre-react-native";

import { MAP_STYLE_STREETS } from "@/lib/mapStyles";
import { ErrorNotice } from "@/shared/components/ErrorNotice";
import {
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_PURPLE,
} from "@/shared/theme/glass";
import { getUserDayHistory } from "../services/locations";
import { HistoryPinsLayer } from "../components/HistoryPinsLayer";
import type { HistoryPoint } from "../types";
import { buildHistoryPins, type HistoryPinProps } from "../utils/historyPins";
import {
  TIME_OF_DAY,
  TIME_OF_DAY_ORDER,
  dayOffsetDateLabel,
  dayOffsetLabel,
  getLocalDayRange,
} from "../utils/timeOfDay";

// location_history is retained for 30 days (supabase/migrations/0002).
const MAX_DAY_OFFSET = 29;

type HistoryMode = "pins" | "route";

function formatClock(iso: string): string {
  return new Date(iso).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });
}

function formatTimeSpan(firstAt: string, lastAt: string): string {
  const first = formatClock(firstAt);
  const last = formatClock(lastAt);
  return first === last ? first : `${first} – ${last}`;
}

export default function MemberHistoryScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ userId?: string | string[] }>();
  const userId = Array.isArray(params.userId) ? params.userId[0] : params.userId;

  const cameraRef = useRef<CameraRef | null>(null);
  const lastFitKey = useRef<string | null>(null);
  const [mapReady, setMapReady] = useState(false);

  const [dayOffset, setDayOffset] = useState(0);
  const [mode, setMode] = useState<HistoryMode>("pins");
  const [history, setHistory] = useState<HistoryPoint[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [selectedPin, setSelectedPin] = useState<HistoryPinProps | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      if (!userId) {
        if (!cancelled) {
          setHistory([]);
          setLoading(false);
        }
        return;
      }
      try {
        const { start, end } = getLocalDayRange(dayOffset);
        const result = await getUserDayHistory(userId, start, end);
        if (!cancelled) setHistory(result);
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
  }, [userId, dayOffset, reloadKey]);

  const pinData = useMemo(() => buildHistoryPins(history), [history]);

  const routeFeature = useMemo<GeoJSON.Feature<GeoJSON.LineString>>(
    () => ({
      type: "Feature",
      properties: {},
      geometry: {
        type: "LineString",
        coordinates: history.map((p) => [p.lng, p.lat]),
      },
    }),
    [history],
  );

  // Fit the camera to the day's pins whenever the day's data changes.
  useEffect(() => {
    if (!mapReady || loading || error) return;
    const key = `${dayOffset}:${pinData.fitKey}`;
    if (lastFitKey.current === key) return;
    lastFitKey.current = key;
    if (!pinData.bounds || !pinData.center) return;

    const [west, south, east, north] = pinData.bounds;
    if (west === east || south === north) {
      cameraRef.current?.jumpTo({ center: pinData.center, zoom: 16 });
      return;
    }
    cameraRef.current?.fitBounds(pinData.bounds, {
      padding: {
        top: insets.top + 140,
        bottom: insets.bottom + 200,
        left: 48,
        right: 48,
      },
      duration: 500,
    });
  }, [mapReady, loading, error, dayOffset, pinData, insets.top, insets.bottom]);

  const changeDay = (next: number) => {
    const clamped = Math.max(0, Math.min(MAX_DAY_OFFSET, next));
    if (clamped === dayOffset) return;
    setHistory([]);
    setSelectedPin(null);
    setDayOffset(clamped);
  };

  const primaryDayLabel =
    dayOffset <= 1 ? dayOffsetLabel(dayOffset) : dayOffsetDateLabel(dayOffset);
  const secondaryDayLabel =
    dayOffset <= 1 ? dayOffsetDateLabel(dayOffset) : null;

  const hasPoints = history.length > 0;
  const firstPoint = history[0];
  const lastPoint = history[history.length - 1];
  const selectedDef = selectedPin ? TIME_OF_DAY[selectedPin.bucket] : null;

  return (
    <View style={styles.container}>
      <StatusBar style="dark" />

      <Map
        style={StyleSheet.absoluteFill}
        mapStyle={MAP_STYLE_STREETS}
        logo={false}
        attribution
        androidView="texture"
        onDidFinishLoadingMap={() => setMapReady(true)}
        onPress={() => setSelectedPin(null)}
      >
        <Camera
          ref={cameraRef}
          initialViewState={{ center: [0, 0], zoom: 1 }}
          maxZoom={18}
        />

        {mode === "pins" && hasPoints && (
          <HistoryPinsLayer
            id="member-history-pins"
            data={pinData.collection}
            onPinPress={(pin) => setSelectedPin(pin)}
          />
        )}

        {mode === "route" && hasPoints && (
          <>
            {history.length >= 2 && (
              <GeoJSONSource id="member-history-route" data={routeFeature}>
                <Layer
                  type="line"
                  id="member-history-route-line"
                  source="member-history-route"
                  paint={{ "line-color": "#007AFF", "line-width": 4 }}
                />
              </GeoJSONSource>
            )}
            {firstPoint && (
              <Marker
                id="member-history-start"
                lngLat={[firstPoint.lng, firstPoint.lat]}
                anchor="bottom"
              >
                <View style={[styles.pinBadge, styles.pinStart]}>
                  <Text style={styles.pinText}>Start</Text>
                </View>
              </Marker>
            )}
            {lastPoint && (
              <Marker
                id="member-history-last"
                lngLat={[lastPoint.lng, lastPoint.lat]}
                anchor="bottom"
              >
                <View style={[styles.pinBadge, styles.pinLast]}>
                  <Text style={styles.pinText}>Last</Text>
                </View>
              </Marker>
            )}
          </>
        )}
      </Map>

      {/* Header: back + title + Pins/Route toggle, then day navigator */}
      <View
        style={[styles.headerWrap, { paddingTop: insets.top + 6 }]}
        pointerEvents="box-none"
      >
        <View style={styles.headerCard}>
          <View style={styles.topRow}>
            <TouchableOpacity
              style={styles.iconButton}
              onPress={() => router.back()}
              accessibilityRole="button"
              accessibilityLabel="Go back"
            >
              <Ionicons name="chevron-back" size={22} color={GLASS_INK} />
            </TouchableOpacity>
            <Text style={styles.title} numberOfLines={1}>
              Location history
            </Text>
            <View style={styles.modeToggle}>
              {(["pins", "route"] as const).map((m) => {
                const active = mode === m;
                return (
                  <TouchableOpacity
                    key={m}
                    style={[styles.modeButton, active && styles.modeButtonActive]}
                    onPress={() => {
                      setMode(m);
                      setSelectedPin(null);
                    }}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                  >
                    <Text style={[styles.modeText, active && styles.modeTextActive]}>
                      {m === "pins" ? "Pins" : "Route"}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>

          <View style={styles.dayRow}>
            <TouchableOpacity
              style={styles.dayButton}
              onPress={() => changeDay(dayOffset + 1)}
              disabled={dayOffset >= MAX_DAY_OFFSET}
              accessibilityRole="button"
              accessibilityLabel="Previous day"
            >
              <Ionicons
                name="chevron-back"
                size={20}
                color={dayOffset >= MAX_DAY_OFFSET ? "#C4C4CC" : GLASS_INK}
              />
            </TouchableOpacity>
            <View style={styles.dayCenter}>
              <Text style={styles.dayLabel}>{primaryDayLabel}</Text>
              {secondaryDayLabel ? (
                <Text style={styles.dayDate}>{secondaryDayLabel}</Text>
              ) : null}
            </View>
            <TouchableOpacity
              style={styles.dayButton}
              onPress={() => changeDay(dayOffset - 1)}
              disabled={dayOffset === 0}
              accessibilityRole="button"
              accessibilityLabel="Next day"
            >
              <Ionicons
                name="chevron-forward"
                size={20}
                color={dayOffset === 0 ? "#C4C4CC" : GLASS_INK}
              />
            </TouchableOpacity>
          </View>
        </View>
      </View>

      {loading && !hasPoints && (
        <View style={styles.centerNotice} pointerEvents="none">
          <View style={styles.loadingPill}>
            <ActivityIndicator size="small" color={GLASS_PURPLE} />
            <Text style={styles.loadingText}>Loading locations…</Text>
          </View>
        </View>
      )}

      {!loading && !error && !hasPoints && (
        <View style={styles.centerNotice} pointerEvents="box-none">
          <View style={styles.emptyCard}>
            <Ionicons name="location-outline" size={26} color={GLASS_INK_MUTED} />
            <Text style={styles.emptyTitle}>No locations recorded</Text>
            <Text style={styles.emptyText}>
              No points were collected on this day.
            </Text>
          </View>
        </View>
      )}

      {error && (
        <View style={styles.errorWrap} pointerEvents="box-none">
          <View style={styles.errorCard}>
            <ErrorNotice
              title="Couldn't load history"
              message={error.message}
              onRetry={() => setReloadKey((k) => k + 1)}
            />
          </View>
        </View>
      )}

      {/* Bottom: selected-pin details + legend / summary */}
      <View
        style={[styles.bottomWrap, { paddingBottom: insets.bottom + 10 }]}
        pointerEvents="box-none"
      >
        {mode === "pins" && selectedPin && selectedDef && (
          <View style={styles.pinCard}>
            <View
              style={[styles.legendDot, { backgroundColor: selectedDef.color }]}
            />
            <View style={styles.pinCardBody}>
              <Text style={styles.pinCardTitle}>
                {selectedDef.label} · {selectedPin.count}{" "}
                {selectedPin.count === 1 ? "point" : "points"}
              </Text>
              <Text style={styles.pinCardSub}>
                {formatTimeSpan(selectedPin.firstAt, selectedPin.lastAt)}
              </Text>
            </View>
            <TouchableOpacity
              style={styles.pinClose}
              onPress={() => setSelectedPin(null)}
              accessibilityRole="button"
              accessibilityLabel="Dismiss pin details"
            >
              <Ionicons name="close" size={16} color={GLASS_INK_MUTED} />
            </TouchableOpacity>
          </View>
        )}

        {!error && (loading || hasPoints) && (
          <View style={styles.legendCard}>
            {mode === "pins" ? (
              <>
                <View style={styles.legendHeader}>
                  <Text style={styles.legendTitle}>
                    {loading
                      ? "Loading…"
                      : `${pinData.totalPoints} ${
                          pinData.totalPoints === 1 ? "point" : "points"
                        } · ${pinData.pinCount} ${
                          pinData.pinCount === 1 ? "pin" : "pins"
                        }`}
                  </Text>
                  <Text style={styles.legendHint}>Pin color = time of day</Text>
                </View>
                <View style={styles.legendGrid}>
                  {TIME_OF_DAY_ORDER.map((key) => {
                    const def = TIME_OF_DAY[key];
                    return (
                      <View key={key} style={styles.legendItem}>
                        <View
                          style={[styles.legendDot, { backgroundColor: def.color }]}
                        />
                        <View style={styles.legendItemText}>
                          <Text style={styles.legendLabel}>{def.label}</Text>
                          <Text style={styles.legendRange}>{def.rangeLabel}</Text>
                        </View>
                      </View>
                    );
                  })}
                </View>
              </>
            ) : (
              <View style={styles.legendHeader}>
                <Text style={styles.legendTitle}>
                  {loading
                    ? "Loading…"
                    : `${history.length} ${
                        history.length === 1 ? "point" : "points"
                      } in route`}
                </Text>
                <Text style={styles.legendHint}>Start → Last</Text>
              </View>
            )}
          </View>
        )}
      </View>
    </View>
  );
}

const cardShadow = {
  shadowColor: "#000000",
  shadowOffset: { width: 0, height: 4 },
  shadowOpacity: 0.14,
  shadowRadius: 12,
  elevation: 6,
} as const;

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#EFEEF4",
  },
  headerWrap: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 12,
  },
  headerCard: {
    backgroundColor: "rgba(255, 255, 255, 0.94)",
    borderRadius: 20,
    paddingHorizontal: 10,
    paddingTop: 8,
    paddingBottom: 8,
    gap: 6,
    ...cardShadow,
  },
  topRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  iconButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  title: {
    flex: 1,
    fontSize: 17,
    fontWeight: "800",
    color: GLASS_INK,
    letterSpacing: -0.2,
  },
  modeToggle: {
    flexDirection: "row",
    padding: 3,
    borderRadius: 12,
    backgroundColor: "rgba(0, 0, 0, 0.05)",
  },
  modeButton: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 9,
  },
  modeButtonActive: {
    backgroundColor: GLASS_PURPLE,
  },
  modeText: {
    fontSize: 12,
    fontWeight: "700",
    color: GLASS_INK_MUTED,
  },
  modeTextActive: {
    color: "#FFFFFF",
  },
  dayRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 2,
  },
  dayButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0, 0, 0, 0.04)",
  },
  dayCenter: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  dayLabel: {
    fontSize: 15,
    fontWeight: "700",
    color: GLASS_INK,
  },
  dayDate: {
    fontSize: 12,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
    marginTop: 1,
  },
  centerNotice: {
    position: "absolute",
    top: "42%",
    left: 0,
    right: 0,
    alignItems: "center",
    paddingHorizontal: 24,
  },
  loadingPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: "rgba(255, 255, 255, 0.94)",
    ...cardShadow,
  },
  loadingText: {
    fontSize: 13,
    fontWeight: "600",
    color: GLASS_INK,
  },
  emptyCard: {
    alignItems: "center",
    paddingHorizontal: 24,
    paddingVertical: 22,
    borderRadius: 20,
    backgroundColor: "rgba(255, 255, 255, 0.94)",
    ...cardShadow,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: GLASS_INK,
    marginTop: 8,
    marginBottom: 4,
    textAlign: "center",
  },
  emptyText: {
    fontSize: 13,
    color: GLASS_INK_MUTED,
    textAlign: "center",
    lineHeight: 18,
  },
  errorWrap: {
    position: "absolute",
    top: "28%",
    left: 0,
    right: 0,
    alignItems: "center",
    paddingHorizontal: 20,
  },
  errorCard: {
    width: "100%",
    maxWidth: 340,
    height: 240,
    borderRadius: 20,
    backgroundColor: "rgba(255, 255, 255, 0.96)",
    overflow: "hidden",
    ...cardShadow,
  },
  bottomWrap: {
    position: "absolute",
    left: 12,
    right: 12,
    bottom: 0,
    gap: 8,
  },
  pinCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 16,
    backgroundColor: "rgba(255, 255, 255, 0.96)",
    ...cardShadow,
  },
  pinCardBody: {
    flex: 1,
  },
  pinCardTitle: {
    fontSize: 14,
    fontWeight: "700",
    color: GLASS_INK,
  },
  pinCardSub: {
    fontSize: 12,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
    marginTop: 2,
    fontVariant: ["tabular-nums"],
  },
  pinClose: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0, 0, 0, 0.05)",
  },
  legendCard: {
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 20,
    backgroundColor: "rgba(255, 255, 255, 0.94)",
    ...cardShadow,
  },
  legendHeader: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: 10,
  },
  legendTitle: {
    fontSize: 13,
    fontWeight: "800",
    color: GLASS_INK,
    fontVariant: ["tabular-nums"],
  },
  legendHint: {
    fontSize: 11,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
  },
  legendGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    marginTop: 10,
    rowGap: 10,
  },
  legendItem: {
    width: "50%",
    flexDirection: "row",
    alignItems: "center",
    paddingRight: 8,
  },
  legendItemText: {
    flex: 1,
  },
  legendDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    marginRight: 8,
  },
  legendLabel: {
    fontSize: 13,
    fontWeight: "700",
    color: GLASS_INK,
    lineHeight: 16,
  },
  legendRange: {
    fontSize: 11,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
    lineHeight: 14,
    marginTop: 1,
  },
  pinBadge: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#FFFFFF",
  },
  pinText: {
    fontSize: 11,
    fontWeight: "bold",
    color: "#FFFFFF",
  },
  pinStart: {
    backgroundColor: "#4CAF50",
  },
  pinLast: {
    backgroundColor: "#F44336",
  },
});
