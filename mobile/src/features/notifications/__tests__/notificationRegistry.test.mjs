import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ts = require(path.resolve(__dirname, "../../../../node_modules/typescript"));

function loadNotificationRegistry() {
  const srcPath = path.resolve(__dirname, "../notificationRegistry.ts");
  const src = fs.readFileSync(srcPath, "utf8");
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  const mockRequire = (id) => {
    if (id === "@/shared/theme/glass") {
      return {
        GLASS_GREEN: "#10B981",
        GLASS_PURPLE: "#7C3AED",
        GLASS_RED: "#EF4444",
      };
    }
    return require(id);
  };
  new Function("exports", "require", "module", outputText)(
    mod.exports,
    mockRequire,
    mod
  );
  return mod.exports;
}

const {
  NOTIFICATION_FILTERS,
  formatNotificationTime,
  groupNotificationsByDay,
  parseMapFocusFromPayload,
  registerNotificationKind,
  resolveNotificationMapFocus,
  resolveNotificationVisual,
} = loadNotificationRegistry();

function makeNotification(overrides = {}) {
  return {
    id: "n-1",
    userId: "u-recv",
    circleId: "c-1",
    kind: "sos",
    category: "sos",
    title: "SOS from Amit",
    body: "Amit needs help.",
    actorUserId: "u-amit",
    actorName: "Amit",
    eventRef: "e-1",
    actionUrl: "safecordon://map",
    payload: {},
    readAt: null,
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

test("resolves built-in SOS, cancel, arrived/left place, and low_battery visuals cleanly", () => {
  assert.equal(
    resolveNotificationVisual(makeNotification({ kind: "sos" })).badgeLabel,
    "SOS"
  );
  assert.equal(
    resolveNotificationVisual(makeNotification({ kind: "sos_cancel" })).badgeLabel,
    "Resolved"
  );
  assert.equal(
    resolveNotificationVisual(
      makeNotification({ kind: "place_event", payload: { event_type: "arrived" } })
    ).badgeLabel,
    "Arrived"
  );
  assert.equal(
    resolveNotificationVisual(
      makeNotification({ kind: "place_event", payload: { event_type: "left" } })
    ).badgeLabel,
    "Left place"
  );
  const batteryWithLevel = resolveNotificationVisual(
    makeNotification({ kind: "low_battery", category: "battery", payload: { battery_level: 12 } })
  );
  assert.equal(batteryWithLevel.badgeLabel, "12% battery");
  assert.equal(batteryWithLevel.accentColor, "#D97706");

  assert.equal(
    resolveNotificationVisual(
      makeNotification({ kind: "low_battery", category: "battery", payload: {} })
    ).badgeLabel,
    "Low battery"
  );
});

test("supports extensible registration and falls back safely for unknown kinds", () => {
  assert.equal(
    resolveNotificationVisual(makeNotification({ kind: "unknown_future_kind" }))
      .badgeLabel,
    "Alert"
  );

  registerNotificationKind("custom_future_kind", {
    icon: "sparkles-outline",
    accentColor: "#7C3AED",
    softBg: "#F3EEFF",
    badgeLabel: "Check-in",
  });

  const custom = resolveNotificationVisual(
    makeNotification({ kind: "custom_future_kind" })
  );
  assert.equal(custom.badgeLabel, "Check-in");
  assert.equal(custom.accentColor, "#7C3AED");
});

test("extracts map focus target from inbox payload or FCM string data without coercing empty lat/lng to 0", () => {
  const focus = resolveNotificationMapFocus(
    makeNotification({
      payload: { lat: 30.7046, lng: 76.7179, circle_id: "c-2", user_id: "u-2" },
    })
  );
  assert.deepEqual(focus, {
    circleId: "c-2",
    userId: "u-2",
    lat: 30.7046,
    lng: 76.7179,
    kind: "sos",
  });

  const sosEventFocus = resolveNotificationMapFocus(
    makeNotification({
      kind: "sos",
      payload: {
        event_id: "e-sos",
        circle_id: "c-2",
        user_id: "u-2",
        lat: 30.7046,
        lng: 76.7179,
      },
    })
  );
  assert.equal(sosEventFocus?.eventId, "e-sos");
  assert.equal(sosEventFocus?.kind, "sos");

  const fcmFocus = parseMapFocusFromPayload({
    circle_id: "c-9",
    user_id: "u-9",
    lat: "",
    lng: "",
  });
  assert.deepEqual(fcmFocus, {
    circleId: "c-9",
    userId: "u-9",
    lat: null,
    lng: null,
  });

  const emptyFocus = resolveNotificationMapFocus(
    makeNotification({
      circleId: null,
      actorUserId: null,
      payload: {},
    })
  );
  assert.equal(emptyFocus, null);
});

test("groups notifications into Today, Yesterday, and formatted day sections", () => {
  const now = new Date();
  const yesterday = new Date(now.getTime() - 86_400_000);
  const older = new Date(now.getTime() - 3 * 86_400_000);

  const sections = groupNotificationsByDay([
    makeNotification({ id: "1", createdAt: now.toISOString() }),
    makeNotification({ id: "2", createdAt: now.toISOString() }),
    makeNotification({ id: "3", createdAt: yesterday.toISOString() }),
    makeNotification({ id: "4", createdAt: older.toISOString() }),
  ]);

  assert.equal(sections.length, 3);
  assert.equal(sections[0].title, "Today");
  assert.equal(sections[0].data.length, 2);
  assert.equal(sections[1].title, "Yesterday");
  assert.equal(sections[2].data.length, 1);
});

test("formats recent times cleanly and exposes active filters only", () => {
  assert.equal(formatNotificationTime(new Date().toISOString()), "Just now");
  assert.deepEqual(
    NOTIFICATION_FILTERS.map((f) => f.id),
    ["all", "unread", "sos", "places", "battery"]
  );
});
