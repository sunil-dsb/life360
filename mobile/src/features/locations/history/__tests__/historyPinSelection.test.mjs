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
const { findPinForStop, findStopForPin } = loadTs(
  path.join(historyDir, "historyPinSelection.ts"),
);

const BASE_LAT = 30.7;
const BASE_LNG = 76.7;

function offset(eastMeters, northMeters) {
  const lat = BASE_LAT + northMeters / 110_540;
  const lng = BASE_LNG + eastMeters / (111_320 * Math.cos((BASE_LAT * Math.PI) / 180));
  return { lat, lng };
}

function at(hour, minute, day = 21) {
  return new Date(2026, 11, day, hour, minute).getTime();
}

function makePin(id, bucket, fromMs, toMs, east = 0, north = 0) {
  const pos = offset(east, north);
  return {
    id,
    bucket,
    count: 3,
    firstMs: fromMs,
    lastMs: toMs,
    order: 0,
    lat: pos.lat,
    lng: pos.lng,
    batteryLevel: 80,
    isCharging: false,
    avgSpeedMps: 0,
    avgAccuracyMeters: 8,
  };
}

function makeStop(id, fromMs, toMs, east = 0, north = 0) {
  const pos = offset(east, north);
  return {
    kind: "stop",
    id,
    index: 1,
    lat: pos.lat,
    lng: pos.lng,
    entryLat: pos.lat,
    entryLng: pos.lng,
    exitLat: pos.lat,
    exitLng: pos.lng,
    startedAt: new Date(fromMs).toISOString(),
    endedAt: new Date(toMs).toISOString(),
    startedMs: fromMs,
    endedMs: toMs,
    pointCount: 10,
    placeId: null,
    placeName: null,
    isFinal: false,
  };
}

test("findPinForStop prefers the stop's starting-bucket pin when several overlap", () => {
  const stop = makeStop("stop-1", at(11, 50), at(12, 30));
  const morning = makePin("pin-morning", "morning", at(11, 50), at(11, 59));
  const afternoon = makePin("pin-afternoon", "afternoon", at(12, 0), at(12, 30));
  const pinData = { pins: [afternoon, morning] };

  assert.equal(findPinForStop(pinData, stop).id, "pin-morning");
});

test("findPinForStop ignores pins that are too far away or outside the stop time", () => {
  const stop = makeStop("stop-1", at(10, 0), at(11, 0));
  const farAway = makePin("pin-far", "morning", at(10, 0), at(10, 30), 500, 0);
  const later = makePin("pin-later", "afternoon", at(14, 0), at(14, 30));
  const pinData = { pins: [farAway, later] };

  assert.equal(findPinForStop(pinData, stop), null);
});

test("findPinForStop picks the nearest overlapping pin in the same bucket", () => {
  const stop = makeStop("stop-1", at(9, 0), at(10, 0));
  const near = makePin("pin-near", "morning", at(9, 0), at(9, 30), 20, 0);
  const farther = makePin("pin-farther", "morning", at(9, 10), at(9, 40), 120, 0);
  const pinData = { pins: [farther, near] };

  assert.equal(findPinForStop(pinData, stop).id, "pin-near");
});

test("findStopForPin returns the overlapping stop and ignores distant stops", () => {
  const pin = makePin("pin-morning", "morning", at(10, 0), at(10, 30));
  const matching = makeStop("stop-match", at(10, 0), at(11, 0));
  const later = makeStop("stop-later", at(13, 0), at(14, 0));
  const farAway = makeStop("stop-far", at(10, 0), at(11, 0), 500, 0);
  const story = { stops: [later, farAway, matching] };

  assert.equal(findStopForPin(story, pin).id, "stop-match");
  assert.equal(findStopForPin({ stops: [later, farAway] }, pin), null);
});
