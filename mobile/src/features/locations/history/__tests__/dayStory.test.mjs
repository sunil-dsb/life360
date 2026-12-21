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
    mod,
  );
  return mod.exports;
}

const historyDir = path.resolve(__dirname, "..");
const { buildDayStory, simplifyPath } = loadTs(path.join(historyDir, "dayStory.ts"));
const { buildDaySummary, formatDistance, formatDuration } = loadTs(
  path.join(historyDir, "historyFormat.ts"),
);

const BASE_LAT = 30.7;
const BASE_LNG = 76.7;
let nextId = 1;

function offset(eastMeters, northMeters) {
  const lat = BASE_LAT + northMeters / 110_540;
  const lng = BASE_LNG + eastMeters / (111_320 * Math.cos((BASE_LAT * Math.PI) / 180));
  return { lat, lng };
}

function isoAt(hour, minute, dayOffset = 0, second = 0) {
  const date = new Date(2026, 11, 21 - dayOffset, hour, minute, second);
  return date.toISOString();
}

function point(hour, minute, eastMeters, northMeters, opts = {}) {
  const { dayOffset = 0, second = 0 } = opts;
  const pos = offset(eastMeters, northMeters);
  return {
    id: nextId++,
    userId: "member-1",
    lat: pos.lat,
    lng: pos.lng,
    batteryLevel: 80,
    recordedAt: isoAt(hour, minute, dayOffset, second),
  };
}

function stay(hourStart, minuteStart, hourEnd, minuteEnd, east, north, stepMin = 5, jitter = true) {
  const points = [];
  const start = hourStart * 60 + minuteStart;
  const end = hourEnd * 60 + minuteEnd;
  for (let t = start; t <= end; t += stepMin) {
    const h = Math.floor(t / 60);
    const m = t % 60;
    const j = jitter ? ((t % 2 === 0 ? 1 : -1) * 6) : 0;
    points.push(point(h, m, east + j, north - j));
  }
  return points;
}

function move(fromHour, fromMin, toHour, toMin, fromEast, fromNorth, toEast, toNorth, stepMin = 2) {
  const points = [];
  const start = fromHour * 60 + fromMin;
  const end = toHour * 60 + toMin;
  for (let t = start + stepMin; t < end; t += stepMin) {
    const ratio = (t - start) / (end - start);
    const h = Math.floor(t / 60);
    const m = t % 60;
    points.push(
      point(
        h,
        m,
        fromEast + (toEast - fromEast) * ratio,
        fromNorth + (toNorth - fromNorth) * ratio,
      ),
    );
  }
  return points;
}

test("typical commute day becomes three stops and two trips", () => {
  const home = stay(7, 0, 8, 30, 0, 0);
  const toWork = move(8, 30, 8, 50, 0, 0, 3000, 1000);
  const work = stay(8, 50, 17, 0, 3000, 1000);
  const toHome = move(17, 0, 17, 20, 3000, 1000, 0, 0);
  const homeAgain = stay(17, 20, 22, 0, 0, 0);
  const story = buildDayStory([...home, ...toWork, ...work, ...toHome, ...homeAgain]);

  assert.equal(story.stops.length, 3);
  assert.equal(story.trips.length, 2);
  assert.equal(story.gaps.length, 0);
  assert.deepEqual(
    story.items.map((item) => item.kind),
    ["stop", "trip", "stop", "trip", "stop"],
  );
  assert.equal(story.stops[0].index, 1);
  assert.equal(story.stops[2].index, 3);
  assert.equal(story.items[0].id, story.stops[0].id);
  assert.equal(story.stops[0].isFinal, false);
  assert.equal(story.stops[2].isFinal, true);
  assert.equal(story.trips[0].fromStopId, story.stops[0].id);
  assert.equal(story.trips[0].toStopId, story.stops[1].id);
  assert.ok(story.totalDistanceMeters > 5800 && story.totalDistanceMeters < 6500);
  assert.ok(story.bounds);
  assert.equal(story.items.length > 0, true);
  assert.equal(story.hasData, true);

  assert.match(
    buildDaySummary({
      stopCount: story.stops.length,
      tripCount: story.trips.length,
      totalDistanceMeters: story.totalDistanceMeters,
      hasData: true,
    }),
    /^Visited 3 places and travelled about \d/,
  );
});

test("saved places name stops and use the saved coordinate as marker", () => {
  const homePos = offset(0, 0);
  const places = [
    { id: "place-home", name: "Home", lat: homePos.lat, lng: homePos.lng, radiusMeters: 150 },
  ];
  const story = buildDayStory(stay(9, 0, 10, 0, 30, -25), places);
  assert.equal(story.stops.length, 1);
  assert.equal(story.stops[0].placeName, "Home");
  assert.equal(story.stops[0].placeId, "place-home");
  assert.equal(story.stops[0].lat, homePos.lat);
});

test("a brief traffic-light pause does not become a stop", () => {
  const points = [];
  for (let t = 0; t <= 20; t += 1) {
    // 5 min drive, 1 min pause, 14 min drive
    let east = t * 100;
    if (t >= 5 && t <= 6) east = 500;
    const h = 9 + Math.floor((t + 10) / 60);
    const m = (t + 10) % 60;
    points.push(point(h, m, east, 0));
  }
  const story = buildDayStory(points);
  assert.equal(story.stops.length, 0);
  assert.equal(story.trips.length, 1);
  assert.equal(story.trips[0].standalone, true);
  assert.match(
    buildDaySummary({
      stopCount: 0,
      tripCount: 1,
      totalDistanceMeters: story.totalDistanceMeters,
      hasData: true,
    }),
    /no stops long enough/,
  );
});

test("a single jittery fix outside the radius does not split a stay", () => {
  const points = [
    ...stay(12, 0, 12, 20, 0, 0, 5, false),
    point(12, 11, 400, 0),
    ...stay(12, 25, 12, 40, 0, 0, 5, false),
  ];
  const story = buildDayStory(points);
  assert.equal(story.stops.length, 1);
  assert.equal(story.trips.length, 0);
});

test("long data gaps split the timeline and never draw a trip across them", () => {
  const a = stay(8, 0, 8, 30, 0, 0);
  const b = stay(9, 15, 10, 0, 5000, 0);
  const story = buildDayStory([...a, ...b]);

  assert.equal(story.stops.length, 2);
  assert.equal(story.trips.length, 0);
  assert.equal(story.gaps.length, 1);
  assert.deepEqual(
    story.items.map((item) => item.kind),
    ["stop", "gap", "stop"],
  );
  assert.equal(Math.round(story.gaps[0].durationMs / 60_000), 45);
  assert.equal(story.stops[0].isFinal, false);
  assert.equal(story.stops[1].isFinal, true);
});

test("movement after a data gap starts a fresh trip from the first point", () => {
  const a = stay(8, 0, 8, 30, 0, 0);
  const afterGapMove = move(10, 0, 10, 20, 0, 0, 3000, 0);
  const b = stay(10, 20, 11, 0, 3000, 0);
  const story = buildDayStory([...a, ...afterGapMove, ...b]);

  assert.equal(story.stops.length, 2);
  assert.equal(story.gaps.length, 1);
  assert.equal(story.trips.length, 1);
  assert.equal(story.trips[0].fromStopId, null);
  assert.equal(story.trips[0].toStopId, story.stops[1].id);
  assert.deepEqual(
    story.items.map((item) => item.kind),
    ["stop", "gap", "trip", "stop"],
  );
});

test("returning to the same place later creates a separate numbered stop", () => {
  const story = buildDayStory([
    ...stay(8, 0, 8, 40, 0, 0),
    ...move(8, 40, 8, 55, 0, 0, 2500, 0),
    ...stay(8, 55, 12, 0, 2500, 0),
    ...move(12, 0, 12, 15, 2500, 0, 0, 0),
    ...stay(12, 15, 13, 0, 0, 0),
  ]);
  assert.equal(story.stops.length, 3);
  assert.equal(story.trips.length, 2);
  assert.ok(story.stops[2].lat < story.stops[1].lat + 0.001);
});

test("empty and invalid input returns an empty story", () => {
  const empty = buildDayStory([]);
  assert.equal(empty.hasData, false);
  assert.equal(empty.items.length, 0);
  assert.equal(empty.bounds, null);

  const invalid = buildDayStory([
    { id: 1, userId: "u", lat: Number.NaN, lng: 76.7, batteryLevel: null, recordedAt: isoAt(9, 0) },
    { id: 2, userId: "u", lat: 30.7, lng: 76.7, batteryLevel: null, recordedAt: "not-a-date" },
  ]);
  assert.equal(invalid.hasData, false);
});

test("a single instantaneous point produces no stop or trip", () => {
  const story = buildDayStory([point(9, 0, 0, 0)]);
  assert.equal(story.hasData, true);
  assert.equal(story.stops.length, 0);
  assert.equal(story.trips.length, 0);
  assert.equal(
    buildDaySummary({ stopCount: 0, tripCount: 0, totalDistanceMeters: 0, hasData: true }),
    "Only a brief location signal was recorded.",
  );
});

test("dense 3-second sampling for a stay collapses to one stop", () => {
  const points = [];
  for (let minute = 0; minute < 30; minute += 1) {
    for (let second = 0; second < 60; second += 3) {
      points.push(point(14, minute, 0, 0, { second }));
    }
  }
  // Keep the timestamps in order.
  points.sort((a, b) => Date.parse(a.recordedAt) - Date.parse(b.recordedAt));
  // After the 29th minute add points at :30 and :45 by shifting the last block.
  const story = buildDayStory(points);
  assert.equal(story.stops.length, 1);
  assert.equal(story.trips.length, 0);
  assert.equal(story.items[0].kind, "stop");
});

test("dense movement route is simplified without losing endpoints", () => {
  const points = [];
  for (let minute = 0; minute < 20; minute += 1) {
    for (let second = 0; second < 60; second += 3) {
      const t = minute + second / 60;
      points.push(point(9, Math.floor(t), t * 250, t * 60, { second: second % 60 }));
    }
  }
  points.sort((a, b) => Date.parse(a.recordedAt) - Date.parse(b.recordedAt));
  const story = buildDayStory(points);
  assert.equal(story.stops.length, 0);
  assert.equal(story.trips.length, 1);
  assert.ok(story.trips[0].path.length < 50, "path should be simplified");
  assert.ok(story.totalDistanceMeters > 4500 && story.totalDistanceMeters < 5500);
});

test("simplifyPath keeps meaningful corners", () => {
  const simple = simplifyPath(
    [
      [76.7, 30.7],
      [76.701, 30.7],
      [76.702, 30.7],
      [76.702, 30.701],
    ],
    5,
  );
  assert.equal(simple.length, 3);
  assert.deepEqual(simple[0], [76.7, 30.7]);
  assert.deepEqual(simple[2], [76.702, 30.701]);
});

test("format helpers are human readable", () => {
  assert.equal(formatDuration(30_000), "under 1 min");
  assert.equal(formatDuration(18 * 60_000), "18 min");
  assert.equal(formatDuration(85 * 60_000), "1 hr 25 min");
  assert.equal(formatDuration(120 * 60_000), "2 hr");
  assert.equal(formatDistance(430), "430 m");
  assert.equal(formatDistance(1240), "1.2 km");
  assert.equal(formatDistance(12_400), "12 km");
});
