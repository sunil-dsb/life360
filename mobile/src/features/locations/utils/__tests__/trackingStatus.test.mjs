import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ts = require(path.resolve(__dirname, "../../../../../node_modules/typescript"));

function loadTrackingStatus() {
  const src = fs.readFileSync(
    path.resolve(__dirname, "../trackingStatus.ts"),
    "utf8",
  );
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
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

const { describeTrackingStatus } = loadTrackingStatus();

test("describes each explicit stopped-updating reason", () => {
  assert.equal(
    describeTrackingStatus("stopped_updating", "sharing_paused")?.title,
    "Sharing paused",
  );
  assert.equal(
    describeTrackingStatus("stopped_updating", "permission_denied")?.title,
    "Location permission off",
  );
  assert.equal(
    describeTrackingStatus("stopped_updating", "service_stopped")?.title,
    "Location tracking stopped",
  );
  assert.equal(
    describeTrackingStatus("stopped_updating", "no_recent_location")?.title,
    "No recent location",
  );
  for (const reason of [
    "sharing_paused",
    "permission_denied",
    "service_stopped",
    "no_recent_location",
  ]) {
    const copy = describeTrackingStatus("stopped_updating", reason);
    assert.equal(copy?.stopped, true);
    assert.ok(copy?.detail.length > 10);
  }
});

test("does not claim a definite cause for offline or stale devices", () => {
  const offline = describeTrackingStatus("offline", null);
  assert.equal(offline?.title, "Offline or app closed");
  assert.match(offline?.detail ?? "", /offline/i);
  assert.equal(offline?.stopped, true);

  const stale = describeTrackingStatus("stale", null);
  assert.equal(stale?.title, "Location may be delayed");
  assert.equal(stale?.stopped, false);
});

test("returns no override copy for live or unknown members", () => {
  assert.equal(describeTrackingStatus("live", null), null);
  assert.equal(describeTrackingStatus(null, null), null);
});
