import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ts = require(path.resolve(__dirname, "../../../../node_modules/typescript"));

function loadTsModule(relPath, extraGlobals = {}) {
  const srcPath = path.resolve(__dirname, relPath);
  const src = fs.readFileSync(srcPath, "utf8");
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  const fakeRequire = (spec) => {
    if (spec.startsWith("npm:")) return { createClient: () => ({}) };
    return require(spec);
  };
  const argNames = ["exports", "require", "module", ...Object.keys(extraGlobals)];
  const argValues = [mod.exports, fakeRequire, mod, ...Object.values(extraGlobals)];
  new Function(...argNames, outputText)(...argValues);
  return mod.exports;
}

const policy = loadTsModule("../utils/liveLinkPolicy.ts");
const edgeLiveLink = loadTsModule("../../../../../supabase/functions/live-link/index.ts");
const edgeBgeoIngest = loadTsModule(
  "../../../../../supabase/functions/bgeo-ingest/index.ts",
  { Deno: { serve() {}, env: { get: () => undefined } } },
);

const VALID_TOKEN = "a".repeat(64);

test("buildLiveLinkShareUrl puts secret token in URL fragment only", () => {
  const url = policy.buildLiveLinkShareUrl("https://safecordon-live.vercel.app/", VALID_TOKEN);
  assert.equal(url, `https://safecordon-live.vercel.app/#${VALID_TOKEN}`);
  assert.equal(url.includes("?"), false);
  assert.throws(() => policy.buildLiveLinkShareUrl("https://example.com", "short"));
  assert.throws(() => policy.buildLiveLinkShareUrl("", VALID_TOKEN));
});

test("validateBirthMonthYear validates range and rejects future months", () => {
  const now = new Date("2027-01-15T00:00:00Z");
  assert.deepEqual(policy.validateBirthMonthYear("1999", 6, now), {
    ok: true,
    birthYear: 1999,
    birthMonth: 6,
  });
  assert.equal(policy.validateBirthMonthYear("2027", 2, now).ok, false);
  assert.equal(policy.validateBirthMonthYear("99", 6, now).ok, false);
  assert.equal(policy.validateBirthMonthYear("2000", null, now).ok, false);
});

test("parseLiveLinkErrorCode and formatting helpers work cleanly", () => {
  assert.equal(
    policy.parseLiveLinkErrorCode(new Error("AGE_UNVERIFIED: missing")),
    "AGE_UNVERIFIED",
  );
  assert.equal(
    policy.parseLiveLinkErrorCode(new Error("AGE_MINOR: blocked")),
    "AGE_MINOR",
  );
  assert.equal(
    policy.stripLiveLinkErrorPrefix("MAX_ACTIVE_LINKS: Too many"),
    "Too many",
  );
  assert.equal(policy.formatDurationLabel(30), "30 min");
  assert.equal(policy.formatDurationLabel(60), "1 hour");
  assert.equal(policy.formatDurationLabel(480), "8 hours");
  assert.equal(policy.formatViewerSummary(3, 20), "3 / 20 viewers");
  assert.equal(
    policy.formatRemainingTime("2027-01-01T12:05:30Z", Date.parse("2027-01-01T12:00:00Z")),
    "5m 30s left",
  );
});

test("deduplicateDestinations merges identical places across circles", () => {
  const out = policy.deduplicateDestinations([
    { id: "1", name: "Home", lat: 30.7046, lng: 76.7179 },
    { id: "2", name: "home", lat: 30.70461, lng: 76.71791 },
    { id: "3", name: "Office", lat: 30.7333, lng: 76.7794 },
  ]);
  assert.equal(out.length, 2);
});

test("live-link edge helper prefers header token, validates viewer id, and maps statuses", () => {
  assert.equal(
    edgeLiveLink.extractTokenFromRequest("/functions/v1/live-link", VALID_TOKEN),
    VALID_TOKEN,
  );
  assert.equal(
    edgeLiveLink.extractTokenFromRequest(`/functions/v1/live-link/${VALID_TOKEN}`, null),
    VALID_TOKEN,
  );
  assert.equal(edgeLiveLink.extractTokenFromRequest("/functions/v1/live-link", "bad"), null);
  assert.equal(edgeLiveLink.extractViewerId("viewer-1234567890-abcdef"), "viewer-1234567890-abcdef");
  assert.equal(edgeLiveLink.extractViewerId("short"), null);

  const withHeader = new Headers({
    "x-viewer-id": "viewer-1234567890-abcdef",
    "x-forwarded-for": "1.2.3.4",
    "user-agent": "TestBrowser/1.0",
  });
  assert.equal(edgeLiveLink.resolveViewerKey(withHeader), "vid:viewer-1234567890-abcdef");

  const withoutHeader = new Headers({
    "x-forwarded-for": "1.2.3.4",
    "user-agent": "curl/8.0",
  });
  assert.equal(edgeLiveLink.resolveViewerKey(withoutHeader), "ipua:1.2.3.4|curl/8.0");

  assert.equal(edgeLiveLink.mapPublicStateToHttp({ status: "ended" }).status, 410);
  assert.equal(edgeLiveLink.mapPublicStateToHttp({ status: "viewer_limit" }).status, 403);
  assert.equal(edgeLiveLink.mapPublicStateToHttp({ status: "invalid" }).status, 404);

  const active = edgeLiveLink.mapPublicStateToHttp({
    status: "active",
    firstName: "Sunil",
    expiresAt: "2027-01-01T14:00:00Z",
    serverTime: "2027-01-01T12:00:00Z",
    destination: null,
    location: { lat: 30.7, lng: 76.7, accuracyMeters: 12, recordedAt: "2027-01-01T11:59:50Z", ageSeconds: 10, isStale: false },
    remainingDistanceM: null,
    arrived: false,
    email: "should-not-leak@example.com",
    battery_level: 42,
  });
  assert.equal(active.status, 200);
  assert.equal(active.body.firstName, "Sunil");
  assert.equal("email" in active.body, false);
  assert.equal("battery_level" in active.body, false);
});

test("resolveCorsOrigin matches allowed Vercel origins strictly", () => {
  assert.equal(edgeLiveLink.resolveCorsOrigin("https://a.vercel.app", null), "*");
  assert.equal(
    edgeLiveLink.resolveCorsOrigin(
      "https://live.safecordon.app",
      "https://safecordon-live.vercel.app, https://live.safecordon.app",
    ),
    "https://live.safecordon.app",
  );
  assert.equal(
    edgeLiveLink.resolveCorsOrigin(
      "https://evil.example.com",
      "https://safecordon-live.vercel.app",
    ),
    "https://safecordon-live.vercel.app",
  );
});

test("bgeo selectLivePinCandidate enforces fast-pin, outlier guard, and static drift heartbeat", () => {
  const baseMs = Date.parse("2027-01-01T12:00:00Z");
  const stored = {
    lat: 30.7046,
    lng: 76.7179,
    accuracyMeters: 12,
    recordedAtMs: baseMs,
  };

  // Noisy cell-tower jump replacing a recent sharp GPS pin is ignored.
  const noisy = {
    bgeoUuid: "u1",
    clientPointId: "u1",
    lat: 30.71,
    lng: 76.72,
    batteryLevel: null,
    isCharging: null,
    accuracyMeters: 180,
    speedMps: 5,
    recordedAt: new Date(baseMs + 10_000).toISOString(),
    recordedAtMs: baseMs + 10_000,
  };
  assert.equal(edgeBgeoIngest.selectLivePinCandidate([noisy], stored, true), null);

  // Impossible teleport jump (>60 m/s in 10s) is rejected.
  const teleport = {
    ...noisy,
    bgeoUuid: "u2",
    lat: 30.75,
    accuracyMeters: 20,
    speedMps: 80,
  };
  assert.equal(edgeBgeoIngest.selectLivePinCandidate([teleport], stored, true), null);

  // Small indoor GPS drift (<10m while stationary, <60s) is ignored.
  const drift = {
    ...noisy,
    bgeoUuid: "u3",
    lat: 30.70463,
    lng: 76.71793,
    accuracyMeters: 10,
    speedMps: 0.1,
    recordedAt: new Date(baseMs + 12_000).toISOString(),
    recordedAtMs: baseMs + 12_000,
  };
  assert.equal(edgeBgeoIngest.selectLivePinCandidate([drift], stored, true), null);

  // Same stationary position at 60s heartbeat IS accepted so viewer stays LIVE.
  const heartbeat = {
    ...drift,
    bgeoUuid: "u4",
    recordedAt: new Date(baseMs + 60_000).toISOString(),
    recordedAtMs: baseMs + 60_000,
  };
  assert.equal(edgeBgeoIngest.selectLivePinCandidate([heartbeat], stored, true)?.bgeoUuid, "u4");

  // Moving accurate fix after 6s IS accepted in fast-pin lane!
  const moving = {
    ...noisy,
    bgeoUuid: "u5",
    lat: 30.7052,
    lng: 76.7185,
    accuracyMeters: 8,
    speedMps: 12,
    recordedAt: new Date(baseMs + 6_000).toISOString(),
    recordedAtMs: baseMs + 6_000,
  };
  assert.equal(edgeBgeoIngest.selectLivePinCandidate([moving], stored, true)?.bgeoUuid, "u5");
});
