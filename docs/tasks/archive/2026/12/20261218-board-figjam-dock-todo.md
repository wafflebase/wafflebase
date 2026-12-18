# Board dock: FigJam-style tools with trays

**Created**: 2026-12-18

The board's bottom dock grew to 13 tools plus chevrons
(`[Select][Lasso][Hand] │ [Sticky▾][Text][Shape▾][Line▾] │ [Marker▾][Eraser] │
[Section][Image] │ [Stamp▾][Comment]`). Benchmarked against FigJam and the
Claude Design canvas: both keep only the create tools on the dock, fold
variants into a tray that appears above the dock for the chosen tool, and
put the rest behind a `+` button.

Target:

```text
            ┌ tray for the live tool ┐
[Select▾] │ [Draw][Sticky][Shape][Text][Section][Stamp] │ [+]
```

| Dock button | Tray / menu | Absorbs |
|---|---|---|
| Select▾ | dropdown: Select (V), Lasso, Hand (H) | Lasso, Hand |
| Draw | Marker, Highlighter, Eraser │ colours │ widths │ smart shapes | Marker▾, Eraser |
| Sticky | 6 colours (recolour selected stickies, else drop one) | Sticky▾ |
| Shape | 12 board shapes, More shapes… │ Line, Arrow, Connector, Curved | Shape▾, Line▾ |
| Text, Section | — | |
| Stamp | stamp kinds | Stamp▾ |
| + | Insert image, Comment (and Lasso/Hand/Text/Section/Stamp when compact) | Image, Comment |

The top bar is unchanged.

## Plan

- [x] Benchmark FigJam + Claude Design canvas; agree layout with user
- [x] Export icon-only shape / line preview buttons from the Slides pickers
- [x] Trays: `BoardDrawTray` (ink controls), sticky + shape trays in the dock
- [x] Split `BoardRitualTools` into stamp tool, stamp tray, comment tool
- [x] Rewrite `board-tool-dock.tsx`: wrapper (dock + tray), Select▾,
      family buttons, `+` popover, compact folding of Section / Stamp
- [x] Wire `board-view.tsx`
- [x] i18n strings (en / ko)
- [x] Update dock tests, ritual tests, hunt-ui prop list
- [x] Update `docs/design/board/board-figjam-parity.md`
- [x] `pnpm verify:fast`, browser check desktop + phone (harness)
- [x] /self-review (3 rounds), Before → After, PR #1312, review addressed

## Review

- Dock: 13 tools + 4 chevrons → 7 buttons + `+`; compact (phone) is
  `[Select][Draw][Sticky][Shape][+]` with no separators, because at 44px
  touch targets only ~285px is left of the minimap toggle (main overflowed
  there too: Marker and More were cut off).
- Trays are derived from the armed insert mode / ritual mode, so keys (M,
  R, L, Shift+E…) raise the right tray too; only the sticky tray is
  click-opened (a sticky drops at once) and closes on an outside press,
  Escape, or another tool going live.
- Sticky tray colour recolours the selected stickies (the one just
  dropped) via `recolorSelectedStickies`, else drops a sticky of it.
- Renamed the block-arrow shape "Arrow" → "Block arrow": it now shares a
  tray with the line tool "Arrow".
- Trays wrap instead of scroll, so the phone's shape tray is two rows.
- Verified: board unit tests (639), `verify:fast`, the hunt harness at
  desktop and 500px. The Draw tray was not seen in a browser: the
  harness passes no ink tool and the local app needs an OAuth login.
