import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ts = require(path.resolve(__dirname, "../../../../../node_modules/typescript"));

const cache = new Map();

function loadTs(filePath) {
  const resolved = path.resolve(filePath);
  if (cache.has(resolved)) return cache.get(resolved).exports;
  const source = fs.readFileSync(resolved, "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  cache.set(resolved, mod);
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
const { TIME_OF_DAY, TIME_OF_DAY_ORDER, timeOfDayForMs } = loadTs(
  path.join(historyDir, "timeOfDay.ts"),
);
const { buildHistoryPins } = loadTs(path.join(historyDir, "historyPins.ts"));

const BASE_LAT = 30.7;
const BASE_LNG = 76.7;

function offset(eastMeters, northMeters) {
  const lat = BASE_LAT + northMeters / 110_540;
  const lng = BASE_LNG + eastMeters / (111_320 * Math.cos((BASE_LAT * Math.PI) / 180));
  return { lat, lng };
}

let nextId = 1;
function point(hour, minute, eastMeters = 0, northMeters = 0, opts = {}) {
  const { day = 21, second = 0 } = opts;
  const ms = new Date(2026, 11, day, hour, minute, second).getTime();
  const pos = offset(eastMeters, northMeters);
  return {
    id: nextId++,
    userId: "member-1",
    lat: pos.lat,
    lng: pos.lng,
    batteryLevel: 80,
    recordedAt: new Date(ms).toISOString(),
  };
}

test("time buckets split at the documented local hours", () => {
  const at = (hour, minute = 0) =>
    timeOfDayForMs(new Date(2026, 11, 21, hour, minute).getTime());
  assert.equal(at(0), "night");
  assert.equal(at(5, 59), "night");
  assert.equal(at(6), "morning");
  assert.equal(at(11, 59), "morning");
  assert.equal(at(12), "afternoon");
  assert.equal(at(16, 59), "afternoon");
  assert.equal(at(17), "evening");
  assert.equal(at(20, 59), "evening");
  assert.equal(at(21), "night");
  assert.deepEqual(TIME_OF_DAY_ORDER, ["morning", "afternoon", "evening", "night"]);
  for (const key of TIME_OF_DAY_ORDER) {
    assert.ok(TIME_OF_DAY[key].label);
    assert.ok(TIME_OF_DAY[key].rangeLabel);
    assert.match(TIME_OF_DAY[key].color, /^#[0-9A-F]{6}$/i);
  }
});

test("points at the same place within 50 m and bucket collapse into one pin", () => {
  const points = [
    point(9, 0, 0, 0),
    point(9, 5, 25, 0),
    point(9, 10, -20, 12),
    point(9, 15, 2, 2),
  ];
  const data = buildHistoryPins(points);
  assert.equal(data.pinCount, 1);
  assert.equal(data.totalPoints, 4);
  assert.equal(data.bucketPointCounts.morning, 4);
  assert.equal(data.bucketPinCounts.morning, 1);
  const pin = data.pins[0];
  assert.equal(pin.bucket, "morning");
  assert.equal(pin.count, 4);
  assert.equal(pin.firstMs, Date.parse(points[0].recordedAt));
  assert.equal(pin.lastMs, Date.parse(points[3].recordedAt));
  // Representative coordinate is the latest point in the cell.
  assert.equal(pin.lat, points[3].lat);
  assert.equal(pin.lng, points[3].lng);
  const feature = data.collection.features[0];
  assert.equal(feature.properties.id, pin.id);
  assert.equal(feature.properties.count, 4);
});

test("different time buckets at the same spot become separate pins", () => {
  const data = buildHistoryPins([
    point(8, 0, 0, 0),
    point(9, 0, 0, 0),
    point(13, 0, 0, 0),
    point(18, 0, 0, 0),
    point(23, 0, 0, 0),
  ]);
  assert.equal(data.pinCount, 4);
  assert.equal(data.bucketPinCounts.morning, 1);
  assert.equal(data.bucketPinCounts.afternoon, 1);
  assert.equal(data.bucketPinCounts.evening, 1);
  assert.equal(data.bucketPinCounts.night, 1);
  // Ordered by latest timestamp ascending.
  assert.deepEqual(
    data.pins.map((pin) => pin.bucket),
    ["morning", "afternoon", "evening", "night"],
  );
  assert.equal(data.pins[0].count, 2);
});

test("points outside the neighbourhood radius become separate pins", () => {
  const data = buildHistoryPins([
    point(10, 0, 0, 0),
    point(10, 1, 200, 0),
  ]);
  assert.equal(data.pinCount, 2);
  assert.equal(data.totalPoints, 2);
  assert.equal(data.pins[0].count, 1);
  assert.equal(data.pins[1].count, 1);
  assert.deepEqual(data.bounds, [
    Math.min(data.pins[0].lng, data.pins[1].lng),
    data.pins[0].lat,
    Math.max(data.pins[0].lng, data.pins[1].lng),
    data.pins[0].lat,
  ]);
});

test("dense days drop transient pass-through cells and keep dwell pins", () => {
  const base = new Date(2026, 11, 21, 10, 0, 0).getTime();
  const points = [];
  // Three minutes of fixes around a shop (jitter stays in one 50 m cell).
  for (let i = 0; i < 13; i += 1) {
    const pos = offset(i % 2 === 0 ? 1 : -1, i % 2 === 0 ? 1 : -1);
    points.push({
      id: nextId++,
      userId: "member-1",
      lat: pos.lat,
      lng: pos.lng,
      batteryLevel: 80,
      recordedAt: new Date(base + i * 15_000).toISOString(),
    });
  }
  // 30 one-off movement samples, each in a different 50 m cell.
  for (let i = 0; i < 30; i += 1) {
    const pos = offset(60 + i * 90, 0);
    points.push({
      id: nextId++,
      userId: "member-1",
      lat: pos.lat,
      lng: pos.lng,
      batteryLevel: 80,
      recordedAt: new Date(base + 300_000 + i * 10_000).toISOString(),
    });
  }
  const data = buildHistoryPins(points);
  assert.equal(data.totalPoints, 43);
  assert.equal(data.pinCount, 1);
  assert.equal(data.pins[0].count, 13);
  assert.equal(data.bucketPointCounts.morning, 43);
  assert.equal(data.bucketPinCounts.morning, 1);
});

test("sparse days keep every single-fix pin", () => {
  const data = buildHistoryPins([
    point(8, 0, 0, 0),
    point(10, 0, 500, 0),
    point(12, 0, 1000, 0),
  ]);
  assert.equal(data.pinCount, 3);
  assert.equal(data.totalPoints, 3);
});

test("pin metrics aggregate latest battery/charging and mean speed/accuracy", () => {
  const data = buildHistoryPins([
    {
      ...point(9, 0),
      batteryLevel: 80,
      speedMps: 0,
      accuracyMeters: 6,
      isCharging: false,
    },
    {
      ...point(9, 5),
      batteryLevel: 79,
      speedMps: 0.2,
      accuracyMeters: null,
      isCharging: true,
    },
    {
      ...point(9, 10),
      batteryLevel: null,
      speedMps: null,
      accuracyMeters: 10,
      isCharging: undefined,
    },
  ]);
  assert.equal(data.pinCount, 1);
  const pin = data.pins[0];
  assert.equal(pin.batteryLevel, 79);
  assert.equal(pin.isCharging, true);
  assert.ok(Math.abs(pin.avgSpeedMps - 0.1) < 1e-9);
  assert.equal(pin.avgAccuracyMeters, 8);
});

test("legacy points without speed, accuracy or charging keep those metrics null", () => {
  const data = buildHistoryPins([point(9, 0), point(9, 5)]);
  const pin = data.pins[0];
  assert.equal(pin.batteryLevel, 80);
  assert.equal(pin.isCharging, null);
  assert.equal(pin.avgSpeedMps, null);
  assert.equal(pin.avgAccuracyMeters, null);
});

test("invalid points are ignored and empty days produce no pins", () => {
  const data = buildHistoryPins([
    { ...point(10, 0), lat: Number.NaN },
    { ...point(10, 1), lng: 999 },
    { ...point(10, 2), recordedAt: "not-a-date" },
  ]);
  assert.equal(data.pinCount, 0);
  assert.equal(data.totalPoints, 0);
  assert.equal(data.bounds, null);
  assert.equal(data.center, null);
  assert.match(data.fitKey, /^empty:/);

  const empty = buildHistoryPins([]);
  assert.equal(empty.fitKey, "empty:0");
  assert.equal(empty.pinCount, 0);
});
