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
- Round 2: correctness blocked — picking Select while the sticky tray was up
  left the tray open (the press is inside the dock) and nothing live.
  Fixed: `armPointer` closes it; test added. test-adequacy re-raised the
  round-1 finding unverified (verifier errored): disputed in
  `20261218-board-figjam-dock-rebuttals.json`. design-fit and blast-radius
  did not run (HTTP 429 usage limit).
- Round 3: clean — all six lenses passed, rebuttal adjudicated. Loop stopped.
- Phone-width checks must emulate a coarse pointer: the shared Toolbar
  floors buttons at 44px there, so a dock that fits at 32px (jsdom, a
  desktop window narrowed) overflows on a real phone. The Before→After
  capture at 393px is what caught it.
- Never `git add -A` a directory that holds someone else's untracked
  files: `docs/tasks/active` had the user's Android task docs, and they rode
  into the PR. Stage this task's files by name.
- PR review (CodeRabbit, 6 board findings, all fixed): Sticky left Lasso /
  Laser armed; stamp tray did not wrap; the overlay marker missed the tray;
  tray shape/line buttons ignored `disabled`; canvas previews did not
  repaint on a theme change; the charter pointed the hunter at a Draw tray
  the harness cannot open.
