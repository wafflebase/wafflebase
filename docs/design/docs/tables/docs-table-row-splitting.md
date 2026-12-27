---
title: docs-table-row-splitting
target-version: 0.4.0
---

# Table Row Splitting Across Pages

## Summary

Allow table rows to split across page boundaries so that tall rows
(especially those containing nested tables or long text) render
continuously instead of jumping to the next page and leaving blank
space.

## Goals

- Split table rows at page boundaries when a row does not fit on the
  current page.
- Recurse into nested tables — rows inside a nested table follow the
  same splitting rules.
- Handle rowSpan/colSpan merged cells that straddle a page split.
- Re-draw cell borders and backgrounds on each page fragment so that
  every page looks visually complete.
- Preserve cursor placement, arrow-key navigation, text selection, and
  scroll-into-view across split rows.

## Non-Goals

- Splitting a single text line across pages (a text line is atomic).
- Splitting an image block across pages (an image is atomic; if it
  exceeds page height it gets its own page).
- Rebalancing content between pages to minimise whitespace (standard
  "keep-with-next" / "widow-orphan" logic is out of scope).

## Atomic Units

| Unit | Splittable? |
|------|-------------|
| Text line (one visual line of text) | No |
| Image block | No |
| Table row | Yes — between text lines / blocks inside cells |
| Nested-table row | Yes — recursively |
| Row with `cantSplit` or `exactHeight`, or any row of a `keepTogether` table | No, unless taller than an empty page — see [`docs/design/docs/docs-tables.md`](../docs-tables.md#pagination) |

A split point is always *between* two atomic units inside a cell, never
in the middle of one — with one deliberate exception, the last fragment a
row is allowed under the loop bound of §1.5.

## Proposal Details

### 1. Layout / Pagination Layer

File: `packages/docs/src/view/pagination.ts`

#### 1.1 Split-point calculation

When a table row does not fit in the remaining page space:

1. Compute `availableHeight` = remaining space on the current page.
2. For each cell in the row, walk its content lines (text lines,
   image blocks, nested-table rows) and find the last line whose
   cumulative height ≤ `availableHeight`.
3. Take the **minimum** across all cells — that is the safe split
   height where every cell can break without cutting an atomic unit.
4. If the minimum is 0 (no line fits), push the entire row to the next
   page (current behaviour).

#### 1.2 Nested-table recursion

When a cell line is a nested table row, apply the same split algorithm
recursively. The nested table row may itself split, producing a partial
height that feeds back into the parent cell's line-walk.

#### 1.3 rowSpan handling

A rowSpan cell spans multiple logical rows. When a page break falls
inside the span:

- The cell's content is split at the same `splitHeight` as the row that
  triggers the break.
- On the next page the cell continues rendering from the split point,
  with its remaining rowSpan rows.

#### 1.4 Data model extension — `PageLine`

Add optional fields to `PageLine`:

```ts
interface PageLine {
  // ... existing fields ...

  /** For split table rows: vertical offset into the row where this
      page fragment starts (0 for the first fragment). */
  rowSplitOffset?: number;

  /** For split table rows: height of this fragment on this page. */
  rowSplitHeight?: number;
}
```

The paginator emits two (or more) `PageLine` entries for the same
`blockIndex + lineIndex` when a row is split — one per page, each with
its own `rowSplitOffset` / `rowSplitHeight`.

#### 1.5 The loop bounds itself — `MAX_ROW_PAGE_SPAN`

The fragment loop above emits one page per iteration and runs until it
has consumed `LayoutTable.rowHeights[r]`, so the row height decides how
much work it does. That height is not a number this editor produced: a
row's height is the *maximum* of the user-dragged minimum and the
content-derived height, and every input to both is a peer-writable Tree
attribute (`rowHeights`, and a cell's `fontSize` / `lineHeight` /
`padding` / inline image size — see [`docs.md`](../docs.md), "The other
peer-writable numbers"). An `Infinity` never terminates; a finite `1e9`
px against a ~864 px content height asks for ~1.1 million pages, each
with its own `PageLine`. Either is a hung tab or an OOM for every
*reader* of the document, caused by one writer.

Two rules keep that bounded, and they are deliberately placed one layer
apart:

- **`computeTableLayout` step 5d** substitutes a usable row height for one
  that is not finite and positive. It is the one place a row height
  *becomes* geometry, so it is the only place allowed to substitute one:
  the paginator, the renderers, the row hit-tests and the selection math
  all read `LayoutTable.rowHeights` / `rowYOffsets` / `totalHeight` raw
  and have to agree with each other. (An earlier revision clamped inside
  `paginateLayout` instead, which desynced `PageLine.height` from
  `rowHeights[row]` and left `totalHeight` — the scroll extent — `NaN`.)

  The step repairs the *cell* geometry at the same point, because it is
  one number: a line height is summed into `LayoutTableCell.height`
  (and a line's `y` is the running sum before it), which is maxed into
  the row. A row-only repair published a finite row whose own cells and
  lines were still `NaN` — and `computeMergedCellLineLayouts`, the
  painters, the hit-tests and the caret math read those, so the visible
  row contained a blank, untouchable cell. A line whose height is
  unusable takes the placeholder height an empty cell's line gets, the
  offsets are re-flowed over it, and the substituted row height is then
  re-derived from the repaired cells the way step 4 derives a healthy
  one (floored at `MIN_ROW_HEIGHT`), so the row still fits the geometry
  it publishes. The repair cannot be conditioned on a broken row height:
  step 4 skips a `rowSpan > 1` cell in its `rowSpan === 1` pass and its
  `cell.height > spannedHeight` test is false for `NaN`, so a poisoned
  merged cell leaves every row height finite and nothing to key on.
- **`MAX_ROW_PAGE_SPAN` (200)** bounds the loop by counting *fragments*,
  not by clipping the height: the 200th fragment takes everything left.
  So `sum(rowSplitHeight) === rowHeights[r]` still holds for every row,
  and the loop terminates for any height, `Infinity` included.

The cost is the one exception to the atomic-unit invariant above: that
final fragment's start is wherever the 199th split landed, and it
overflows its page rather than continuing onto more. 200 pages is far
past any real row — a letter page holds ~50 lines, so this is a
~10,000-line cell — and a row that cannot be laid out in 200 pages has
no faithful pagination to preserve. The alternative, clipping the
height, would make the paginator disagree with every renderer about how
tall the row is.

### 2. Rendering Layer

Files: `packages/docs/src/view/doc-canvas.ts`,
       `packages/docs/src/view/table-renderer.ts`,
       `packages/docs/src/view/table-geometry.ts`
       (`computeTableRangeForPageLine`)

#### 2.1 Clipped cell rendering

When painting a split row fragment:

1. Save canvas state, set a clip rect to the fragment's height.
2. Translate the cell content up by `rowSplitOffset` so the correct
   slice of content is visible.
3. Render text lines / images / nested tables as normal — the clip rect
   hides out-of-bounds content.
4. Restore canvas state.

#### 2.2 Border re-drawing

For every page that contains a row fragment:

- **Top of fragment**: draw the cell's top border (even if this is a
  continuation from the previous page).
- **Bottom of fragment**: draw the cell's bottom border (even if the
  row continues on the next page).

This gives each page a visually complete table appearance.

#### 2.3 Background fill

Fill the cell background colour for the visible fragment area only,
before rendering cell content.

#### 2.4 Nested-table fragments

When a cell contains a nested table that is itself split, the cell
renderer delegates to the table renderer recursively.  Each nested
fragment follows the same clip + translate + border rules.

#### 2.5 Render-pass dedup with split fragments

Both passes (`collectTableRenderRanges` for backgrounds and the body
loop in `DocCanvas.render` for content) skip subsequent PageLines that
belong to the same table block as the previous PageLine, on the
assumption that the first PageLine's render swept forward over them.

That assumption breaks when the **first** PageLine on a page is a
split fragment: split fragments only render their own row (the sweep
in `computeTableRangeForPageLine` is intentionally suppressed so the
clipped split pass does not also include subsequent rows). Without
extra handling, follow-up non-split rows of the same block on the same
page are silently dropped — they have valid layout positions (search
highlights and selection still work) but nothing is painted, leaving
a gap.

Fix: allow a non-split PageLine to start its own render pass when the
**previous** PageLine on the page was a split fragment of the same
block. The non-split PageLine then runs the regular sweep and covers
the remaining rows in a single call. Apply the same rule symmetrically
in both passes so backgrounds and content stay in lockstep.

### 3. Interaction Layer

Files: `packages/docs/src/view/text-editor.ts`,
       `packages/docs/src/view/pagination.ts` (pixel ↔ position),
       `packages/docs/src/view/selection.ts` (split-aware selection clipping)

#### 3.1 Pixel → position (`paginatedPixelToPosition`)

Extend to account for `rowSplitOffset`. When a click lands on a split
row fragment, add the fragment's `rowSplitOffset` to the local Y before
resolving to a text position inside the cell.

#### 3.2 Position → pixel (`findPageForPosition` / `getPixelForPosition`)

When the cursor is inside a split row, determine which page fragment
contains the cursor's line, then compute the pixel Y relative to that
page.

#### 3.3 Arrow-key navigation

`moveVertical` already handles page-boundary crossings.  Split rows
add one new case: the cursor is at the last visible line of a fragment
and presses Down — it should move to the first line of the next
fragment (same row, next page) rather than to the next row.

#### 3.4 Selection rendering

`computeSelectionRects` (in `packages/docs/src/view/selection.ts`)
clips selection highlight rectangles to the current page's fragment
bounds via each `PageLine`'s `rowSplitOffset` / `rowSplitHeight`, the
same way cell content is clipped.

#### 3.5 Scroll into view

When the cursor moves into a split row fragment on a different page,
`packages/docs/src/view/text-editor.ts` adjusts `container.scrollTop`
to that page's Y offset.

## Risks and Mitigation

| Risk | Impact | Mitigation |
|------|--------|------------|
| Performance — split calculation for deeply nested tables | Slow layout on large docs | Cache split results per row; only recompute dirty rows |
| Correctness — rowSpan cells with complex merges | Visual glitches at split boundaries | Start with simple cases; add merge-specific tests |
| Complexity — recursive split + render + interaction | Large diff, hard to review | Implement in phases: pagination → rendering → interaction |
| Regression — existing non-split table rendering | Broken tables | Existing tests must keep passing; split logic is additive |
