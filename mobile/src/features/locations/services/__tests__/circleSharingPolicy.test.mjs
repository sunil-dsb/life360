import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ts = require(path.resolve(__dirname, "../../../../../node_modules/typescript"));

function loadCircleSharingPolicy() {
  const srcPath = path.resolve(__dirname, "../circleSharingPolicy.ts");
  const src = fs.readFileSync(srcPath, "utf8");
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
    require,
    mod,
  );
  return mod.exports;
}

const {
  formatCircleSharingSummary,
  shouldPromptPauseAll,
  mergePendingCircleSharing,
  shouldKeepLocalGeofenceActive,
} = loadCircleSharingPolicy();

const sampleCircles = [
  { circleId: "c1", name: "Family", icon: "home", memberCount: 4, locationSharingEnabled: true },
  { circleId: "c2", name: "Work", icon: "briefcase", memberCount: 6, locationSharingEnabled: true },
  { circleId: "c3", name: "Friends", icon: "people", memberCount: 3, locationSharingEnabled: false },
];

test("formatCircleSharingSummary describes master pause, all, partial, zero, and empty cleanly", () => {
  assert.equal(formatCircleSharingSummary(sampleCircles, true), "Paused for all circles");
  assert.equal(formatCircleSharingSummary([], false), "No circles yet");
  assert.equal(
    formatCircleSharingSummary([sampleCircles[0]], false),
    "All circles (1)",
  );
  assert.equal(
    formatCircleSharingSummary(
      sampleCircles.map((c) => ({ ...c, locationSharingEnabled: true })),
      false,
    ),
    "All circles (3 of 3)",
  );
  assert.equal(formatCircleSharingSummary(sampleCircles, false), "Selected circles (2 of 3)");
  assert.equal(
    formatCircleSharingSummary(
      sampleCircles.map((c) => ({ ...c, locationSharingEnabled: false })),
      false,
    ),
    "No circles selected",
  );
});

test("shouldPromptPauseAll fires only when turning off the last enabled circle", () => {
  assert.equal(shouldPromptPauseAll(sampleCircles, "c1", false), false);
  assert.equal(shouldPromptPauseAll(sampleCircles, "c3", true), false);

  const onlyOneEnabled = [
    { circleId: "c1", name: "Family", icon: "home", memberCount: 4, locationSharingEnabled: true },
    { circleId: "c2", name: "Work", icon: "briefcase", memberCount: 6, locationSharingEnabled: false },
  ];
  assert.equal(shouldPromptPauseAll(onlyOneEnabled, "c1", false), true);
  assert.equal(shouldPromptPauseAll(onlyOneEnabled, "c2", false), false);
  assert.equal(shouldPromptPauseAll(onlyOneEnabled, "c1", true), false);
});

test("mergePendingCircleSharing overlays offline toggles without losing other circles", () => {
  const merged = mergePendingCircleSharing(sampleCircles, { c2: false, c3: true });
  assert.deepEqual(
    merged.map((c) => [c.circleId, c.locationSharingEnabled]),
    [
      ["c1", true],
      ["c2", false],
      ["c3", true],
    ],
  );
});

test("shouldKeepLocalGeofenceActive requires active circle, circle sharing on, and master on", () => {
  assert.equal(shouldKeepLocalGeofenceActive("c1", false, false), true);
  assert.equal(shouldKeepLocalGeofenceActive("c1", true, false), false);
  assert.equal(shouldKeepLocalGeofenceActive("c1", false, true), false);
  assert.equal(shouldKeepLocalGeofenceActive(null, false, false), false);
});
