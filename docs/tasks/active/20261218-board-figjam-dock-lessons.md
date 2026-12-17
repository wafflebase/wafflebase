# Board dock: FigJam-style tools with trays — lessons

- When the user names one reference ("아티팩트 보드 참고"), ask early whether
  other references (FigJam) should be benchmarked too, before proposing
  options.
- Putting two pickers into one tray can collide accessible names (shape
  "Arrow" vs line "Arrow"); scan the merged labels for duplicates.
- A Toolbar-based tray scrolls by default; for a picker, wrap so every
  choice stays visible on a phone, and flatten groups with `contents`
  so the wrap flows instead of stacking whole groups.
- `notes` failing to resolve `@wafflebase/core/i18n` after a rebase means
  `pnpm install` was not rerun, not a regression.

## Self-review

- Round 1: test-adequacy blocked — `recolorSelectedStickies` had no direct
  test (the dock test mocks it). Fixed: three unit tests in
  `sticky.test.ts`.
- Impeccable `polish` (findings only; detector clean): the Sticky button
  set `aria-expanded` while its tray was up, which focus release reads as
  an open popup and so kept focus off the canvas (issue #882). Fixed and
  pinned in the dock test. Shape icon kept as `IconShape` to match Slides.
