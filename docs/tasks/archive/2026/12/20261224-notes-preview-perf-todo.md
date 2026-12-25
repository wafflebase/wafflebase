# Notes: keep typing fast in large documents

## Problem

Every document change synchronously re-renders the whole markdown preview and
replaces its DOM, even while the preview is hidden. Measured in headless
Chromium with a synthetic mixed note (headings, lists, tables, code), from
keystroke to next frame: 21 ms at 1,000 lines, 132 ms at 8,000 in split mode,
45 ms at 8,000 in editor-only mode. With the preview render stubbed out the
same 8,000-line keystroke takes 13 ms, so the preview is the bottleneck; the
Yorkie store write is under 0.5 ms.

## Plan

- [x] Hidden preview: do not render in `edit` mode; render on show
- [x] Large notes: coalesce preview renders instead of one per keystroke
- [x] A task click on a not-yet-refreshed preview still flips the right line
- [x] Replace only the top-level blocks whose HTML changed
- [x] Keep `data-source-line` attributes right on blocks that only moved
- [x] Theme switch still repaints mermaid diagrams
- [x] Re-measure at 8,000 lines, typing and Enter
- [x] Update `docs/design/notes/notes.md`

## Review

Whole editor in headless Chromium, keystroke to next frame (median of 15), the
sources on `main` against this branch in the same page:

| Case | main | branch |
| --- | --- | --- |
| 1,000 lines, split | 20 ms | 6 ms |
| 8,000 lines, split | 118 ms | 4 ms |
| 8,000 lines, split, Enter | 121 ms | 9 ms |
| 8,000 lines, split, top of the note | 128 ms | 17 ms |
| 8,000 lines, editor only | 41 ms | 3 ms |
| 8,000 lines, split, CPU slowed 4x | 503 ms | 17 ms |

The delayed render itself takes about 13 ms at 8,000 lines (47 ms before), 48 ms
with the CPU slowed 4x. No case had a task over 50 ms on the branch. After each
case the preview's DOM equalled a fresh render of the same text.

Not fixed here: `pnpm --filter @wafflebase/notes build` fails on `main` too, with
TS2742 on `noteMarkdownTags` in `theme.ts`. No verify lane runs that build.
