# BGeo — provenance

Archived: 2026-12-29 (Stage 1A support, from Stage 0 verification).

## Package pinned

- npm package: `@dc-bgeo/react-native-background-geolocation@0.7.0` — pinned exact, no range.
- npm tarball integrity (from Stage 0 `package-lock.json`):
  `sha512-IKUXci0y9b19t5u6DgUtPNKO3q1DOck2i5DgUtPNKO3q1DOck2i3T0uF4xIxBnLJdBhcD7g6w+6lDDRlfgNsL6u6RY7iAmDdFQwVuCjQ==`
- Android engine: `dev.bgeo:bgeo-android:0.17.0`, AAR `bgeo-android-0.17.0.aar`, 347,778 bytes.
- Source in the npm package: `android/libs/dev/bgeo/bgeo-android/0.17.0/bgeo-android-0.17.0.aar`
  (iOS binary: `ios/BGeoCore.xcframework` in the same package).

## Licence summary

- `LICENSE` — MIT, covers the bridge/facade sources (Copyright (c) 2026 BGeo).
- `LICENSE-BINARY.md` — covers the closed-source engine binaries (Android AAR,
  iOS `BGeoCore.xcframework`). Free to use, copy and distribute as part of our
  own applications, including commercial applications, with no licence key,
  registration or payment.
- Binary restrictions: no decompile/disassemble/reverse-engineering, no
  modification, and no redistribution/sublicence/rent/sale of the binaries on
  their own or as part of another SDK/library — only embedded in our own apps
  or as part of an unmodified BGeo SDK package. Licence terminates on breach
  (the MIT grant is unaffected).
- No warranty: binaries are provided "AS IS", without warranty of any kind.

Full texts are copied byte-for-byte into this folder (`LICENSE`,
`LICENSE-BINARY.md`). If any summary above disagrees with those files, the
files win.

## Checksums (SHA-256)

See `CHECKSUMS.sha256.txt` in this folder:

| File | SHA-256 |
|---|---|
| `LICENSE` | `43b9e07aea926243a0b35a758003f1155f139b2e03bc53cdf4e9dd29d3b82f8e` |
| `LICENSE-BINARY.md` | `8ac06863c06e8fecb5cb9075b41c265601496931002fc51ab469947d0da4e4f0` |
| `bgeo-android-0.17.0.aar` | `1e241b7dd33a053a5f594d2618a59757c8431dbd89d464c8365607b7fe634979` |

Verify a copy with: `Get-FileHash -Algorithm SHA256 <file>` (Windows).

## Binaries intentionally NOT copied into this repo

The `.aar` and `.xcframework` binaries are **not** stored in SafeCordon's git
history, to avoid bloating the repo. They are archived with the Stage 0 test
app and can be re-obtained from the pinned npm package above (integrity hash
must match):

- Archive: `D:\amit\bgeo-crash-test-app\docs\legal\bgeo\`
  (`bgeo-android-0.17.0.aar`, `BGeoCore.xcframework\`, plus its own
  `CHECKSUMS.sha256.txt` with the same hashes).
- Downloaded package: `D:\amit\bgeo-crash-test-app\node_modules\@dc-bgeo\react-native-background-geolocation\`

## Origin

- Stage 0 verification report: `D:\amit\bgeo-crash-test-app\STAGE0-REPORT.md`
- Plan: `C:\Users\admin\.opencode\plan\bgeo-crash-detection-plan.md` (licence
  note in §2, Stage 0 appendix)
- Licence files copied 2026-12-29 from the Stage 0 test app's installed
  package (`node_modules\@dc-bgeo\react-native-background-geolocation\`),
  matching the copies already archived at
  `D:\amit\bgeo-crash-test-app\docs\legal\bgeo\`.
