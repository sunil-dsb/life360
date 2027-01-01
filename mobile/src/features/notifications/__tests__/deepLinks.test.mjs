import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ts = require(path.resolve(__dirname, "../../../../node_modules/typescript"));

function loadDeepLinks() {
  const src = fs.readFileSync(path.resolve(__dirname, "../deepLinks.ts"), "utf8");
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

const { parseMapFocusUrl } = loadDeepLinks();

test("parses SOS deep links with camelCase params", () => {
  const focus = parseMapFocusUrl(
    "safecordon://map?focus=sos&eventId=e-1&circleId=c-1&userId=u-1&lat=30.7046&lng=76.7179",
  );
  assert.deepEqual(focus, {
    circleId: "c-1",
    userId: "u-1",
    lat: 30.7046,
    lng: 76.7179,
    eventId: "e-1",
    kind: "sos",
  });
});

test("parses triple-slash map links and snake_case params", () => {
  const focus = parseMapFocusUrl(
    "safecordon:///map?circle_id=c-2&user_id=u-2&event_id=e-2&lat=10&lng=20&focus=SOS",
  );
  assert.equal(focus?.circleId, "c-2");
  assert.equal(focus?.userId, "u-2");
  assert.equal(focus?.eventId, "e-2");
  assert.equal(focus?.lat, 10);
  assert.equal(focus?.lng, 20);
  assert.equal(focus?.kind, "sos");
});

test("drops out-of-range coordinates but keeps the rest of the target", () => {
  const focus = parseMapFocusUrl(
    "safecordon://map?circleId=c-1&userId=u-1&lat=999&lng=76",
  );
  assert.equal(focus?.userId, "u-1");
  assert.equal(focus?.lat, null);
  assert.equal(focus?.lng, 76);
});

test("ignores unrelated or empty links", () => {
  assert.equal(parseMapFocusUrl(null), null);
  assert.equal(parseMapFocusUrl("not a url"), null);
  assert.equal(parseMapFocusUrl("https://example.com/map?userId=u-1"), null);
  assert.equal(parseMapFocusUrl("safecordon://places?placeId=p-1"), null);
  assert.equal(parseMapFocusUrl("safecordon://map"), null);
});
