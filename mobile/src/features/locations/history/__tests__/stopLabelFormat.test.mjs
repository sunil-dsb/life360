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
  const source = fs.readFileSync(filePath, "utf8");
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

const { buildStopSubtitle, unsavedStopTitle } = loadTs(
  path.resolve(__dirname, "..", "stopLabelFormat.ts"),
);

const details = (overrides) => ({
  name: null,
  street: null,
  area: null,
  city: null,
  region: null,
  ...overrides,
});

test("prefers a named POI and keeps the subtitle to two parts", () => {
  const d = details({
    name: "Gold's Gym",
    street: "Sector 70",
    area: "Sector 70",
    city: "Mohali",
    region: "Punjab",
  });
  const title = unsavedStopTitle(d);
  assert.equal(title, "Gold's Gym");
  assert.equal(buildStopSubtitle(d, title), "Sector 70, Mohali");
});

test("rejects bare door numbers as titles", () => {
  const d = details({
    name: "1002",
    area: "Sector 66",
    city: "Sahibzada Ajit Singh Nagar",
    region: "Punjab",
  });
  const title = unsavedStopTitle(d);
  assert.equal(title, "Sector 66");
  assert.equal(buildStopSubtitle(d, title), "Sahibzada Ajit Singh Nagar, Punjab");
});

test("rejects Plus Codes as titles", () => {
  const d = details({
    name: "MQ96+JXG",
    area: "Dharamgarh",
    city: "Mohali",
    region: "Punjab",
  });
  const title = unsavedStopTitle(d);
  assert.equal(title, "Dharamgarh");
  assert.equal(buildStopSubtitle(d, title), "Mohali, Punjab");
});

test("saved place title is kept and its address excludes the title", () => {
  const d = details({
    name: "Some OSM name",
    street: "Main Street",
    area: "Sector 68",
    city: "Mohali",
    region: "Punjab",
  });
  assert.equal(buildStopSubtitle(d, "Home"), "Main Street, Sector 68");
});

test("non-Latin place names are preserved", () => {
  const d = details({ name: "गुरुद्वारा", area: "सेक्टर ६६", city: "मोहाली" });
  const title = unsavedStopTitle(d);
  assert.equal(title, "गुरुद्वारा");
  assert.equal(buildStopSubtitle(d, title), "सेक्टर ६६, मोहाली");
});

test("no useful fields returns nulls instead of empty punctuation", () => {
  const d = details({ name: "1002", street: "3", city: " " });
  assert.equal(unsavedStopTitle(d), null);
  assert.equal(buildStopSubtitle(d, "Unnamed place"), null);
});
