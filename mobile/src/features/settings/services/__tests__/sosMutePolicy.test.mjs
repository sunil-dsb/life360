import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ts = require(path.resolve(__dirname, "../../../../../node_modules/typescript"));

function loadSosMutePolicy() {
  const srcPath = path.resolve(__dirname, "../sosMutePolicy.ts");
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
  SOS_MUTE_MAX_MINUTES,
  SOS_MUTE_PRESETS,
  getLocalDateKey,
  isSosAlarmMutedNow,
  getSosMuteStatus,
  formatSosMutedNotice,
} = loadSosMutePolicy();

test("SOS mute presets stay within the 2-hour daily cap", () => {
  assert.equal(SOS_MUTE_MAX_MINUTES, 120);
  assert.deepEqual(
    SOS_MUTE_PRESETS.map((p) => p.minutes),
    [30, 60, 120],
  );
  for (const preset of SOS_MUTE_PRESETS) {
    assert.ok(preset.minutes > 0 && preset.minutes <= SOS_MUTE_MAX_MINUTES);
  }
});

test("getLocalDateKey respects IANA timezone midnight rollover and invalid fallback", () => {
  // 2026-12-23T20:00:00Z is already 2026-12-24 01:30 in Asia/Kolkata (+05:30).
  const lateUtc = new Date("2026-12-23T20:00:00Z");
  assert.equal(getLocalDateKey("Asia/Kolkata", lateUtc), "2026-12-24");
  assert.equal(getLocalDateKey("UTC", lateUtc), "2026-12-23");
  assert.equal(getLocalDateKey("Invalid/Not_A_Zone", lateUtc), "2026-12-23");
  assert.equal(getLocalDateKey(null, lateUtc), "2026-12-23");
});

test("isSosAlarmMutedNow handles future, past, null, and invalid timestamps", () => {
  const now = new Date("2026-12-24T10:00:00Z");
  assert.equal(isSosAlarmMutedNow("2026-12-24T10:30:00Z", now), true);
  assert.equal(isSosAlarmMutedNow("2026-12-24T10:00:00Z", now), false);
  assert.equal(isSosAlarmMutedNow("2026-12-24T09:59:59Z", now), false);
  assert.equal(isSosAlarmMutedNow(null, now), false);
  assert.equal(isSosAlarmMutedNow("", now), false);
  assert.equal(isSosAlarmMutedNow("not-a-date", now), false);
});

test("getSosMuteStatus enforces once-per-day slot including early resume and next-day reset", () => {
  const morningIst = new Date("2026-12-24T04:00:00Z"); // 09:30 IST

  // Unused today.
  assert.deepEqual(
    getSosMuteStatus(
      { sosMutedUntil: null, sosMuteDay: null, timezone: "Asia/Kolkata" },
      morningIst,
    ),
    {
      isMuted: false,
      mutedUntilIso: null,
      mutedUntilLabel: "",
      usedToday: false,
      canMuteToday: true,
    },
  );

  // Actively muted today.
  const active = getSosMuteStatus(
    {
      sosMutedUntil: "2026-12-24T05:30:00Z",
      sosMuteDay: "2026-12-24",
      timezone: "Asia/Kolkata",
    },
    morningIst,
  );
  assert.equal(active.isMuted, true);
  assert.equal(active.mutedUntilIso, "2026-12-24T05:30:00Z");
  assert.ok(active.mutedUntilLabel.length > 0);
  assert.equal(active.usedToday, true);
  assert.equal(active.canMuteToday, false);

  // Resumed early on the same day: slot remains used.
  assert.deepEqual(
    getSosMuteStatus(
      {
        sosMutedUntil: null,
        sosMuteDay: "2026-12-24",
        timezone: "Asia/Kolkata",
      },
      morningIst,
    ),
    {
      isMuted: false,
      mutedUntilIso: null,
      mutedUntilLabel: "",
      usedToday: true,
      canMuteToday: false,
    },
  );

  // Next local calendar day: slot resets automatically.
  const nextMorningIst = new Date("2026-12-25T00:01:00Z"); // 05:31 IST
  assert.equal(
    getSosMuteStatus(
      {
        sosMutedUntil: null,
        sosMuteDay: "2026-12-24",
        timezone: "Asia/Kolkata",
      },
      nextMorningIst,
    ).canMuteToday,
    true,
  );
});

test("formatSosMutedNotice handles empty, single, and multiple muted members", () => {
  assert.equal(formatSosMutedNotice([]), null);

  const single = formatSosMutedNotice([
    { userId: "u-1", name: "Amit", mutedUntil: "2026-12-24T12:30:00Z" },
  ]);
  assert.ok(single?.startsWith("Amit has SOS alarm muted until "));

  const singleInvalidTime = formatSosMutedNotice([
    { userId: "u-1", name: "Amit", mutedUntil: "invalid" },
  ]);
  assert.equal(singleInvalidTime, "Amit has SOS alarm muted right now.");

  const multiple = formatSosMutedNotice([
    { userId: "u-1", name: "Amit", mutedUntil: "2026-12-24T12:30:00Z" },
    { userId: "u-2", name: "Priya", mutedUntil: "2026-12-24T13:00:00Z" },
  ]);
  assert.equal(multiple, "2 members have SOS alarm muted right now.");
});
