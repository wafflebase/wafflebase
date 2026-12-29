---
title: docs
target-version: 0.3.0
---

# Canvas-Based Document Editor (Docs Package)

## Summary

A new `packages/docs` package (`@wafflebase/docs`) that provides a Canvas-based rich-text document
editor, following the same architectural patterns as the existing `packages/sheets`.
The initial prototype focuses on paragraph-level text editing with inline
formatting, cursor/selection management, and undo/redo — all rendered on a
single HTML Canvas element.

> The `wafflebase` CLI's word-processor surface — `docs content`,
> `docs export`, `docs import` — lives under
> [`docs/design/cli.md`](../cli.md), which covers Markdown /
> page-slicing / DOCX mapping and the wiring against the
> `/api/v1/.../documents/:id/content` endpoint defined in
> [`docs/design/rest-api.md`](../rest-api.md).

### Goals

- Provide a minimal but functional Canvas-based document editor as a new
  monorepo package (`@wafflebase/docs`).
- Support paragraph editing: text input/deletion, Enter to split blocks,
  Backspace to merge blocks.
- Support inline text formatting: bold, italic, underline, font size, font
  family, and text color. Text without a color of its own takes one that reads
  on the fill under it when painted (`automaticColor` in `model/color.ts`).
- Implement word-wrap using Canvas `measureText` API.
- Implement cursor positioning (click and keyboard navigation) and text
  selection (drag and Shift+Arrow).
- Provide undo/redo with snapshot-based history.
- Follow the Store abstraction pattern from the sheet package (`DocStore`
  interface + `MemDocStore` implementation).
- Maintain the same build/test tooling (Vite library build, Vitest).

### Non-Goals (original v1 scope — most have since shipped)

The list below is the original v1 scope cut. It is preserved for
historical context; every item except "performance for very large
documents" has since landed and now lives in a dedicated design doc:

- Real-time collaboration (Yorkie integration) — shipped, see
  [`docs-collaboration.md`](docs-collaboration.md) and
  [`docs-intent-preserving-edits.md`](docs-intent-preserving-edits.md).
- Tables — shipped, see [`docs-tables.md`](docs-tables.md) and the
  table-cluster docs in the README index.
- Lists, headings, horizontal rules — shipped (Phase 1 of the
  [word-processor roadmap](docs-wordprocessor-roadmap.md)).
- Images — shipped, see
  [`docs-image-editing.md`](docs-image-editing.md).
- Headers / footers — shipped, see
  [`docs-header-footer.md`](docs-header-footer.md).
- Pagination — shipped, see [`docs-pagination.md`](docs-pagination.md).
- Frontend integration (React component, routing) — shipped; see
  [`frontend.md`](../frontend.md) (Dual-Editor Integration).
- Full IME composition handling — Korean IME (desktop + Mobile Safari)
  shipped; other CJK still deferred.
- Copy/paste with rich formatting — shipped (Phase 2 of the
  [word-processor roadmap](docs-wordprocessor-roadmap.md)).
- Performance optimization for very large documents — partly shipped,
  see [`docs-rendering-optimization.md`](docs-rendering-optimization.md);
  further work tracked under the roadmap.

## Data Model

The data model uses a simplified `Document → Block → Inline` hierarchy
inspired by Google Docs' structure but without UTF-16 index-based positioning.

```typescript
interface Document {
  blocks: Block[];
}

interface Block {
  id: string;
  type: 'paragraph';
  inlines: Inline[];
  style: BlockStyle;
}

interface Inline {
  text: string;
  style: InlineStyle;
}

interface BlockStyle {
  alignment: 'left' | 'center' | 'right';
  lineHeight: number;    // multiplier, e.g. 1.5
  marginTop: number;     // pixels
  marginBottom: number;  // pixels
}

interface InlineStyle {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  fontSize?: number;     // points
  fontFamily?: string;
  color?: string;        // hex, e.g. "#000000"
}
```

### Design decisions

- **Block ID**: Each block has a unique `id` (nanoid) for stable references
  during insert/delete operations.
- **Inline splitting**: When formatting changes mid-text, the affected Inline
  is split into two or three Inlines. Adjacent Inlines with identical styles
  are merged to keep the model compact.
- **Block type**: The discriminated union has since grown well beyond
  `'paragraph'`. `BlockType` in `packages/docs/src/model/types.ts` is now
  `'paragraph' | 'title' | 'subtitle' | 'heading' | 'list-item' |
  'horizontal-rule' | 'table' | 'page-break'`.
- **`headingLevel` on a `list-item`**: `headingLevel` no longer implies
  `type === 'heading'`. Bulleting a heading applies the bullet *to* the
  heading (Google Docs / Word parity), so a `list-item` **retains** the
  level of the heading it was made from, and removing the list restores
  that heading instead of flattening it to body text. The level is inert
  while the block is a list item — every reader (DOCX / PDF / markdown
  export, `blockStyleId`, the toolbar label and style id, layout) gates on
  `type === 'heading'` — but it is real model state: it round-trips
  through the Yorkie tree node attributes and the backend `docs-tree`
  serializer like any other block attribute. Writers must therefore treat
  "leave the list" as a *restore*, not a conversion to `'paragraph'`:
  every such path goes through `unlistedBlockType(block)`
  (`packages/docs/src/model/types.ts`), which returns the heading (with
  its level) if one is remembered and a paragraph otherwise. The three
  `toggleList` implementations (docs editor, text editor, text-box editor)
  and the two keyboard exits below all share it. An explicit
  "Normal text" / paragraph command still clears the level, because it
  sets the type directly rather than exiting a list.

#### Changing a list level carries the subtree

`listLevel` is a flat integer on the block (the shape OOXML's `w:ilvl`
has), so hierarchy is implied by adjacency and there is no parent pointer
to follow. Every list-level gesture therefore re-derives the subtree at
the moment it runs: **the children of a list item are the following
contiguous run of `list-item` blocks whose `listLevel` is strictly
greater than its own**, stopping at the first block that is not a list
item or is at the same-or-shallower level — the rule Word and Google Docs
use to *render* the nesting. Moving an item alone left a parent on its own
child's level and destroyed the hierarchy (issue #1050).

`planListLevelChanges()` (`packages/docs/src/model/list-level.ts`) is the
one implementation. It takes the caller's own selection walker — which
hands each covered block together with the **sibling array** containing
it, so blocks in different table cells are planned as separate list
contexts — and returns the whole `block → new level` plan *unapplied*.
Computing it up front is what makes it correct: writing while walking
would let a subtree's second item see its parent's new level and
mis-detect its own parent. All seven writers route through it (`handleTab`,
`handleIndent`, `handleOutdent` in `text-editor.ts`, and the `indent` /
`outdent` API pair in both `editor.ts` and `text-box-editor.ts`, the last
being what Slides and Board mount).

Boundaries apply to the **subtree as a unit**, not per block: outdent is
refused when the root is already at level 0, and indent when the
subtree's *deepest* member is already at `MAX_LIST_LEVEL` (8). Clamping a
single member instead — which is what a per-block clamp does — would
collapse the depth gap and reproduce the bug, so the invariant is
"relative depth is preserved, or the subtree does not move". A selected
block already *moved* as part of an earlier item's subtree is skipped, so
every child moves exactly once.

A refused subtree suppresses only itself. Its members stay eligible, so a
deeper one the user also selected is reconsidered as a subtree root in its
own right and moves if it has room — otherwise select-all + Shift+Tab
would be a no-op on any document whose first list item is a root, since
that root's subtree covers everything under it. The two rules divide along
what the user asked for: a child is *carried* by its parent, so a parent
that cannot move keeps it; a child the user selected asked to move on its
own account. Non-list blocks keep their independent `marginLeft ± 36`
behavior.

Levels that are *already* inconsistent (a level-3 item directly under a
level-0 one) are read as-is rather than normalized; the gesture preserves
whatever relative depth it finds.

The *numeric* band is a different matter, and is an invariant of the
model rather than of the gesture: `listLevel` is a finite integer in
`[0, MAX_LIST_LEVEL]`. It arrives unvalidated — a peer's Tree attribute
is read through a bare `Number(...)`, and the backend's content ingest
serializes whatever it is handed — so `normalizeListLevel()` clamps it at
both read boundaries (`treeNodeToBlock` and `YorkieDocStore`'s block
parser). The raw readers clamp again at the point of use, because they
are the ones that break rather than merely misrender: the layout pass
does `levelCounters.length = level + 1` (a `RangeError` on `NaN`) and the
markdown serializer `'  '.repeat(level)` (a `RangeError` past the string
limit), and both run before any gesture could repair the value — layout
on first render, the serializer on export. Without that, one collaborator
could blank the document, or its `--format md` export, for every other
reader.

#### The other peer-writable numbers, and the loop that consumes them

`listLevel` is not the only Tree attribute read through a bare
`Number(...)`, and it is not the worst one. The **paginator** is what
raises the stakes: `paginateLayout` splits an oversized table row with
`while (consumed < rowHeight)`, emitting one page — and one `PageLine` —
per iteration. An `Infinity` row height never terminates, and a finite
`1e9` px against a ~864 px content height is ~1.1 million pages. Either
is a hung tab or an OOM for every *reader* of the document, caused by one
writer.

So the height that loop consumes is bounded twice, and both halves are
load-bearing:

1. **Bands where the values enter the model.** `normalizeRowHeight()`
   (`model/row-height.ts`) for the user-dragged minimum, and
   `model/numeric-attrs.ts` for the attributes that make up a row's
   *content* height — `fontSize`, a paragraph's `lineHeight` and
   `lineHeightPt` / `minLineHeightPt` (an exact or least pitch in points, used
   by imported files), a cell's
   `padding` and `paddingY`, and an inline image's `width`/`height`. Steps 3–4 of
   `computeTableLayout` derive `rowHeights[r]` from
   `cellLinesHeight(lines) + cellPaddingY(cell) * 2`, so each of
   those reaches the loop exactly as a poisoned `rowHeights` entry does.
   Every band is applied at both read boundaries (`treeNodeToBlock` and
   `YorkieDocStore`'s parsers; `lineHeight` in the block-style codec
   `crdt-attrs.ts` they share) and is set at the range the editor's own
   controls can produce, so nothing a gesture can make is altered.

   Each band has **two** branches, and reading it as a single verb gets
   half its inputs wrong. A **non-finite or non-positive** value is
   *dropped* — read as absent, "take the resolved default" — because
   there is no edge to clamp it towards. A **finite value above the
   ceiling** is *clamped to the ceiling and kept present*, so a
   merely-large one renders large rather than vanishing.
   `normalizeRowHeight` splits on the same line;
   `normalizeListLevel` clamps at both ends (0 is its floor, not a
   rejection); `isPaintableImageSize` is the one that drops at both,
   because a width/height *pair* cannot be clamped on one edge without
   restretching the picture.

   One wrinkle where "the resolved default" is not the named style's:
   `effectiveBlockSpacing` consults the style only while a block's
   spacing reads as *inherited*, and `authoredLineHeight` — itself a
   peer-writable attribute — makes it read as authored. So a dropped
   `lineHeight` on a block marked `authoredLineHeight: '1'` resolves the
   hardcoded `DEFAULT_BLOCK_STYLE.lineHeight` (1.5) instead. Both
   outcomes are a legible paragraph, which is all the band promises.

   The paste sanitizer (`view/clipboard.ts`) is a *producer* of the same
   fields rather than a reader, and it calls the same bands: a value it
   admitted but a reader banded would leave the pasting client rendering
   something no peer, and no later reload, reproduces.
2. **A bound on the loop itself**, because a band alone is bypassable —
   a row height is also *derived* from content, and a future attribute
   would have to remember to join the list above. That half belongs to
   the paginator and is designed in
   [`tables/docs-table-row-splitting.md`](tables/docs-table-row-splitting.md)
   §1.5, together with the one place a row height may be substituted
   (`computeTableLayout` step 5d) and what the bound costs the
   atomic-unit invariant.

Keeping only the loop bound would not do either: a `NaN` height left in
the geometry blanks the table and, through `totalHeight`, the scroll
extent. Band the value where it enters, bound the loop that consumes it.

**Slides reach the same engine through a door with no codec behind it.**
A docs body is written and read back through the Tree attribute codec, so
"band at the read boundary" covers it. A slide text body — a text box's
`data.blocks`, a shape's `data.text.blocks`, a table cell's `body.blocks`,
a slide's `notes` — is stored as plain JSON on the Yorkie root and read
back verbatim, and it reaches the identical `computeLayout` /
`paginateLayout`. There is therefore no codec to hang the band on, and
two separate writers to cover: the v1 `PUT` bands on write
(`assertValidSlidesBody`, `api/v1/docs-content.controller.ts`), and the
collaborative path — the one a modified client actually uses — bands on
read in `YorkieSlidesStore`, which hands every body through
`bandBlockNumerics()` (`model/numeric-attrs.ts`, the same normalizers the
Tree codec calls) on the way out of the CRDT and on the way into an edit.
Banding the read is what makes it cover the peer: nothing stops a
collaborator calling `doc.update` with `fontSize: 1e9`, so the guarantee
has to live where the value is consumed, not where this client writes it.

That argument names the store only because it was the reader in front of
us; it applies to **every** reader of that shape, and there are three
more. A board stores the identical blocks under a synthetic slide
(`YorkieBoardStore` is a verbatim port of the slides reader), the
revision-preview adapters parse the same JSON out of a stored snapshot
and hand it to `MemSlidesStore`, which bands nothing of its own, and a
`Layout`'s placeholder specs are `ElementInit`s carrying `data.blocks`
that `seedPlaceholderBlocks` copies into real blocks. So the walk lives
in one place — `bandSlidesDocumentNumerics` / `bandElementNumerics` /
`bandLayoutNumerics` (`@wafflebase/slides`, `model/band-numerics.ts`) —
and each reader calls it, rather than each reader being a fresh chance to
forget. The group recursion is depth-capped at 32, matching the element
walk: a `data.children` chain is peer-written too, and a band that blew
the stack would be its own denial of service. `bandBlockNumerics` carries
the same cap on its own nested-table recursion (`MAX_BLOCK_DEPTH`, a copy
because the dependency runs slides → docs), for the sharper version of
that reason: a `RangeError` raised *inside* the band fails the whole
`read()`, so an uncapped guard turns one mis-rendered table into a
document nobody can open. At the cap both walks stop descending and leave
what is below as stored.

`Block.marker` (a list's authored bullet, its font, size, colour, and the level
its margins were authored for) is stored as one `marker.*` attribute per field
(`serializeMarkerAttrs` / `parseMarkerAttrs`, `model/crdt-attrs.ts`), size and
level banded like the block's own. No docs control writes it; a list pasted
from a slide does, and without it the list would shift on reload. A block
without the attributes reads back with no marker.

### Document manipulation

The `Doc` class provides methods to manipulate the document:

| Method | Description |
|--------|-------------|
| `insertText(pos, text)` | Insert text at cursor position |
| `deleteText(pos, length)` | Delete characters forward |
| `deleteBackward(pos)` | Backspace — delete one char or merge blocks |
| `splitBlock(blockId, offset)` | Enter — split a block into two at offset |
| `mergeBlocks(blockId, nextBlockId)` | Merge two adjacent blocks |
| `applyInlineStyle(range, style)` | Apply formatting to a text range |
| `applyBlockStyle(blockId, style)` | Change paragraph alignment, spacing |

A **position** is represented as `{ blockId: string, offset: number }` where
offset is the character index within the block's concatenated inline text.

#### Empty list-item Backspace exits the list

Backspace at offset 0 of an **empty** `list-item` exits the list rather
than merging into the previous block — even when it is the first/only
block — mirroring what Enter (`splitBlock`) already does and matching
Google Docs / Notion. In `deleteBackward()`
(`packages/docs/src/model/document.ts`) this branch sits after the
`offset > 0` early return and **before** the `if (blockIndex <= 0)
return pos` guard, so it also fires for the first block. Non-empty list
items and non-list blocks are unchanged. It operates on
`getContextBlocks()` (body / header / footer); table-cell Backspace is
handled in the view layer.

Both keyboard exits — this one and the empty-list-item branch of
`splitBlock()` — resolve their target type through `unlistedBlockType()`
rather than hardcoding `'paragraph'`, so emptying a bulleted Heading 2
and pressing Backspace or Enter leaves a Heading 2, the same result the
toolbar list toggle gives (see the `headingLevel` design decision above).

Splitting a *non-empty* bulleted heading deliberately does **not** copy
the remembered level onto the new list item (`applySplitBlock` in
`packages/docs/src/store/block-helpers.ts` drops `headingLevel` for any
non-`heading` split half). The memory belongs to the one block that was
bulleted; propagating it would turn the body-text bullets typed after it
into headings the moment the list is toggled off.

The single exception is a split at **offset 0**, which hands *every*
character of the heading to the new block: there the memory moves with
the text rather than staying on the now-empty leading bullet, or Enter at
the start of a bulleted Heading 2 would leave the heading text as plain
body text and put the Heading 2 on the empty bullet above it.
`splitMovesHeadingMemory(block, offset, newBlockType)`
(`packages/docs/src/store/block-helpers.ts`) is the shared predicate, and
both writers honour it: `applySplitBlock` moves the attribute in the
cache, and `YorkieDocStore.splitBlock` `removeStyleByPath`s it off the
original tree node while stamping it onto the new one.

For the same reason a **merge** can invalidate the memory: Backspace at
the start of a bullet appends its text into the previous block, so an
emptied bulleted heading absorbing that text no longer holds any of the
heading it remembers. `mergeDropsHeadingMemory(block)`
(`packages/docs/src/store/block-helpers.ts`) is the shared predicate —
list item, has a remembered level, no text of its own — and both merge
paths honour it: `applyMergeBlocks` deletes the attribute (covering
`MemDocStore` and the `YorkieDocStore` cache), and
`YorkieDocStore.mergeBlock` additionally `removeStyleByPath`s
`headingLevel` off the tree node so the CRDT and the cache agree. A
bulleted heading that still has its own text keeps the memory — the
heading text survives the merge, so exiting the list still restores it.

**Paste folds blocks together the same way**, so `insertBlocks`
(`packages/docs/src/view/text-editor.ts`) obeys the same provenance rule
in both of its shapes. A single-block paste splices the pasted inlines
into the caret's block without adopting any of the pasted block's
block-level attrs — that is a merge into the destination, so it runs
`mergeDropsHeadingMemory` on the destination. A multi-block paste splits
at the caret and lets the first and last pasted blocks overwrite the head
and tail blocks' attrs; there the memory travels *in*, so
`foldedHeadingLevel()` withholds a `list-item`'s remembered level whenever
the destination keeps text of its own on the other side of the caret —
and, symmetrically, keeps the *destination's* own memory in that case, so
a paste into a bulleted heading does not flatten it. A whole-block paste
into an empty destination still carries the pasted memory across, and a
real `heading` block always keeps its level (dropping it would leave a
heading with no level at all).

The multi-block branch also cannot use `Doc.splitBlock` blindly: on an
**empty** list item that call short-circuits into the list exit above and
returns the *same* block id, which would make the head and the tail one
block and interleave the pasted content. `insertBlocks` detects that case
and inserts the empty tail block the split would have produced instead.

Because those attrs come off the clipboard, the internal
`application/x-waffledocs` payload is treated as **untrusted input**: any
page can populate that flavour from its own `copy` handler and the paste
handler prefers it over `text/html`. `deserializeBlocks` /
`deserializeClipboard` (`packages/docs/src/view/clipboard.ts`) therefore
rebuild the model key by key — known keys only, each value shape-checked,
`headingLevel` narrowed to the integer range 1–6 — instead of casting the
parsed JSON to `Block[]`. That is what keeps a hand-authored payload from
reaching the shared Yorkie tree or an exporter that interpolates the
value into markup (`buildParagraphPropertiesXml`'s `<w:pStyle>`, which
clamps the level again on its own side).

## Store Abstraction

```typescript
interface DocStore {
  getDocument(): Document;
  setDocument(doc: Document): void;
  getBlock(id: string): Block | undefined;
  updateBlock(id: string, block: Block): void;
  insertBlock(index: number, block: Block): void;
  deleteBlock(id: string): void;
  undo(): void;
  redo(): void;
  canUndo(): boolean;
  canRedo(): boolean;
}
```

`MemDocStore` implementation:
- Stores `Document` in memory.
- Undo/redo via snapshot stack (deep-clone before each mutation).

`YorkieDocStore` (`packages/frontend/src/app/docs/yorkie-doc-store.ts`)
implements the same `DocStore` interface using Yorkie CRDT operations,
following the pattern established by the sheet package. See
[`docs-collaboration.md`](docs-collaboration.md) and
[`docs-intent-preserving-edits.md`](docs-intent-preserving-edits.md).

## Canvas Rendering

### Architecture

| Component | File | Responsibility |
|-----------|------|----------------|
| **Editor** | `packages/docs/src/view/editor.ts` | Top-level entry point. Creates model + view. Returns public API. |
| **DocCanvas** | `packages/docs/src/view/doc-canvas.ts` | Renders blocks/inlines to Canvas. Applies text styles, draws backgrounds. |
| **Layout** | `packages/docs/src/view/layout.ts` | Text measurement, word-wrap, line breaking. Builds a layout tree of positioned lines/runs. |
| **Cursor** | `packages/docs/src/view/cursor.ts` | Cursor position tracking, blink animation, caret rendering. |
| **Selection** | `packages/docs/src/view/selection.ts` | Multi-line text selection: range tracking and highlight rendering. |
| **TextEditor** | `packages/docs/src/view/text-editor.ts` | Keyboard/mouse input handling. Dispatches to Doc model methods. |
| **Theme** | `packages/docs/src/view/theme.ts` | Colors, default fonts, spacing constants. |

### Rendering pipeline

```
1. Layout pass
   - For each block, concatenate inline text
   - Measure each inline run with Canvas measureText()
   - Break into wrapped lines respecting word boundaries
   - Compute Y offset for each line (cumulative height + margins)
   - Output: LayoutBlock[] with positioned LayoutLine[] and LayoutRun[]

2. Paint pass
   - Clear canvas
   - For each visible LayoutBlock (viewport culling):
     - For each LayoutLine:
       - For each LayoutRun: set font, color, draw text
       - Draw underline decoration if needed
   - Draw cursor (blinking caret line)
   - Draw selection highlight (blue rectangles behind selected text)

3. Input handling
   - Hidden <textarea> captures keyboard input (same pattern as sheet CellInput)
   - Mouse events mapped to document positions via layout tree hit-testing
   - Arrow keys / Home / End update cursor position
   - Shift+Arrow / drag updates selection range
```

### Layout data structures

```typescript
interface LayoutRun {
  inline: Inline;          // source inline
  text: string;            // substring of inline.text for this run
  x: number;               // x offset within line
  width: number;           // measured width
  inlineIndex: number;     // index into block.inlines
  charStart: number;       // char offset within the inline
  charEnd: number;         // char offset end within the inline
}

interface LayoutLine {
  runs: LayoutRun[];
  y: number;               // y offset from block top
  height: number;          // line height
  width: number;           // total line width
}

interface LayoutBlock {
  block: Block;
  x: number;               // left margin
  y: number;               // y offset from document top
  width: number;           // available width
  height: number;          // total block height including margins
  lines: LayoutLine[];
}
```

### Line breaking

`view/line-break.ts` finds breaks in the block's whole text, not per inline: a
word whose formatting changes half way moves as one unit. Lines break after
whitespace and after a hyphen between letters. Whitespace at the end of a line
hangs: it counts neither for wrapping nor for centre / right / justify
alignment. Pieces of a word that stay on one line are rejoined into one run.
Only slides (`LayoutOptions.breakCjkBySyllable`) and paragraphs with
`BlockStyle.breakCjk` (imported from Word or Hangul) break between CJK characters.
Paragraphs from Hangul also have its character widths and squeeze their spaces for
text that nearly fits (`hangulWidths`, `spaceSqueeze`; see
[docs-hwp-import.md](docs-hwp-import.md#where-a-line-is-full)).

`LayoutRun.text` is always the stored text. Where another text is drawn
(`InlineStyle.caps`, upright glyphs in vertical slides text), measuring and
painting go through `view/drawn-text.ts`; offsets stay those of the stored text.

### Coordinate mapping

- **Document position** `{ blockId, offset }` → locate block in layout,
  walk lines/runs to find the character, return pixel `{ x, y }`.
- **Pixel position** `{ x, y }` → binary search layout blocks by Y, then
  walk lines/runs by X to find the nearest character boundary →
  `{ blockId, offset }`.

### Mobile zoom-to-fit

When the container is narrower than the page
(`containerWidth < pageWidth`), pages shrink to fit with 16px side
padding via `scaleFactor = Math.min(1, (containerWidth - 32) / pageWidth)`.
Desktop is unchanged (the cap at 1.0 means no scaling).

- **Canvas scale, not CSS transform** — the scale is applied with
  Canvas `ctx.scale` in `doc-canvas.ts` `render()` (operating on logical
  coords) so text stays sharp; DPR scaling stays separate in `resize()`.
  The logical canvas width passed to layout helpers is
  `canvasWidth / scaleFactor` so page centering still works in unscaled
  coords.
- **Hit-testing inverts the scale** — `text-editor.ts`
  (`getPositionFromMouse`, `updateDragSelection`) divides out the factor
  via a `getScaleFactor` callback. The scroll spacer height is
  `totalHeight * scaleFactor` and `scrollY = scrollTop / scaleFactor`.
  Since [document-zoom.md](../document-zoom.md) the factor is the user's
  absolute zoom, or the fit-width factor at Fit; rulers scale with the
  page and hide only at a shrinking Fit on phone.

## Package Structure

```
packages/docs/
├── package.json            # @wafflebase/docs, same build pattern as sheets
├── tsconfig.json
├── vite.config.ts          # dev config
├── vite.build.ts           # library build (es + cjs)
├── src/
│   ├── index.ts            # public API exports
│   ├── model/
│   │   ├── types.ts        # Document, Block, Inline, styles, positions
│   │   └── document.ts     # Doc class — document manipulation logic
│   ├── store/
│   │   ├── store.ts        # DocStore interface
│   │   └── memory.ts       # MemDocStore implementation
│   └── view/
│       ├── editor.ts       # Top-level initialize() entry point
│       ├── doc-canvas.ts   # Canvas rendering engine
│       ├── cursor.ts       # Cursor management
│       ├── selection.ts    # Selection management
│       ├── text-editor.ts  # Input handling (keyboard, mouse) + scroll management
│       ├── layout.ts       # Text measurement, word-wrap, layout tree
│       └── theme.ts        # Visual constants
└── test/
    ├── model/
    │   └── document.test.ts  # Doc manipulation tests
    └── store/
        └── memory.test.ts    # MemDocStore + undo/redo tests
```

## Risks and Mitigation

| Risk | Impact | Mitigation |
|------|--------|------------|
| Canvas text measurement varies across browsers/OS | Inconsistent line breaks | Use a single canonical font stack; add tolerance in layout |
| Cursor positioning accuracy with proportional fonts | Misaligned caret | Per-character measurement caching in layout pass |
| Word-wrap performance on large paragraphs | Slow re-layout on every keystroke | Incremental layout: only re-measure the changed block |
| IME input complexity (CJK languages) | Broken input for non-Latin | Korean IME supported with Mobile Safari workaround; other CJK deferred |
| Hidden textarea synchronization with Canvas | Input focus issues | Follow sheet package's proven CellInput pattern |
