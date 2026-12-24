import { Text, TouchableOpacity, View } from "react-native";
import { ScrollView } from "react-native-gesture-handler";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import React from "react";

import {
  GLASS_GREEN,
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_PURPLE,
  GLASS_RED,
} from "@/shared/theme/glass";
import { Collapsible, ContentSwap, Skeleton, SkeletonGroup } from "@/shared/components";
import { ErrorNotice } from "@/shared/components/ErrorNotice";
import { SheetHeader } from "@/shared/components/SheetHeader";
import { getCircleActivity } from "@/features/locations/services/locations";
import type { CircleActivityItem } from "@/features/locations/types";

// location_history / place events follow the 30-day retention window.
const MAX_DAY_OFFSET = 29;
const MAX_EVENTS = 100;

type PlaceActivitySheetProps = {
  circleId: string | null;
  /** When set, the sheet shows activity for this place only. */
  placeId?: string | null;
  placeName?: string | null;
  hasPlaces: boolean;
  reloadKey?: number;
  onClose: () => void;
  /** Focus the sender/location for an SOS row. */
  onFocusSos?: (item: CircleActivityItem) => void;
};

type DayGroup = {
  key: string;
  label: string;
  events: CircleActivityItem[];
};

function startOfLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function dayOffsetFromNow(iso: string): number {
  const eventDay = startOfLocalDay(new Date(iso));
  const today = startOfLocalDay(new Date());
  return Math.round((today.getTime() - eventDay.getTime()) / 86_400_000);
}

function dayLabel(offset: number, iso: string): string {
  if (offset === 0) return "Today";
  if (offset === 1) return "Yesterday";
  return new Date(iso).toLocaleDateString([], {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

function formatClock(iso: string): string {
  return new Date(iso).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });
}

function ActivityRowSkeleton() {
  return (
    <View style={styles.skeletonRow}>
      <Skeleton width={32} height={32} radius={16} />
      <View style={styles.skeletonRowBody}>
        <Skeleton width="72%" height={14} radius={5} />
        <Skeleton
          width="38%"
          height={11}
          radius={5}
          style={styles.skeletonRowGap}
        />
      </View>
    </View>
  );
}

function ActivityListSkeleton() {
  return (
    <SkeletonGroup style={styles.skeletonList}>
      <Skeleton width={64} height={10} radius={5} style={styles.skeletonGroupLabel} />
      <ActivityRowSkeleton />
      <ActivityRowSkeleton />
      <ActivityRowSkeleton />
      <Skeleton width={64} height={10} radius={5} style={styles.skeletonGroupLabel} />
      <ActivityRowSkeleton />
      <ActivityRowSkeleton />
      <ActivityRowSkeleton />
    </SkeletonGroup>
  );
}

export function PlaceActivitySheet({
  circleId,
  placeId = null,
  placeName = null,
  hasPlaces,
  reloadKey = 0,
  onClose,
  onFocusSos,
}: PlaceActivitySheetProps) {
  const router = useRouter();
  const [events, setEvents] = React.useState<CircleActivityItem[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<Error | null>(null);
  const [retryKey, setRetryKey] = React.useState(0);

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      setError(null);
      if (!circleId) {
        if (!cancelled) {
          setEvents([]);
          setLoading(false);
        }
        return;
      }
      setLoading(true);
      try {
        const rows = await getCircleActivity({
          circleId,
          placeId,
          limit: MAX_EVENTS,
        });
        if (!cancelled) {
          setEvents(rows);
          setLoading(false);
        }
      } catch (e) {
        const err = e instanceof Error ? e : new Error(String(e));
        console.warn("Activity sheet failed:", err.message);
        if (!cancelled) {
          setError(err);
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [circleId, placeId, reloadKey, retryKey]);

  const groups = React.useMemo<DayGroup[]>(() => {
    const out: DayGroup[] = [];
    for (const event of events) {
      const eventDay = startOfLocalDay(new Date(event.occurredAt));
      const key = String(eventDay.getTime());
      let group = out[out.length - 1];
      if (!group || group.key !== key) {
        group = {
          key,
          label: dayLabel(dayOffsetFromNow(event.occurredAt), event.occurredAt),
          events: [],
        };
        out.push(group);
      }
      group.events.push(event);
    }
    return out;
  }, [events]);

  const openHistory = (userId: string, dayOffset: number) => {
    onClose();
    router.push(`/member/${userId}?dayOffset=${dayOffset}`);
  };

  const isPlaceView = Boolean(placeId);
  const stateKey =
    error && events.length === 0
      ? "error"
      : loading && events.length === 0
        ? "loading"
        : events.length === 0
          ? "empty"
          : "ready";

  const retry = () => {
    setError(null);
    setLoading(true);
    setRetryKey((k) => k + 1);
  };

  return (
    <View style={styles.container}>
      <SheetHeader
        leadingIcon={isPlaceView ? "location-outline" : "pulse-outline"}
        leadingColor={GLASS_PURPLE}
        title={isPlaceView ? "Place activity" : "Circle activity"}
        onClose={onClose}
      />

      {isPlaceView ? (
        <View style={styles.placeBar}>
          <View style={styles.placeIcon}>
            <Ionicons name="location" size={18} color={GLASS_PURPLE} />
          </View>
          <View style={styles.placeText}>
            <Text style={styles.placeName} numberOfLines={1}>
              {placeName ?? "Saved place"}
            </Text>
            <Text style={styles.placeSubtitle}>
              Arrivals, departures and SOS alerts
            </Text>
          </View>
        </View>
      ) : null}

      <ContentSwap stateKey={stateKey} animateHeight={false}>
        {stateKey === "error" && error ? (
          <View style={styles.errorNoticeWrap}>
            <ErrorNotice
              title="Couldn't load activity"
              message={error.message}
              onRetry={retry}
            />
          </View>
        ) : stateKey === "loading" ? (
          <ActivityListSkeleton />
        ) : stateKey === "empty" ? (
          isPlaceView ? (
          <View style={styles.empty}>
            <View style={styles.emptyIcon}>
              <Ionicons name="pulse-outline" size={22} color={GLASS_PURPLE} />
            </View>
            <Text style={styles.emptyTitle}>
              No activity at {placeName ?? "this place"} yet
            </Text>
            <Text style={styles.emptySub}>
              Arrivals, departures and SOS alerts at this place will show up
              here.
            </Text>
          </View>
        ) : hasPlaces ? (
          <View style={styles.empty}>
            <View style={styles.emptyIcon}>
              <Ionicons name="pulse-outline" size={22} color={GLASS_PURPLE} />
            </View>
            <Text style={styles.emptyTitle}>No circle activity yet</Text>
            <Text style={styles.emptySub}>
              Arrivals, departures and SOS alerts from your circle will show up
              here.
            </Text>
          </View>
        ) : (
          <View style={styles.empty}>
            <View style={styles.emptyIcon}>
              <Ionicons name="location-outline" size={22} color={GLASS_PURPLE} />
            </View>
            <Text style={styles.emptyTitle}>No saved places yet</Text>
            <Text style={styles.emptySub}>
              Add Home, School, or Work to see arrivals, departures and SOS
              alerts here.
            </Text>
            <TouchableOpacity
              style={styles.addPlaceButton}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel="Add a place"
              onPress={() => {
                onClose();
                router.push("/places");
              }}
            >
              <Text style={styles.addPlaceButtonText}>Add a place</Text>
            </TouchableOpacity>
          </View>
        )
      ) : (
        <ScrollView
          style={styles.list}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
        >
          <Collapsible open={!!error}>
            {error ? (
              <View style={styles.refreshErrorRow}>
                <Text style={styles.refreshErrorText}>
                  Couldn’t refresh activity. Showing what was already loaded.
                </Text>
                <TouchableOpacity
                  accessibilityRole="button"
                  onPress={retry}
                  hitSlop={8}
                >
                  <Text style={styles.refreshRetryText}>Retry</Text>
                </TouchableOpacity>
              </View>
            ) : null}
          </Collapsible>
          {groups.map((group) => (
            <View key={group.key}>
              <Text style={styles.groupLabel}>{group.label}</Text>
              {group.events.map((event) => {
                const offset = dayOffsetFromNow(event.occurredAt);
                const isSos = event.eventKind === "sos";
                const canOpenHistory =
                  !isSos && offset >= 0 && offset <= MAX_DAY_OFFSET;
                const canFocusSos =
                  isSos && event.lat != null && event.lng != null && !!onFocusSos;
                const pressable = canOpenHistory || canFocusSos;
                const time = formatClock(event.occurredAt);
                const placeLabel = event.placeName ?? placeName ?? "a place";

                let title: string;
                if (isSos) {
                  title = isPlaceView
                    ? `${event.actorName} triggered SOS here`
                    : event.placeName
                      ? `${event.actorName} triggered SOS at ${event.placeName}`
                      : `${event.actorName} triggered SOS`;
                } else if (event.eventKind === "arrived") {
                  title = isPlaceView
                    ? `${event.actorName} arrived`
                    : `${event.actorName} arrived at ${placeLabel}`;
                } else {
                  title = isPlaceView
                    ? `${event.actorName} left`
                    : `${event.actorName} left ${placeLabel}`;
                }

                let subtitle = time;
                if (isSos) {
                  const resolvedText = event.resolvedAt
                    ? `Resolved${
                        event.resolvedByName
                          ? ` by ${event.resolvedByName}`
                          : ""
                      } at ${formatClock(event.resolvedAt)}`
                    : "Active SOS";
                  subtitle = `${time} · ${resolvedText}`;
                }

                const iconName = isSos
                  ? "alert-circle"
                  : event.eventKind === "arrived"
                    ? "log-in-outline"
                    : "log-out-outline";
                const iconColor = isSos
                  ? GLASS_RED
                  : event.eventKind === "arrived"
                    ? GLASS_GREEN
                    : "#2563EB";

                const content = (
                  <View style={styles.rowInner}>
                    <View
                      style={[
                        styles.eventIcon,
                        isSos
                          ? styles.eventIconSos
                          : event.eventKind === "arrived"
                            ? styles.eventIconArrived
                            : styles.eventIconLeft,
                      ]}
                    >
                      <Ionicons name={iconName} size={16} color={iconColor} />
                    </View>
                    <View style={styles.rowBody}>
                      <Text style={styles.rowText} numberOfLines={2}>
                        {title}
                      </Text>
                      <Text
                        style={[
                          styles.time,
                          isSos && !event.resolvedAt && styles.activeSosText,
                        ]}
                      >
                        {subtitle}
                      </Text>
                    </View>
                    {pressable && (
                      <Ionicons
                        name="chevron-forward"
                        size={16}
                        color={GLASS_INK_MUTED}
                      />
                    )}
                  </View>
                );

                const rowStyle = [styles.row, isSos && styles.sosRow];

                if (!pressable) {
                  return (
                    <View key={event.eventKey} style={rowStyle}>
                      {content}
                    </View>
                  );
                }

                return (
                  <TouchableOpacity
                    key={event.eventKey}
                    style={rowStyle}
                    activeOpacity={0.7}
                    accessibilityRole="button"
                    accessibilityLabel={
                      isSos
                        ? `${title}, ${subtitle}. View location`
                        : `${title}, ${time}. View location history`
                    }
                    onPress={() => {
                      if (isSos) {
                        onFocusSos?.(event);
                      } else {
                        openHistory(event.userId, offset);
                      }
                    }}
                  >
                    {content}
                  </TouchableOpacity>
                );
              })}
            </View>
          ))}
        </ScrollView>
        )}
      </ContentSwap>
    </View>
  );
}

const styles: Record<string, any> = {
  container: {},
  refreshErrorRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginHorizontal: 20,
    marginBottom: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: "rgba(239, 68, 68, 0.08)",
  },
  refreshErrorText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
    color: GLASS_INK_MUTED,
  },
  refreshRetryText: {
    fontSize: 12,
    fontWeight: "700",
    color: GLASS_RED,
  },
  placeBar: {
    flexDirection: "row",
    alignItems: "center",
    marginHorizontal: 20,
    marginBottom: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 14,
    backgroundColor: "rgba(124, 58, 237, 0.08)",
  },
  placeIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(124, 58, 237, 0.14)",
    marginRight: 10,
  },
  placeText: { flex: 1 },
  placeName: {
    fontSize: 15,
    fontWeight: "700",
    color: GLASS_INK,
  },
  placeSubtitle: {
    fontSize: 12,
    color: GLASS_INK_MUTED,
    marginTop: 1,
  },
  skeletonList: {
    paddingHorizontal: 20,
    paddingBottom: 24,
  },
  skeletonGroupLabel: {
    marginTop: 12,
    marginBottom: 6,
  },
  skeletonRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 10,
    paddingHorizontal: 10,
    marginBottom: 4,
  },
  skeletonRowBody: {
    flex: 1,
    marginLeft: 10,
  },
  skeletonRowGap: {
    marginTop: 6,
  },
  list: {
    maxHeight: 440,
  },
  listContent: {
    paddingHorizontal: 20,
    paddingBottom: 24,
  },
  groupLabel: {
    fontSize: 12,
    fontWeight: "700",
    letterSpacing: 0.4,
    color: GLASS_INK_MUTED,
    marginTop: 12,
    marginBottom: 6,
  },
  row: {
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: 12,
    marginBottom: 4,
  },
  sosRow: {
    backgroundColor: "rgba(239, 68, 68, 0.06)",
  },
  rowInner: {
    flexDirection: "row",
    alignItems: "center",
  },
  eventIcon: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 10,
  },
  eventIconArrived: {
    backgroundColor: "rgba(16, 185, 129, 0.12)",
  },
  eventIconLeft: {
    backgroundColor: "rgba(37, 99, 235, 0.10)",
  },
  eventIconSos: {
    backgroundColor: "rgba(239, 68, 68, 0.14)",
  },
  rowBody: {
    flex: 1,
  },
  rowText: {
    fontSize: 14,
    fontWeight: "600",
    color: GLASS_INK,
    lineHeight: 19,
  },
  time: {
    fontSize: 12,
    color: GLASS_INK_MUTED,
    marginTop: 2,
  },
  activeSosText: {
    color: GLASS_RED,
    fontWeight: "700",
  },
  errorNoticeWrap: {
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  empty: {
    alignItems: "center",
    paddingHorizontal: 28,
    paddingVertical: 28,
  },
  emptyIcon: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: "rgba(124, 58, 237, 0.10)",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 10,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: GLASS_INK,
    textAlign: "center",
  },
  emptySub: {
    fontSize: 13,
    color: GLASS_INK_MUTED,
    textAlign: "center",
    marginTop: 4,
    lineHeight: 18,
  },
  addPlaceButton: {
    marginTop: 14,
    paddingHorizontal: 18,
    paddingVertical: 9,
    borderRadius: 999,
    backgroundColor: GLASS_PURPLE,
  },
  addPlaceButtonText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "700",
  },
};
