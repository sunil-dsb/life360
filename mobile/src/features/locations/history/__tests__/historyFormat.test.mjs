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
const { formatAccuracyMeters, formatSpeedKmh } = loadTs(
  path.join(historyDir, "historyFormat.ts"),
);

test("formatSpeedKmh converts m/s to km/h and marks dwell samples as Still", () => {
  assert.equal(formatSpeedKmh(null), null);
  assert.equal(formatSpeedKmh(undefined), null);
  assert.equal(formatSpeedKmh(Number.NaN), null);
  assert.equal(formatSpeedKmh(-1), null);
  assert.equal(formatSpeedKmh(0), "Still");
  assert.equal(formatSpeedKmh(0.49), "Still");
  assert.equal(formatSpeedKmh(1), "3.6 km/h");
  assert.equal(formatSpeedKmh(2.7), "9.7 km/h");
  assert.equal(formatSpeedKmh(5), "18 km/h");
});

test("formatAccuracyMeters formats GPS accuracy radii", () => {
  assert.equal(formatAccuracyMeters(null), null);
  assert.equal(formatAccuracyMeters(undefined), null);
  assert.equal(formatAccuracyMeters(Number.NaN), null);
  assert.equal(formatAccuracyMeters(-2), null);
  assert.equal(formatAccuracyMeters(0.4), "<1 m");
  assert.equal(formatAccuracyMeters(8), "±8 m");
  assert.equal(formatAccuracyMeters(7.6), "±8 m");
});
