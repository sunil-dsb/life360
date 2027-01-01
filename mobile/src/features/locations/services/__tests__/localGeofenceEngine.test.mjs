import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ts = require(path.resolve(__dirname, "../../../../../node_modules/typescript"));

const moduleCache = new Map();

function loadTs(filePath) {
  const resolved = path.resolve(filePath);
  if (moduleCache.has(resolved)) return moduleCache.get(resolved).exports;

  const source = fs.readFileSync(resolved, "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  moduleCache.set(resolved, mod);

  const localRequire = (specifier) => {
    if (specifier.startsWith(".")) {
      let target = path.resolve(path.dirname(resolved), specifier);
      if (!fs.existsSync(target) && fs.existsSync(`${target}.ts`)) target = `${target}.ts`;
      return loadTs(target);
    }
    return require(specifier);
  };

  new Function("exports", "require", "module", outputText)(
    mod.exports,
    localRequire,
    mod
  );
  return mod.exports;
}

const engine = loadTs(path.resolve(__dirname, "..", "localGeofenceEngine.ts"));
const {
  GEOFENCE_ARRIVAL_FIX_COUNT,
  GEOFENCE_DEPARTURE_MS,
  GEOFENCE_GAP_RESET_MS,
  evaluatePlaceGeofence,
  segmentIntersectsCircle,
} = engine;

const PLACE = {
  id: "place-1",
  circleId: "circle-1",
  name: "Food",
  lat: 30.7,
  lng: 76.7,
  radiusMeters: 150,
};

const BASE_LAT = PLACE.lat;
const BASE_LNG = PLACE.lng;
const START_MS = Date.parse("2026-12-22T10:00:00.000Z");

function offset(eastMeters, northMeters = 0) {
  const lat = BASE_LAT + northMeters / 110_540;
  const lng =
    BASE_LNG + eastMeters / (111_320 * Math.cos((BASE_LAT * Math.PI) / 180));
  return { lat, lng };
}

function fixAt(eastMeters, atMs, accuracy = 5) {
  const pos = offset(eastMeters);
  return { lat: pos.lat, lng: pos.lng, accuracy, recordedAt: atMs };
}

function run(prior, fixes) {
  let state = prior;
  const events = [];
  for (const fix of fixes) {
    const result = evaluatePlaceGeofence(PLACE, state, fix);
    state = result.state;
    if (result.event) events.push(result.event);
  }
  return { state, events };
}

test("first observation is a silent baseline", () => {
  const result = evaluatePlaceGeofence(PLACE, null, fixAt(0, START_MS));
  assert.equal(result.event, null);
  assert.equal(result.state.isInside, true);
  assert.equal(result.state.insideSince, START_MS);
  assert.equal(result.state.lastFixAt, START_MS);
});

test("4 consecutive inside fixes confirm an arrival (~12s)", () => {
  const baseline = evaluatePlaceGeofence(PLACE, null, fixAt(300, START_MS)).state;
  const fixes = [0, 3000, 6000, 9000].map((dt) => fixAt(0, START_MS + 3000 + dt));
  const { state, events } = run(baseline, fixes);
  assert.equal(events.length, 1);
  assert.equal(events[0].eventType, "arrived");
  assert.equal(events[0].isPassThrough, false);
  assert.equal(events[0].occurredAt, START_MS + 12000);
  assert.equal(state.isInside, true);
  assert.equal(state.insideSince, START_MS + 12000);
});

test("3 inside fixes followed by an outside fix resets the arrival streak", () => {
  const baseline = evaluatePlaceGeofence(PLACE, null, fixAt(300, START_MS)).state;
  const fixes = [
    fixAt(0, START_MS + 3000),
    fixAt(0, START_MS + 6000),
    fixAt(0, START_MS + 9000),
    fixAt(300, START_MS + 12000), // breaks the streak
    fixAt(0, START_MS + 15000),
    fixAt(0, START_MS + 18000),
    fixAt(0, START_MS + 21000),
    fixAt(0, START_MS + 24000),
  ];
  const { events, state } = run(baseline, fixes);
  assert.equal(events.length, 1);
  assert.equal(events[0].occurredAt, START_MS + 24000);
  assert.equal(state.isInside, true);
  assert.equal(GEOFENCE_ARRIVAL_FIX_COUNT, 4);
});

test("departure waits for 2 continuous minutes outside the exit boundary", () => {
  const baseline = evaluatePlaceGeofence(PLACE, null, fixAt(0, START_MS)).state;
  const firstOutside = START_MS + 3000;
  const fixes = [
    fixAt(300, firstOutside),
    fixAt(300, firstOutside + 60_000),
    fixAt(300, firstOutside + 119_000),
    fixAt(300, firstOutside + GEOFENCE_DEPARTURE_MS),
  ];
  const { events, state } = run(baseline, fixes);
  assert.equal(events.length, 1);
  assert.equal(events[0].eventType, "left");
  assert.equal(events[0].occurredAt, firstOutside + GEOFENCE_DEPARTURE_MS);
  assert.equal(state.isInside, false);
  assert.equal(state.insideSince, null);
});

test("deadband jitter while inside resets the departure timer", () => {
  const baseline = evaluatePlaceGeofence(PLACE, null, fixAt(0, START_MS)).state;
  // Exit boundary = 150 * 1.25 + 5 = 192.5 m. 170 m is inside deadband.
  let { state, events } = run(baseline, [
    fixAt(300, START_MS + 3000),
    fixAt(300, START_MS + 33_000),
    fixAt(170, START_MS + 36_000), // jitter back into deadband
  ]);
  assert.equal(events.length, 0);
  assert.equal(state.isInside, true);
  assert.equal(state.outsideSince, null);

  const restartedAt = START_MS + 39_000;
  ({ state, events } = run(state, [
    fixAt(300, restartedAt),
    fixAt(300, restartedAt + 60_000),
    fixAt(300, restartedAt + 119_000),
  ]));
  assert.equal(events.length, 0);
  assert.equal(state.outsideSince, restartedAt);

  ({ state, events } = run(state, [
    fixAt(300, restartedAt + GEOFENCE_DEPARTURE_MS),
  ]));
  assert.equal(events.length, 1);
  assert.equal(events[0].eventType, "left");
});

test("entry boundary includes up to 50m of accuracy tolerance", () => {
  const baseline = evaluatePlaceGeofence(
    PLACE,
    null,
    fixAt(500, START_MS, 50)
  ).state;
  // Entry boundary = 150 + 50 = 200m. 190m is inside, 240m is not.
  const inside = run(baseline, [fixAt(190, START_MS + 3000, 50)]);
  assert.equal(inside.state.insideStreak, 1);
  // 230m is beyond the 200m entry boundary but still inside the 237.5m exit
  // deadband, so it neither confirms inside nor emits a pass-through.
  const outside = run(inside.state, [fixAt(230, START_MS + 6000, 50)]);
  assert.equal(outside.state.insideStreak, 0);
  assert.equal(outside.events.length, 0);
});

test("fixes with accuracy worse than 100m are ignored for transitions", () => {
  const baseline = evaluatePlaceGeofence(PLACE, null, fixAt(300, START_MS)).state;
  const noisy = [0, 3000, 6000, 9000].map((dt) =>
    fixAt(0, START_MS + 3000 + dt, 150)
  );
  let { state, events } = run(baseline, noisy);
  assert.equal(events.length, 0);
  assert.equal(state.isInside, false);
  assert.equal(state.lastFixAt, START_MS);

  const accurate = [0, 3000, 6000, 9000].map((dt) =>
    fixAt(0, START_MS + 15000 + dt, 100)
  );
  ({ state, events } = run(state, accurate));
  assert.equal(events.length, 1);
  assert.equal(events[0].eventType, "arrived");
});

test("gap over 10 minutes silently re-baselines with no stale event", () => {
  const baseline = evaluatePlaceGeofence(PLACE, null, fixAt(0, START_MS)).state;
  const nextAt = START_MS + GEOFENCE_GAP_RESET_MS + 1;
  const { state, events } = run(baseline, [fixAt(300, nextAt)]);
  assert.equal(events.length, 0);
  assert.equal(state.isInside, false);
  assert.equal(state.insideSince, null);
  assert.equal(state.lastFixAt, nextAt);
});

test("segment between two outside fixes crossing the place = pass-through arrival", () => {
  const west = fixAt(-300, START_MS);
  const east = fixAt(300, START_MS + 30_000);
  assert.equal(
    segmentIntersectsCircle({
      aLat: west.lat,
      aLng: west.lng,
      bLat: east.lat,
      bLng: east.lng,
      centerLat: PLACE.lat,
      centerLng: PLACE.lng,
      radiusMeters: PLACE.radiusMeters,
    }),
    true
  );

  const baseline = evaluatePlaceGeofence(PLACE, null, west).state;
  const { state, events } = run(baseline, [east]);
  assert.equal(events.length, 1);
  assert.equal(events[0].eventType, "arrived");
  assert.equal(events[0].isPassThrough, true);
  assert.equal(events[0].occurredAt, START_MS + 30_000);
  assert.equal(state.isInside, true);
  assert.equal(state.outsideSince, START_MS + 30_000);

  // Current fix is already outside the exit boundary, so left fires 2 min later.
  const left = run(state, [fixAt(300, START_MS + 30_000 + GEOFENCE_DEPARTURE_MS)]);
  assert.equal(left.events.length, 1);
  assert.equal(left.events[0].eventType, "left");
});

test("short inside streak followed by an outside fix also counts as pass-through", () => {
  const baseline = evaluatePlaceGeofence(PLACE, null, fixAt(-300, START_MS)).state;
  const insideAt = START_MS + 30_000;
  const outsideAt = START_MS + 60_000;
  const { state, events } = run(baseline, [
    fixAt(0, insideAt),
    fixAt(300, outsideAt),
  ]);
  assert.equal(events.length, 1);
  assert.equal(events[0].eventType, "arrived");
  assert.equal(events[0].isPassThrough, true);
  assert.equal(events[0].occurredAt, insideAt);
  assert.equal(state.isInside, true);
  assert.equal(state.outsideSince, outsideAt);
});

test("implausibly fast GPS jump does not trigger pass-through", () => {
  const baseline = evaluatePlaceGeofence(
    PLACE,
    null,
    fixAt(-300, START_MS)
  ).state;
  const { events, state } = run(baseline, [fixAt(300, START_MS + 1000)]);
  assert.equal(events.length, 0);
  assert.equal(state.isInside, false);
});
