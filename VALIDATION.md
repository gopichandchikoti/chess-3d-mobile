# Validation evidence

## 2026-12-22, Windows 11, Node 22

| Check | Result |
| --- | --- |
| `pnpm check` | Passed. |
| `pnpm coverage` | 55 tests passed. Statements 96.01%, branches 91.65%, functions 93.60%, lines 97.16%. |
| `pnpm audit:standards`, `pnpm test:contrast` | Passed. |
| `pnpm test:parity ../chess-3d-web` | The 13 shared files match the web pull request of the same date. |
| `pnpm build` | Android and iOS JavaScript bundles exported and checked. |
| `pnpm build:android x86_64` | Release APK built from a short folder (24,974,744 bytes, debug signing). |
| `node scripts/android-smoke.cjs` | All nine journeys passed on an Android emulator, with the network off after the first two. |
| Leaving during the robot's turn, then returning | The robot replied, twice in a row. The first build of this change failed here: the game stayed on "Black to move". |
| `pnpm audit` | Nothing critical. Three high and four moderate advisories remain in Expo and Jest build tools; fixes need versions Expo does not allow yet. `pnpm deps:audit` fails because of one of them (`plist`). |

To use another emulator, set `CHESS3D_SERIAL` and `CHESS3D_AVD`. The script erases the app's data on it.

Not checked: a physical phone, frame rate, TalkBack or VoiceOver, any iOS build, and signed store packages.
