import { ActivityIndicator, Text, TouchableOpacity, View } from "react-native";
import { ScrollView } from "react-native-gesture-handler";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import React from "react";

import {
  GLASS_GREEN,
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_PURPLE,
} from "@/shared/theme/glass";
import { ErrorNotice } from "@/shared/components/ErrorNotice";
import { SheetHeader } from "@/shared/components/SheetHeader";
import { useLocationStore } from "@/features/locations/store/locationStore";
import { getPlaceEvents } from "@/features/locations/services/locations";
import type { PlaceEvent } from "@/features/locations/types";

// location_history / place events follow the 30-day retention window.
const MAX_DAY_OFFSET = 29;
const MAX_EVENTS = 50;

type PlaceEventsSheetProps = {
  circleId: string | null;
  hasPlaces: boolean;
  reloadKey?: number;
  onClose: () => void;
};

type DayGroup = {
  key: string;
  label: string;
  events: PlaceEvent[];
};

function startOfLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function dayOffsetFromToday(iso: string): number {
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

export function PlaceEventsSheet({
  circleId,
  hasPlaces,
  reloadKey = 0,
  onClose,
}: PlaceEventsSheetProps) {
  const router = useRouter();
  const members = useLocationStore((s) => s.members);

  const [events, setEvents] = React.useState<PlaceEvent[]>([]);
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
        const rows = await getPlaceEvents(circleId, MAX_EVENTS);
        if (!cancelled) {
          setEvents(rows);
          setLoading(false);
        }
      } catch (e) {
        const err = e instanceof Error ? e : new Error(String(e));
        console.warn("Place events sheet failed:", err.message);
        if (!cancelled) {
          setError(err);
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [circleId, reloadKey, retryKey]);

  const groups = React.useMemo<DayGroup[]>(() => {
    const out: DayGroup[] = [];
    for (const event of events) {
      const eventDay = startOfLocalDay(new Date(event.createdAt));
      const key = String(eventDay.getTime());
      let group = out[out.length - 1];
      if (!group || group.key !== key) {
        group = {
          key,
          label: dayLabel(dayOffsetFromToday(event.createdAt), event.createdAt),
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

  return (
    <View style={styles.container}>
      <SheetHeader
        leadingIcon="footsteps-outline"
        leadingColor={GLASS_PURPLE}
        title="Place events"
        onClose={onClose}
      />

      {error ? (
        <View style={styles.errorNoticeWrap}>
          <ErrorNotice
            title="Couldn't load place events"
            message={error.message}
            onRetry={() => {
              setLoading(true);
              setRetryKey((k) => k + 1);
            }}
          />
        </View>
      ) : loading && events.length === 0 ? (
        <View style={styles.loading}>
          <ActivityIndicator size="small" color={GLASS_INK_MUTED} />
        </View>
      ) : events.length === 0 ? (
        hasPlaces ? (
          <View style={styles.empty}>
            <View style={styles.emptyIcon}>
              <Ionicons name="footsteps-outline" size={22} color={GLASS_PURPLE} />
            </View>
            <Text style={styles.emptyTitle}>No place events yet</Text>
            <Text style={styles.emptySub}>
              Arrivals and departures at your saved places will show up here.
            </Text>
          </View>
        ) : (
          <View style={styles.empty}>
            <View style={styles.emptyIcon}>
              <Ionicons name="location-outline" size={22} color={GLASS_PURPLE} />
            </View>
            <Text style={styles.emptyTitle}>No saved places yet</Text>
            <Text style={styles.emptySub}>
              Add Home, School, or Work to see arrivals and departures here.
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
          {groups.map((group) => (
            <View key={group.key}>
              <Text style={styles.groupLabel}>{group.label}</Text>
              {group.events.map((event) => {
                const member = members[event.userId];
                const displayName = member?.displayName?.trim() || "Member";
                const offset = dayOffsetFromToday(event.createdAt);
                const canOpen =
                  !!member && offset >= 0 && offset <= MAX_DAY_OFFSET;
                const arrived = event.eventType === "arrived";
                const time = formatClock(event.createdAt);

                const content = (
                  <View style={styles.rowInner}>
                    <View
                      style={[
                        styles.eventIcon,
                        arrived ? styles.eventIconArrived : styles.eventIconLeft,
                      ]}
                    >
                      <Ionicons
                        name={arrived ? "log-in-outline" : "log-out-outline"}
                        size={16}
                        color={arrived ? GLASS_GREEN : GLASS_INK_MUTED}
                      />
                    </View>
                    <View style={styles.rowBody}>
                      <Text style={styles.rowText} numberOfLines={2}>
                        <Text style={styles.memberName}>{displayName}</Text>
                        {arrived ? " arrived at " : " left "}
                        <Text style={styles.placeName}>{event.placeName}</Text>
                      </Text>
                      <Text style={styles.time}>{time}</Text>
                    </View>
                    {canOpen && (
                      <Ionicons
                        name="chevron-forward"
                        size={16}
                        color={GLASS_INK_MUTED}
                      />
                    )}
                  </View>
                );

                if (!canOpen) {
                  return (
                    <View key={event.id} style={styles.row}>
                      {content}
                    </View>
                  );
                }

                return (
                  <TouchableOpacity
                    key={event.id}
                    style={styles.row}
                    activeOpacity={0.7}
                    accessibilityRole="button"
                    accessibilityLabel={`${displayName} ${
                      arrived ? "arrived at" : "left"
                    } ${event.placeName}, ${time}. View location history`}
                    onPress={() => openHistory(event.userId, offset)}
                  >
                    {content}
                  </TouchableOpacity>
                );
              })}
            </View>
          ))}
        </ScrollView>
      )}
    </View>
  );
}

const styles: Record<string, any> = {
  container: {},
  loading: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 40,
  },
  list: {
    maxHeight: 420,
  },
  listContent: {
    paddingBottom: 16,
  },
  groupLabel: {
    fontSize: 12,
    fontWeight: "700",
    color: GLASS_INK_MUTED,
    letterSpacing: 0.4,
    textTransform: "uppercase",
    paddingHorizontal: 20,
    paddingTop: 14,
    paddingBottom: 6,
  },
  row: {
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(0,0,0,0.06)",
  },
  rowInner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  eventIcon: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  eventIconArrived: {
    backgroundColor: "rgba(16, 185, 129, 0.14)",
  },
  eventIconLeft: {
    backgroundColor: "rgba(116, 111, 128, 0.14)",
  },
  rowBody: {
    flex: 1,
  },
  rowText: {
    fontSize: 14,
    color: GLASS_INK,
    lineHeight: 19,
  },
  memberName: {
    fontWeight: "700",
  },
  placeName: {
    fontWeight: "700",
    color: GLASS_PURPLE,
  },
  time: {
    fontSize: 12,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
    marginTop: 2,
    fontVariant: ["tabular-nums"],
  },
  empty: {
    alignItems: "center",
    paddingHorizontal: 28,
    paddingVertical: 32,
  },
  emptyIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(124, 58, 237, 0.12)",
    marginBottom: 10,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: GLASS_INK,
  },
  emptySub: {
    fontSize: 13,
    color: GLASS_INK_MUTED,
    marginTop: 4,
    textAlign: "center",
    lineHeight: 18,
    maxWidth: 280,
  },
  addPlaceButton: {
    marginTop: 16,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: GLASS_PURPLE,
  },
  addPlaceButtonText: {
    fontSize: 14,
    fontWeight: "700",
    color: "#FFFFFF",
  },
  errorNoticeWrap: {
    marginHorizontal: 16,
    marginVertical: 12,
    height: 220,
  },
};
