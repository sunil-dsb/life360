import { ActivityIndicator, Text, TouchableOpacity, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import React from "react";

import { GLASS_INK, GLASS_INK_MUTED } from "@/shared/theme/glass";
import { ErrorNotice } from "@/shared/components/ErrorNotice";
import { useLocationStore } from "@/features/locations/store/locationStore";
import { getDeviceHistory } from "@/features/locations/services/locations";
import { getCircleId } from "@/lib/db";

type ActivitySheetProps = {
  onClose: () => void;
};

type HistoryPoint = {
  id: number;
  deviceId: string;
  lat: number;
  lng: number;
  batteryLevel: number | null;
  recordedAt: string;
};

export function ActivitySheet({ onClose }: ActivitySheetProps) {
  const { members } = useLocationStore();
  const [events, setEvents] = React.useState<{ time: string; text: string; member: string }[]>([]);
  const [loaded, setLoaded] = React.useState(false);
  const [error, setError] = React.useState<Error | null>(null);
  const [reloadKey, setReloadKey] = React.useState(0);

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      setError(null);
      try {
        const circleId = await getCircleId();
        if (!circleId) {
          if (!cancelled) setLoaded(true);
          return;
        }
        const { members: membersById } = useLocationStore.getState();
        const memberNames = Object.fromEntries(
          Object.entries(membersById).map(([id, m]) => [id, (m as any).displayName || id]),
        );

        const timeline: { time: string; text: string; member: string }[] = [];
        for (const deviceId of Object.keys(membersById)) {
          try {
            const history = (await getDeviceHistory(deviceId, 24)) as HistoryPoint[];
            if (!history || history.length === 0) continue;
            const sorted = [...history].sort(
              (a, b) => new Date(a.recordedAt).getTime() - new Date(b.recordedAt).getTime(),
            );
            for (let i = 1; i < sorted.length; i += 1) {
              const prev = sorted[i - 1];
              const curr = sorted[i];
              const movedMeters = Math.hypot(
                (curr.lat - prev.lat) * 111_000,
                (curr.lng - prev.lng) * 111_000 * Math.cos((curr.lat * Math.PI) / 180),
              );
              if (movedMeters > 150) {
                const when = new Date(curr.recordedAt).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                });
                timeline.push({
                  time: when,
                  text: `${memberNames[deviceId] || deviceId.slice(0, 4)} moved ${Math.round(movedMeters)} m`,
                  member: memberNames[deviceId] || deviceId,
                });
              }
            }
          } catch {
            // skip members whose history isn't available yet
          }
        }

        if (!cancelled) {
          setEvents(timeline.slice(0, 10));
          setLoaded(true);
        }
      } catch (e) {
        const err = e instanceof Error ? e : new Error(String(e));
        console.warn("Activity sheet failed:", err.message);
        if (!cancelled) {
          setError(err);
          setLoaded(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [members, reloadKey]);

  return (
    <View style={styles.container}>
      <View style={styles.headerRow}>
        <Ionicons name="mail-outline" size={22} color={GLASS_INK} />
        <Text style={styles.sheetTitle}>Activity</Text>
        <TouchableOpacity
          style={styles.closeWrap}
          onPress={onClose}
        >
          <Ionicons name="close-outline" size={20} color={GLASS_INK} />
        </TouchableOpacity>
      </View>

      {error ? (
        <View style={styles.errorNoticeWrap}>
          <ErrorNotice
            title="Couldn't load activity"
            message={error.message}
            onRetry={() => {
              setLoaded(false);
              setReloadKey((k) => k + 1);
            }}
          />
        </View>
      ) : !loaded ? (
        <View style={styles.loading}>
          <ActivityIndicator size="small" color={GLASS_INK_MUTED} />
        </View>
      ) : events.length === 0 ? (
        <View style={styles.empty}>
          <Text style={styles.emptyText}>No recent activity</Text>
          <Text style={styles.emptySub}>Movement history appears here when family members travel.</Text>
        </View>
      ) : (
        <View style={styles.list}>
          {events.map((e, i) => (
            <View key={i} style={styles.row}>
              <Text style={styles.time}>{e.time}</Text>
              <Text style={styles.text}>{e.text}</Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

const styles: Record<string, any> = {
  container: {
  },
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(0,0,0,0.08)",
  },
  closeWrap: {
    padding: 4,
  },
  sheetTitle: {
    fontSize: 18,
    fontWeight: "700",
    color: GLASS_INK,
  },
  loading: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  list: {
    paddingVertical: 6,
  },
  row: {
    flexDirection: "row",
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(0,0,0,0.06)",
  },
  time: {
    fontSize: 13,
    color: GLASS_INK_MUTED,
    fontWeight: "600",
    width: 70,
  },
  text: {
    fontSize: 14,
    color: GLASS_INK,
    flex: 1,
  },
  empty: {
    alignItems: "center",
    paddingVertical: 40,
  },
  emptyText: {
    fontSize: 15,
    fontWeight: "600",
    color: GLASS_INK,
  },
  emptySub: {
    fontSize: 13,
    color: GLASS_INK_MUTED,
    marginTop: 4,
    textAlign: "center",
    width: 260,
  },
  errorNoticeWrap: {
    marginHorizontal: 16,
    marginVertical: 12,
    height: 220,
  },
};
