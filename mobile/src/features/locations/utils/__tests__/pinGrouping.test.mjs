import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ts = require(path.resolve(__dirname, "../../../../../node_modules/typescript"));

function loadPinGrouping() {
  const srcPath = path.resolve(__dirname, "../pinGrouping.ts");
  const src = fs.readFileSync(srcPath, "utf8");
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  new Function("exports", "require", "module", outputText)(mod.exports, require, mod);
  return mod.exports;
}

const {
  GROUP_THRESHOLD_DP,
  MAX_CLUSTER_ZOOM,
  computeFanRingGeometry,
  computeFanViewportAdjustment,
  computeTapActionForCluster,
  groupProjectedPins,
  mercatorProjectDp,
} = loadPinGrouping();

function makePin(userId, x, y, lng = 76.7379, lat = 30.6776) {
  return { userId, x, y, lng, lat };
}

test("merges pins closer than ~44dp and keeps distant pins separate", () => {
  const pins = [
    makePin("u-c", 100, 200),
    makePin("u-a", 118, 210),
    makePin("u-b", 122, 195),
    makePin("u-d", 220, 200),
  ];

  const result = groupProjectedPins(pins);
  assert.equal(result.clusters.length, 1);
  assert.equal(result.clusters[0].members.length, 3);
  assert.deepEqual(
    result.clusters[0].members.map((m) => m.userId),
    ["u-a", "u-b", "u-c"],
  );
  assert.equal(result.singles.length, 1);
  assert.equal(result.singles[0].userId, "u-d");
});

test("boundary at exactly 44dp stays ungrouped", () => {
  const pins = [
    makePin("u-1", 100, 100),
    makePin("u-2", 100 + GROUP_THRESHOLD_DP, 100),
  ];

  const result = groupProjectedPins(pins);
  assert.equal(result.clusters.length, 0);
  assert.equal(result.singles.length, 2);
});

test("never groups selected or urgent SOS pins and keeps them last (on top)", () => {
  const pins = [
    makePin("u-1", 150, 200),
    makePin("u-2", 152, 201),
    makePin("u-selected", 151, 200),
    makePin("u-sos", 150, 202),
  ];

  const excluded = new Set(["u-selected", "u-sos"]);
  const result = groupProjectedPins(pins, { excludeUserIds: excluded });

  assert.equal(result.clusters.length, 1);
  assert.deepEqual(
    result.clusters[0].members.map((m) => m.userId),
    ["u-1", "u-2"],
  );
  assert.deepEqual(
    result.singles.map((s) => s.userId),
    ["u-selected", "u-sos"],
  );
});

test("computeTapActionForCluster chooses zoom when distinct spots separate by zoom 17", () => {
  const members = [
    { lng: 76.735, lat: 30.6776 },
    { lng: 76.7397, lat: 30.6776 },
  ];

  const action = computeTapActionForCluster(members, 11);
  assert.equal(action.type, "zoom");
  assert(action.zoom > 11 && action.zoom <= MAX_CLUSTER_ZOOM);
  const p0 = mercatorProjectDp(members[0].lng, members[0].lat, action.zoom);
  const p1 = mercatorProjectDp(members[1].lng, members[1].lat, action.zoom);
  assert(Math.hypot(p0.x - p1.x, p0.y - p1.y) >= GROUP_THRESHOLD_DP);
});

test("computeTapActionForCluster chooses fan when markers share the same spot at zoom 17", () => {
  const members = [
    { lng: 76.7379, lat: 30.6776 },
    { lng: 76.73792, lat: 30.67761 },
    { lng: 76.7379, lat: 30.6776 },
  ];

  const action = computeTapActionForCluster(members, 14);
  assert.equal(action.type, "fan");
  assert(Math.abs(action.center[0] - 76.73791) < 0.001);
});

test("computeFanRingGeometry grows radius with count so adjacent slots never touch", () => {
  const two = computeFanRingGeometry(2, { screenWidth: 360 });
  const five = computeFanRingGeometry(5, { screenWidth: 360 });
  const six = computeFanRingGeometry(6, { screenWidth: 420 });

  assert.equal(two.slots.length, 2);
  assert.equal(two.slots[0].dy, 0);
  assert.equal(two.slots[1].dy, 0);
  assert(five.radius > two.radius, "Radius must grow for larger groups");

  for (const geom of [two, five, six]) {
    for (let i = 0; i < geom.slots.length; i++) {
      const next = geom.slots[(i + 1) % geom.slots.length];
      const chord = Math.hypot(geom.slots[i].dx - next.dx, geom.slots[i].dy - next.dy);
      assert(chord >= 68, `Expected >= 68dp spacing between faces, got ${chord}`);
    }
  }
});

test("computeTapActionForCluster never zooms backwards or stalls at zoom >= 17", () => {
  // 3 chained pins spanning ~56dp at zoom 17 (> 44dp), where A+B chain with C.
  const chained = [
    { lng: 76.7379, lat: 30.6776 },
    { lng: 76.73804, lat: 30.6776 },
    { lng: 76.73819, lat: 30.6776 },
  ];

  const atMax = computeTapActionForCluster(chained, MAX_CLUSTER_ZOOM);
  assert.equal(atMax.type, "fan");

  const pastMax = computeTapActionForCluster(chained, 18.5);
  assert.equal(pastMax.type, "fan");

  const nearMax = computeTapActionForCluster(chained, MAX_CLUSTER_ZOOM - 0.1);
  assert.equal(nearMax.type, "fan");

  // Average center matches mean cluster marker position for fan alignment.
  const expectedLng = (chained[0].lng + chained[1].lng + chained[2].lng) / 3;
  assert(Math.abs(atMax.center[0] - expectedLng) < 1e-7);
});

test("groupProjectedPins safely isolates non-finite coordinates without breaking clusters", () => {
  const pins = [
    makePin("u-bad", Number.NaN, 100),
    makePin("u-1", 180, 220),
    makePin("u-2", 188, 225),
  ];

  const result = groupProjectedPins(pins);
  assert.equal(result.clusters.length, 1);
  assert.equal(result.clusters[0].members.length, 2);
  assert.equal(result.singles.length, 1);
  assert.equal(result.singles[0].userId, "u-bad");
});

test("computeFanViewportAdjustment keeps edges unobstructed and leaves safe spots still", () => {
  const geom = computeFanRingGeometry(4, { screenWidth: 390, availableHeight: 500 });
  const viewport = { width: 390, height: 840 };
  const safeInsets = { top: 80, right: 16, bottom: 100, left: 16 };

  const centered = computeFanViewportAdjustment(
    { x: 195, y: 400 },
    geom,
    viewport,
    safeInsets,
  );
  assert.equal(centered.needsPan, false);
  assert.equal(centered.dx, 0);
  assert.equal(centered.dy, 0);

  const nearBottomRight = computeFanViewportAdjustment(
    { x: 370, y: 760 },
    geom,
    viewport,
    safeInsets,
  );
  assert.equal(nearBottomRight.needsPan, true);
  assert(nearBottomRight.dx < 0, "Expected leftward pan away from right edge");
  assert(nearBottomRight.dy < 0, "Expected upward pan away from bottom bar");
});
