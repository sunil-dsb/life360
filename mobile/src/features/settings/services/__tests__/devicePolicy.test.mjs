import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ts = require(path.resolve(__dirname, "../../../../../node_modules/typescript"));

function loadDevicePolicy() {
  const srcPath = path.resolve(__dirname, "../devicePolicy.ts");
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
  formatHardwareDeviceKey,
  formatOsVersionLabel,
  resolveDeviceKeyTransition,
  isPassiveSyncRevoked,
  isDeviceRowRevokedForClient,
} = loadDevicePolicy();

test("formatHardwareDeviceKey normalizes Android IDs and ignores other platforms", () => {
  assert.equal(formatHardwareDeviceKey("android", "  9F8E7D6C5B4A3210 "), "android:9f8e7d6c5b4a3210");
  assert.equal(formatHardwareDeviceKey("android", ""), null);
  assert.equal(formatHardwareDeviceKey("android", "   "), null);
  assert.equal(formatHardwareDeviceKey("android", null), null);
  assert.equal(formatHardwareDeviceKey("ios", "9f8e7d6c5b4a3210"), null);
  assert.equal(formatHardwareDeviceKey("web", "9f8e7d6c5b4a3210"), null);
});

test("resolveDeviceKeyTransition handles fresh install, upgrade, and same-phone steady state", () => {
  assert.deepEqual(resolveDeviceKeyTransition(null, "android:abc123"), {
    nextKey: "android:abc123",
    legacyKeyToRetire: null,
    needsPersist: true,
  });

  // Upgrading an existing install retires the previous SQLite UUID once.
  assert.deepEqual(resolveDeviceKeyTransition("uuid-old-1", "android:abc123"), {
    nextKey: "android:abc123",
    legacyKeyToRetire: "uuid-old-1",
    needsPersist: true,
  });

  // Already migrated on same device: no DB write or retirement needed.
  assert.deepEqual(resolveDeviceKeyTransition("android:abc123", "android:abc123"), {
    nextKey: "android:abc123",
    legacyKeyToRetire: null,
    needsPersist: false,
  });

  // Fallback keeps existing stored key (including previously saved hardware key).
  assert.deepEqual(resolveDeviceKeyTransition("android:abc123", null), {
    nextKey: "android:abc123",
    legacyKeyToRetire: null,
    needsPersist: false,
  });

  // Fresh non-Android install signals UUID generation.
  assert.deepEqual(resolveDeviceKeyTransition(null, null), {
    nextKey: null,
    legacyKeyToRetire: null,
    needsPersist: true,
  });
});

test("isPassiveSyncRevoked flags revoked rows only on passive checks", () => {
  assert.equal(isPassiveSyncRevoked({ revokedAt: "2026-12-22T05:00:00Z" }, false), true);
  assert.equal(isPassiveSyncRevoked({ revokedAt: "2026-12-22T05:00:00Z" }, true), false);
  assert.equal(isPassiveSyncRevoked({ revokedAt: null }, false), false);
});

test("isDeviceRowRevokedForClient only triggers for exact user, device, and non-empty revoked_at", () => {
  const baseRow = {
    user_id: "user-1",
    device_key: "android:phone-b",
    revoked_at: "2026-12-22T05:00:00Z",
  };

  assert.equal(isDeviceRowRevokedForClient(baseRow, "user-1", "android:phone-b"), true);
  // Two phones of the same model have distinct device_key values: phone A stays active.
  assert.equal(isDeviceRowRevokedForClient(baseRow, "user-1", "android:phone-a"), false);
  assert.equal(isDeviceRowRevokedForClient(baseRow, "user-2", "android:phone-b"), false);
  assert.equal(
    isDeviceRowRevokedForClient({ ...baseRow, revoked_at: null }, "user-1", "android:phone-b"),
    false
  );
  assert.equal(
    isDeviceRowRevokedForClient({ ...baseRow, revoked_at: "  " }, "user-1", "android:phone-b"),
    false
  );
  assert.equal(isDeviceRowRevokedForClient(null, "user-1", "android:phone-b"), false);
});

test("formatOsVersionLabel maps Android API levels to readable OS versions", () => {
  assert.equal(formatOsVersionLabel("Android 37"), "Android 17");
  assert.equal(formatOsVersionLabel("Android 36"), "Android 16");
  assert.equal(formatOsVersionLabel("Android 34"), "Android 14");
  assert.equal(formatOsVersionLabel("Android 17"), "Android 17");
  assert.equal(formatOsVersionLabel("Android 42"), "Android (API 42)");
  assert.equal(formatOsVersionLabel("iOS 18.2"), "iOS 18.2");
  assert.equal(formatOsVersionLabel(null), null);
});
