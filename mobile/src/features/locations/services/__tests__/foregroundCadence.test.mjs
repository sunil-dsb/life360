import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ts = require(path.resolve(__dirname, "../../../../../node_modules/typescript"));

function loadTs(filePath) {
  const resolved = path.resolve(filePath);
  const source = fs.readFileSync(resolved, "utf8");
  const { outputText } = ts.transpileModule(source, {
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

const cadence = loadTs(path.resolve(__dirname, "..", "foregroundCadence.ts"));
const {
  FOREGROUND_MOVING_WRITE_INTERVAL_MS,
  FOREGROUND_STATIONARY_WRITE_INTERVAL_MS,
  foregroundWriteIntervalMs,
  shouldWriteForegroundPoint,
} = cadence;

test("foreground cadence is 30s moving and 60s stationary", () => {
  assert.equal(FOREGROUND_MOVING_WRITE_INTERVAL_MS, 30_000);
  assert.equal(FOREGROUND_STATIONARY_WRITE_INTERVAL_MS, 60_000);
  assert.equal(foregroundWriteIntervalMs("moving"), 30_000);
  assert.equal(foregroundWriteIntervalMs("stationary"), 60_000);
});

test("moving foreground writes after 30 seconds", () => {
  const lastCapturedAtMs = 1_000_000;
  assert.equal(
    shouldWriteForegroundPoint({
      mode: "moving",
      nowMs: lastCapturedAtMs + 29_999,
      lastCapturedAtMs,
    }),
    false
  );
  assert.equal(
    shouldWriteForegroundPoint({
      mode: "moving",
      nowMs: lastCapturedAtMs + 30_000,
      lastCapturedAtMs,
    }),
    true
  );
});

test("stationary foreground writes after 60 seconds", () => {
  const lastCapturedAtMs = 1_000_000;
  assert.equal(
    shouldWriteForegroundPoint({
      mode: "stationary",
      nowMs: lastCapturedAtMs + 59_999,
      lastCapturedAtMs,
    }),
    false
  );
  assert.equal(
    shouldWriteForegroundPoint({
      mode: "stationary",
      nowMs: lastCapturedAtMs + 60_000,
      lastCapturedAtMs,
    }),
    true
  );
});

test("first fix and invalid timestamps are written immediately", () => {
  assert.equal(
    shouldWriteForegroundPoint({ mode: "moving", nowMs: 1_000, lastCapturedAtMs: null }),
    true
  );
  assert.equal(
    shouldWriteForegroundPoint({ mode: "stationary", nowMs: 1_000, lastCapturedAtMs: null }),
    true
  );
  assert.equal(
    shouldWriteForegroundPoint({
      mode: "stationary",
      nowMs: 1_000,
      lastCapturedAtMs: 1_500,
    }),
    true
  );
});

test("chain of 3s watcher ticks respects minimum cadence", () => {
  const start = 1_000_000;
  let lastCapturedAtMs = start;
  const writes = [];
  for (let tick = 1; tick <= 40; tick += 1) {
    const nowMs = start + tick * 3_000;
    if (
      shouldWriteForegroundPoint({
        mode: "stationary",
        nowMs,
        lastCapturedAtMs,
      })
    ) {
      writes.push(nowMs - start);
      lastCapturedAtMs = nowMs;
    }
  }
  assert.deepEqual(writes, [60_000, 120_000]);
});
