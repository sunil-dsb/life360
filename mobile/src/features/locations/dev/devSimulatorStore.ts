import { create } from "zustand";

import { useLocationStore } from "../store/locationStore";
import type { HistoryPoint, MemberLocation, MemberPresence } from "../types";

export const DEV_DUMMY_PREFIX = "dev-dummy-";

export function isDevDummyUserId(userId?: string | null): boolean {
  return Boolean(__DEV__ && userId && userId.startsWith(DEV_DUMMY_PREFIX));
}

export type DevSimScenario = "mixed" | "same_spot" | "scatter";

export interface DevCoords {
  lat: number;
  lng: number;
}

interface DummyProfile {
  userId: string;
  displayName: string;
  batteryLevel: number;
  isCharging: boolean;
}

const DUMMY_PROFILES: DummyProfile[] = [
  { userId: "dev-dummy-1", displayName: "Riya Sharma", batteryLevel: 84, isCharging: false },
  { userId: "dev-dummy-2", displayName: "Kabir Mehta", batteryLevel: 42, isCharging: true },
  { userId: "dev-dummy-3", displayName: "Neha Verma", batteryLevel: 27, isCharging: false },
  { userId: "dev-dummy-4", displayName: "Arjun Gill", batteryLevel: 91, isCharging: false },
  { userId: "dev-dummy-5", displayName: "Priya Nair", batteryLevel: 63, isCharging: true },
  { userId: "dev-dummy-6", displayName: "Simran Kaur", batteryLevel: 76, isCharging: false },
];

export const DEV_FALLBACK_ANCHOR: DevCoords = { lat: 30.6776, lng: 76.7379 };

function offsetMetersToCoords(
  anchor: DevCoords,
  eastMeters: number,
  northMeters: number,
): DevCoords {
  const latRad = (anchor.lat * Math.PI) / 180;
  const metersPerDegLng = 111_320 * Math.max(0.2, Math.cos(latRad));
  return {
    lat: anchor.lat + northMeters / 111_320,
    lng: anchor.lng + eastMeters / metersPerDegLng,
  };
}

function computeDummyPlacement(
  index: number,
  count: number,
  scenario: DevSimScenario,
  anchor: DevCoords,
  tick: number,
  playing: boolean,
): {
  lat: number;
  lng: number;
  status: MemberLocation["status"];
  speedMps: number;
} {
  const tSec = tick * 0.8;

  if (scenario === "same_spot") {
    const fixedOffsets: [number, number][] = [
      [1.2, 0.8],
      [-1.3, -0.7],
      [2.6, -1.4],
      [-2.8, 1.8],
      [5.5, 4.2],
      [-6.0, 4.5],
    ];
    const isLastMover = playing && index === count - 1 && count >= 2;
    if (isLastMover) {
      // Pace smoothly across ~1m..16m within the same room/building spot.
      const phase = (tSec / 10) * Math.PI * 2;
      const dist = 8 - 7 * Math.cos(phase);
      const pos = offsetMetersToCoords(anchor, dist * 0.8, dist * 0.6);
      return { ...pos, status: "moving", speedMps: 1.4 };
    }
    const [east, north] = fixedOffsets[index % fixedOffsets.length];
    const pos = offsetMetersToCoords(anchor, east, north);
    return { ...pos, status: "idle", speedMps: 0 };
  }

  if (scenario === "scatter") {
    const baseRings: [number, number, number][] = [
      [240, 120, 45],
      [-680, 420, 80],
      [1_850, -1_150, 120],
      [-4_600, -2_900, 180],
      [11_500, 7_200, 260],
      [-28_000, 18_000, 400],
    ];
    const [east0, north0, orbit] = baseRings[index % baseRings.length];
    const angle = playing ? (tSec / (14 + index * 3)) * Math.PI * 2 + index : index;
    const east = east0 + (playing ? Math.cos(angle) * orbit : 0);
    const north = north0 + (playing ? Math.sin(angle) * orbit : 0);
    const pos = offsetMetersToCoords(anchor, east, north);
    const isMoving = playing && index % 2 === 0;
    return { ...pos, status: isMoving ? "moving" : "idle", speedMps: isMoving ? 6.5 : 0 };
  }

  // "mixed": first 2-3 members sit at the exact same spot (1 walks in/out of 50m),
  // remaining members sit in separate spots around the city/region.
  if (index === 0) {
    const pos = offsetMetersToCoords(anchor, 1.5, 1.0);
    return { ...pos, status: "idle", speedMps: 0 };
  }
  if (index === 1) {
    const pos = offsetMetersToCoords(anchor, -1.4, -0.6);
    return { ...pos, status: "idle", speedMps: 0 };
  }
  if (index === 2) {
    // Walks smoothly between 1m (inside the same-spot arc) and 86m down the block.
    const phase = playing ? (tSec / 20) * Math.PI * 2 : 0;
    const dist = 43.5 - 42.5 * Math.cos(phase);
    const pos = offsetMetersToCoords(anchor, dist * 0.72, -dist * 0.68);
    return { ...pos, status: playing ? "moving" : "idle", speedMps: playing ? 4.2 : 0 };
  }

  const outerSpots: [number, number, number][] = [
    [340, 210, 55],
    [-1_650, -980, 90],
    [12_400, -7_800, 220],
  ];
  const [east0, north0, orbit] = outerSpots[(index - 3) % outerSpots.length];
  const angle = playing ? (tSec / 18) * Math.PI * 2 + index : index;
  const east = east0 + (playing ? Math.cos(angle) * orbit : 0);
  const north = north0 + (playing ? Math.sin(angle) * orbit : 0);
  const pos = offsetMetersToCoords(anchor, east, north);
  return { ...pos, status: playing ? "moving" : "idle", speedMps: playing ? 4.5 : 0 };
}

function buildDummyMembers(
  count: number,
  scenario: DevSimScenario,
  anchor: DevCoords,
  tick: number,
  playing: boolean,
): MemberLocation[] {
  const nowIso = new Date().toISOString();
  return DUMMY_PROFILES.slice(0, count).map((profile, idx) => {
    const placement = computeDummyPlacement(idx, count, scenario, anchor, tick, playing);
    return {
      userId: profile.userId,
      displayName: profile.displayName,
      avatarUrl: null,
      lat: placement.lat,
      lng: placement.lng,
      batteryLevel: profile.batteryLevel,
      isCharging: profile.isCharging,
      lastSeenAt: nowIso,
      status: placement.status,
    };
  });
}

function syncDummyMembersToLocationStore(
  enabled: boolean,
  count: number,
  scenario: DevSimScenario,
  anchor: DevCoords | null,
  tick: number,
  playing: boolean,
) {
  if (!__DEV__) return;
  const locStore = useLocationStore.getState();
  if (!enabled || !anchor) {
    locStore.removeDevDummyMembers();
    return;
  }

  const nextDummies = buildDummyMembers(count, scenario, anchor, tick, playing);
  const nextIds = new Set(nextDummies.map((d) => d.userId));
  for (const existing of Object.values(locStore.members)) {
    if (existing && isDevDummyUserId(existing.userId) && !nextIds.has(existing.userId)) {
      locStore.removeMember(existing.userId);
    }
  }
  for (const dummy of nextDummies) {
    locStore.setMember(dummy);
  }
}

interface DevSimulatorState {
  enabled: boolean;
  panelOpen: boolean;
  playing: boolean;
  scenario: DevSimScenario;
  count: number;
  anchor: DevCoords | null;
  tick: number;
  enableWithAnchor: (anchor: DevCoords) => void;
  setAnchor: (anchor: DevCoords) => void;
  setPanelOpen: (open: boolean) => void;
  setPlaying: (playing: boolean) => void;
  setScenario: (scenario: DevSimScenario) => void;
  setCount: (count: number) => void;
  stepSimulation: () => void;
  clearSimulation: () => void;
}

export const useDevSimulatorStore = create<DevSimulatorState>((set, get) => ({
  enabled: false,
  panelOpen: false,
  playing: true,
  scenario: "mixed",
  count: 4,
  anchor: null,
  tick: 0,

  enableWithAnchor: (anchor) => {
    if (!__DEV__) return;
    const { count, scenario, playing } = get();
    set({ enabled: true, anchor, tick: 0 });
    syncDummyMembersToLocationStore(true, count, scenario, anchor, 0, playing);
  },

  setAnchor: (anchor) => {
    if (!__DEV__) return;
    const { enabled, count, scenario, playing } = get();
    set({ anchor, tick: 0 });
    if (enabled) {
      syncDummyMembersToLocationStore(true, count, scenario, anchor, 0, playing);
    }
  },

  setPanelOpen: (panelOpen) => {
    if (!__DEV__) return;
    set({ panelOpen });
  },

  setPlaying: (playing) => {
    if (!__DEV__) return;
    const { enabled, count, scenario, anchor, tick } = get();
    set({ playing });
    if (enabled) {
      syncDummyMembersToLocationStore(true, count, scenario, anchor, tick, playing);
    }
  },

  setScenario: (scenario) => {
    if (!__DEV__) return;
    const { enabled, count, anchor, playing } = get();
    set({ scenario, tick: 0 });
    if (enabled) {
      syncDummyMembersToLocationStore(true, count, scenario, anchor, 0, playing);
    }
  },

  setCount: (nextCount) => {
    if (!__DEV__) return;
    const count = Math.max(1, Math.min(DUMMY_PROFILES.length, nextCount));
    const { enabled, scenario, anchor, tick, playing } = get();
    set({ count });
    if (enabled) {
      syncDummyMembersToLocationStore(true, count, scenario, anchor, tick, playing);
    }
  },

  stepSimulation: () => {
    if (!__DEV__) return;
    const { enabled, playing, count, scenario, anchor, tick } = get();
    if (!enabled || !playing || !anchor) return;
    const nextTick = tick + 1;
    set({ tick: nextTick });
    syncDummyMembersToLocationStore(true, count, scenario, anchor, nextTick, true);
  },

  clearSimulation: () => {
    if (!__DEV__) return;
    set({ enabled: false, panelOpen: false, tick: 0 });
    useLocationStore.getState().removeDevDummyMembers();
  },
}));

export function getDevDummyPresence(userId: string): MemberPresence | null {
  if (!__DEV__ || !isDevDummyUserId(userId)) return null;
  const member = useLocationStore.getState().members[userId];
  const { playing, scenario, tick } = useDevSimulatorStore.getState();
  const idx = DUMMY_PROFILES.findIndex((p) => p.userId === userId);
  const anchor = useDevSimulatorStore.getState().anchor ?? DEV_FALLBACK_ANCHOR;
  const placement =
    idx >= 0
      ? computeDummyPlacement(
          idx,
          useDevSimulatorStore.getState().count,
          scenario,
          anchor,
          tick,
          playing,
        )
      : null;

  return {
    userId,
    status: member?.status ?? placement?.status ?? "idle",
    place: null,
    since: new Date(Date.now() - 18 * 60_000).toISOString(),
    durationMinutes: 18,
    speedMps: placement?.speedMps ?? 0,
    batteryLevel: member?.batteryLevel ?? 80,
    isCharging: member?.isCharging ?? false,
    lastSeenAt: member?.lastSeenAt ?? new Date().toISOString(),
    isStale: false,
  };
}

type DummyStop = { east: number; north: number };

const DUMMY_HOME: DummyStop = { east: 0, north: 0 };
const DUMMY_GYM: DummyStop = { east: 1600, north: -700 };
const DUMMY_OFFICE: DummyStop = { east: -2100, north: 1500 };

export function getDevDummyHistory(userId: string, dayOffset = 0): HistoryPoint[] {
  if (!__DEV__ || !isDevDummyUserId(userId)) return [];
  const member = useLocationStore.getState().members[userId];
  const base: DevCoords = member
    ? { lat: member.lat, lng: member.lng }
    : useDevSimulatorStore.getState().anchor ?? DEV_FALLBACK_ANCHOR;

  const now = new Date();
  const dayStart = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - Math.max(0, Math.round(dayOffset)),
  );
  const nowMs = now.getTime();
  const isToday = dayOffset === 0;

  const raw: {
    minutes: number;
    east: number;
    north: number;
    speedMps: number;
    accuracyMeters: number;
  }[] = [];
  const addStay = (fromMin: number, toMin: number, stop: DummyStop, stepMin = 10) => {
    for (let m = fromMin; m <= toMin; m += stepMin) {
      const jitter = m === fromMin || m === toMin ? 0 : ((m / stepMin) % 2 === 0 ? 9 : -9);
      raw.push({
        minutes: m,
        east: stop.east + jitter,
        north: stop.north - jitter,
        speedMps: 0,
        accuracyMeters: 6 + (m % 5),
      });
    }
  };
  const addMove = (
    fromMin: number,
    toMin: number,
    from: DummyStop,
    to: DummyStop,
    stepMin = 2,
  ) => {
    const eastDelta = to.east - from.east;
    const northDelta = to.north - from.north;
    const distanceMeters = Math.hypot(eastDelta, northDelta);
    const speedMps = distanceMeters / Math.max(1, (toMin - fromMin) * 60);
    for (let m = fromMin + stepMin; m < toMin; m += stepMin) {
      const ratio = (m - fromMin) / (toMin - fromMin);
      raw.push({
        minutes: m,
        east: from.east + eastDelta * ratio,
        north: from.north + northDelta * ratio,
        speedMps,
        accuracyMeters: 12,
      });
    }
  };

  // A normal-looking day: home, gym, office, home.
  addStay(6 * 60 + 30, 8 * 60 + 30, DUMMY_HOME);
  addMove(8 * 60 + 30, 8 * 60 + 50, DUMMY_HOME, DUMMY_GYM);
  addStay(8 * 60 + 50, 9 * 60 + 50, DUMMY_GYM);
  addMove(9 * 60 + 50, 10 * 60 + 15, DUMMY_GYM, DUMMY_OFFICE);
  addStay(10 * 60 + 15, 18 * 60, DUMMY_OFFICE);
  addMove(18 * 60, 18 * 60 + 25, DUMMY_OFFICE, DUMMY_HOME);
  addStay(18 * 60 + 25, 22 * 60, DUMMY_HOME);

  const points: HistoryPoint[] = [];
  const baseId = 90_000 + Math.max(0, Math.round(dayOffset)) * 1000;
  for (const entry of raw) {
    const ms = dayStart.getTime() + entry.minutes * 60_000;
    if (isToday && ms > nowMs) continue;
    const pos = offsetMetersToCoords(base, entry.east, entry.north);
    const isCharging = entry.minutes < 8 * 60 + 30 || entry.minutes >= 18 * 60 + 25;
    const elapsedMin = Math.max(0, entry.minutes - (6 * 60 + 30));
    const batteryLevel = Math.max(24, Math.round(92 - elapsedMin / 22));
    points.push({
      id: baseId + points.length,
      userId,
      lat: pos.lat,
      lng: pos.lng,
      batteryLevel,
      speedMps: entry.speedMps,
      accuracyMeters: entry.accuracyMeters,
      isCharging,
      recordedAt: new Date(ms).toISOString(),
    });
  }
  return points;
}
