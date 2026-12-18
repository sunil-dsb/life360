/**
 * Screen-space layout and Bezier thread builders for member pins.
 *
 * Below `SAME_SPOT_PEEK_MIN_ZOOM` (14.5), every pin keeps zero offset so pins
 * sit directly on their true GPS spots and overlap naturally at city/state scale.
 *
 * At street/building zoom (`>= 14.5`), colliding same-spot members (<= 50m)
 * fan smoothly into a symmetric upward arc above their shared spot in locked
 * `userId` order. Each fanned member keeps an individual GPS ground pinpoint dot
 * connected via a non-crossing quadratic Bezier stem up to their tail-free avatar pill.
 */
import { haversineMeters } from "./geo";
import { PIN_OUTER, PIN_WIDTH } from "../components/MemberPin";

/** A member pin's projected anchor point (tip / ground dot), in map-view dp. */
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
  id: string;
  memberIds: string[];
  x: number;
  y: number;
}

export interface ThreadedPinPlacement {
  userId: string;
  rawLngLat: [number, number];
  /** Projected screen spot of the raw GPS point, dp. */
  rawPx: { x: number; y: number };
  /** Target screen spot of the ground pinpoint dot, dp. */
  dotPx: { x: number; y: number };
  /** Target screen position of the avatar card's bottom-center thread anchor, dp. */
  attachPx: { x: number; y: number };
  /** Offset (dp) applied to <MemberPin> relative to rawPx. */
  offset: PinOffset;
}

export interface PinLayoutResult {
  /** Per-user dp offset for co-located pins (absent/zero = on its true spot). */
  offsets: Record<string, PinOffset>;
  /** Full placement details for members that are fanned & threaded. */
  threaded: Record<string, ThreadedPinPlacement>;
  clusters: PinCluster[];
  clusteredUserIds: Record<string, string>;
}

/** Distance in meters treated as the same room/building/spot. */
export const SAME_SPOT_METERS = 50;
/**
 * Map zoom threshold at or above which co-located pins fan out with threads.
 * Below this zoom, pins sit at their true GPS coordinates and overlap naturally.
 */
export const SAME_SPOT_PEEK_MIN_ZOOM = 14.5;
/** Screen-space distance (dp) below which same-spot members collide and fan out. */
const SAME_SPOT_OVERLAP_DP = 56;
/** Minimum screen-space separation (dp) between two ground pinpoint dots. */
const DOT_COLLISION_DP = 12;
const DOT_MICRO_STEP_DP = 14;
/** Screen-edge margins (dp) that fanned avatars stay inside. */
export const FAN_SCREEN_MARGIN = 10;
export const FAN_TOP_MARGIN = 124;

/** Horizontal target clearance between fanned avatars along the arc, dp. */
const ARC_SLOT_CLEARANCE = PIN_WIDTH + 14; // 82dp
const ARC_MIN_STEM_RISE = 46;
const ARC_TIER_LIFT = 54;
const ARC_MAX_HEIGHT = 176;

function compareUserIds(a: { userId: string }, b: { userId: string }): number {
  return a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0;
}

function isSameSpotOverlap(a: ProjectedPin, b: ProjectedPin): boolean {
  const screenDist = Math.hypot(a.x - b.x, a.y - b.y);
  if (screenDist >= SAME_SPOT_OVERLAP_DP) return false;
  return haversineMeters(a.lat, a.lng, b.lat, b.lng) <= SAME_SPOT_METERS;
}

/**
 * Computes symmetric micro-offsets (dp) for ground pinpoint dots so threads from
 * users within ~1–4m (< 12dp on screen) clearly terminate at distinct dots
 * without ever crossing each other's left-to-right slots.
 */
function computeGroundDotPositions(
  members: ProjectedPin[],
): { x: number; y: number }[] {
  const dots = members.map((m) => ({ x: m.x, y: m.y }));
  if (members.length < 2) return dots;

  let hasCloseDots = false;
  for (let i = 0; i < dots.length && !hasCloseDots; i++) {
    for (let j = i + 1; j < dots.length; j++) {
      if (Math.hypot(dots[i].x - dots[j].x, dots[i].y - dots[j].y) < DOT_COLLISION_DP) {
        hasCloseDots = true;
        break;
      }
    }
  }
  if (!hasCloseDots) return dots;

  const centroidX = dots.reduce((s, d) => s + d.x, 0) / dots.length;
  const centroidY = dots.reduce((s, d) => s + d.y, 0) / dots.length;
  const span = (dots.length - 1) * DOT_MICRO_STEP_DP;
  return dots.map((_, idx) => ({
    x: centroidX - span / 2 + idx * DOT_MICRO_STEP_DP,
    y: centroidY,
  }));
}

/**
 * Computes non-crossing upward-arc attachment positions above the ground dots.
 * Keeps `idx` order strictly monotonic left-to-right (matching `dots`) so stems
 * radiate outward like a clean fan with zero line crossings.
 */
function computeUpwardArcTargets(
  dots: { x: number; y: number }[],
  screenWidth: number,
  topMargin: number,
): { x: number; y: number }[] {
  const n = dots.length;
  const centroidX = dots.reduce((s, d) => s + d.x, 0) / n;
  const centroidY = dots.reduce((s, d) => s + d.y, 0) / n;

  const usableHalfWidth = Math.max(42, (screenWidth - FAN_SCREEN_MARGIN * 2 - PIN_WIDTH) / 2);
  const idealHalfSpan = ((n - 1) * ARC_SLOT_CLEARANCE) / 2;
  const halfSpan = Math.min(idealHalfSpan, usableHalfWidth);

  const slotWidth = n > 1 ? (halfSpan * 2) / (n - 1) : 0;
  // When horizontal spacing gets tight (3+ members on a phone screen), lift inner
  // pins along a symmetric parabola so adjacent avatars never touch.
  const tightness = Math.max(0, 1 - slotWidth / ARC_SLOT_CLEARANCE);
  const archLift =
    n <= 2
      ? 0
      : Math.min(
          ARC_MAX_HEIGHT - ARC_MIN_STEM_RISE,
          ARC_TIER_LIFT + tightness * 56 + (n >= 4 ? 18 : 0),
        );

  const rawTargets = dots.map((_, idx) => {
    const u = n === 1 ? 0 : (idx / (n - 1)) * 2 - 1; // [-1 .. +1]
    const x = centroidX + u * halfSpan;
    const parabolicLift = archLift * (1 - u * u);
    const y = centroidY - ARC_MIN_STEM_RISE - parabolicLift;
    return { x, y };
  });

  // Clamp horizontally inside screen bounds as one cohesive rigid group.
  const minX = Math.min(...rawTargets.map((p) => p.x)) - PIN_WIDTH / 2;
  const maxX = Math.max(...rawTargets.map((p) => p.x)) + PIN_WIDTH / 2;
  let shiftX = 0;
  if (minX < FAN_SCREEN_MARGIN) {
    shiftX = FAN_SCREEN_MARGIN - minX;
  } else if (maxX > screenWidth - FAN_SCREEN_MARGIN) {
    shiftX = screenWidth - FAN_SCREEN_MARGIN - maxX;
  }
  if (minX + shiftX < FAN_SCREEN_MARGIN) {
    shiftX = FAN_SCREEN_MARGIN - minX;
  }

  // Ensure the tallest avatar clears the top header cleanly.
  const threadedPinHeight = PIN_OUTER - 6 + 20;
  const minTopY = Math.min(...rawTargets.map((p) => p.y)) - threadedPinHeight;
  const shiftY = minTopY < topMargin ? topMargin - minTopY : 0;

  return rawTargets.map((p) => ({
    x: p.x + shiftX,
    y: p.y + shiftY,
  }));
}

/**
 * Computes upward arc offsets and ground dot coordinates for co-located pins at
 * street zoom (`zoom >= SAME_SPOT_PEEK_MIN_ZOOM`).
 */
export function computePinLayout(
  pins: ProjectedPin[],
  screenWidth: number,
  zoom?: number,
  topMargin: number = FAN_TOP_MARGIN,
): PinLayoutResult {
  if ((zoom != null && zoom < SAME_SPOT_PEEK_MIN_ZOOM) || pins.length < 2) {
    return { offsets: {}, threaded: {}, clusters: [], clusteredUserIds: {} };
  }

  const offsets: Record<string, PinOffset> = {};
  const threaded: Record<string, ThreadedPinPlacement> = {};
  const sorted = [...pins].sort(compareUserIds);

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
      if (isSameSpotOverlap(sorted[i], sorted[j])) {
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
      const lone = sorted[group[0]];
      offsets[lone.userId] = { x: 0, y: 0 };
      continue;
    }

    // Preserve deterministic `userId` order (`sorted` is already sorted by userId)
    // so co-located pins never swap left/right across GPS drift or zoom steps.
    const members = group.map((i) => sorted[i]);
    const dotPositions = computeGroundDotPositions(members);
    const attachPositions = computeUpwardArcTargets(dotPositions, screenWidth, topMargin);

    members.forEach((m, idx) => {
      const dotPx = dotPositions[idx];
      const attachPx = attachPositions[idx];
      const offset: PinOffset = {
        x: Math.round((attachPx.x - m.x) * 10) / 10,
        y: Math.round((attachPx.y - m.y) * 10) / 10,
      };
      offsets[m.userId] = offset;
      threaded[m.userId] = {
        userId: m.userId,
        rawLngLat: [m.lng, m.lat],
        rawPx: { x: m.x, y: m.y },
        dotPx,
        attachPx,
        offset,
      };
    });
  }

  return { offsets, threaded, clusters: [], clusteredUserIds: {} };
}

export interface ActiveThreadEndpoint {
  userId: string;
  dotLngLat: [number, number];
  attachLngLat: [number, number];
  isSelected: boolean;
}

const EMPTY_COLLECTION: GeoJSON.FeatureCollection = {
  type: "FeatureCollection",
  features: [],
};

/**
 * Samples a quadratic Bezier stem that rises smoothly out of the ground dot
 * and curves into the bottom-center of the avatar pill.
 */
export function sampleQuadraticBezier(
  from: [number, number],
  to: [number, number],
  segments = 14,
): [number, number][] {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const ctrlLng = from[0] + dx * 0.08;
  const ctrlLat = from[1] + dy * 0.58;

  const coords: [number, number][] = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const u = 1 - t;
    coords.push([
      u * u * from[0] + 2 * u * t * ctrlLng + t * t * to[0],
      u * u * from[1] + 2 * u * t * ctrlLat + t * t * to[1],
    ]);
  }
  return coords;
}

/**
 * Builds GeoJSON LineString & Point collections for MapLibre's GL thread and
 * ground pinpoint layers.
 */
export function buildThreadGeoJson(endpoints: ActiveThreadEndpoint[]): {
  lines: GeoJSON.FeatureCollection;
  dots: GeoJSON.FeatureCollection;
} {
  if (endpoints.length === 0) {
    return { lines: EMPTY_COLLECTION, dots: EMPTY_COLLECTION };
  }

  const lineFeatures: GeoJSON.Feature[] = endpoints.map((ep) => ({
    type: "Feature" as const,
    properties: {
      userId: ep.userId,
      selected: ep.isSelected ? 1 : 0,
    },
    geometry: {
      type: "LineString" as const,
      coordinates: sampleQuadraticBezier(ep.dotLngLat, ep.attachLngLat),
    },
  }));

  const dotFeatures: GeoJSON.Feature[] = endpoints.map((ep) => ({
    type: "Feature" as const,
    properties: {
      userId: ep.userId,
      selected: ep.isSelected ? 1 : 0,
    },
    geometry: {
      type: "Point" as const,
      coordinates: ep.dotLngLat,
    },
  }));

  return {
    lines: { type: "FeatureCollection", features: lineFeatures },
    dots: { type: "FeatureCollection", features: dotFeatures },
  };
}
