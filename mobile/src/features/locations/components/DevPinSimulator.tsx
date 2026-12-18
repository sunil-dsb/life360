import React, { useCallback, useEffect } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";

import { GlassPill, GlassSurface } from "@/shared/components";
import {
  BUTTON_INK_ROSE,
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_INK_ON_PURPLE,
  GLASS_PURPLE,
  buttonHalo,
  glassSurface,
} from "@/shared/theme/glass";
import {
  DEV_FALLBACK_ANCHOR,
  type DevCoords,
  type DevSimScenario,
  useDevSimulatorStore,
} from "../dev/devSimulatorStore";

type DevPinSimulatorProps = {
  topOffset: number;
  resolveAnchor: () => Promise<DevCoords | null>;
  onClearSelectedDummy?: () => void;
};

const SCENARIOS: { id: DevSimScenario; label: string }[] = [
  { id: "mixed", label: "Mixed" },
  { id: "same_spot", label: "Same Spot" },
  { id: "scatter", label: "Scatter" },
];

const TICK_INTERVAL_MS = 800;

/**
 * __DEV__-only floating simulator controls for testing movable dummy members,
 * same-spot threaded arcs, and city/state zoom separation without touching Supabase.
 */
export function DevPinSimulator({
  topOffset,
  resolveAnchor,
  onClearSelectedDummy,
}: DevPinSimulatorProps) {
  const {
    enabled,
    panelOpen,
    playing,
    scenario,
    count,
    enableWithAnchor,
    setAnchor,
    setPanelOpen,
    setPlaying,
    setScenario,
    setCount,
    stepSimulation,
    clearSimulation,
  } = useDevSimulatorStore();

  useEffect(() => {
    if (!__DEV__ || !enabled || !playing) return undefined;
    const id = setInterval(() => {
      stepSimulation();
    }, TICK_INTERVAL_MS);
    return () => clearInterval(id);
  }, [enabled, playing, stepSimulation]);

  const handleOpenOrStart = useCallback(() => {
    if (!__DEV__) return;
    if (!enabled) {
      void (async () => {
        const anchor = (await resolveAnchor()) ?? DEV_FALLBACK_ANCHOR;
        enableWithAnchor(anchor);
        setPanelOpen(true);
      })();
      return;
    }
    setPanelOpen(true);
  }, [enabled, resolveAnchor, enableWithAnchor, setPanelOpen]);

  const handleReanchorHere = useCallback(() => {
    if (!__DEV__) return;
    void (async () => {
      const anchor = (await resolveAnchor()) ?? DEV_FALLBACK_ANCHOR;
      setAnchor(anchor);
    })();
  }, [resolveAnchor, setAnchor]);

  const handleStop = useCallback(() => {
    onClearSelectedDummy?.();
    clearSimulation();
  }, [onClearSelectedDummy, clearSimulation]);

  if (!__DEV__) return null;

  if (!panelOpen) {
    return (
      <View style={[styles.collapsedWrap, { top: topOffset }]}>
        <GlassPill
          onPress={handleOpenOrStart}
          accessibilityLabel="Dev member simulator"
          style={styles.collapsedPill}
        >
          <Ionicons
            name="flask-outline"
            size={14}
            color={enabled ? GLASS_PURPLE : GLASS_INK_MUTED}
          />
          <Text style={[styles.collapsedText, enabled && styles.collapsedTextActive]}>
            {enabled ? `Sim · ${count}${playing ? " ▶" : " ⏸"}` : "Dev Sim"}
          </Text>
        </GlassPill>
      </View>
    );
  }

  return (
    <View style={[styles.panelWrap, buttonHalo("secondary"), { top: topOffset }]}>
      <GlassSurface style={[glassSurface(), styles.panelSurface]} tint="default">
        <View style={styles.panelHeader}>
          <View style={styles.titleRow}>
            <Ionicons name="flask-outline" size={14} color={GLASS_PURPLE} />
            <Text style={styles.title}>Dev Members</Text>
          </View>
          <View style={styles.headerActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Move dummy anchor here"
              onPress={handleReanchorHere}
              style={styles.hereChip}
            >
              <Ionicons name="locate-outline" size={12} color={GLASS_PURPLE} />
              <Text style={styles.hereText}>Here</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Collapse dev simulator"
              hitSlop={8}
              onPress={() => setPanelOpen(false)}
              style={styles.collapseBtn}
            >
              <Ionicons name="chevron-up" size={16} color={GLASS_INK_MUTED} />
            </Pressable>
          </View>
        </View>

        <View style={styles.scenarioRow}>
          {SCENARIOS.map((item) => {
            const active = scenario === item.id;
            return (
              <Pressable
                key={item.id}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => setScenario(item.id)}
                style={[styles.scenarioPill, active && styles.scenarioPillActive]}
              >
                <Text
                  style={[styles.scenarioText, active && styles.scenarioTextActive]}
                >
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View style={styles.controlsRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={playing ? "Pause movement" : "Play movement"}
            onPress={() => setPlaying(!playing)}
            style={[styles.playBtn, playing && styles.playBtnActive]}
          >
            <Ionicons
              name={playing ? "pause" : "play"}
              size={13}
              color={playing ? GLASS_INK_ON_PURPLE : GLASS_INK}
            />
            <Text style={[styles.playText, playing && styles.playTextActive]}>
              {playing ? "Moving" : "Paused"}
            </Text>
          </Pressable>

          <View style={styles.stepper}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Decrease dummy members"
              hitSlop={6}
              onPress={() => setCount(count - 1)}
              style={styles.stepBtn}
            >
              <Ionicons name="remove" size={14} color={GLASS_INK} />
            </Pressable>
            <Text style={styles.countText}>{count}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Increase dummy members"
              hitSlop={6}
              onPress={() => setCount(count + 1)}
              style={styles.stepBtn}
            >
              <Ionicons name="add" size={14} color={GLASS_INK} />
            </Pressable>
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Stop and clear dummy members"
            onPress={handleStop}
            style={styles.stopBtn}
          >
            <Text style={styles.stopText}>Off</Text>
          </Pressable>
        </View>
      </GlassSurface>
    </View>
  );
}

const styles = StyleSheet.create({
  collapsedWrap: {
    position: "absolute",
    left: 16,
    zIndex: 10,
  },
  collapsedPill: {
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  collapsedText: {
    fontSize: 12,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
  },
  collapsedTextActive: {
    color: GLASS_PURPLE,
  },
  panelWrap: {
    position: "absolute",
    left: 16,
    width: 248,
    borderRadius: 16,
    zIndex: 10,
  },
  panelSurface: {
    padding: 10,
    borderRadius: 16,
    backgroundColor: "rgba(255, 255, 255, 0.90)",
    gap: 8,
  },
  panelHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  title: {
    fontSize: 12,
    fontWeight: "700",
    color: GLASS_INK,
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  hereChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: "rgba(124, 58, 237, 0.12)",
  },
  hereText: {
    fontSize: 11,
    fontWeight: "600",
    color: GLASS_PURPLE,
  },
  collapseBtn: {
    padding: 2,
  },
  scenarioRow: {
    flexDirection: "row",
    gap: 5,
  },
  scenarioPill: {
    flex: 1,
    paddingVertical: 5,
    borderRadius: 10,
    backgroundColor: "rgba(36, 0, 71, 0.06)",
    alignItems: "center",
  },
  scenarioPillActive: {
    backgroundColor: GLASS_PURPLE,
  },
  scenarioText: {
    fontSize: 11,
    fontWeight: "600",
    color: GLASS_INK,
  },
  scenarioTextActive: {
    color: GLASS_INK_ON_PURPLE,
  },
  controlsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
  },
  playBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 10,
    backgroundColor: "rgba(36, 0, 71, 0.06)",
  },
  playBtnActive: {
    backgroundColor: GLASS_PURPLE,
  },
  playText: {
    fontSize: 11,
    fontWeight: "600",
    color: GLASS_INK,
  },
  playTextActive: {
    color: GLASS_INK_ON_PURPLE,
  },
  stepper: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(36, 0, 71, 0.06)",
    borderRadius: 10,
    paddingHorizontal: 4,
    paddingVertical: 3,
    gap: 6,
  },
  stepBtn: {
    paddingHorizontal: 4,
    paddingVertical: 2,
  },
  countText: {
    fontSize: 12,
    fontWeight: "700",
    color: GLASS_INK,
    minWidth: 14,
    textAlign: "center",
  },
  stopBtn: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 10,
    backgroundColor: "rgba(200, 30, 66, 0.12)",
  },
  stopText: {
    fontSize: 11,
    fontWeight: "700",
    color: BUTTON_INK_ROSE,
  },
});

DevPinSimulator.displayName = "DevPinSimulator";
