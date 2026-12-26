# Board stickers

Design: [board-stickers.md](../../design/board/board-stickers.md)

One PR, built by three agents on disjoint files against a fixed contract
(`board/stickers/catalog.ts` types, `sticker-tool.ts`, `use-sticker-tool.ts`).

- [x] Contract: tool state, catalogue types, stored URL
- [x] Assets: curated Trazo SVGs, licence, catalogue, English and Korean names
- [x] Placement: click, tap, preview, Esc, one live tool, one undo per click
- [x] Dock: Sticker button, tray, compact dock
- [x] Wire into `board-view.tsx`; touch pans over content while armed
- [x] `verify:fast`, real browser: stamp, move, resize, undo, second
      client, share link, PNG and PDF export, phone width, keyboard only
- [x] Self-review and PR (#1383)

## Review

PR: https://github.com/wafflebase/wafflebase/pull/1383

59 stickers in seven categories. The die-cut border was added during the work,
at the maintainer's request. Not covered: a physical phone, PPTX export of a
sticker pasted into a deck, and automated tests of the `board-view.tsx` wiring.
