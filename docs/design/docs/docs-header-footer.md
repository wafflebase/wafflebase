---
title: docs-header-footer
target-version: 0.3.2
---

# Document Header & Footer

## Summary

Add editable header and footer regions to the paginated document editor.
Headers and footers are rendered in the page margin area (above/below the
content area) and share the same Block/Inline data model as the document body.
A special `pageNumber` inline token is replaced with the actual page number
during rendering. Users enter header/footer editing via double-click on the
margin area; the editor maintains an `EditContext` that routes all input to the
active block array.

### Goals

- Editable header and footer using the existing Block/Inline model.
- Page number insertion via a special inline token.
- Header/footer rendered in the margin area on every page.
- Double-click to enter header/footer editing, click body or Escape to exit.
- Yorkie serialization with backward compatibility.

### Non-Goals

- A control for "different first page" or "different even pages": import and the
  API set them, and the editor edits them (see "First Page and Even Pages").
- Section breaks with per-section headers — depends on Phase 4.3.
- Header/footer UI in a modal or side panel — editing is inline on the page.
- Page count token (`{PAGES}`) — only current page number for now.

## Data Model

### Document Extension

```typescript
interface Document {
  blocks: Block[];
  pageSetup?: PageSetup;
  header?: HeaderFooter;   // undefined = no header
  footer?: HeaderFooter;   // undefined = no footer
}

interface HeaderFooter {
  blocks: Block[];          // reuses existing Block/Inline model
  marginFromEdge: number;   // distance from page edge in px (default 48 = 0.5 inch)
}
```

When `header` or `footer` is `undefined`, the margin area is empty and
double-clicking it creates a new `HeaderFooter` with a single empty paragraph.

### First Page and Even Pages

`Document` has four more optional regions: `firstHeader`, `firstFooter`,
`evenHeader` and `evenFooter`. `model/page-regions.ts` is the one place that
knows them: `regionKeyAt(doc, side, pageIndex)` says which one a page shows,
`regionsOf(doc)` lists those a document has. Code that visits "the header and
the footer" has to go through it.

- The first page shows `firstHeader` where it is set, even pages (2, 4, ...)
  show `evenHeader`, all others `header`. Header and footer are chosen apart.
- A region with `blocks: []` is set and shows nothing: a cover page without a
  header. A double-click there gives it a paragraph. A region that is `undefined`
  falls back to `header` or `footer`.
- A document with none of the four lays out as before.

### Default Values

- `marginFromEdge`: 48px (0.5 inch at 96 DPI) — matches Google Docs.
- Initial blocks: one empty paragraph block.

### Page Number Inline

Extend `InlineStyle` with a `pageNumber` flag:

```typescript
interface InlineStyle {
  // ... existing fields
  pageNumber?: boolean;
}
```

An inline with `pageNumber: true` stores placeholder text `"#"` in the model.
During rendering, the text is replaced with the current page number string
(`"1"`, `"2"`, ...). All other style properties (bold, italic, fontSize, color,
alignment) apply normally.

Because the *whole run* is replaced, a page-number inline must describe exactly
one page number and nothing else. That makes it a **structural inline**, the
same category as an image (`isStructuralInline` in `model/types.ts`), and it
carries that category's insertion rule: **typed text lands beside the run,
never inside it** — in its own inline, without the structural style. Absorbed
text is text the renderer can never draw — the run is replaced by the page's
number regardless of how many characters it holds — while the offsets keep
counting it, so the caret advances over characters that are absent from the
screen.

Beside, and the run itself is never cut in two: two runs carrying `pageNumber`
paint the page number twice. A well-formed one holds a single `"#"` and there
is nothing to cut, but a document edited before this rule existed holds runs
that absorbed text, and those are exactly the documents the rule has to be
right about. The typed text goes wholly before or after such a run.

The rule is enforced twice, because an edit is carried through two separate
code paths: `applyInsertText` (`store/block-helpers.ts`) updates the cache the
screen renders from, and `YorkieDocStore.insertText` edits the Yorkie tree that
is stored, synced to other editors, and read back on reload. Enforcing it in
only one of them leaves the other holding a different document.

### Blocked Block Types

The editor prevents *creation* of `table`, `page-break`, and
`horizontal-rule` blocks when `editContext` is `'header'` or `'footer'`.
`heading`, `list-item`, and `paragraph` are allowed.

This is a restriction on user-initiated insertion, not on what the model
may hold: DOCX import preserves header/footer tables as native `table`
blocks (a common letterhead pattern). Layout reuses the body's
`computeLayout`, and the header/footer paint path
(`DocCanvas.renderHeaderFooterBlocks`) routes table blocks through the
shared `renderTableBackgrounds` / `renderTableContent` renderer — the same
one the body uses — so a header/footer table actually draws. (The earlier
header/footer paint loop only emitted text runs, so a table laid out but
painted nothing.) Interactive table editing inside a header or footer
(cell caret, selection, navigation, add/remove rows) is not yet wired —
the body wires table cell hit-testing (`resolveTableCellClick` /
`resolveOffsetInCellAtXY`) and cell caret/selection, but the header/footer
region does not. So imported header/footer tables are render-faithful but
not cell-editable. Two guards keep this safe: a header/footer click on a
table block is redirected to the nearest editable paragraph
(`getHFPositionFromMouse`), and `YorkieDocStore.insertText`/`deleteText`
early-return on a `table` block, so a stray caret never crashes
(`resolveOffset` on empty inlines) or corrupts the table tree node.

## Layout

### Header/Footer Layout

`computeLayout(blocks, ctx, contentWidth)` is reused for header and footer
blocks. The `contentWidth` is the same as the body content width
(`pageWidth - margins.left - margins.right`).

Each header and footer is laid out once (`layoutRegions`) and reused by every
page that shows it (`regionOnPage`); only page numbers are sized per page
(`layoutForPage`).

### Pipeline

```
regionLayouts = layoutRegions(doc, pageSetup.margins, blocks => computeLayout(blocks, ctx, contentWidth))
bodyLayout    = computeLayout(doc.blocks, ctx, contentWidth)
paginated     = paginateLayout(bodyLayout, pushPageMargins(doc, pageSetup, regionLayouts))
```

`contentHeight` is `pageHeight - margins.top - margins.bottom`. Header and
footer content lives in the margin area and leaves body pagination alone while
it fits there; see "Tall Headers and Footers" for when it does not.

### Vertical Positioning

Per page, absolute Y coordinates:

- **Header start**: `pageY + header.marginFromEdge`
- **Footer start**: `pageY + pageHeight - footer.marginFromEdge - footerLayout.totalHeight`

Horizontal offset: `pageX + margins.left` (same as body content).

### Page Number Text Measurement

During layout, `pageNumber` inlines use the placeholder `"#"` for width
measurement. The width difference between `"#"` and actual numbers (e.g. `"12"`)
is negligible for typical documents. No re-layout per page is needed.

## Rendering

### Render Order (doc-canvas.ts)

Extended page render loop:

```
for each page:
  1. Viewport culling
  2. Draw shadow + page background
  3. [NEW] Clip header area → draw header runs
  4. [NEW] Clip footer area → draw footer runs
  5. Clip content area → draw selections, text, cursor (existing)
  6. Draw peer cursors (existing)
```

### Header/Footer Clipping

- **Header clip rect**: `(pageX, pageY + marginFromEdge, margins.left + contentWidth, margins.top - marginFromEdge)`
- **Footer clip rect**: `(pageX, pageY + pageHeight - margins.bottom, margins.left + contentWidth, margins.bottom - marginFromEdge)`

The left margin is open because a negative indent puts text there; a table wider
than the content widens the right side.

`margins` are those of the page (`pageMargins(paginatedLayout, pageIndex)`),
which already make room for its header and footer:

### Tall Headers and Footers

A header or footer that does not fit its margin pushes the body, as in Word.
Those of an imported Hangul document (`runsOver`) do not: a header runs into the
body, and a footer starts at the top of its area and runs down (see
[docs-hwp-import.md](docs-hwp-import.md)).
`pushBodyMargins` (`view/header-footer-layout.ts`) raises the top margin to
`marginFromEdge + headerLayout.totalHeight`, the bottom one likewise.
`pushPageMargins` does so for each kind of page, since a tall header on the
first page moves the body there and nowhere else, and the result is what
`paginateLayout` gets: `pageSetup` for most pages, `marginsAt(pageIndex)` for
those that differ. Left and right margins are the same on every page; code that
needs the top or bottom one must ask `pageMargins`, not
`PaginatedLayout.pageSetup`. The editor, the PDF exporter, the CLI and the backend
preview all paginate this way; the last two through `bodyPageSetup`.
`compare:docx` does too. A new `paginateLayout` caller must as well.

- When both fit, the page setup is passed through unchanged.
- The body keeps at least a quarter of the page height, unless its own margins
  leave less. Heights come from untrusted documents. What exceeds the cap is
  clipped, on canvas and in the PDF.
- The pushed margin is never stored. The ruler shows it, so its margin callback
  writes back only the side that was dragged.

### Page Number Rendering

`renderRun()` is reused. When processing a run with `pageNumber: true`, the
renderer substitutes `run.text` with the current page's number string before
calling `fillText`. Style properties (font, color, size) apply normally.

A region is laid out once, with the placeholder `#`. `layoutForPage` then
gives the run the width of the page's number and moves the rest of the line,
keeping centred and right-aligned lines in place. Lines do not wrap again, so
the height is the same on every page. Canvas, PDF, caret, selection and
hit-testing all use the per-page layout.

### Edit Mode Visual Feedback

When `editContext` is `'header'` or `'footer'`:

- Active region: dashed border outline (`#ccc`, 1px).
- Body content: reduced opacity (e.g. `globalAlpha = 0.4`) to visually
  distinguish the editing context.
- Inactive header/footer: rendered normally (no dimming).

## Editing Model

### Edit Context

```typescript
type EditContext = 'body' | 'header' | 'footer';
```

TextEditor gains an `editContext` field (default `'body'`).

### Context Switching

- **Double-click on header margin area** → set `editContext = 'header'`, create
  `HeaderFooter` if undefined, place cursor.
- **Double-click on footer margin area** → set `editContext = 'footer'`, create
  `HeaderFooter` if undefined, place cursor.
- **Single-click on body area** or **Escape** → set `editContext = 'body'`.
- **Single-click on header/footer area** while already in that context → move
  cursor within the region.

### Which Page Is Edited

`Doc.editPageIndex` is the page the caret is on, and `Doc.editedRegion(side)`
the header or footer that page shows. `EditContext` stays `'header'` or
`'footer'` for all of them. Entering the header of page 1 edits `firstHeader`
if there is one. A click into the header of another page moves the caret there,
and with it the editing to what that page shows. A drag that leaves for a page
with another header stays in the one it began in.

### Active Block Array

All editing operations (input, delete, format, split, merge) operate on the
active block array:

```typescript
getActiveBlocks(): Block[] {
  if (editContext === 'body') return doc.blocks;
  return editedRegion(editContext)?.blocks ?? [];
}
```

The `Doc` (document model) methods accept block arrays or the editor routes
calls to the correct block array.

### Disabled Operations in Header/Footer

- `Ctrl+Enter` (page break): ignored.
- Block type changes to `table`, `page-break`, `horizontal-rule`: blocked.
- Find & Replace: searches body only (header/footer excluded for simplicity).

## Coordinate Mapping

### Click Target Resolution

Extend pixel-to-position mapping to return a `ClickTarget`:

```typescript
interface ClickTarget {
  context: EditContext;
  position: DocPosition;
}
```

Per-page hit testing (using click Y relative to page top):

| Y range | Target |
|---------|--------|
| `marginFromEdge` to `margins.top` | header |
| `margins.top` to `pageHeight - margins.bottom` | body |
| `pageHeight - margins.bottom` to `pageHeight - marginFromEdge` | footer |

Clicks in the outer edge zone (0 to `marginFromEdge`, or
`pageHeight - marginFromEdge` to `pageHeight`) map to the nearest region.

### Cursor Position (positionToPixel)

When `editContext` is `'header'` or `'footer'`, cursor pixel position is
computed from the header/footer layout:

- **Header**: `pageY + marginFromEdge + lineY`
- **Footer**: `pageY + pageHeight - marginFromEdge - footerHeight + lineY`

The cursor is shown on `Doc.editPageIndex`, the page that was clicked.

## Store

### DocStore Extension

```typescript
interface DocStore {
  // ... existing
  getHeader(): HeaderFooter | undefined;
  getFooter(): HeaderFooter | undefined;
  setHeader(header: HeaderFooter | undefined): void;
  setFooter(footer: HeaderFooter | undefined): void;
  setRegion(key: RegionKey, region: HeaderFooter | undefined): void;
}
```

`setRegion` sets any of the six; `setHeader`/`setFooter` are short for it. They
push to the undo stack. Setting `undefined` removes
the header/footer.

### MemDocStore

Implements the new methods by reading/writing `document.header` and
`document.footer`.

## Yorkie Serialization

### Tree Structure

Header and footer are stored as optional container nodes under the Tree root:

```
root
├── header          (optional)
│   └── block[type=paragraph]
│       └── inline[style=...]
│           └── text
├── footer          (optional)
│   └── block[type=paragraph]
│       └── inline[style=...]
│           └── text
└── body
    └── block[type=paragraph]
        └── ...
```

The regions of the first and even pages are nodes of type `firstHeader`,
`firstFooter`, `evenHeader` and `evenFooter`, in this order behind the footer.
They come last so that body and footer paths do not depend on them, and a
client that does not know them skips them. `regionTreeIndex` gives the index of
each.

### Header/Footer Attributes

Container node attributes:

```typescript
{ type: 'header', marginFromEdge: '48' }
{ type: 'footer', marginFromEdge: '48' }
```

### Page Number Serialization

Inline style attribute: `pageNumber: 'true'`. Text content: `#`.

### Backward Compatibility

Existing documents without `header`/`footer` nodes deserialize to
`undefined` — no migration needed. The absence of these nodes is the default
state (no header/footer).

## File Change Summary

| File | Change |
|------|--------|
| `model/types.ts` | `HeaderFooter` interface, `Document.header/footer`, `InlineStyle.pageNumber` |
| `model/document.ts` | Block operations routed by context, page-number inline creation |
| `view/layout.ts` | No change (reused as-is for header/footer blocks) |
| `view/pagination.ts` | Export header/footer Y offset helpers |
| `view/doc-canvas.ts` | Render header/footer per page, page-number substitution, edit-mode visuals |
| `view/text-editor.ts` | `EditContext`, context switching, double-click handling, operation routing |
| `view/theme.ts` | Header/footer edit-mode visual constants (dashed border, dimming alpha) |
| `store/store.ts` | `getHeader/Footer()`, `setHeader/Footer()` |
| `store/memory.ts` | MemDocStore implementation |
| `frontend/.../yorkie-doc-store.ts` | Yorkie serialization/deserialization for header/footer nodes |

## Risks and Mitigation

| Risk | Mitigation |
|------|-----------|
| EditContext routing complexity in TextEditor | TextEditor already handles table cell editing context; header/footer follows the same pattern |
| Page number width mismatch between layout and render | `layoutForPage` gives the run the number's width on each page (see Page Number Rendering) |
| Undo/redo across context switches | Each context's mutations are separate undo entries; context switch itself is not undoable |
| Yorkie Tree structure change | Additive change (new optional nodes); no migration needed |
| Header/footer overflow beyond margin area | The body is pushed away, up to a cap, except in Hangul imports (see Tall Headers and Footers) |
