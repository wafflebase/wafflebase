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
