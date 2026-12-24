# Motion & frame smoothness

SafeCordon should feel calm and physical. Nothing should pop, snap, trail the
gesture it belongs to, or jump because a keyboard, network response, sheet or
map camera changed layout.

This document is the implementation guide for the rules in `AGENTS.md`.

## Core principles

1. **Instant in one frame, or animated — never a delayed jump.**
   Selection colors, press feedback and text updates may happen immediately.
   Anything that appears, disappears, grows, shrinks or moves between states
   must animate from its current value.
2. **Exits finish before unmount.**
   Never unmount an overlay, banner, error, accordion, dialog or sheet at the
   moment `visible` becomes `false`. Use `Presence`, `Collapsible`,
   `StepTransition` or `GlassSheet`, which stay mounted until the exit ends.
3. **Animate on the UI thread.**
   Use `react-native-reanimated` shared values/worklets. Do not drive motion
   from `requestAnimationFrame` + `setState`, and do not use a timer as a
   substitute for an animation/keyboard/camera completion callback.
4. **Interruptions retarget from the current value.**
   `withTiming` / `withSpring` retarget automatically. Guard completion
   callbacks with `finished` and never reset an element to the start of an
   animation when it is interrupted or re-opened.
5. **Respect reduce motion.**
   `useMotionPreference()` (or `useReduceMotionEnabled()`) is the single app
   setting. Under reduce motion, replace movement with instant state changes
   or a short opacity change. Never make the UI unusable by leaving a
   transition half-applied.

## Tokens

Use `src/shared/motion/tokens.ts` instead of new magic numbers:

- press feedback: `MOTION.duration.pressIn` (90ms timing), release spring
  `MOTION.spring` or 150–170ms timing.
- enter: `MOTION.duration.enter` (240ms), `MOTION.easing.enter`.
- exit: `MOTION.duration.exit` (180ms), `MOTION.easing.exit`.
- layout/height: `MOTION.duration.layout` (260ms), `MOTION.easing.move`.
- sheets: `sheetIn` 280ms, `sheetOut` 220ms.
- stagger: `MOTION.duration.stagger`, total stagger under
  `MOTION.duration.maxTotalStagger` (150ms).
- springs: start from `MOTION.spring` (near critically damped, no visible
  overshoot). Only add bounce for a deliberate gesture effect.

## Shared primitives

Prefer these over hand-rolled conditionals:

- `Presence` (`src/shared/components/Presence.tsx`) — enter/exit wrapper for
  banners, pills, chips, menus, popovers and cards. Keep the component mounted
  and drive `visible`; it retains the last children during exit.
- `Collapsible` — expand/collapse inline content (validation messages, FAQ
  answers, extra settings rows, empty/error details) with measured height and
  opacity.
- `AnimatedHeightView` — eases container height whenever its content height
  changes (onboarding sheet content, multi-step bodies).
- `GlassSheet` with `onClosed` — in-screen bottom sheets. Use the exit-completion
  callback for work that must wait for the sheet to leave (clearing selected
  state, for example), not a `setTimeout`.
- `ModalSheet` — native-Modal bottom sheets (date pickers, QR sheets) with a
  shared backdrop-fade + slide-up timeline and proper exit.
- `KeyboardSafeView` / `useKeyboardOverlap` / `useKeyboardFocusScroll` — the
  shared keyboard-aware wrappers and focus-scroll scheduler.
- `GlassButton` / `GlassIconButton` / `GlassPill` / `PressScale` — press
  feedback. Buttons must release their scale even if `onPress` disables them,
  and labels must remain visible while loading so width does not collapse.
- `Reveal` — mount-only entrance for static content. Do not use it as a
  substitute for animating a container height or for an outgoing state.

## Motion recipes

### Show/hide a visual overlay

```tsx
<Presence visible={open} from="top" distance={12}>
  <Banner />
</Presence>
```

Do not write `{open && <Banner />}` for anything visual.

### Inline message / extra fields

```tsx
<Collapsible open={!!error}>
  {error ? <Text style={styles.error}>{error}</Text> : null}
</Collapsible>
```

Error and helper text must never push buttons or inputs around in one frame.
If content is always present in one state, reserve its slot or animate height.

### Changing panel / step content

- The container's height must ease between steps (`AnimatedHeightView` or a
  measured shared value).
- Do not swap a new step to its enter position before React has committed it.
  Wait for commit (effect/state) or use a single progress-driven track.
- Keep the header/subtitle in sync with the content transition; do not update
  it one frame before the body changes.

### Bottom sheets

- Backdrop and sheet share one motion timeline.
- Content height changes inside a sheet animate; the sheet's top edge should
  never jump.
- Closing work belongs in `onClosed` (or animation completion).
- Drag gestures must not fight list scrolling or nested pan gestures. Use
  gesture composition/exclusion rather than relying on fixed delays.

### Keyboard

- Follow the keyboard; do not react after it has finished moving.
- Validate forms in place with animated message slots.
- Focus scrolling waits for the keyboard event / settled layout; no fixed
  `setTimeout(240)` guesses.
- Avoid `autoFocus` while a screen/stack/Modal transition is still running.

### Map

- **No React state on map region frames.** Never call `setState` from
  `onRegionIsChanging` for overlays, callouts or orientation unless a boolean
  visibly flips. Read camera pose from refs/shared values.
- **No async projection per frame.** Callouts and floating controls either
  use a native map `Marker`, or hide while the camera moves and re-project
  once on `onRegionDidChange`. Do not animate a callout trailing behind a pan.
- **Camera motion has one owner.** Initial framing happens before the reveal
  or via a single eased flight. Cancellable sequences must ignore stale
  completions. Do not launch two `fitBounds`/`flyTo` calls for one state.
- **Pins move smoothly.** Short coordinate updates interpolate; large
  teleports cut/crossfade instead of flying across the map. Grouping/cluster
  changes never snap mid-gesture.
- **Fans and clusters live on the UI thread.** No `requestAnimationFrame` +
  `setState` loops in map hooks. Keep per-frame values in shared values and
  isolated leaf components.
- **Draft pins in map-pick flows are screen-space while dragging.** Commit
  coordinates when the gesture settles, not every frame.

## Performance hygiene

- Keep transient animation state inside the smallest component that needs it.
- Do not subscribe a heavy screen to a whole store when a selector suffices.
- Memoize heavy map layers/overlays and keep GeoJSON object identities stable
  so native sources are not re-uploaded on unrelated renders.
- Animate `transform` and `opacity`. Height/layout animation is reserved for
  measured container morphs (`Collapsible`, `AnimatedHeightView`).
- Avoid stacks of `BlurView`, large drop-shadow filters or expensive layouts
  on elements that move every frame.
- Use `FlatList` / `SectionList` for lists that can grow; memoize rows when
  list data updates while animations run.
- Images must not cause layout shifts; keep fixed frames and fade/crossfade
  when the loaded image replaces a placeholder.

## Review checklist (required for any UI change)

- [ ] Does anything appear, disappear, grow or shrink without an animation?
- [ ] Does every exit have a path that keeps it mounted until completion?
- [ ] Are there any `setTimeout`/`setInterval` calls standing in for animation,
      keyboard, camera or layout completion?
- [ ] Is any per-frame JS work (`setState`, `requestAnimationFrame`, async
      `map.project`) running during map/gesture interactions?
- [ ] Are loading, empty, error and ready states geometrically stable or
      crossfaded?
- [ ] Does reduce motion stay usable and free of movement?
- [ ] Does interrupting/reopening/tapping rapidly mid-transition cause a snap?
- [ ] Does keyboard open/close move content smoothly and keep the focused
      field visible?
- [ ] Tested on a physical Android device, including offline/slow network?
