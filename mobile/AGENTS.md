This is an Expo/React Native mobile application. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Expo has changed , do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo, EAS, or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt , an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Commands

Use `bunx` instead of `npx` if the project uses bun (`bun.lock` present).

```bash
npx expo install <package>  # ALWAYS use instead of npm/yarn/pnpm/bun add , resolves SDK-compatible versions
npx expo start              # start the dev server
npx expo lint               # lint
npx tsc --noEmit            # typecheck
npx expo-doctor             # diagnose dependency and config issues
npx expo install --fix      # fix incompatible package versions
```

Run lint and typecheck before declaring any task done.

## Motion & interaction smoothness (mandatory)

Read `docs/MOTION.md` before building or changing any UI. The app must never feel jerky, jumpy or delayed. Every new screen, component, gesture, sheet, list and map overlay must follow these rules:

1. **No un-animated visual mount/unmount.** Anything that appears, disappears, grows, shrinks, slides or changes layout uses `Presence`, `Collapsible`, `AnimatedHeightView`, `ContentSwap`, `GlassSheet` (with `onClosed`), or the shared step/sheet primitives. Do not write bare `{open && <View />}` for visual overlays, errors, accordions, banners or changing panels. Keep the element mounted until its exit finishes.
2. **UI-thread animation only.** Use `react-native-reanimated` shared values/worklets in `src/shared/motion/tokens.ts` vocabulary. Do not animate with `requestAnimationFrame` + `setState`, JS-driven `Animated`, per-frame listeners, or layout-property loops outside the shared primitives.
3. **No timer-based choreography.** Never use `setTimeout`/`setInterval` to wait for an animation, sheet, camera flight, keyboard or async projection to finish. Use animation completion callbacks, `onClosed`, gesture/region callbacks and cancellable sequence tokens. Timers are only for real debounce/retry logic.
4. **Transform/opacity first.** Animate `transform` and `opacity`; measured height only via `Collapsible` / `AnimatedHeightView`. Use shared motion tokens, ease-out on enter, ease-in on exit, near-critically-damped springs (no accidental overshoot), and short stagger totals. Honour `useMotionPreference()` everywhere.
5. **Keep layout still.** Reserve or animate space for helper/error text, banners, loading rows and section toggles. Do not insert text above a focused input or button without animating its height. Loading buttons keep their label/width (spinner alongside, not replacing). Skeletons match final dimensions. **Never replace a spinner with a fully formed screen/sheet in one frame:** render the real frame with a layout-matched `Skeleton` and move between loading, error, empty and ready states through `ContentSwap` (height eases, sheets/panels never jump). Never hide data you already have behind an auxiliary loader (show known rows immediately and fill in details), and refresh keeps already-loaded content visible.
6. **Keyboard is part of the transition.** Use `KeyboardSafeView` / keyboard-aware scrolling; never apply an inset after `keyboardDidShow` without animation or scroll with fixed delays. Do not `autoFocus` during a navigation transition.
7. **Map rules.** Never call React `setState` on map region frames. Never position overlays/callouts with per-frame async `map.project()`. Use native anchored markers or hide-during-motion and re-project after settle. Interpolate short pin moves; cut/crossfade teleports; never regroup/cluster mid-gesture; camera motion has one owner, cancellable stale sequences and no `jumpTo` after the UI is visible. No per-frame `setState` pin-fan loops. Filtered marker layers (people/places) fade through `useMapLayerPresence`; never unmount a layer or clear its grouping in the same frame as the filter change.
8. **Isolate work.** Keep animation state in leaf components, memoize heavy map layers/overlays and GeoJSON identities, use selectors instead of subscribing whole stores, and avoid blur/shadow stacks on moving content.
9. **Every state matters.** Loading, empty, error and ready states must crossfade/morph like any other transition (a skeleton inside the real frame, not a centered spinner swapped for the page). Refreshing must not wipe already-loaded content. Deleting list items animates them out; tab/filter changes reset scroll intentionally.
10. **Definition of done.** For every UI change: `npx expo lint`, `npx tsc --noEmit`, and an on-device smoothness check covering rapid taps, interrupted transitions, keyboard open/close, slow/offline network and reduce-motion mode. A change that introduces any visible pop, jump, trailing overlay or dropped-frame loop is not done.

## Navigation & Routing

- Use **Expo Router** for all navigation. Routes live in `src/app/` , every file there is a screen, `_layout.tsx` files define navigators. Keep non-route code (components, hooks, utils) outside `src/app/`.
- Import `Link`, `router`, and `useLocalSearchParams` from `expo-router`.
- Docs: https://docs.expo.dev/router/introduction.md

## Building with EAS

Use EAS to build, sign, and submit the app in the cloud (`eas build`, `eas submit`) and to ship over-the-air updates (`eas update`) , no local Xcode or Android Studio required. Run EAS CLI as `bunx eas-cli <command>` in Bun projects, or `npx eas-cli@latest <command>` otherwise; substitute that for bare `eas` in docs examples.
Docs: https://docs.expo.dev/eas/index.md

## Rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand , configure native behavior in `app.json` and config plugins.
- Expo Go only includes its bundled native modules. After adding a library with native code, the app needs a development build: `npx expo run:ios|android` locally, or `eas build --profile development`.
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md
