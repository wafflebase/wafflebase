# iOS Hangul Leaks Into the Next Cell — Task Tracking

Design doc: [sheet.md § primed input](../../../../design/sheets/sheet.md)
Status: **Done** (PR #1259)

## Problem

On iPad (Tauri iOS / Safari, hardware keyboard), typing Hangul in a cell and
pressing Enter commits the cell, but the next cell starts with the previous
cell's last syllable: `한국어` ⏎ `가나` stores `어가나` in the second cell.

## Root cause (reproduced on the iPad simulator, iOS 18.5)

- iOS Hangul (hardware and on-screen keyboards) sends no composition events.
  It rewrites the open syllable with `deleteContentBackward` + `insertText`;
  `isComposing` is always false and Enter arrives as `keyCode 13`.
- The open syllable lives in UIKit's Hangul automaton, not the DOM. The
  editor keymap `preventDefault()`s Enter, so the IME never sees it and never
  closes the syllable. The next key composes onto it: `ㄱ` → `억`, `ㅏ` → `어가`.

## Experiments (simulator, one variable at a time)

| Attempt | Enter | Arrow | Tab |
|---|---|---|---|
| blur, focus on the next tick | leaks | – | – |
| fresh contentEditable node per prime | leaks | leaks | leaks |
| toggle `inputmode` per prime | leaks | leaks | leaks |
| let the key reach the IME | clean | clean | focus leaves the page |
| let Tab through + focus-trap sentinels | – | – | leaks |

Only a commit key the IME sees itself resets it. Tab is focus navigation to
the IME, never a commit, so it stays a known gap.

## Plan

- [x] Simulator repro with an event log (harness, uncommitted)
- [x] Failing tests: IME trace replay per environment
      (`cellinput-ime-traces.test.ts`), keymap branch, one-shot suppression
- [x] `CellInput.imeNeedsCommitKey` (Hangul `insertText` without composition)
      + `suppressEnterInput`; `Worksheet.preventCommitKeyDefault` for
      Enter and the plain-arrow commit
- [x] Interaction harness: dispose the Spreadsheet when the effect is torn
      down mid-`initialize` (StrictMode left an orphan handling keys)
- [x] Verify on the priority environments (below)
- [x] Design doc note in `sheet.md`
- [x] `pnpm verify:fast`, `/self-review` (3 rounds, see lessons)
- [x] PR [#1259](https://github.com/wafflebase/wafflebase/pull/1259)

## Verification

| Environment | How | Result |
|---|---|---|
| iPad, hardware keyboard (iOS 18.5) | simulator, manual | fixed (Enter, ↓); Cmd+Enter line break kept |
| iPad, on-screen keyboard | simulator, manual | fixed |
| iPhone, hardware keyboard | simulator, manual | fixed |
| macOS Safari 26.3, Korean IME | manual | no leak before or after; also sends Hangul without composition |
| macOS Chrome 158, Korean IME | manual | composition events, old path unchanged |
| Chromium / WebKit (Playwright) | scripted | Latin, uncomposed Hangul, Cmd+Enter, CDP composition: all pass |

Not covered: Firefox (out of scope), Android, the phone `MobileEditPanel`
(a native textarea this change does not touch), Tab (known gap).
