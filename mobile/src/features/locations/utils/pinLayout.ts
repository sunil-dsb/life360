/**
 * Screen-space layout for member pins.
 *
 * Member pins are native views fixed at their real coordinates, so members
 * at (nearly) the same spot stack on top of each other and only the top
 * pin can ever be tapped. This module works out, from projected pixel
 * positions, which pins collide:
 *
 * - 2-4 colliding pins fan into a horizontal row centred on their true
 *   location (each pin gets a dp offset; a leader stem is drawn back to
 *   the member's real coordinate).
 * - 5+ colliding pins collapse into a single cluster pin; the caller
 *   renders a picker so every member stays reachable.
 *
 * Everything here is pure and unit-testable: input is projected anchor
 * pixels (MapRef.project(), in dp), output is dp offsets per user.
 */
import { PIN_HEIGHT, PIN_WIDTH } from "../components/MemberPin";

/** A member pin's projected anchor point (tip), in map-view dp. */
export interface ProjectedPin {
  userId: string;
  lng: number;
  lat: number;
  /** Projected x of the member's true coordinate, dp. */
  x: number;
  /** Projected y of the member's true coordinate, dp. */
  y: number;
}

/** Displacement (dp) applied to a pin relative to its true anchor. */
export interface PinOffset {
  x: number;
  y: number;
}

export interface PinCluster {
  /** Stable id derived from the sorted member ids. */
  id: string;
  memberIds: string[];
  /** Centroid of the members' true anchors, dp. */
  x: number;
  y: number;
}

export interface PinLayoutResult {
  /** Per-user dp offset for fanned pins (absent/zero = on its true spot). */
  offsets: Record<string, PinOffset>;
  clusters: PinCluster[];
  /** userId -> cluster id, for members rendered inside a cluster pin. */
  clusteredUserIds: Record<string, string>;
}

/** Groups of this size or larger collapse into one cluster pin. */
export const CLUSTER_THRESHOLD = 5;
/** Horizontal gap (dp) kept between fanned pins. */
export const FAN_GAP = 6;
/** Screen-edge margin (dp) the fanned row must stay inside. */
export const FAN_SCREEN_MARGIN = 8;
/** Extra padding (dp) around each pin used for collision detection. */
const COLLISION_PAD = 3;

interface PinRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

function pinRect(x: number, y: number): PinRect {
  // Anchor is "bottom": the anchor pixel is the pin tip. The disc occupies
  // [y - PIN_HEIGHT, y], centred horizontally on x.
  return {
    left: x - PIN_WIDTH / 2 - COLLISION_PAD,
    right: x + PIN_WIDTH / 2 + COLLISION_PAD,
    top: y - PIN_HEIGHT - COLLISION_PAD,
    bottom: y + COLLISION_PAD,
  };
}

function rectsOverlap(a: PinRect, b: PinRect): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

/**
 * Computes fan offsets and clusters for a set of projected pins.
 * Deterministic: members are processed in userId order, so a given set of
 * positions always yields the same layout.
 */
export function computePinLayout(pins: ProjectedPin[], screenWidth: number): PinLayoutResult {
  const offsets: Record<string, PinOffset> = {};
  const clusters: PinCluster[] = [];
  const clusteredUserIds: Record<string, string> = {};

  const sorted = [...pins].sort((a, b) => (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0));
  const rects = sorted.map((p) => pinRect(p.x, p.y));

  // Union-find over colliding pins.
  const parent = sorted.map((_, i) => i);
  const find = (i: number): number => {
    let root = i;
    while (parent[root] !== root) root = parent[root];
    while (parent[i] !== root) {
      const next = parent[i];
      parent[i] = root;
      i = next;
    }
    return root;
  };
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      if (rectsOverlap(rects[i], rects[j])) {
        const ri = find(i);
        const rj = find(j);
        if (ri !== rj) parent[Math.max(ri, rj)] = Math.min(ri, rj);
      }
    }
  }

  const groups = new Map<number, number[]>();
  sorted.forEach((_, i) => {
    const root = find(i);
    const group = groups.get(root);
    if (group) group.push(i);
    else groups.set(root, [i]);
  });

  for (const group of groups.values()) {
    if (group.length === 1) {
      offsets[sorted[group[0]].userId] = { x: 0, y: 0 };
      continue;
    }

    if (group.length >= CLUSTER_THRESHOLD) {
      const memberIds = group.map((i) => sorted[i].userId);
      const id = memberIds.join(":");
      const cx = group.reduce((sum, i) => sum + sorted[i].x, 0) / group.length;
      const cy = group.reduce((sum, i) => sum + sorted[i].y, 0) / group.length;
      clusters.push({ id, memberIds, x: cx, y: cy });
      for (const userId of memberIds) {
        clusteredUserIds[userId] = id;
        offsets[userId] = { x: 0, y: 0 };
      }
      continue;
    }

    // 2..CLUSTER_THRESHOLD-1 pins: fan into a centred horizontal row.
    const members = group.map((i) => sorted[i]);
    const centroidX = members.reduce((sum, m) => sum + m.x, 0) / members.length;
    const maxFitSpacing =
      members.length > 1
        ? (screenWidth - FAN_SCREEN_MARGIN * 2 - PIN_WIDTH) / (members.length - 1)
        : 0;
    const spacing = Math.max(PIN_WIDTH, Math.min(PIN_WIDTH + FAN_GAP, maxFitSpacing));
    const span = (members.length - 1) * spacing;

    // Keep the whole fanned row on screen by shifting it as one block.
    let shift = 0;
    const leftEdge = centroidX - span / 2 - PIN_WIDTH / 2;
    const rightEdge = centroidX + span / 2 + PIN_WIDTH / 2;
    if (leftEdge < FAN_SCREEN_MARGIN) shift = FAN_SCREEN_MARGIN - leftEdge;
    else if (rightEdge > screenWidth - FAN_SCREEN_MARGIN)
      shift = screenWidth - FAN_SCREEN_MARGIN - rightEdge;
    // If the row is still wider than the screen, centre it on the screen
    // so both ends stay as reachable as possible.
    if (leftEdge + shift < FAN_SCREEN_MARGIN) shift = FAN_SCREEN_MARGIN - leftEdge;

    members.forEach((m, idx) => {
      offsets[m.userId] = {
        x: -span / 2 + idx * spacing + shift,
        y: 0,
      };
    });
  }

  return { offsets, clusters, clusteredUserIds };
}

/** One leader stem: from a member's true coordinate to their displayed pin. */
export interface LeaderLine {
  userId: string;
  from: [number, number]; // [lng, lat] of the true coordinate
  to: [number, number]; // [lng, lat] of the displayed pin tip
}

/** Builds a GeoJSON line collection for the leader stems. */
export function buildLeaderLinesFeatureCollection(lines: LeaderLine[]): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: lines.map((line) => ({
      type: "Feature" as const,
      properties: { userId: line.userId },
      geometry: {
        type: "LineString" as const,
        coordinates: [line.from, line.to],
      },
    })),
  };
}
