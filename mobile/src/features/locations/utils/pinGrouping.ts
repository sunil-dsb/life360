/**
 * Pure screen-space pin grouping, tap-zoom vs. fan-out classification,
 * and ring geometry helpers. No React Native UI or native MapLibre imports so
 * every rule stays fast and unit-testable.
 */

export interface GroupablePin {
  userId: string;
  lng: number;
  lat: number;
  /** Projected horizontal coordinate in screen dp. */
  x: number;
  /** Projected vertical coordinate in screen dp. */
  y: number;
}

export interface PinClusterGroup<T extends GroupablePin = GroupablePin> {
  id: string;
  members: T[];
  centerLngLat: [number, number];
  screenPoint: { x: number; y: number };
}

export interface GroupingResult<T extends GroupablePin = GroupablePin> {
  /** Ungrouped pins (normal pins followed by excluded priority pins on top). */
  singles: T[];
  /** Groups of 2+ co-located pins within thresholdDp. */
  clusters: PinClusterGroup<T>[];
}

export type ClusterTapAction =
  | {
      type: "zoom";
      center: [number, number];
      zoom: number;
    }
  | {
      type: "fan";
      center: [number, number];
    };

export interface FanRingSlot {
  index: number;
  dx: number;
  dy: number;
  angle: number;
}

export interface FanRingGeometry {
  radius: number;
  slots: FanRingSlot[];
}

/** Merge threshold in screen dp (~finger-width). */
export const GROUP_THRESHOLD_DP = 44;
/** Max useful zoom level when checking if overlapping spots can separate. */
export const MAX_CLUSTER_ZOOM = 17;
/** Target separation (dp) used when computing ease-in zoom for distinct spots. */
export const SEPARATION_TARGET_DP = 56;
/** Maximum overlapping avatars rendered inside a single cluster marker. */
export const MAX_CLUSTER_AVATARS = 3;

const TILE_DP = 512;
const FAN_BASE_RADIUS_DP = 76;
const FAN_MAX_RADIUS_DP = 136;
const FAN_MIN_RADIUS_DP = 58;
const FAN_SCREEN_MARGIN_DP = 12;
const FAN_AVATAR_FOOTPRINT_DP = 72;
const FAN_SLOT_ARC_DP = 88;
export const FAN_HALF_CARD_WIDTH_DP = 54;
export const FAN_TOP_EXTENT_DP = 38;
export const FAN_BOTTOM_EXTENT_DP = 52;

function compareUserIds(a: { userId: string }, b: { userId: string }): number {
  return a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0;
}

/**
 * Mercator dp projection matching MapLibre GL Native's 512dp world tile scale.
 */
export function mercatorProjectDp(
  lng: number,
  lat: number,
  zoom: number,
): { x: number; y: number } {
  const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const sinLat = Math.sin((clampedLat * Math.PI) / 180);
  const worldSize = TILE_DP * Math.pow(2, zoom);
  return {
    x: ((lng + 180) / 360) * worldSize,
    y: (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * worldSize,
  };
}

/**
 * Single-pass greedy screen-space clustering.
 *
 * Excluded IDs (selected member, active urgent SOS alerts) are never grouped and
 * are appended last in `singles` so they always render on top.
 */
export function groupProjectedPins<T extends GroupablePin>(
  pins: readonly T[],
  options?: {
    thresholdDp?: number;
    excludeUserIds?: ReadonlySet<string>;
  },
): GroupingResult<T> {
  const thresholdDp = options?.thresholdDp ?? GROUP_THRESHOLD_DP;
  const excludeUserIds = options?.excludeUserIds;

  const candidates: T[] = [];
  const prioritySingles: T[] = [];

  for (const pin of pins) {
    if (excludeUserIds?.has(pin.userId)) {
      prioritySingles.push(pin);
    } else if (!Number.isFinite(pin.x) || !Number.isFinite(pin.y)) {
      // Never let an offscreen/unprojected NaN coordinate corrupt a cluster centroid.
      candidates.push(pin);
    } else {
      candidates.push(pin);
    }
  }

  candidates.sort(compareUserIds);
  prioritySingles.sort(compareUserIds);

  type Bucket = {
    members: T[];
    centroidX: number;
    centroidY: number;
    sumLng: number;
    sumLat: number;
  };

  const buckets: Bucket[] = [];

  for (const pin of candidates) {
    if (!Number.isFinite(pin.x) || !Number.isFinite(pin.y)) {
      buckets.push({
        members: [pin],
        centroidX: pin.x,
        centroidY: pin.y,
        sumLng: pin.lng,
        sumLat: pin.lat,
      });
      continue;
    }

    let bestBucket: Bucket | null = null;
    let bestDist = Infinity;

    for (const bucket of buckets) {
      if (!Number.isFinite(bucket.centroidX) || !Number.isFinite(bucket.centroidY)) {
        continue;
      }
      const dist = Math.hypot(pin.x - bucket.centroidX, pin.y - bucket.centroidY);
      if (dist < thresholdDp && dist < bestDist) {
        bestDist = dist;
        bestBucket = bucket;
      }
    }

    if (bestBucket) {
      bestBucket.members.push(pin);
      const count = bestBucket.members.length;
      bestBucket.centroidX =
        (bestBucket.centroidX * (count - 1) + pin.x) / count;
      bestBucket.centroidY =
        (bestBucket.centroidY * (count - 1) + pin.y) / count;
      bestBucket.sumLng += pin.lng;
      bestBucket.sumLat += pin.lat;
    } else {
      buckets.push({
        members: [pin],
        centroidX: pin.x,
        centroidY: pin.y,
        sumLng: pin.lng,
        sumLat: pin.lat,
      });
    }
  }

  const ordinarySingles: T[] = [];
  const clusters: PinClusterGroup<T>[] = [];

  for (const bucket of buckets) {
    if (bucket.members.length === 1) {
      ordinarySingles.push(bucket.members[0]);
      continue;
    }
    const count = bucket.members.length;
    clusters.push({
      id: `group:${bucket.members.map((m) => m.userId).join("|")}`,
      members: bucket.members,
      centerLngLat: [bucket.sumLng / count, bucket.sumLat / count],
      screenPoint: { x: bucket.centroidX, y: bucket.centroidY },
    });
  }

  return {
    singles: [...ordinarySingles, ...prioritySingles],
    clusters,
  };
}

/**
 * Decides whether tapping a group should ease the camera in (~500ms) to
 * separate distinct positions or open the animated ring fan-out over the same spot.
 */
export function computeTapActionForCluster(
  members: readonly { lng: number; lat: number }[],
  currentZoom: number,
  options?: {
    thresholdDp?: number;
    maxUsefulZoom?: number;
    separationTargetDp?: number;
  },
): ClusterTapAction {
  const thresholdDp = options?.thresholdDp ?? GROUP_THRESHOLD_DP;
  const maxUsefulZoom = options?.maxUsefulZoom ?? MAX_CLUSTER_ZOOM;
  const separationTargetDp = options?.separationTargetDp ?? SEPARATION_TARGET_DP;

  if (members.length === 0) {
    return { type: "fan", center: [0, 0] };
  }

  let minLng = Infinity;
  let maxLng = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  let sumLng = 0;
  let sumLat = 0;
  for (const m of members) {
    if (m.lng < minLng) minLng = m.lng;
    if (m.lng > maxLng) maxLng = m.lng;
    if (m.lat < minLat) minLat = m.lat;
    if (m.lat > maxLat) maxLat = m.lat;
    sumLng += m.lng;
    sumLat += m.lat;
  }
  const zoomCenter: [number, number] = [
    (minLng + maxLng) / 2,
    (minLat + maxLat) / 2,
  ];
  const fanCenter: [number, number] = [
    sumLng / members.length,
    sumLat / members.length,
  ];
  const safeCurrentZoom = Number.isFinite(currentZoom) ? currentZoom : 15;

  // Already at or past max useful zoom: never zoom backwards or stall on chained clusters.
  if (safeCurrentZoom >= maxUsefulZoom - 0.15) {
    return { type: "fan", center: fanCenter };
  }

  const projectedMax = members.map((m) =>
    mercatorProjectDp(m.lng, m.lat, maxUsefulZoom),
  );
  let maxPairDistAtMaxZoom = 0;
  for (let i = 0; i < projectedMax.length; i++) {
    for (let j = i + 1; j < projectedMax.length; j++) {
      const dist = Math.hypot(
        projectedMax[i].x - projectedMax[j].x,
        projectedMax[i].y - projectedMax[j].y,
      );
      if (dist > maxPairDistAtMaxZoom) {
        maxPairDistAtMaxZoom = dist;
      }
    }
  }

  // Still overlapping at max useful zoom (~17): same physical spot -> open fan ring.
  if (maxPairDistAtMaxZoom < thresholdDp) {
    return { type: "fan", center: fanCenter };
  }

  // Compute zoom level where the widest spread reaches comfortable visibility (~96dp)
  // while guaranteeing at least `separationTargetDp` (> thresholdDp) separation.
  const desiredSpreadDp = Math.max(separationTargetDp, 96);
  const zoomDeltaFromMax = Math.log2(desiredSpreadDp / maxPairDistAtMaxZoom);
  const rawTargetZoom = maxUsefulZoom + zoomDeltaFromMax;
  const minStepZoom = Math.min(maxUsefulZoom, safeCurrentZoom + 1.1);
  const zoom = Math.min(
    maxUsefulZoom,
    Math.max(minStepZoom, Math.round(rawTargetZoom * 100) / 100),
  );

  // Guard against negligible zoom deltas (e.g. currentZoom = 16.8 -> 17.0).
  if (zoom <= safeCurrentZoom + 0.15) {
    return { type: "fan", center: fanCenter };
  }

  return { type: "zoom", center: zoomCenter, zoom };
}

/**
 * Computes ring radius and evenly spaced relative (dx, dy) offsets for the
 * fan-out overlay. Grows the ring radius with count so avatars never touch.
 */
export function computeFanRingGeometry(
  count: number,
  options?: {
    screenWidth?: number;
    availableHeight?: number;
  },
): FanRingGeometry {
  if (count <= 0) {
    return { radius: FAN_BASE_RADIUS_DP, slots: [] };
  }

  const minRadiusByCircumference = (count * FAN_SLOT_ARC_DP) / (2 * Math.PI);
  const growthRadius =
    count <= 3 ? FAN_BASE_RADIUS_DP : FAN_BASE_RADIUS_DP + (count - 3) * 10;
  let radius = Math.max(growthRadius, minRadiusByCircumference);

  const screenWidth = options?.screenWidth;
  const maxAllowedByScreen =
    screenWidth != null && screenWidth > 0
      ? Math.max(
          FAN_MIN_RADIUS_DP,
          (screenWidth - FAN_SCREEN_MARGIN_DP * 2 - FAN_AVATAR_FOOTPRINT_DP) / 2,
        )
      : FAN_MAX_RADIUS_DP;

  const availableHeight = options?.availableHeight;
  const maxAllowedByHeight =
    availableHeight != null && availableHeight > 0
      ? Math.max(
          FAN_MIN_RADIUS_DP,
          (availableHeight - FAN_TOP_EXTENT_DP - FAN_BOTTOM_EXTENT_DP) / 2,
        )
      : FAN_MAX_RADIUS_DP;

  radius = Math.round(
    Math.min(FAN_MAX_RADIUS_DP, maxAllowedByScreen, maxAllowedByHeight, radius),
  );

  // For 2 pins, place cleanly left & right (180° / 0°). For 3+, start at 12 o'clock (-90°).
  const startAngle = count === 2 ? Math.PI : -Math.PI / 2;
  const slots: FanRingSlot[] = [];

  for (let i = 0; i < count; i++) {
    const angle = startAngle + (i * 2 * Math.PI) / count;
    slots.push({
      index: i,
      angle,
      dx: Math.round(Math.cos(angle) * radius * 10) / 10 || 0,
      dy: Math.round(Math.sin(angle) * radius * 10) / 10 || 0,
    });
  }

  return { radius, slots };
}

export interface FanSafeInsets {
  top?: number;
  right?: number;
  bottom?: number;
  left?: number;
}

/**
 * Computes how much (dx, dy in dp) the shared spot screen point should shift
 * so the entire ring and every fanned avatar card sit unobstructed inside the
 * safe viewport bounds.
 */
export function computeFanViewportAdjustment(
  spotPoint: { x: number; y: number },
  geometry: FanRingGeometry,
  viewport: { width: number; height: number },
  safeInsets?: FanSafeInsets,
): { dx: number; dy: number; needsPan: boolean } {
  if (
    !Number.isFinite(spotPoint.x) ||
    !Number.isFinite(spotPoint.y) ||
    viewport.width <= 0 ||
    viewport.height <= 0
  ) {
    return { dx: 0, dy: 0, needsPan: false };
  }

  const safeLeft = safeInsets?.left ?? 12;
  const safeRight = safeInsets?.right ?? 12;
  const safeTop = safeInsets?.top ?? 80;
  const safeBottom = safeInsets?.bottom ?? 92;

  let minSlotDx = 0;
  let maxSlotDx = 0;
  let minSlotDy = 0;
  let maxSlotDy = 0;
  for (const s of geometry.slots) {
    if (s.dx < minSlotDx) minSlotDx = s.dx;
    if (s.dx > maxSlotDx) maxSlotDx = s.dx;
    if (s.dy < minSlotDy) minSlotDy = s.dy;
    if (s.dy > maxSlotDy) maxSlotDy = s.dy;
  }

  const padLeft = Math.max(geometry.radius + 6, -minSlotDx + FAN_HALF_CARD_WIDTH_DP);
  const padRight = Math.max(geometry.radius + 6, maxSlotDx + FAN_HALF_CARD_WIDTH_DP);
  const padTop = Math.max(geometry.radius + 6, -minSlotDy + FAN_TOP_EXTENT_DP);
  const padBottom = Math.max(geometry.radius + 6, maxSlotDy + FAN_BOTTOM_EXTENT_DP);

  const minX = safeLeft + padLeft;
  const maxX = viewport.width - safeRight - padRight;
  const targetX =
    minX > maxX
      ? (safeLeft + viewport.width - safeRight) / 2
      : Math.max(minX, Math.min(maxX, spotPoint.x));

  const minY = safeTop + padTop;
  const maxY = viewport.height - safeBottom - padBottom;
  const targetY =
    minY > maxY
      ? (safeTop + viewport.height - safeBottom) / 2
      : Math.max(minY, Math.min(maxY, spotPoint.y));

  const dx = Math.round((targetX - spotPoint.x) * 10) / 10 || 0;
  const dy = Math.round((targetY - spotPoint.y) * 10) / 10 || 0;
  return {
    dx,
    dy,
    needsPan: Math.hypot(dx, dy) >= 6,
  };
}
