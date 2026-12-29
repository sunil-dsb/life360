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

const {
  buildActivityInsights,
  formatDurationMs,
  mergeActivityPages,
} = loadTs(path.resolve(__dirname, "..", "activityInsights.ts"));

// Local-time constructor so the tests hold in any timezone.
const at = (day, hour, minute = 0) =>
  new Date(2026, 11, day, hour, minute).toISOString();
const NOW = new Date(2026, 11, 24, 19, 0).getTime();

let seq = 0;
function ev(partial) {
  seq += 1;
  return {
    eventKey: `place:${seq}`,
    eventKind: "arrived",
    userId: "amit",
    actorName: "Amit Narwal",
    actorAvatarUrl: null,
    placeId: "gf",
    placeName: "Ground Floor",
    occurredAt: at(24, 18, 36),
    resolvedAt: null,
    resolvedByName: null,
    lat: null,
    lng: null,
    sourceEventId: String(seq),
    ...partial,
  };
}

function sampleEvents() {
  return [
    ev({ eventKey: "place:1", occurredAt: at(24, 18, 54), eventKind: "left" }),
    ev({ eventKey: "place:2", occurredAt: at(24, 18, 36) }),
    ev({
      eventKey: "place:3",
      userId: "sloth",
      actorName: "Sloth",
      occurredAt: at(24, 18, 20),
    }),
    ev({
      eventKey: "sos:1",
      eventKind: "sos",
      userId: "sloth",
      actorName: "Sloth",
      placeId: null,
      placeName: null,
      occurredAt: at(24, 18, 9),
      resolvedAt: at(24, 18, 24),
      resolvedByName: "Sloth",
      lat: 30.7,
      lng: 76.7,
    }),
    ev({
      eventKey: "place:4",
      occurredAt: at(23, 10, 0),
      eventKind: "left",
      placeId: "food",
      placeName: "Food",
    }),
    ev({
      eventKey: "place:5",
      userId: "vikrant",
      actorName: "Vikrant",
      occurredAt: at(20, 9, 0),
    }),
    ev({
      eventKey: "place:6",
      userId: "vikrant",
      actorName: "Vikrant",
      occurredAt: at(20, 17, 0),
      eventKind: "left",
    }),
    ev({
      eventKey: "sos:2",
      eventKind: "sos",
      occurredAt: at(18, 8, 0),
      resolvedAt: at(18, 8, 5),
      resolvedByName: "Amit Narwal",
      lat: 30.7,
      lng: 76.7,
      placeId: null,
      placeName: null,
    }),
    // Arrival just before the 7d range start (Dec 17 19:00), departure inside.
    ev({
      eventKey: "place:7",
      occurredAt: at(17, 18, 0),
      placeId: "home",
      placeName: "Home",
    }),
    ev({
      eventKey: "place:8",
      occurredAt: at(17, 20, 0),
      eventKind: "left",
      placeId: "home",
      placeName: "Home",
    }),
    // Well outside the range: extends coverage past the range start.
    ev({
      eventKey: "place:9",
      occurredAt: at(10, 8, 0),
      placeId: "home",
      placeName: "Home",
    }),
  ];
}

const MEMBERS = [
  { userId: "amit", displayName: "Amit Narwal", avatarUrl: null },
  { userId: "sloth", displayName: "Sloth", avatarUrl: null },
  { userId: "vikrant", displayName: "Vikrant", avatarUrl: null },
  { userId: "priya", displayName: "Priya", avatarUrl: null },
];

test("buildActivityInsights aggregates KPIs, places, members and SOS over 7d", () => {
  const insights = buildActivityInsights(sampleEvents(), {
    nowMs: NOW,
    preset: "7d",
    exhausted: false,
    members: MEMBERS,
    places: [{ id: "gf", name: "Ground Floor" }],
  });

  // Filtered set: range excludes the Dec 17 18:00 arrival and Dec 10 event.
  assert.equal(insights.kpis.arrivals, 3); // Amit GF, Sloth GF, Vikrant GF
  assert.equal(insights.kpis.departures, 4); // Amit GF, orphan Food left, Vikrant GF, Home left
  assert.equal(insights.kpis.sos, 2);
  assert.equal(insights.kpis.activeSos, 0);
  assert.equal(insights.coverage.loadedCount, 11);
  assert.equal(insights.coverage.coversRangeStart, true);
  assert.equal(insights.coverage.oldestLoadedAt, at(10, 8, 0));
  assert.equal(insights.coverage.orphanLeftCount, 1);

  // SOS resolution: 15m and 5m.
  assert.equal(insights.sos.total, 2);
  assert.equal(insights.sos.resolved, 2);
  assert.equal(insights.sos.avgResolutionMs, 10 * 60_000);
  assert.equal(insights.sos.fastestResolutionMs, 5 * 60_000);

  const gf = insights.perPlace.find((p) => p.placeId === "gf");
  assert.equal(gf.arrivals, 3);
  assert.equal(gf.departures, 2);
  assert.equal(gf.uniqueMembers, 3);
  assert.equal(gf.completedVisits, 2);
  assert.equal(gf.openVisits, 1); // Sloth never left in the loaded set
  assert.equal(gf.totalDwellMs, 8 * 3_600_000 + 18 * 60_000);
  assert.equal(gf.avgDwellMs, Math.round((8 * 3_600_000 + 18 * 60_000) / 2));
  assert.equal(gf.longestDwellMs, 8 * 3_600_000);
  assert.equal(gf.lastActorName, "Amit Narwal");

  // Home: arrival before range start pairs with the in-range departure, but
  // the dwell is attributed to the arrival, so 7d shows no completed visit.
  const home = insights.perPlace.find((p) => p.placeId === "home");
  assert.equal(home.departures, 1);
  assert.equal(home.completedVisits, 0);
  assert.equal(home.totalDwellMs, 0);

  // Seeded zero rows keep quiet members visible.
  const priya = insights.perMember.find((m) => m.userId === "priya");
  assert.equal(priya.arrivals, 0);
  assert.equal(priya.distinctPlaces, 0);
  const amit = insights.perMember.find((m) => m.userId === "amit");
  assert.equal(amit.arrivals, 1); // only the in-range GF arrival; Home arrivals are pre-range/prior
});

test("perDay is zero-filled across the range and peak hour is found", () => {
  const insights = buildActivityInsights(sampleEvents(), {
    nowMs: NOW,
    preset: "7d",
    exhausted: true,
    members: MEMBERS,
  });
  assert.equal(insights.perDay.length, 8); // Dec 17 .. Dec 24 local days
  const today = insights.perDay[insights.perDay.length - 1];
  assert.equal(today.arrived, 2);
  assert.equal(today.left, 1);
  assert.equal(today.sos, 1);
  // Day labels carry the weekday so the day chart can show both.
  const expectedWeekday = new Date(2026, 11, 24).toLocaleDateString([], {
    weekday: "short",
  });
  assert.ok(today.label.startsWith(expectedWeekday));
  assert.ok(today.label.includes("24"));
  const quiet = insights.perDay.find((d) => d.arrived + d.left + d.sos === 0);
  assert.ok(quiet, "expected at least one zero-filled day");
  assert.deepEqual(insights.peakHour, { hour: 18, count: 2 });
  assert.equal(insights.hourHistogram[9], 1);
});

test("hourly departures and previous period", () => {
  const insights = buildActivityInsights(sampleEvents(), {
    nowMs: NOW,
    preset: "7d",
    exhausted: false,
    members: MEMBERS,
  });

  // Arrivals and departures per local hour, from the filtered set.
  assert.equal(insights.hourHistogram[18], 2);
  assert.equal(insights.hourDepartureHistogram[18], 1);
  assert.equal(insights.hourDepartureHistogram[17], 1);
  assert.equal(insights.hourDepartureHistogram[10], 1);

  // Prior window is Dec 10 19:00 to Dec 17 19:00. Only the Dec 17 18:00
  // Home arrival falls in it, and loaded data reaches back past its start.
  assert.equal(insights.previousPeriod.arrivals, 1);
  assert.equal(insights.previousPeriod.departures, 0);
  assert.equal(insights.previousPeriod.sos, 0);
  assert.equal(insights.previousPeriod.coversPrior, true);
});

test("windowMs override scopes the combined card window, invalid values fall back", () => {
  // 6 hour window: Dec 24 13:00 to 19:00. Only the Ground Floor visits and
  // the 18:09 SOS fall inside. Amit dwell is 18 min, Sloth visit is open.
  const sixHours = buildActivityInsights(sampleEvents(), {
    nowMs: NOW,
    preset: "7d",
    windowMs: 6 * 3_600_000,
    exhausted: false,
    members: MEMBERS,
  });
  assert.equal(sixHours.kpis.arrivals, 2);
  assert.equal(sixHours.kpis.departures, 1);
  assert.equal(sixHours.hourHistogram[18], 2);
  assert.equal(sixHours.hourDepartureHistogram[18], 1);
  assert.equal(sixHours.hourDepartureHistogram[17], 0);
  const gf = sixHours.perPlace.find((p) => p.placeId === "gf");
  assert.equal(gf.arrivals, 2);
  assert.equal(gf.totalDwellMs, 18 * 60_000);
  assert.equal(gf.completedVisits, 1);
  assert.equal(sixHours.coverage.coversRangeStart, true);

  // Invalid windowMs falls back to the preset (24h here: from Dec 23 19:00,
  // which still only catches the Dec 24 events above).
  const fallback = buildActivityInsights(sampleEvents(), {
    nowMs: NOW,
    preset: "24h",
    windowMs: -5,
    exhausted: false,
  });
  assert.equal(fallback.kpis.arrivals, 2);
  assert.equal(fallback.kpis.departures, 1);
  assert.equal(fallback.kpis.sos, 1);
});

test("previous period reports not covered when older events are not loaded", () => {
  const recent = sampleEvents().filter(
    (e) => Date.parse(e.occurredAt) >= new Date(2026, 11, 20, 0, 0).getTime(),
  );
  const insights = buildActivityInsights(recent, {
    nowMs: NOW,
    preset: "7d",
    exhausted: false,
  });
  assert.equal(insights.previousPeriod.coversPrior, false);
});

test("coverage reports partial data honestly until exhausted", () => {
  const recent = sampleEvents().filter(
    (e) => Date.parse(e.occurredAt) >= new Date(2026, 11, 20, 0, 0).getTime(),
  );
  const partial = buildActivityInsights(recent, {
    nowMs: NOW,
    preset: "30d",
    exhausted: false,
  });
  assert.equal(partial.coverage.coversRangeStart, false);
  assert.equal(partial.coverage.exhausted, false);

  const complete = buildActivityInsights(recent, {
    nowMs: NOW,
    preset: "30d",
    exhausted: true,
  });
  assert.equal(complete.coverage.coversRangeStart, true);
});

test("member filter narrows KPIs/list but rankings stay on the range set", () => {
  const insights = buildActivityInsights(sampleEvents(), {
    nowMs: NOW,
    preset: "7d",
    exhausted: true,
    memberUserId: "sloth",
    members: MEMBERS,
  });
  assert.equal(insights.kpis.arrivals, 1);
  assert.equal(insights.kpis.sos, 1);
  assert.ok(insights.filtered.every((e) => e.userId === "sloth"));
  assert.equal(insights.perMember.length, MEMBERS.length);
  assert.equal(insights.openVisits.length, 1);
  assert.equal(insights.openVisits[0].actorName, "Sloth");
  assert.equal(insights.openVisits[0].dwellMs, null);
});

test("mergeActivityPages dedupes by eventKey and keeps newest-first order", () => {
  const a = ev({ eventKey: "place:a", occurredAt: at(24, 10, 0) });
  const b = ev({ eventKey: "place:b", occurredAt: at(24, 9, 0) });
  const c = ev({ eventKey: "place:c", occurredAt: at(24, 8, 0) });
  const merged = mergeActivityPages([a, b], [b, c]);
  assert.deepEqual(
    merged.map((e) => e.eventKey),
    ["place:a", "place:b", "place:c"],
  );
});

test("formatDurationMs renders compact durations", () => {
  assert.equal(formatDurationMs(45_000), "45s");
  assert.equal(formatDurationMs(12 * 60_000), "12m");
  assert.equal(formatDurationMs(65 * 60_000), "1h 05m");
  assert.equal(formatDurationMs(26 * 3_600_000), "1d 2h");
  assert.equal(formatDurationMs(null), "-");
  assert.equal(formatDurationMs(-5), "-");
});
