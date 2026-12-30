import type BackgroundGeolocation from "@dc-bgeo/react-native-background-geolocation";

type BgeoNativeModule = typeof BackgroundGeolocation;

let cached: BgeoNativeModule | null = null;

/**
 * Lazy accessor for the BGeo native bridge.
 *
 * The library's JS entry eagerly calls
 * `TurboModuleRegistry.getEnforcing('RNBackgroundGeolocation')` at import
 * time. Importing it statically from the bundle entry therefore creates the
 * BGeo TurboModule in every build — including release builds where the
 * shadow flag is off — and that first-created module poisons React Native's
 * static JNI method cache (see patches/react-native+0.88.2.patch), crashing
 * later modules such as MapLibre's MLRNLogModule.
 *
 * Requiring it here, only from flag-gated call sites, keeps flag-off builds
 * completely untouched by BGeo. The RN patch additionally makes flag-on
 * creation safe alongside other TurboModules.
 */
export function getBgeoNative(): BgeoNativeModule {
  if (!cached) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require("@dc-bgeo/react-native-background-geolocation");
    cached = (mod?.default ?? mod) as BgeoNativeModule;
  }
  return cached;
}
