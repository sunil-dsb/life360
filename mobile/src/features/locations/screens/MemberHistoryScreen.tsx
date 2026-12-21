import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

import { ProfileAvatar } from "@/features/settings/components/ProfileAvatar";
import { getLastSentLocation } from "@/lib/db";
import { useLocationStore } from "../store/locationStore";
import { buildDayStory, type HistoryItem, type HistoryStopItem } from "../history/dayStory";
import { buildHistoryPins } from "../history/historyPins";
import {
  clampDayOffset,
  getLocalDayRange,
} from "../history/historyDate";
import {
  approximateSheetHeights,
  type HistorySheetHeights,
  type HistorySheetSnap,
} from "../history/historyLayout";
import { useMemberDayHistory } from "../history/useMemberDayHistory";
import { usePinPlace } from "../history/usePinPlace";
import { useStopLabels } from "../history/useStopLabels";
import { HISTORY_COLORS } from "../history/theme";
import { HistoryMap } from "../history/components/HistoryMap";
import { HistoryDaySheet } from "../history/components/HistoryDaySheet";
import { HistoryDatePicker } from "../history/components/HistoryDatePicker";
import { HistoryPinCard } from "../history/components/HistoryPinCard";

const EMPTY_STOPS: HistoryStopItem[] = [];

function validCenter(lng: number | null | undefined, lat: number | null | undefined): [number, number] | null {
  if (
    lng == null ||
    lat == null ||
    !Number.isFinite(lng) ||
    !Number.isFinite(lat) ||
    (lat === 0 && lng === 0)
  ) {
    return null;
  }
  return [lng, lat];
}

export default function MemberHistoryScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const params = useLocalSearchParams<{ userId?: string | string[] }>();
  const userId = Array.isArray(params.userId) ? params.userId[0] : params.userId;

  const member = useLocationStore((state) =>
    userId ? state.members[userId] : undefined,
  );
  const displayName = member?.displayName?.trim() || null;

  const [dayOffset, setDayOffset] = useState(0);
  const [snap, setSnap] = useState<HistorySheetSnap>("peek");
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [selectedPinId, setSelectedPinId] = useState<string | null>(null);
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [fitRequest, setFitRequest] = useState(0);
  const [localFallback, setLocalFallback] = useState<[number, number] | null>(null);
  const [sheetHeights, setSheetHeights] = useState<HistorySheetHeights>(() =>
    approximateSheetHeights(windowHeight, insets),
  );

  const { history, places, loading, refreshing, error, reload } = useMemberDayHistory(
    userId,
    dayOffset,
  );

  // Last known device location is only a last-resort map center for empty
  // days when the member and their saved places have no coordinates.
  useEffect(() => {
    let cancelled = false;
    getLastSentLocation()
      .then((last) => {
        if (cancelled || !last) return;
        const center = validCenter(last.lng, last.lat);
        if (center) setLocalFallback(center);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const story = useMemo(
    () => (loading ? null : buildDayStory(history, places)),
    [loading, history, places],
  );
  const pinData = useMemo(
    () => (loading ? null : buildHistoryPins(history)),
    [loading, history],
  );

  const stops = story?.stops ?? EMPTY_STOPS;
  const labels = useStopLabels(stops, places);

  const selectedItem = useMemo(
    () => story?.items.find((item) => item.id === selectedItemId) ?? null,
    [story, selectedItemId],
  );
  const selectedPin = useMemo(
    () => pinData?.pins.find((pin) => pin.id === selectedPinId) ?? null,
    [pinData, selectedPinId],
  );
  const pinPlace = usePinPlace(selectedPin, places);

  const dayKey = useMemo(() => {
    const start = getLocalDayRange(dayOffset).start;
    return `${userId ?? "anon"}:${start.getTime()}`;
  }, [userId, dayOffset]);

  const fallbackCenter = useMemo<[number, number] | null>(() => {
    const memberCenter = validCenter(member?.lng, member?.lat);
    if (memberCenter) return memberCenter;
    for (const place of places) {
      const placeCenter = validCenter(place.lng, place.lat);
      if (placeCenter) return placeCenter;
    }
    return localFallback;
  }, [member?.lat, member?.lng, places, localFallback]);

  const handleChangeDay = useCallback((next: number) => {
    const clamped = clampDayOffset(next);
    setDatePickerOpen(false);
    setSelectedItemId(null);
    setSelectedPinId(null);
    setSnap("peek");
    setDayOffset((previous) => (previous === clamped ? previous : clamped));
  }, []);

  const handleSelectItem = useCallback((item: HistoryItem) => {
    setSelectedPinId(null);
    setSelectedItemId(item.id);
    setSnap("half");
  }, []);

  const handleSelectPin = useCallback((pinId: string) => {
    setSelectedItemId(null);
    setSelectedPinId((previous) => (previous === pinId ? null : pinId));
  }, []);

  const handleMapBackground = useCallback(() => {
    setSelectedItemId(null);
    setSelectedPinId(null);
    setSnap("peek");
  }, []);

  const handleWholeDay = useCallback(() => {
    setSelectedItemId(null);
    setSelectedPinId(null);
    setSnap("peek");
    setFitRequest((request) => request + 1);
  }, []);

  const handleClosePin = useCallback(() => setSelectedPinId(null), []);
  const openDatePicker = useCallback(() => setDatePickerOpen(true), []);
  const closeDatePicker = useCallback(() => setDatePickerOpen(false), []);

  const hasMapPins = !loading && !!pinData && pinData.pinCount > 0;
  const showPinCard = !!selectedPin && snap !== "full";
  const showWholeDayButton = hasMapPins && snap !== "full" && !showPinCard;
  const sheetBottom = sheetHeights[snap];

  return (
    <View style={styles.container}>
      <StatusBar style="dark" />

      <HistoryMap
        pinData={pinData}
        selectedPinId={selectedPinId}
        selectedItem={selectedItem}
        visibleSheetHeight={sheetBottom}
        halfSheetHeight={sheetHeights.half}
        dayKey={dayKey}
        fallbackCenter={fallbackCenter}
        fitRequest={fitRequest}
        onSelectPin={handleSelectPin}
        onPressBackground={handleMapBackground}
      />

      {/* Top scrim keeps the minimal header legible over any map tiles. */}
      <View style={styles.scrimWrap} pointerEvents="none">
        <Svg width="100%" height="100%">
          <Defs>
            <LinearGradient id="historyTopScrim" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={HISTORY_COLORS.scrim} stopOpacity="0.98" />
              <Stop offset="0.58" stopColor={HISTORY_COLORS.scrim} stopOpacity="0.82" />
              <Stop offset="1" stopColor={HISTORY_COLORS.scrim} stopOpacity="0" />
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width="100%" height="100%" fill="url(#historyTopScrim)" />
        </Svg>
      </View>

      <View style={[styles.topBar, { top: insets.top + 8 }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Go back"
          hitSlop={6}
          onPress={() => router.back()}
          style={({ pressed }) => [styles.roundButton, pressed && styles.pressed]}
        >
          <Ionicons name="chevron-back" size={22} color={HISTORY_COLORS.ink} />
        </Pressable>

        <View style={styles.identity}>
          {displayName ? (
            <ProfileAvatar
              uri={member?.avatarUrl ?? null}
              name={displayName}
              size={34}
            />
          ) : (
            <View style={styles.identityIcon}>
              <Ionicons name="time-outline" size={17} color={HISTORY_COLORS.accentDark} />
            </View>
          )}
          <View style={styles.identityText}>
            <Text style={styles.identityTitle} numberOfLines={1}>
              {displayName ?? "Location history"}
            </Text>
            <Text style={styles.identitySubtitle} numberOfLines={1}>
              {displayName ? "Location history" : "Last 30 days"}
            </Text>
          </View>
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Choose a date"
          hitSlop={6}
          onPress={openDatePicker}
          style={({ pressed }) => [styles.roundButton, pressed && styles.pressed]}
        >
          <Ionicons name="calendar-outline" size={19} color={HISTORY_COLORS.ink} />
        </Pressable>
      </View>

      {showPinCard && selectedPin ? (
        <View
          pointerEvents="box-none"
          style={[styles.pinCardWrap, { bottom: sheetBottom + 12 }]}
        >
          <HistoryPinCard pin={selectedPin} place={pinPlace} onClose={handleClosePin} />
        </View>
      ) : null}

      {showWholeDayButton ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Show the whole day on the map"
          hitSlop={4}
          onPress={handleWholeDay}
          style={({ pressed }) => [
            styles.wholeDayButton,
            { bottom: sheetBottom + 14 },
            pressed && styles.pressed,
          ]}
        >
          <Ionicons name="map-outline" size={15} color={HISTORY_COLORS.ink} />
          <Text style={styles.wholeDayLabel}>Whole day</Text>
        </Pressable>
      ) : null}

      <HistoryDaySheet
        snap={snap}
        onSnapChange={setSnap}
        dayOffset={dayOffset}
        onChangeDay={handleChangeDay}
        onOpenDatePicker={openDatePicker}
        story={story}
        pinData={pinData}
        labels={labels}
        selectedId={selectedItemId}
        onSelectItem={handleSelectItem}
        loading={loading}
        refreshing={refreshing}
        error={error}
        onRetry={reload}
        onHeightsChange={setSheetHeights}
      />

      <HistoryDatePicker
        visible={datePickerOpen}
        dayOffset={dayOffset}
        onSelect={handleChangeDay}
        onClose={closeDatePicker}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#EFEEF4",
  },
  scrimWrap: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    height: 146,
    zIndex: 15,
  },
  topBar: {
    position: "absolute",
    left: 12,
    right: 12,
    zIndex: 20,
    flexDirection: "row",
    alignItems: "center",
  },
  roundButton: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: "rgba(255, 255, 255, 0.92)",
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#1B0B3A",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.12,
    shadowRadius: 7,
    elevation: 4,
  },
  pressed: {
    opacity: 0.78,
  },
  identity: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    marginHorizontal: 10,
  },
  identityIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: HISTORY_COLORS.accentWash,
    alignItems: "center",
    justifyContent: "center",
  },
  identityText: {
    flex: 1,
    marginLeft: 9,
  },
  identityTitle: {
    fontSize: 17,
    lineHeight: 21,
    fontWeight: "700",
    letterSpacing: -0.2,
    color: HISTORY_COLORS.ink,
  },
  identitySubtitle: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: "500",
    color: HISTORY_COLORS.muted,
    marginTop: 1,
  },
  wholeDayButton: {
    position: "absolute",
    right: 14,
    zIndex: 18,
    height: 40,
    paddingHorizontal: 13,
    borderRadius: 20,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "rgba(255, 255, 255, 0.95)",
    shadowColor: "#1B0B3A",
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.14,
    shadowRadius: 9,
    elevation: 5,
  },
  pinCardWrap: {
    position: "absolute",
    left: 12,
    right: 12,
    zIndex: 19,
  },
  wholeDayLabel: {
    fontSize: 13,
    lineHeight: 17,
    fontWeight: "700",
    color: HISTORY_COLORS.ink,
  },
});
