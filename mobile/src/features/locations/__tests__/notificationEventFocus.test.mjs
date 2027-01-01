import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ts = require(path.resolve(__dirname, "../../../../node_modules/typescript"));

function transpileFile(absPath, mockRequire) {
  const src = fs.readFileSync(absPath, "utf8");
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  new Function("exports", "require", "module", outputText)(
    mod.exports,
    mockRequire,
    mod,
  );
  return mod.exports;
}

const geo = transpileFile(path.resolve(__dirname, "../utils/geo.ts"), require);
const helper = transpileFile(
  path.resolve(__dirname, "../utils/notificationEventFocus.ts"),
  (id) => {
    if (id === "./geo") return geo;
    return require(id);
  },
);

const {
  EVENT_FOCUS_COLORS,
  buildEventFocusDeltaText,
  buildEventTrailGeoJson,
  computeCircleBounds,
  computePairBounds,
  fallbackEventTitle,
  hasValidFocusCoords,
  isNotificationEventFocus,
  resolveEventBody,
  resolveEventFocusTheme,
  shouldDrawEventTrail,
} = helper;

test("uses unique hex colors that do not overlap existing map pin colors", () => {
  const existingPinHexes = new Set([
    "#7C3AED", // Live member / cluster / place pins
    "#E29A1C", // History morning
    "#DD523C", // History afternoon
    "#5146D2", // History evening
    "#3A4155", // History night
    "#10B981", // Status green
    "#EF4444", // Status red
  ]);
  const eventColors = Object.values(EVENT_FOCUS_COLORS).map((entry) =>
    entry.color.toUpperCase(),
  );
  assert.equal(new Set(eventColors).size, eventColors.length);
  for (const hex of eventColors) {
    assert.equal(existingPinHexes.has(hex), false, `${hex} collides with existing pin color`);
  }
});

test("resolves distinct themes for active SOS, resolved SOS, arrived/left place, and low battery", () => {
  const activeSos = resolveEventFocusTheme({ kind: "sos" }, true);
  assert.equal(activeSos.color, "#DC2626");
  assert.equal(activeSos.isPulsing, true);
  assert.equal(activeSos.icon, "warning");

  const checkingSos = resolveEventFocusTheme({ kind: "sos" }, null);
  assert.equal(checkingSos.variant, "sosChecking");
  assert.equal(checkingSos.isPulsing, false);
  assert.equal(checkingSos.badgeLabel, "Checking status");

  const resolvedSos = resolveEventFocusTheme({ kind: "sos" }, false);
  assert.equal(resolvedSos.variant, "sosPast");
  assert.equal(resolvedSos.color, "#64748B");
  assert.equal(resolvedSos.isPulsing, false);
  assert.equal(resolvedSos.icon, "alert-circle-outline");
  assert.equal(resolvedSos.badgeLabel, "Past SOS");

  const cancelSos = resolveEventFocusTheme({ kind: "sos_cancel" }, false);
  assert.equal(cancelSos.color, "#0D9488");
  assert.equal(cancelSos.badgeLabel, "Resolved");

  const arrived = resolveEventFocusTheme(
    { kind: "place_event", eventType: "arrived" },
    null,
  );
  assert.equal(arrived.color, "#65A30D");
  assert.equal(arrived.isPlaceEvent, true);
  assert.equal(arrived.icon, "enter-outline");

  const left = resolveEventFocusTheme(
    { kind: "place_event", eventType: "left" },
    null,
  );
  assert.equal(left.color, "#0284C7");
  assert.equal(left.isPlaceEvent, true);
  assert.equal(left.icon, "exit-outline");

  const battery = resolveEventFocusTheme(
    { kind: "low_battery", batteryLevel: 12 },
    null,
  );
  assert.equal(battery.color, "#F97316");
  assert.equal(battery.pinLabel, "12%");
  assert.equal(battery.badgeLabel, "12% battery");
});

test("gates trail drawing at 50m and builds midpoint distance label cleanly", () => {
  assert.equal(hasValidFocusCoords(0, 0), false);
  assert.equal(hasValidFocusCoords(95, 76), false);
  assert.equal(hasValidFocusCoords(30.7, 76.7), true);

  // Same spot (~5m apart) -> no dashed trail
  assert.equal(shouldDrawEventTrail(30.7046, 76.7179, 30.70463, 76.71792), false);
  assert.equal(buildEventTrailGeoJson(30.7046, 76.7179, 30.70463, 76.71792), null);

  // ~1.8km apart -> trail + midpoint + readable distance label
  const trail = buildEventTrailGeoJson(30.7046, 76.7179, 30.7208, 76.7179);
  assert.ok(trail);
  assert.equal(trail.line.features[0].geometry.type, "LineString");
  assert.equal(trail.midpoint[0], 76.7179);
  assert.match(trail.distanceLabel, /^Moved 1\.8 km$/);
});

test("computes valid bounding boxes for pairs and place geofence circles", () => {
  const [w, s, e, n] = computePairBounds(30.7, 76.7, 30.7, 76.7);
  assert.ok(e > w);
  assert.ok(n > s);

  const [cw, cs, ce, cn] = computeCircleBounds(30.7, 76.7, 150);
  assert.ok(ce > cw);
  assert.ok(cn > cs);
});

test("builds then-vs-now delta copy accurately for battery, place, and SOS", () => {
  const batteryRecovered = buildEventFocusDeltaText({
    focus: {
      kind: "low_battery",
      batteryLevel: 12,
      createdAt: "2026-12-22T09:57:00.000Z",
    },
    isSosActive: null,
    liveBatteryLevel: 45,
    liveIsCharging: true,
  });
  assert.match(batteryRecovered ?? "", /12%/);
  assert.match(batteryRecovered ?? "", /Now 45% \(charging\)/);

  const batteryStillLow = buildEventFocusDeltaText({
    focus: { kind: "low_battery", batteryLevel: 12 },
    isSosActive: null,
    liveBatteryLevel: 9,
    liveIsCharging: false,
  });
  assert.equal(batteryStillLow, "12% · Still low (9%)");

  const batteryLivePaused = buildEventFocusDeltaText({
    focus: { kind: "low_battery", batteryLevel: 12 },
    isSosActive: null,
    liveBatteryLevel: 9,
    liveIsCharging: false,
    liveBatteryPaused: true,
    movedDistanceMeters: 100,
  });
  assert.equal(batteryLivePaused, "12% · Live battery paused · Moved 100 m");

  const placeStillHere = buildEventFocusDeltaText({
    focus: { kind: "place_event", eventType: "arrived", placeName: "Ground Floor" },
    isSosActive: null,
    liveLat: 30.7,
    liveLng: 76.7,
    place: { id: "p1", name: "Ground Floor", lat: 30.7, lng: 76.7, radiusMeters: 120 },
  });
  assert.equal(placeStillHere, "Arrived · Still here");

  const placeLeftLater = buildEventFocusDeltaText({
    focus: { kind: "place_event", eventType: "arrived", placeName: "Ground Floor" },
    isSosActive: null,
    liveLat: 30.72,
    liveLng: 76.72,
    place: { id: "p1", name: "Ground Floor", lat: 30.7, lng: 76.7, radiusMeters: 120 },
  });
  assert.match(placeLeftLater ?? "", /^Arrived · Left area \(\d+(\.\d+)? (m|km) away\)$/);

  const pastSosTitle = fallbackEventTitle({ kind: "sos", title: "SOS from Amit" }, false);
  assert.equal(pastSosTitle, "Past SOS from Amit");
  assert.equal(
    resolveEventBody({ kind: "sos", body: "Amit needs help." }, false),
    "This SOS alert has already been resolved.",
  );
  assert.equal(
    resolveEventBody({ kind: "sos", body: "Amit needs help." }, true),
    "Amit needs help.",
  );

  const shortMoved = buildEventFocusDeltaText({
    focus: { kind: "sos" },
    isSosActive: false,
    sosCancelledAt: "2026-12-22T12:13:00.000Z",
    movedDistanceMeters: 100,
  });
  assert.match(shortMoved ?? "", /Moved 100 m$/);

  assert.equal(isNotificationEventFocus({ userId: "u-1" }), false);
  assert.equal(isNotificationEventFocus({ userId: "u-1", fromInbox: true }), true);
  assert.equal(isNotificationEventFocus({ kind: "low_battery", lat: 30.7, lng: 76.7 }), true);
});
