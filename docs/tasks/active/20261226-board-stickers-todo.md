# Board stickers

Design: [board-stickers.md](../../design/board/board-stickers.md)

One PR, built by three agents on disjoint files against a fixed contract
(`board/stickers/catalog.ts` types, `sticker-tool.ts`, `use-sticker-tool.ts`).

- [x] Contract: tool state, catalogue types, stored URL
- [ ] Assets: curated Trazo SVGs, licence, catalogue, English and Korean names
- [ ] Placement: click, tap, preview, Esc, one live tool, one undo per click
- [ ] Dock: Sticker button, tray, compact dock
- [ ] Wire into `board-view.tsx`; touch pans over content while armed
- [ ] `verify:fast`, real browser: stamp, move, resize, undo, reload, second
      client, share link, PNG and PDF export, phone width, keyboard only
- [ ] Self-review, PR, required checks, merge

## Review
