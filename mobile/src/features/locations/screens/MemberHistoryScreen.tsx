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
  findPinForStop,
  findStopForPin,
} from "../history/historyPinSelection";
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
import {
  filterHistoryByTimeRange,
  formatTimeFilterLabel,
  normalizeTimeFilter,
  suggestTimeFilter,
  type HistoryTimeFilter,
} from "../history/historyTimeFilter";
import { HISTORY_COLORS } from "../history/theme";
import { HistoryMap } from "../history/components/HistoryMap";
import { HistoryDaySheet } from "../history/components/HistoryDaySheet";
import { HistoryDatePicker } from "../history/components/HistoryDatePicker";
import { HistoryMemberDropdown } from "../history/components/HistoryMemberDropdown";
import { HistoryPinCard } from "../history/components/HistoryPinCard";
import { HistoryTimeFilterSheet } from "../history/components/HistoryTimeFilterSheet";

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
  const routeUserId = Array.isArray(params.userId) ? params.userId[0] : params.userId;

  const [selectedUserId, setSelectedUserId] = useState<string | undefined>(routeUserId);
  const membersMap = useLocationStore((state) => state.members);
  const member = selectedUserId ? membersMap[selectedUserId] : undefined;
  const displayName = member?.displayName?.trim() || null;
  const memberOptions = useMemo(() => Object.values(membersMap), [membersMap]);
  const canSwitchMember = memberOptions.length > 1;

  const [dayOffset, setDayOffset] = useState(0);
  const [snap, setSnap] = useState<HistorySheetSnap>("peek");
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [selectedPinId, setSelectedPinId] = useState<string | null>(null);
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [memberMenuOpen, setMemberMenuOpen] = useState(false);
  const [timeFilter, setTimeFilter] = useState<HistoryTimeFilter | null>(null);
  const [timeFilterOpen, setTimeFilterOpen] = useState(false);
  const [localFallback, setLocalFallback] = useState<[number, number] | null>(null);
  const [sheetHeights, setSheetHeights] = useState<HistorySheetHeights>(() =>
    approximateSheetHeights(windowHeight, insets),
  );

  const { history, places, loading, refreshing, error, reload } = useMemberDayHistory(
    selectedUserId,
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

  const dayStartMs = useMemo(
    () => getLocalDayRange(dayOffset).start.getTime(),
    [dayOffset],
  );
  const filteredHistory = useMemo(
    () => filterHistoryByTimeRange(history, dayStartMs, timeFilter),
    [history, dayStartMs, timeFilter],
  );
  const suggestedTimeFilter = useMemo(
    () => suggestTimeFilter(history, dayStartMs),
    [history, dayStartMs],
  );
  const story = useMemo(
    () => (loading ? null : buildDayStory(filteredHistory, places)),
    [loading, filteredHistory, places],
  );
  const pinData = useMemo(
    () => (loading ? null : buildHistoryPins(filteredHistory)),
    [loading, filteredHistory],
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
  // A selected timeline stop highlights (and opens the card for) the pin that
  // covers the same stay; a selected map pin highlights its stop row.
  const linkedPin = useMemo(
    () =>
      selectedItem?.kind === "stop"
        ? findPinForStop(pinData, selectedItem)
        : null,
    [pinData, selectedItem],
  );
  const linkedStopId = useMemo(() => {
    if (!selectedPin) return null;
    return findStopForPin(story, selectedPin)?.id ?? null;
  }, [story, selectedPin]);
  const activePin = selectedPin ?? linkedPin;
  const activePinId = activePin?.id ?? null;
  const highlightedItemId = selectedItemId ?? linkedStopId;
  const pinPlace = usePinPlace(activePin, places);

  const dayKey = useMemo(() => {
    const start = getLocalDayRange(dayOffset).start;
    return `${selectedUserId ?? "anon"}:${start.getTime()}`;
  }, [selectedUserId, dayOffset]);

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
    setTimeFilter(null);
    setTimeFilterOpen(false);
    setSelectedItemId(null);
    setSelectedPinId(null);
    setSnap("peek");
    setDayOffset((previous) => (previous === clamped ? previous : clamped));
  }, []);

  const handleSelectMember = useCallback(
    (nextUserId: string) => {
      setMemberMenuOpen(false);
      if (!nextUserId || nextUserId === selectedUserId) return;
      setSelectedUserId(nextUserId);
      router.setParams({ userId: nextUserId });
      setTimeFilter(null);
      setTimeFilterOpen(false);
      setSelectedItemId(null);
      setSelectedPinId(null);
      setSnap("peek");
    },
    [router, selectedUserId],
  );
  const openMemberMenu = useCallback(() => setMemberMenuOpen(true), []);
  const closeMemberMenu = useCallback(() => setMemberMenuOpen(false), []);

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

  const openTimeFilter = useCallback(() => setTimeFilterOpen(true), []);
  const closeTimeFilter = useCallback(() => setTimeFilterOpen(false), []);
  const handleTimeFilterApply = useCallback(
    (nextFilter: HistoryTimeFilter | null) => {
      setTimeFilterOpen(false);
      setTimeFilter(normalizeTimeFilter(nextFilter));
      setSelectedItemId(null);
      setSelectedPinId(null);
    },
    [],
  );
  const handleClearTimeFilter = useCallback(() => {
    setTimeFilter(null);
    setTimeFilterOpen(false);
    setSelectedItemId(null);
    setSelectedPinId(null);
  }, []);

  const handleClosePin = useCallback(() => {
    setSelectedPinId(null);
    setSelectedItemId(null);
  }, []);
  const openDatePicker = useCallback(() => setDatePickerOpen(true), []);
  const closeDatePicker = useCallback(() => setDatePickerOpen(false), []);

  const hasMapPins = !loading && !!pinData && pinData.pinCount > 0;
  const showPinCard = !!activePin && snap !== "full";
  const showTimeFilterButton =
    snap !== "full" && !showPinCard && (hasMapPins || timeFilter != null);
  const timeFilterLabel = timeFilter
    ? formatTimeFilterLabel(timeFilter)
    : "Whole day";
  const sheetBottom = sheetHeights[snap];

  return (
    <View style={styles.container}>
      <StatusBar style="dark" />

      <HistoryMap
        pinData={pinData}
        activePinId={activePinId}
        selectedItem={selectedItem}
        visibleSheetHeight={sheetBottom}
        halfSheetHeight={sheetHeights.half}
        dayKey={dayKey}
        fallbackCenter={fallbackCenter}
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

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            displayName ? `Change member, currently ${displayName}` : "Change member"
          }
          accessibilityState={{ expanded: memberMenuOpen, disabled: !canSwitchMember }}
          disabled={!canSwitchMember}
          onPress={openMemberMenu}
          style={({ pressed }) => [
            styles.identity,
            pressed && canSwitchMember && styles.identityPressed,
          ]}
        >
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
            <View style={styles.identityTitleRow}>
              <Text style={styles.identityTitle} numberOfLines={1}>
                {displayName ?? "Location history"}
              </Text>
              {canSwitchMember ? (
                <Ionicons
                  name="chevron-down"
                  size={16}
                  color={HISTORY_COLORS.muted}
                  style={styles.identityChevron}
                />
              ) : null}
            </View>
            <Text style={styles.identitySubtitle} numberOfLines={1}>
              {displayName ? "Location history" : "Last 30 days"}
            </Text>
          </View>
        </Pressable>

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

      {showPinCard && activePin ? (
        <View
          pointerEvents="box-none"
          style={[styles.pinCardWrap, { bottom: sheetBottom + 12 }]}
        >
          <HistoryPinCard pin={activePin} place={pinPlace} onClose={handleClosePin} />
        </View>
      ) : null}

      {showTimeFilterButton ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            timeFilter
              ? `Time filter ${timeFilterLabel}. Change time filter`
              : "Whole day. Filter history by time"
          }
          hitSlop={4}
          onPress={openTimeFilter}
          style={({ pressed }) => [
            styles.timeFilterButton,
            timeFilter != null && styles.timeFilterButtonActive,
            { bottom: sheetBottom + 14 },
            pressed && styles.pressed,
          ]}
        >
          <Ionicons
            name={timeFilter ? "funnel" : "time-outline"}
            size={15}
            color={timeFilter ? "#FFFFFF" : HISTORY_COLORS.ink}
          />
          <Text
            style={[
              styles.timeFilterLabel,
              timeFilter != null && styles.timeFilterLabelActive,
            ]}
          >
            {timeFilterLabel}
          </Text>
        </Pressable>
      ) : null}

      <HistoryDaySheet
        snap={snap}
        onSnapChange={setSnap}
        dayOffset={dayOffset}
        onChangeDay={handleChangeDay}
        timeFilter={timeFilter}
        onOpenDatePicker={openDatePicker}
        onOpenTimeFilter={openTimeFilter}
        onClearTimeFilter={handleClearTimeFilter}
        story={story}
        pinData={pinData}
        labels={labels}
        selectedId={highlightedItemId}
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

      <HistoryMemberDropdown
        visible={memberMenuOpen}
        members={memberOptions}
        selectedUserId={selectedUserId ?? null}
        onSelect={handleSelectMember}
        onClose={closeMemberMenu}
      />

      <HistoryTimeFilterSheet
        visible={timeFilterOpen}
        dayOffset={dayOffset}
        filter={timeFilter}
        initialRange={suggestedTimeFilter}
        onApply={handleTimeFilterApply}
        onClose={closeTimeFilter}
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
    paddingVertical: 3,
    paddingRight: 6,
    borderRadius: 18,
  },
  identityPressed: {
    backgroundColor: "rgba(255, 255, 255, 0.65)",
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
  identityTitleRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  identityChevron: {
    marginLeft: 4,
  },
  identityTitle: {
    flexShrink: 1,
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
  timeFilterButton: {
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
  timeFilterButtonActive: {
    backgroundColor: HISTORY_COLORS.accent,
  },
  pinCardWrap: {
    position: "absolute",
    left: 12,
    right: 12,
    zIndex: 19,
  },
  timeFilterLabel: {
    fontSize: 13,
    lineHeight: 17,
    fontWeight: "700",
    color: HISTORY_COLORS.ink,
  },
  timeFilterLabelActive: {
    color: "#FFFFFF",
  },
});
