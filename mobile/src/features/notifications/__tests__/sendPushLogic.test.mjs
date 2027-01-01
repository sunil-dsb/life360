import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ts = require(path.resolve(__dirname, "../../../../node_modules/typescript"));

function loadSendPushModule() {
  const srcPath = path.resolve(__dirname, "../../../../../supabase/functions/send-push/index.ts");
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
    mod
  );
  return mod.exports;
}

const {
  parseClockMinutes,
  isWithinQuietHours,
  classifyRecipientDelivery,
  isSosAlarmMuted,
  buildFcmMessage,
} = loadSendPushModule();

test("parseClockMinutes parses HH:MM and Postgres HH:MM:SS cleanly", () => {
  assert.equal(parseClockMinutes("00:00"), 0);
  assert.equal(parseClockMinutes("22:30:00"), 22 * 60 + 30);
  assert.equal(parseClockMinutes("7:05"), 7 * 60 + 5);
  assert.equal(parseClockMinutes("24:00"), null);
  assert.equal(parseClockMinutes("invalid"), null);
});

test("isWithinQuietHours handles timezone conversion and overnight wrap", () => {
  // 2026-12-22T17:00:00Z is 22:30 in Asia/Kolkata (+05:30).
  const lateIst = new Date("2026-12-22T17:00:00Z");
  // 2026-12-22T02:30:00Z is 08:00 in Asia/Kolkata (+05:30).
  const morningIst = new Date("2026-12-22T02:30:00Z");

  const overnightPref = {
    user_id: "u-1",
    quiet_hours_enabled: true,
    quiet_start: "22:00:00",
    quiet_end: "07:00:00",
    timezone: "Asia/Kolkata",
  };

  assert.equal(isWithinQuietHours(overnightPref, lateIst), true);
  assert.equal(isWithinQuietHours(overnightPref, morningIst), false);
  assert.equal(isWithinQuietHours({ ...overnightPref, quiet_hours_enabled: false }, lateIst), false);

  // Same-day window 09:00-17:00 UTC.
  const daytimePref = {
    user_id: "u-1",
    quiet_hours_enabled: true,
    quiet_start: "09:00",
    quiet_end: "17:00",
    timezone: "Invalid/Zone_Fallback_To_UTC",
  };
  assert.equal(isWithinQuietHours(daytimePref, new Date("2026-12-22T12:00:00Z")), true);
  assert.equal(isWithinQuietHours(daytimePref, new Date("2026-12-22T17:00:00Z")), false);
});

test("classifyRecipientDelivery enforces toggles & quiet hours while SOS always bypasses", () => {
  const quietIst = new Date("2026-12-22T17:00:00Z"); // 22:30 IST
  const prefQuiet = {
    user_id: "u-2",
    place_alerts: true,
    low_battery_alerts: true,
    quiet_hours_enabled: true,
    quiet_start: "22:00:00",
    quiet_end: "07:00:00",
    timezone: "Asia/Kolkata",
  };

  // Non-SOS during quiet hours: keep inbox record silently, mute push sound.
  assert.deepEqual(classifyRecipientDelivery("place_event", prefQuiet, quietIst), {
    allowInbox: true,
    allowPush: false,
  });
  assert.deepEqual(classifyRecipientDelivery("low_battery", prefQuiet, quietIst), {
    allowInbox: true,
    allowPush: false,
  });

  // Disabled toggles skip both push and inbox.
  assert.deepEqual(
    classifyRecipientDelivery("place_event", { ...prefQuiet, place_alerts: false }, quietIst),
    { allowInbox: false, allowPush: false }
  );
  assert.deepEqual(
    classifyRecipientDelivery(
      "low_battery",
      { ...prefQuiet, low_battery_alerts: false },
      quietIst
    ),
    { allowInbox: false, allowPush: false }
  );

  // SOS & SOS cancellation ALWAYS bypass toggles and quiet hours.
  assert.deepEqual(
    classifyRecipientDelivery(
      "sos",
      { ...prefQuiet, place_alerts: false, low_battery_alerts: false },
      quietIst
    ),
    { allowInbox: true, allowPush: true }
  );
  assert.deepEqual(
    classifyRecipientDelivery("sos_cancel", prefQuiet, quietIst),
    { allowInbox: true, allowPush: true }
  );
});

test("buildFcmMessage formats low_battery, place_event, and SOS deep links cleanly", () => {
  const batteryEvent = {
    kind: "low_battery",
    id: "11111111-1111-4111-8111-111111111111",
    circle_id: "c-primary",
    user_id: "u-amit",
    actor_name: "Amit",
    battery_level: 12,
    lat: 30.7,
    lng: 76.7,
    created_at: "2026-12-22T05:00:00Z",
  };

  const fcm = buildFcmMessage(
    { user_id: "u-friend", token: "fcm-tok-1", circle_id: "c-shared" },
    batteryEvent
  );
  assert.equal(fcm.notification.title, "Low battery alert");
  assert.equal(fcm.notification.body, "Amit's phone battery is at 12%");
  assert.equal(fcm.android.notification.channel_id, "battery");
  assert.equal(fcm.data.type, "low_battery");
  assert.equal(fcm.data.circle_id, "c-shared");
  assert.equal(fcm.data.battery_level, "12");

  const leftEvent = {
    kind: "place_event",
    id: "42",
    circle_id: "c-home",
    user_id: "u-amit",
    actor_name: "Amit",
    place_name: "Home",
    event_type: "left",
    created_at: "2026-12-22T05:05:00Z",
  };
  const placeFcm = buildFcmMessage(
    { user_id: "u-friend", token: "fcm-tok-1", circle_id: "c-home" },
    leftEvent
  );
  assert.equal(placeFcm.notification.title, "Place alert");
  assert.equal(placeFcm.notification.body, "Amit left Home");
  assert.equal(placeFcm.android.notification.channel_id, "places");
  assert.equal(placeFcm.data.url, "safecordon://map");

  const sosFcm = buildFcmMessage(
    { user_id: "u-friend", token: "fcm-tok-1", circle_id: "c-home" },
    {
      kind: "sos",
      id: "22222222-2222-4222-8222-222222222222",
      circle_id: "c-home",
      user_id: "u-amit",
      display_name: "Amit",
      lat: 30.7,
      lng: 76.7,
    }
  );
  const sosUrl = new URL(sosFcm.data.url);
  assert.equal(sosUrl.protocol, "safecordon:");
  assert.equal(sosUrl.hostname, "map");
  assert.equal(sosUrl.searchParams.get("focus"), "sos");
  assert.equal(sosUrl.searchParams.get("eventId"), "22222222-2222-4222-8222-222222222222");
  assert.equal(sosUrl.searchParams.get("circleId"), "c-home");
  assert.equal(sosUrl.searchParams.get("userId"), "u-amit");
  assert.equal(sosUrl.searchParams.get("lat"), "30.7");
  assert.equal(sosUrl.searchParams.get("lng"), "76.7");
});

test("isSosAlarmMuted checks future sos_muted_until timestamps safely", () => {
  const now = new Date("2026-12-24T10:00:00Z");
  assert.equal(isSosAlarmMuted(undefined, now), false);
  assert.equal(isSosAlarmMuted({ user_id: "u-1", sos_muted_until: null }, now), false);
  assert.equal(
    isSosAlarmMuted({ user_id: "u-1", sos_muted_until: "2026-12-24T09:59:00Z" }, now),
    false,
  );
  assert.equal(
    isSosAlarmMuted({ user_id: "u-1", sos_muted_until: "2026-12-24T11:00:00Z" }, now),
    true,
  );
});

test("buildFcmMessage sends silent non-siren payload when sosMuted is true", () => {
  const sosEvent = {
    kind: "sos",
    id: "33333333-3333-4333-8333-333333333333",
    circle_id: "c-home",
    user_id: "u-amit",
    display_name: "Amit",
    lat: 30.7,
    lng: 76.7,
  };
  const mutedFcm = buildFcmMessage(
    { user_id: "u-friend", token: "fcm-tok-muted", circle_id: "c-home" },
    sosEvent,
    { sosMuted: true },
  );

  assert.equal(mutedFcm.data.type, "sos_muted");
  assert.equal(mutedFcm.data.sos_muted, "true");
  assert.equal(mutedFcm.data.display_name, undefined);
  assert.equal(mutedFcm.data.title, undefined);
  assert.equal(mutedFcm.data.body, undefined);
  assert.equal(mutedFcm.notification.title, "SOS from Amit (muted)");
  assert.equal(mutedFcm.notification.body, "Amit needs help. Your SOS alarm is muted right now.");
  assert.equal(mutedFcm.android.notification.channel_id, "places");
  assert.equal(mutedFcm.android.notification.sound, "default");

  const mutedUrl = new URL(mutedFcm.data.url);
  assert.equal(mutedUrl.searchParams.get("focus"), "sos");
  assert.equal(mutedUrl.searchParams.get("eventId"), "33333333-3333-4333-8333-333333333333");
  assert.equal(mutedUrl.searchParams.get("circleId"), "c-home");

  // Unmuted SOS still keeps full siren channel and data fields.
  const normalFcm = buildFcmMessage(
    { user_id: "u-friend", token: "fcm-tok-normal", circle_id: "c-home" },
    sosEvent,
    { sosMuted: false },
  );
  assert.equal(normalFcm.data.type, "sos");
  assert.equal(normalFcm.data.display_name, "Amit");
  assert.equal(normalFcm.android.notification.channel_id, "sos_ring");
  assert.equal(normalFcm.android.notification.sound, "sos_alarm");
});

test("send-push filters low_battery actor circles by location_sharing_enabled=eq.true", () => {
  const srcPath = path.resolve(__dirname, "../../../../../supabase/functions/send-push/index.ts");
  const src = fs.readFileSync(srcPath, "utf8");
  assert.match(
    src,
    /circle_members\?user_id=eq\.\$\{encodeURIComponent\(event\.user_id\)\}&location_sharing_enabled=eq\.true&select=circle_id/,
  );
});

test("buildFcmMessage labels circle_name on SOS, muted SOS, and cancel payloads", () => {
  const sosWithCircle = {
    kind: "sos",
    id: "44444444-4444-4444-8444-444444444444",
    circle_id: "c-family",
    circle_name: "Family",
    user_id: "u-rahul",
    display_name: "Rahul",
    lat: 30.7,
    lng: 76.7,
  };

  const normal = buildFcmMessage(
    { user_id: "u-member", token: "tok-1", circle_id: "c-family" },
    sosWithCircle,
  );
  assert.equal(normal.notification.title, "SOS from Rahul · Family");
  assert.equal(normal.data.circle_name, "Family");

  const muted = buildFcmMessage(
    { user_id: "u-member", token: "tok-2", circle_id: "c-family" },
    sosWithCircle,
    { sosMuted: true },
  );
  assert.equal(muted.notification.title, "SOS from Rahul · Family (muted)");
  assert.equal(muted.data.circle_name, "Family");
  assert.equal(muted.data.title, undefined);

  const cancel = buildFcmMessage(
    { user_id: "u-member", token: "tok-3", circle_id: "c-family" },
    { ...sosWithCircle, kind: "sos_cancel", actor_id: "u-rahul" },
  );
  assert.equal(cancel.data.type, "sos_cancelled");
  assert.equal(cancel.data.circle_name, "Family");
});
