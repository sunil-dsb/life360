# BGeo field test — Stage 2 checklist

Simple version of Stage 2 from `C:\Users\admin\.opencode\plan\bgeo-crash-detection-plan.md`,
plus the Stage 0 manual tests still pending. Internal/Dev devices only.
Start settings: `minSpeed` 6.94 m/s (25 km/h), `impactThreshold` 2.5g — note any change per run.

## Before every run

- [ ] Record: date/time, run ID, tester, device (brand/model/Android), app build, placement, speed, settings above.
- [ ] Phone placement is fixed for the whole run: dash mount / pocket / cupholder.
- [ ] Battery % noted at start. Driving minutes/hours noted at end.
- [ ] Safety first: closed lot for staged impacts, empty car, no people at risk. Never stage a real crash with people in the car.

## A. Live drive — positive test (Stage 0 pending #1)

- [ ] Drive at GPS speed ≥ 25 km/h.
- [ ] Closed-lot impact (bumper tap / soft barrier), then stop.
- [ ] Expect `onCrash` in ~20 s. Record: fired? latency, speed, placement.
- [ ] Repeat at 15 / 25 / 40 km/h, mounted and loose (loose = pocket/cupholder, not held).

## B. Killed-app test (Stage 0 pending #2)

- [ ] Start tracking, then swipe the app away (killed).
- [ ] Same drive + impact + stop as A.
- [ ] Expect a headless crash event with no app open. Record: fired? how seen (log/alert on next launch).

## C. Stationary shake/drop — negative test (Stage 0 pending #3)

- [ ] Car parked, phone in car. Shake and drop the phone (seat-height drop).
- [ ] Expect: **no** crash candidate. Record any candidate + label it `drop`.

## D. Moving battery test (Stage 0 pending #4)

- [ ] Drive ≥ 30 min, screen off, normal placement.
- [ ] Record: minutes driven, battery % at start and end, charging off.
- [ ] Work out %/h and compare with the old engine's baseline.

## E. Negative-drive matrix (must NOT fire)

Run each one; record speed, placement, device, and any candidate (label it).

- [ ] Pothole
- [ ] Speed bump at 20 km/h and at 40 km/h
- [ ] Gravel road
- [ ] Hard braking 60 → 0 km/h
- [ ] Sharp swerve
- [ ] Rail crossing
- [ ] Door slam (parked, then in normal driving breaks)
- [ ] Drop in parked car (same as C, other placements)
- [ ] Off-road / rough track

Placements to cover: dash mount, pocket, cupholder.
Devices to cover: Samsung, Xiaomi, Pixel.

## F. Labelling (every candidate, no exceptions)

One-tap label in Dev app, or write it in the run log:

`real` · `pothole` · `braking` · `drop` · `other` (say what in notes)

- [ ] Every crash candidate labelled before the next run.
- [ ] Runs with no candidate: write `none` — still counts toward driving hours.

## G. Gate — all must pass before crash alerts ship

- [ ] **< 1 false crash candidate per 500 driving hours** at the chosen thresholds (tally all labelled false candidates ÷ total driving hours).
- [ ] Staged positives at ≥ 25 km/h detected (section A/B).
- [ ] No candidate from stationary shake/drop (section C).
- [ ] Battery %/h on moving runs accepted (section D).
- [ ] Location gaps/loss no worse than the old engine.

If the gate fails: do not ship crash alerts. Location-only or exit BGeo — see plan §Stage 2.

## Run log — copy this table per run

| Run ID | Date/time | Device | Placement | Speed | Scenario | Result (candidate? latency?) | Label | Battery Δ / driving time | Tester / notes |
|---|---|---|---|---|---|---|---|---|---|
|  |  |  |  |  |  |  |  |  |  |

Also record per run: app build, `minSpeed`, `impactThreshold`, peak g and pre-impact speed if the candidate logs them.

Running totals: driving hours so far: ____ · false candidates: ____ · false per 500 h: ____

Later (not this campaign): iOS build/run — needs a Mac + iPhone (Stage 0 pending #5).
