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

const timeFilter = loadTs(
  path.resolve(__dirname, "..", "historyTimeFilter.ts"),
);
const {
  MINUTES_PER_DAY,
  filterHistoryByTimeRange,
  formatDayMinutes,
  formatTimeFilterLabel,
  normalizeTimeFilter,
  suggestTimeFilter,
} = timeFilter;

const DAY_START = new Date(2026, 11, 21, 0, 0, 0, 0).getTime();

function point(hour, minute, second = 0) {
  return {
    id: hour * 100 + minute,
    userId: "user-1",
    lat: 30.7,
    lng: 76.7,
    batteryLevel: 80,
    speedMps: 0,
    accuracyMeters: 8,
    isCharging: false,
    recordedAt: new Date(2026, 11, 21, hour, minute, second).toISOString(),
  };
}

test("normalizeTimeFilter clamps ranges and treats full days as whole day", () => {
  assert.equal(normalizeTimeFilter(null), null);
  assert.equal(normalizeTimeFilter({ startMinutes: 600, endMinutes: 600 }), null);
  assert.equal(normalizeTimeFilter({ startMinutes: 700, endMinutes: 600 }), null);
  assert.equal(normalizeTimeFilter({ startMinutes: 0, endMinutes: MINUTES_PER_DAY }), null);
  assert.deepEqual(
    normalizeTimeFilter({ startMinutes: -10, endMinutes: 750.6 }),
    { startMinutes: 0, endMinutes: 751 },
  );
  assert.equal(normalizeTimeFilter({ startMinutes: -10, endMinutes: 1500 }), null);
  assert.deepEqual(
    normalizeTimeFilter({ startMinutes: 540.4, endMinutes: 750.6 }),
    { startMinutes: 540, endMinutes: 751 },
  );
});

test("formatDayMinutes and filter labels read naturally", () => {
  assert.equal(formatDayMinutes(MINUTES_PER_DAY), "Midnight");
  assert.equal(formatDayMinutes(0), formatDayMinutes(0));
  assert.match(formatDayMinutes(9 * 60), /9:00/);
  const label = formatTimeFilterLabel({
    startMinutes: 9 * 60,
    endMinutes: 12 * 60 + 30,
  });
  assert.match(label, /9:00/);
  assert.match(label, /12:30/);
  assert.match(label, /–/);
});

test("filterHistoryByTimeRange keeps points inside the half-open range", () => {
  const history = [
    point(8, 59, 59),
    point(9, 0, 0),
    point(10, 30, 0),
    point(12, 29, 59),
    point(12, 30, 0),
  ];
  const filtered = filterHistoryByTimeRange(history, DAY_START, {
    startMinutes: 9 * 60,
    endMinutes: 12 * 60 + 30,
  });
  assert.equal(filtered.length, 3);
  assert.equal(filtered[0].id, 900);
  assert.equal(filtered[1].id, 1030);
  assert.equal(filtered[2].id, 1229);
  assert.equal(filterHistoryByTimeRange(history, DAY_START, null), history);
});

test("suggestTimeFilter rounds recorded bounds to 15-minute steps", () => {
  assert.deepEqual(
    suggestTimeFilter([point(9, 5), point(17, 20)], DAY_START),
    { startMinutes: 9 * 60, endMinutes: 17 * 60 + 30 },
  );
  assert.deepEqual(suggestTimeFilter([], DAY_START), {
    startMinutes: 9 * 60,
    endMinutes: 17 * 60,
  });
});
