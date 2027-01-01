---
title: slides
target-version: 0.4.0
---

# Slides Package

## Summary

The `@wafflebase/slides` package adds a Google-Slides-style presentation
engine to the Wafflebase monorepo, alongside the existing `sheets` and
`docs` packages. A presentation is a sequence of slides; each slide is a
free-position canvas containing text boxes, images, and basic shapes.
Real-time collaboration uses Yorkie CRDTs (one document per
presentation), matching the conventions established by `sheets` and
`docs`. Text inside text boxes reuses the rich-text engine from
`@wafflebase/docs`. PDF export reuses the docs PDF pipeline.

This document records the original v1 (MVP) scope plus the larger items
shipped since — animations, the theme/master/layout system, PPTX
import/export, and charts (see the Non-Goals section, where each is
marked shipped with a pointer to its design doc). The features still
deferred (embedded sheet ranges, lazy per-slide documents) are
listed at the end.

### Goals

- Add a self-contained slides engine that can run with any `SlidesStore`
  implementation (in-memory for tests/CLI, Yorkie-backed for the app).
- Support free-position editing of text boxes, images, and basic shapes
  (rectangle, ellipse, line, arrow) inside a fixed-size logical canvas.
- Provide layout templates (title, title + body, blank) so new slides
  start from sensible defaults.
- Render through Canvas with a DOM overlay for selection handles and
  text editing — consistent with `sheets`/`docs`.
- Support real-time collaboration via Yorkie, including peer cursor
  labels and stable selection across remote structural edits, reusing
  patterns from `sheets/peer-cursor-labels` and
  `sheets/axis-id-selection`.
- Provide a full-screen presentation mode with keyboard navigation.
- Export to PDF using the same `pdf-lib` + Noto KR pipeline as docs.
- Reuse `@wafflebase/docs` rich text inside text boxes (font, color,
  alignment, lists, IME) without re-implementing.
- Cover the keyboard and editing affordances a Google Slides user
  expects on day one: slide duplicate, element copy/paste/cut, arrow-key
  nudging, z-order shortcuts, lasso select, right-click context menu,
  multi-slide selection, and per-slide speaker notes.

### Non-Goals (v1)

- ~~Animations, slide transitions~~ — shipped; see
  [slides-animation.md](slides-animation.md).
- ~~Global theme system and master slides~~ — shipped: 4-tier
  theme/master/layout model with an in-editor theme builder and a
  23-theme catalog. See [slides-themes-layouts-import.md](slides-themes-layouts-import.md)
  and [slides-theme-catalog.md](slides-theme-catalog.md).
- ~~PPTX import/export (PDF only)~~ — both shipped. See
  [slides-themes-layouts-import.md](slides-themes-layouts-import.md) (import) and
  [slides-pptx-export.md](slides-pptx-export.md) (export).
- ~~Embedded sheets, ranges, charts~~ — charts shipped
  ([slides-charts.md](slides-charts.md)); embedded sheets/ranges remain out of scope.
- ~~Comments~~ — shipped, with sections of the slide list
  ([slides-comments-sections.md](slides-comments-sections.md)). Suggestions,
  version history.
- ~~Mobile zoom-to-fit~~ — mobile view + light edit shipped
  ([slides-mobile.md](slides-mobile.md)).
- Per-slide Yorkie documents and lazy loading. v1 assumes a single
  Yorkie document per presentation. Re-evaluate when presentations
  routinely exceed ~100 slides.
- ~~Right-side "Format options" panel~~ — shipped (Size & Position, Text
  fitting, effects, Alt text). See
  [slides-format-options-panel.md](slides-format-options-panel.md) and
  [slides-format-effects.md](slides-format-effects.md).
- Slide- or element-level REST API endpoints. The existing
  `/api/v1/.../documents` metadata endpoints work with `type: 'slides'`
  unchanged; finer-grained endpoints can be added later if external
  automation demand appears.

#### Deferred to v1.1 (in scope, just not the first cut)

- Hyperlinks on shapes and images (text-box hyperlinks come for free
  with the docs engine in v1).

#### Shipped after v1

- Group / ungroup elements (Cmd+⌥+G) — shipped. See
  [slides-group.md](./slides-group.md).

#### Deferred to v2

- Speaker-notes presenter window (the data model and per-slide editor
  panel are in v1; the "presenter view" with notes on a second screen
  is v2).
- All other Google-Slides parity items not covered above (see "Future
  parity with Google Slides" at the end of this document).

## Proposal Details

### Package layout

`@wafflebase/slides` is a pure domain library with no dependency on
Yorkie or React, mirroring how `sheets` and `docs` are structured. The
Yorkie adapter and the React UI live in `frontend`, alongside the
existing `app/spreadsheet/yorkie-store.ts` and
`app/docs/yorkie-doc-store.ts`.

```
packages/slides/                     # domain library
└── src/
    ├── index.ts
    ├── model/
    │   ├── presentation.ts          # SlidesDocument, Slide
    │   ├── element.ts               # TextElement, ImageElement, ShapeElement
    │   ├── frame.ts                 # x/y/w/h/rotation math, hit-testing
    │   └── layout.ts                # Layout templates
    ├── store/
    │   ├── store.ts                 # SlidesStore interface
    │   └── memory.ts                # MemSlidesStore
    ├── view/
    │   ├── canvas/
    │   │   ├── slide-renderer.ts
    │   │   ├── element-renderer.ts
    │   │   └── thumbnail.ts
    │   ├── editor/
    │   │   ├── editor.ts            # controller
    │   │   ├── selection.ts
    │   │   ├── interactions/        # drag, resize, rotate, drag-add
    │   │   ├── thumbnail-panel.ts   # thumbnail strip (lives in the package)
    │   │   └── text-box-editor.ts   # bridge to docs IME / contenteditable
    │   └── present/
    │       └── presenter.ts
    └── export/
        └── pdf.ts                   # delegates font/embedding to docs

packages/frontend/src/app/slides/    # Yorkie + React shell
├── yorkie-slides-store.ts           # Yorkie ↔ SlidesStore adapter
├── slides-view.tsx                  # routed page entry + 2-pane shell
├── slides-detail.tsx                # editor shell wiring
├── toolbar/                         # selection-driven contextual toolbar
└── slides-presentation-mode.tsx
```

Module responsibilities:

- `model` — pure data and coordinate math; no Yorkie, no DOM.
- `store` — single entry point for state mutations; the interface lets
  `MemSlidesStore` and `YorkieSlidesStore` be swapped freely.
- `view/canvas` — drawing only; no input handling.
- `view/editor` — input, selection, drag/resize/rotate; calls the store.
- `view/present` — read-only fullscreen renderer; reuses
  `slide-renderer` with a fit-to-screen zoom.
- `export/pdf` — reads model and writes a PDF; calls into
  `@wafflebase/docs/export/pdf` for fonts and text embedding. The
  1920×1080 logical canvas maps to a 13.333" × 7.5" PDF page (960 ×
  540 PDF points at 72 dpi), matching Google Slides' default 16:9
  widescreen so exports render at the same physical size.

Dependencies:

- `packages/slides/package.json`: `dependencies: ["@wafflebase/docs"]`.
- `packages/frontend/package.json`: adds `"@wafflebase/slides"`
  (Yorkie SDK and docs are already there).

### Data model

```ts
type SlidesDocument = {
  meta: { title: string };          // theme stub removed in v1
  slides: Slide[];
  layouts: Layout[];
};

type Slide = {
  id: string;                       // stable; survives remote reorders
  layoutId: string;
  background: { fill: string; image?: ImageRef };
  elements: Element[];              // array order = z-order (last = front)
  notes: docs.Block[];              // speaker notes (rich text via docs)
};

type ElementBase = {
  id: string;                       // stable; used by presence/selection
  frame: {
    x: number; y: number;
    w: number; h: number;
    rotation: number;               // radians
  };
};

type TextElement = ElementBase & {
  type: 'text';
  data: { blocks: docs.Block[] };   // reuses @wafflebase/docs rich text
};

type ImageElement = ElementBase & {
  type: 'image';
  data: {
    // src always points to a workspace-hosted asset URL; v1 supports
    // three input paths that all funnel through the existing workspace
    // image API used by sheets (`packages/backend/.../images`):
    //   1. Toolbar "Insert image" → file upload
    //   2. Drag-and-drop a local file onto the canvas
    //   3. Paste from clipboard (image bytes)
    // External URL embed is deferred to v1.1.
    src: string;
    crop?: Crop;
    alt?: string;
  };
};

type ShapeElement = ElementBase & {
  type: 'shape';
  data: {
    kind: 'rect' | 'ellipse' | 'line' | 'arrow';
    fill?: string;
    stroke?: { color: string; width: number };
  };
};

type Element = TextElement | ImageElement | ShapeElement;

type Layout = {
  id: string;
  name: string;                     // "Title", "Title + body", "Blank"
  placeholders: PlaceholderSpec[];  // initial elements when layout applied
};
// Layouts in v1 are a fixed set defined in `model/layout.ts`; users
// cannot edit them. Master-slide style customization is v2 work.

// Applying a layout to an existing slide:
//   - Adds any placeholder elements missing from the slide.
//   - Does NOT delete or move user-edited elements.
//   - Does NOT replace text content of existing placeholders.
// Rationale: layout reapply should never destroy user work; richer
// "reset to layout" semantics arrive with the v2 master-slide system.

// Auxiliary shapes (filled in during implementation)
type Frame = ElementBase['frame'];
type ImageRef = { src: string; w: number; h: number };
type Crop = { x: number; y: number; w: number; h: number }; // fraction 0..1
type PlaceholderSpec = Omit<Element, 'id'>;
```

The slide canvas uses a logical coordinate system with a **fixed width**
of `SLIDE_WIDTH = 1920` px and a **per-deck height**. The height defaults
to 1080 (16:9) and is recorded on `meta.slideHeight` when a non-16:9 deck
is imported — a 4:3 (10"×7.5") PPTX yields `round(1920 × cy/cx) = 1440`.
Read it everywhere via `deckSlideHeight(meta)` (absent ⇒ 1080); the
constant `SLIDE_HEIGHT` is only the default. All editing, presentation,
and PDF/PPTX export operate in this space; the editor only differs by
zoom factor. This keeps DPR, zoom, and export rendering consistent.

The PPTX importer scales geometry **isotropically** (`emuScale` →
`sy = sx = 1920/cx`) so an imported deck keeps its true aspect ratio
rather than being stretched into a 16:9 box. Built-in layout placeholders
(authored against 1080) are rescaled to the deck height at the import
merge via `scaleLayoutsToHeight`. PPTX export inverts this: the logical
space maps isotropically to EMU (6350 EMU/px on both axes) and
`<p:sldSz cy>` is derived from `deckSlideHeight`.

#### Store interface

```ts
interface SlidesStore {
  read(): SlidesDocument;

  // slide-level
  addSlide(layoutId: string, atIndex?: number): string;
  duplicateSlide(slideId: string): string;        // deep-copy + insert after
  removeSlide(slideId: string): void;
  removeSlides(slideIds: string[]): void;          // multi-select delete
  moveSlide(slideId: string, toIndex: number): void;
  moveSlides(slideIds: string[], toIndex: number): void;
  updateSlideBackground(slideId: string, bg: Slide['background']): void;
  applyLayout(slideId: string, layoutId: string): void;

  // element-level
  addElement(slideId: string, element: Omit<Element, 'id'>): string;
  removeElement(slideId: string, elementId: string): void;
  removeElements(slideId: string, elementIds: string[]): void;
  updateElementFrame(
    slideId: string,
    elementId: string,
    frame: Partial<Frame>,
  ): void;
  updateElementData(slideId: string, elementId: string, patch: object): void;
  // toIndex is the position in the elements array; 0 = back, length-1 = front
  reorderElement(slideId: string, elementId: string, toIndex: number): void;

  // text inside a text box (delegates to docs Tree)
  withTextElement(
    slideId: string,
    elementId: string,
    fn: (tree: docs.Tree) => void,
  ): void;
  // speaker notes (also a docs Tree)
  withNotes(slideId: string, fn: (tree: docs.Tree) => void): void;

  // groups undo/redo, mirrors sheets/batch-transactions
  batch(fn: () => void): void;
}
```

`MemSlidesStore` (in `packages/slides/src/store/memory.ts`) is the
reference implementation used by tests, the CLI, and any non-collab
context.

### Yorkie schema

`YorkieSlidesStore` in
`packages/frontend/src/app/slides/yorkie-slides-store.ts` adapts the
Yorkie root to the `SlidesStore` interface.

```
root (Yorkie Object)
├── meta: { title }                                   # LWW
├── slides: Yorkie.Array<Slide>                       # order = presentation order
│   ├── id: string
│   ├── layoutId: string
│   ├── background: { fill, image? }
│   ├── elements: Yorkie.Array<Element>               # order = z-order
│   │   ├── id: string
│   │   ├── type: 'text' | 'image' | 'shape'
│   │   ├── frame: { x, y, w, h, rotation }
│   │   └── data:
│   │        - text  → Yorkie.Tree                    # docs Tree shape
│   │        - image → Yorkie.Object
│   │        - shape → Yorkie.Object
│   └── notes: Yorkie.Tree                            # speaker notes
└── layouts: Yorkie.Array<Layout>                     # mirror of static set
```

Key semantics:

- One Yorkie document per presentation. Matches sheets/docs precedent.
- Slide reordering uses `Yorkie.Array.move` so that concurrent
  reorder operations converge to a deterministic order without
  index-collision conflicts.
- z-order is array order. There is no separate `zIndex` field, so two
  users adding elements concurrently get a deterministic resolved
  order rather than an LWW tie on a number.
- Drag/resize/rotate broadcast intermediate frames via presence only;
  `updateElementFrame` is committed once on mouseup. This avoids
  flooding CRDT operations during a drag (same pattern that sheets
  selection uses).
- Text-element bodies and `Slide.notes` are full Yorkie trees,
  identical in shape to the docs Tree, so the docs editor bridge can
  attach unchanged. The domain-level `TextElement.data.blocks` is the
  read view derived from this Tree; mutations always go through
  `withTextElement` / `withNotes`, which hand the live `Yorkie.Tree`
  to the caller. `MemSlidesStore` stores blocks directly without a
  Tree, mirroring how docs' in-memory store works.

  > **Implementation status (diverges from the above).** As shipped,
  > text/shape/table-cell bodies and `Slide.notes` are stored as plain
  > `Block[]` and written last-write-wins on commit (blur), **not** as
  > Yorkie Trees — so concurrent edits to the same text body clobber
  > rather than merge. See
  > [slides-collaboration.md](slides-collaboration.md) for the current
  > state and the remaining Tree-migration work.

#### Undo grouping (batch boundaries)

`store.batch(fn)` defines exactly one undo entry. The editor uses
these batch boundaries:

- One pointer interaction (drag, resize, rotate) = one batch, committed
  on `mouseup`. Intermediate frames travel only through presence and
  never produce CRDT operations.
- Toolbar / menu / shortcut actions (add slide, duplicate, delete,
  align, layout change, paste) = one batch each.
- Text editing inside a text box or notes follows the docs editor's
  IME-aware grouping (composition end + ~300 ms idle = one batch).
- Multi-step compound actions (e.g. paste-from-clipboard inserting N
  elements) wrap their inner mutations in a single `batch`.

### Presence

> **Implementation status.** The shape below is design intent; field
> names differ slightly from what shipped. As shipped, `SlidesPresence`
> broadcasts `activeSlideId`, `selectedElementIds`, `activeFrames`
> (live world-space drag/resize/rotate frames, cleared on mouseup),
> and `selectedTableCells`. Peer cursors and selection rings/labels
> **do** render — `computePeerOverlays` / `PeerRing` / `PeerLabel` in
> `packages/slides/src/view/editor/peers.ts`, driven by
> `editor.setPeers()`. Still not broadcast: text-edit carets (the
> `textCursor` field below, plus per-cell `textCursorCell`). See
> [slides-collaboration.md](slides-collaboration.md).

```ts
type SlidesPresence = {
  userId: string;
  name: string;
  color: string;
  selectedSlideId?: string;
  selectedElementIds: string[];
  textCursor?: { elementId: string; path: number[]; offset: number };
  draggingFrame?: {
    elementId: string;
    x: number; y: number; w: number; h: number; rotation: number;
  };
};
```

Stable `slideId` and `elementId` make selection survive remote
structural edits, reusing the design from
`sheets/axis-id-selection.md`. Peer cursor labels follow the
visual treatment in `docs/docs-presence.md` (and the Peer Cursor
Name Labels section of `sheets/axis-id-selection.md` for the
original Sheets design).

### Rendering pipeline

A slide is one `<canvas>` plus a DOM overlay:

```
slide container (position: relative)
├── <canvas>                                    background + elements
└── <div class="overlay" position: absolute>
    ├── selection box + 8 resize handles + rotate handle
    ├── snap guidelines while dragging
    ├── peer cursor and selection rings (presence)
    └── <TextEditor>  (only while editing text)
        — contenteditable surface bridged to the docs IME path
```

- **Dirty tracking.** Each slide tracks a dirty flag; only changed
  slides re-render. Thumbnail re-render shares the same pixel data
  through a smaller canvas, debounced ~200 ms.
- **Coordinate system.** Drawing uses logical slide coordinates with
  zoom and DPR applied at the canvas transform level. Hit-testing is
  done in model space, accounting for `frame.rotation`.
- **Text rendering.** `view/canvas/element-renderer.ts` calls into the
  docs layout engine with the text box's `frame.w` and renders the
  resulting layout to canvas. When the user enters text-edit mode on a
  text element, a contenteditable surface is mounted in the same
  position and the docs IME bridge takes over keystrokes
  (`packages/slides/src/view/editor/text-box-editor.ts`).
- **Text-box overflow.** Text-box `frame.h` auto-grows downward to fit
  the laid-out content; `frame.w` stays fixed (resize handles change
  width and trigger re-layout). The text box never clips. Pinning a
  fixed height is a v1.1 affordance (toggle in the contextual toolbar).
- **Korean / CJK font fallback.** Canvas rendering uses the same font
  stack docs configures for its layout engine, including Noto Sans KR
  as the default CJK fallback. Slides reuses docs' font registry and
  loader rather than maintaining its own — there is one source of
  truth across the two engines.

#### Pasteboard (off-slide area)

The empty area inside `scrollHost` around the slide rect is a
*pasteboard*: shapes dragged off the slide stay rendered, visible, and
pointer-reachable instead of being clipped to a slide-only canvas. It is
a **variable** pasteboard — the slide rect keeps its Fit-zoom size while
the canvas (and `canvasWrap`) grow to `max(slideHost, scrollHost)`, so
the surrounding empty space becomes the pasteboard and the slide never
visually shrinks. `scale = hostWidth / SLIDE_WIDTH` is unchanged;
`drawSlide` takes `slideOffsetLogicalX/Y` and paints the slide
background fill restricted to the slide rect.

Slide elevation (1px hairline + drop shadow) is a CSS `box-shadow` on a
transparent `slideElevation` div at the slide rect rather than a canvas
paint, so it shows in every paint mode, tracks `--foreground` in dark
mode, and keeps constant blur at any zoom. The overlay stays
slide-host-sized at the slide offset; off-slide handles overflow it and
stay interactive, and `clientToLogical` subtracts the offsets so
off-slide pointers yield correct negative / `>SLIDE_WIDTH` coordinates.
The pasteboard is asymmetric by design: an axis where the slide
overflows `scrollHost` gets no band on that axis, and above Fit zoom
there is no pasteboard at all (drop to Fit to recover it).

### Line spacing is a multiple of PowerPoint's single line

Google Slides and PowerPoint multiply a single line of **1.2 × font size,
whatever the font** (measured in Google Slides: Arial and Roboto, Single and
Double, both exactly 1.2).

- **Stored in em.** `BlockStyle.lineHeight` on a slide is a multiple of the font
  size, and the docs engine lays a line out as `lineHeight × fontSize`. The PPTX
  importer and exporter convert at the boundary (`PPTX_SINGLE_LINE_HEIGHT =
  1.2`): `spcPct 90%` is stored as 1.08 and written back as 90%. A line-spacing
  control for slides must convert the same way, so that its "1.0" stores 1.2;
  today the editor has none.
- **Lines shorter than the font.** Under 83% a line is less than 1 em tall and
  neighbours overlap, as in PowerPoint. `BlockStyle.tightLines` allows it. The
  importer sets it when the converted value is under 1, which is common: an
  Office theme's 90% body text that PowerPoint shrank to fit
  (`lnSpcReduction="20000"`) is 70%, or 0.84 em. Such a line is never under
  0.1 em (`MIN_TIGHT_LINE_HEIGHT`).
- **Unmarked values under 1 lay out as 1** (`laidOutLineHeight`). Imports before
  #1361 stored the percentage unconverted, so their 0.9 means 1.08 em; honouring
  it literally would move those decks further from PowerPoint. The exporter
  writes what is drawn.

**Where the text stands in the line** differs too. Our own text is centred in
it; imported bodies carry `TextBody.fontBaseline`, which `textLayoutOptions`
hands to docs as `LayoutOptions.fontBaseline` for the renderer, the in-place
editor, autofit, lint and the server preview alike. Measured against the PDFs
PowerPoint exported from 28 decks (`assignFontBaselines`):

- Up to 100% the font's share of descent in the 1.2 em line (Arial 0.23 em,
  Calibri 0.26) stays under the baseline, and a tighter line is cut only from
  above the text, the first line included. A 90% title sits 0.1 em higher than
  when centred.
- Gulim, Batang, Dotum, Gungsuh and HY견고딕, which PowerPoint has and we
  replace, keep their own descent of 0.17 em.
- Every baseline is 0.9 px lower than that, PowerPoint's own rounding.
- Over 100% the baseline is 3/4 of the way down the line, as with exact spacing.
- The spacing a wide last line has under its descent is not part of the text's
  height: a one-line `spAutoFit` box at 150% is 1.54 em tall, not 1.8.

Documents, boards, connector labels and decks made here do not set the field
and lay out as before; a deck imported before it existed does so once
re-imported. Glyphs standing upright in turned text stay centred: nothing was
measured for them.

A per-deck unit marker (`meta.lineSpacing`) with a conversion of every stored
deck was planned and dropped. Both units draw the same pixels, so it would have
bought nothing visible for a migration, a two-editor race and a unit that every
paste between decks has to convert.

### Text parity with PowerPoint

Measured against PowerPoint for the web's PDF export (13 decks, 174 slides).

- **Exact line spacing.** `<a:lnSpc><a:spcPts>` is `BlockStyle.lineHeightPt`,
  in points. Every line is that tall with its baseline at 3/4 of it, whatever
  the font or size, so a pitch below the font size overlaps lines as it does in
  PowerPoint. The ratio is the median over the measured boxes; some fall at
  0.80 with no rule found in font, size or pitch. A font whose descent takes
  more than a quarter of its height sits higher, by that excess × 1.2 em
  (`TextMeasurer.descentShare`). Picking a line-spacing
  multiple writes `lineHeightPt: 0`, which every reader treats as absent.
- **Line breaks.** `SLIDES_LAYOUT_OPTIONS` (`breakCjkBySyllable`) breaks
  between CJK characters, Hangul syllables included, and lets an ASCII period
  start a line. Docs does not pass it. Every slides / board measurer and
  painter goes through `layoutSlideText` (`model/autofit.ts`), the in-place
  editor passes the same constant to docs' text-box editor, and the MCP preview
  passes it too; one that forgot would re-wrap text when editing starts.
  Imported text also breaks after a hyphen beside a digit.
- **Korean words and hanging marks.** `latinLnBrk="0"` (`BlockStyle.keepWords`)
  breaks Hangul at spaces only; `hangingPunct="1"` (`BlockStyle.hangPunct`) lets
  a line's last `)`, `.`, `,` or `;` stand past its end. PowerPoint heeds both
  only in text whose `lang` or `altLang` is Korean: Canva marks its Korean
  `en-US` and breaks inside words under the same `latinLnBrk="0"`. So the
  importer sets the fields for Korean text only, and the exporter writes
  `lang="ko-KR"` with them.
- **Kerning.** `@kern` is `InlineStyle.kerning`: pairs are kerned from that font
  size on, and not at all (`'none'`) where nothing sets it. Imported text has no
  ligatures and no kerning across spaces. Measurers and painters share
  `setKerning`. Text without the field, all of our own, keeps what the browser
  does.
- **Empty line after a last `<a:br>`.** It has the size of the paragraph mark
  (`endParaRPr`, own or inherited), not of the break: `BlockStyle.markFontSize`.
- **`spcPts val="0"`.** Lines all stand at one place, with the baseline at the
  top; it is kept as a pitch of 0.01 pt, as 0 means absent.
- **Bullets.** `BlockMarker.char` is `<a:buChar>`. `BlockMarker.marginLevel`
  says the block's own margins place the list (marker at `marL + indent`, text
  at `marL`) and which list level they were authored for, so a later indent
  still moves the item one step. Without it a list, such as one made in the
  app, has the built-in indent: 2.4 em a level, at least the 36 px of Docs, as a
  marker is as large as its text. `computeLayout` works it out after all scaling
  (`withListIndentSteps`, under `fitMarkers`), one step for each run of list
  items, so items of mixed sizes line up. It is never stored. The rule lives in docs' `model/list-geometry.ts`, shared by layout,
  painters, caret and exporters.
- **Bullet size and room.** An authored `●`, `○` or `■` its font lacks is taken
  from Arial or Roboto, 0.6 em wide, before the full-width Noto Sans KR
  (`view/list-marker.ts`); every Latin font that has them is that wide. Korean
  bullet fonts keep the chain they had. Bullets of Wingdings that a stand-in
  draws at another size are scaled to their own ink and take their own width
  (`STAND_INS`, measured on the font itself). A PowerPoint number is bold or
  italic when the first run of its text is; a bullet character never is. The marker
  of a link keeps the fill the text has below the link color. A marker wider than its authored indent
  pushes the text of the first line to its end (`LayoutOptions.fitMarkers`,
  `LayoutLine.markerShift`), so wrapping, caret and preview agree. Docs does
  neither, nor do lists made in the app.
- **Numbering.** `BlockMarker.numbering` is an `ST_TextAutonumberScheme` name
  (`model/list-numbering.ts`) and `startAt` its first number. Only items that
  carry a scheme count as PowerPoint does: deeper paragraphs do not restart a
  level, another scheme or start does, and so does a plain paragraph at the
  same level, which is why plain paragraphs keep their `listLevel`. Lists made
  in the app carry none and count as in Docs.
- **Picture bullets.** `BlockMarker.image` is drawn whole in a square of 0.7 em
  on the baseline, as PowerPoint does. `picturesOf` lists it, so it preloads and exports with the
  other pictures.
- **Tabs.** A paragraph with `tabStops` or `defaultTab` gives each tab a run of
  its own (`LayoutRun.tab`) as wide as its stop asks; the hanging indent is a
  stop too. Any other paragraph, so every Docs one, measures a tab as text.
  `scaleTabStops` scales them with the text.
- **Mixed directions.** `LayoutOptions.bidi` (slides and board only; Docs keeps
  every word after the one before it) and right-to-left paragraphs go through
  `view/bidi-line.ts`: the Unicode bidirectional algorithm without its explicit
  embeddings and isolates, which are treated as neutral. The line is laid out
  left to right, then its runs are cut where the direction changes and moved to
  where they are read; the canvas orders the letters of a run. Runs keep
  logical order while their `x` does not, and `LayoutLine.bidi` tells caret,
  clicks and selection. An offset at a change of direction has two places;
  `lineAffinity: 'forward'` picks the character after it. Arrow keys still move
  in logical order.
- **Columns.** `LayoutOptions.columns` lays text out at the column width, then
  `view/flow-lines.ts` moves lines to their column (`LayoutLine.x`, `column`).
  Every reader of a run's `x` adds the line's.
- **Vertical text.** `LayoutOptions.vertical` (from `TextBody.direction`)
  keeps the turned layout of `vert` and gives each upright glyph one em of the
  line; `fillSpacedText` turns it back about the centre of its cell. Which
  characters stand up is Unicode's `Vertical_Orientation`
  (`docs` `view/vertical-orientation.ts`). Canvas cannot ask a font for its
  vertical glyphs, so `、。` and small kana are moved to their vertical corner,
  and brackets and `ー` are the ordinary glyph turned. Clicks, caret and
  selection need nothing extra: they read the run's `charOffsets`.
- **Columns from the left.** `LayoutOptions.reverseLines` stacks a text box's
  lines bottom to top, which turned 90° is left to right. Blocks and lines keep
  reading order in the layout and only their `y` is mirrored
  (`DocumentLayout.reversed`), so ArrowDown still means the next line.

### Editor UI

Default layout is two panes (thumbnails left, canvas center) plus a
collapsible notes strip below the canvas. All property editing happens
in the top contextual toolbar, which changes based on selection —
matching how Google Slides actually behaves.

```
┌─ Menu bar (File / Edit / View / Insert / Slide / Format / Help) ──┐
├─ Top toolbar (contextual; Present button on the right) ───────────┤
├──────────┬────────────────────────────────────────────────────────┤
│          │                                                        │
│ Thumbs   │              Slide canvas (editing area)               │
│ [1] •    │                                                        │
│ [2]      │                                                        │
│ [3]      │                                                        │
│ [+]      │                                                        │
│          ├────────────────────────────────────────────────────────┤
│          │  Speaker notes (collapsible, View → Show notes) ▾      │
└──────────┴────────────────────────────────────────────────────────┘
```

v1 toolbar surfaces:

- Always: `+ Slide`, `Layout`, `▶ Present`.
- Text selected: font family, size, B / I / U, color, alignment.
- Shape selected: fill, stroke color, stroke width.
- Image selected: replace, crop, alt.
- Slide background (no element selected): fill, layout.
- Multi-selection: only the intersection of properties common to all
  selected element types (typical case: position, frame size, delete,
  align). Mixed-type formatting is intentionally limited in v1.

Items not in this list are out of v1.

#### Color picker (commit/record + recent colors)

Every slides color control — shape fill, text-box background,
stroke/border, table cell fill, and slide background — shares one
`ThemedColorPicker` with Theme / Standard / Custom sections. Its
`onChange` carries two independent flags so live editing does not close
the palette:

```ts
onChange(color: string, opts?: { commit?: boolean; record?: boolean }): void;
```

A swatch click is `commit + record` (apply, record recent, close); a
custom `<input type=color>` drag/type is neither (apply live, stay open
— this is what stops the palette closing on every native `onChange`);
and a custom blur after a real change is `record` only (stay open). A
`customDirty` ref gates the blur so a cancelled OS color dialog cannot
clobber a role fill with `#000000`.

Recent colors persist **per document** in the Yorkie root as
`Meta.recentColors?: string[]` (max 8, most-recent-first,
case-insensitive dedupe, sRGB only — role colors are theme-relative).
`pushRecentColor(hex)` mutates inside the color-apply batch so it is one
undo unit, and reads existing entries by index because a live CRDT array
proxy throws on `toJSON` inside an `update`; `migrateDocument` copies the
field through on every read.

The thumbnail panel is collapsible via the View menu and uses virtual
scrolling to stay responsive at the v1 ceiling (~100 slides).

**Filmstrip semantics.** The panel container is a `role="listbox"`
named "Slides" (`aria-multiselectable` in editors, where shift-click
builds a slide set; not in read-only mounts). Each thumbnail row is a
`role="option"` named "Slide n of N", plus ": <title>" when the slide's
first title placeholder has text. `aria-selected` covers the current
slide and the shift-click set — what a right-click acts on — and the
container keeps DOM focus with `aria-activedescendant` on the current
slide, so ArrowUp/Down are announced. A muted 12px slide number sits
in a 28px gutter left of each thumb (Google Slides parity; the current
slide's number takes the foreground color) and is `aria-hidden`, since
the name already carries it. Names and numbers are rebuilt on every
structural render (add / remove / reorder, local or remote) and
`refreshContent` renames an option when its title text changes. Because
`isEditableTarget` (`interactions/keyboard.ts`) skips listbox targets so
foreign widgets keep their keys, the filmstrip carries
`data-wfb-slides-filmstrip` and is exempt: focus parks on it after a
thumbnail click while the user works on the unfocusable canvas.

**Peer name tags.** The selection and cursor name tags in `overlay.ts`
take their text color from `readableTextColor(peerColor)`
(`@wafflebase/core/tokens`), which picks white or near-black `#1A1A1A`
by WCAG contrast. The peer palettes are mostly light pastels, where the
old fixed white measured as low as 1.4:1; every palette entry now
clears 4.5:1. Docs and Sheets peer labels use the same helper in place
of their own YIQ-threshold copies (which put white on `#FF6B6B`, 2.8:1).

#### Context menus

Right-click (and long-press on touch) opens a context menu built on
the project's shared menu primitive (`docs/design/context-menu.md`):

- On a slide thumbnail: Duplicate, Delete, Insert above/below, Move up
  / down, Apply layout ▸.
- On a single element: Copy, Cut, Paste, Duplicate, Delete, Bring
  forward / Send backward / Bring to front / Send to back.
- On multi-selected elements: the same minus type-specific entries.
- On empty canvas: Paste, Insert text / image / shape ▸,
  Slide background ▸.

### Interactions

| Action | Input | Behavior |
|---|---|---|
| Select | click | hit-test → `selection.set([id])` → DOM handles appear |
| Multi-select | shift-click | toggle, handles wrap combined bbox |
| Lasso select | mousedown on empty canvas + drag | rubber-band rectangle; on mouseup, select all elements whose bbox intersects |
| Drag move | mousedown on element body | broadcast frame via presence at ~60 fps; commit `updateElementFrame` once on mouseup |
| Nudge | Arrow / Shift+Arrow | move selection by 1 px / 10 px in logical space |
| Resize | mousedown on resize handle | 8-direction, shift = preserve aspect; presence + commit on mouseup |
| Rotate | mousedown on rotate handle | free rotate, shift = 15° snap |
| Enter text edit | dblclick on text element | mount contenteditable overlay, run `withTextElement`; exit on blur or Esc |
| Hover (idle) | pointer over unselected element | overlay paints `1px rgba(26,115,232,0.5)` outline; see [slides-hover-and-text-edit-entry.md](slides-hover-and-text-edit-entry.md) |
| Cursor over selected text region | pointer inside `getTextRegionRect(element)` | cursor `text`; outside region but inside bbox stays `move` |
| Click empty layout placeholder | first non-shift click on a `text` element with `placeholderRef` and empty body | selects AND `enterEditMode(...)`; see [slides-hover-and-text-edit-entry.md § P1.4](slides-hover-and-text-edit-entry.md) |
| Add shape/text/image | toolbar then click/drag canvas | create element, `addElement` |
| Add slide | "+" button or Enter on thumbnail | `addSlide(currentLayoutId, currentIndex + 1)` |
| Duplicate slide | Cmd/Ctrl+D | `duplicateSlide(currentSlideId)` |
| Multi-select slides | shift-click in thumbnail panel | bulk delete / move via `removeSlides` / `moveSlides` |
| Reorder slides | drag thumbnail (single or multi) | commit `moveSlide`/`moveSlides` on drop |
| Copy / Cut / Paste elements | Cmd/Ctrl+C / X / V | clipboard format `application/x-wafflebase-slides+json` carrying `Element[]`; paste offsets by +10/+10 px and re-id; works across slides and presentations |
| z-order shortcuts | Cmd+↑ / Cmd+↓ / Cmd+Shift+↑ / Cmd+Shift+↓ | bring forward / send backward / to front / to back |
| Context menu | right-click / long-press | see "Context menus" above |
| Undo / Redo | Cmd/Ctrl+Z, shift+Z | restore the most recent `store.batch` group |

### Snap guides + align / distribute

Shipped together because they share the snap-engine + frame-math
substrate (`packages/slides/src/view/editor/snap.ts`,
`packages/slides/src/model/frame.ts`).

**Snap guides during drag.** `snapDelta` returns a `SnapGuide[]`
alongside the snapped delta; each guide has a `kind`
(`'slide-center'` | `'edge'`), an `axis` (`'x'` | `'y'`), and a
logical `position`. The drag
interaction stashes the guides on the editor and the overlay paints
them as 1-px magenta lines spanning the slide canvas. Guides clear
on `mouseup` via an explicit `repaintOverlay()` call after the
final frame commit — `render()` only repaints the canvas layer, so
the overlay needs its own kick. Candidates are tagged with `kind`
at construction time (the older "first candidate is slide-center"
index invariant was retired during code review).

**Align.** `SlidesEditor.align(direction)` accepts
`'left' | 'center-h' | 'right' | 'top' | 'center-v' | 'bottom'`. The reference rect depends on selection size:
multi-select uses `combinedBoundingBox` (a rotation-aware AABB over
the selected frames); single-select uses the slide canvas
(1920×1080). `alignFrames` writes new `frame.x` / `frame.y` values
and skips frames that already match the target — the result Map
contains only frames that actually moved.

**Distribute.** `SlidesEditor.distribute(axis)` (`'horizontal'` |
`'vertical'`) requires ≥3 selected elements. Frames are sorted by
their leading edge on the chosen axis; the two endpoints are
pinned, and gaps between consecutive frames are equalized.
Idempotent in the no-op sense (already-distributed frames are
skipped) but float-precision drift may produce sub-pixel moves on
repeated calls — see "Known limitations".

**Atomicity.** Each `align()` / `distribute()` call wraps its
frame writes in one `store.batch`, so undo/redo restores the whole
operation as a single step. `applyFrameUpdates` early-returns on
empty Maps so an align on already-aligned selection produces no
undo entry at all.

**Toolbar.** The contextual toolbar exposes 6 align buttons (left /
center / right / top / middle / bottom) plus 2 distribute buttons
(horizontal / vertical). Align buttons are
disabled when nothing is selected; distribute buttons are disabled
when fewer than 3 elements are selected.

#### Known limitations

- **Rotated multi-select align.** `combinedBoundingBox` is
  rotation-aware (AABB over rotated corners), but the values it
  produces are written directly to `frame.x` / `frame.y`, which is
  the *unrotated* element origin. As a result, the visible left /
  top edges of rotated elements may not coincide after the op —
  Google Slides aligns the rotated AABBs themselves. Planned for a
  follow-up.
- **Distribute float drift.** `distributeFrames` uses exact
  equality (`!==`) when filtering no-op frames. Repeated distribute
  calls on already-distributed selections may drift by ≪1 px and
  emit phantom undo entries. Tolerable while slide coords are
  integer-typed in the toolbar; revisit with an epsilon if undo-stack
  bloat is reported.

### Read-only mounts

Viewer-role share links mount the same editor scaffolding as the owner
route but with every mutating interaction suppressed. Each public
entry point opts in via an option flag:

- `initializeEditor({ ..., readOnly: true })` — the constructor skips
  `attachInteractions()`, so the canvas + overlay + document-level
  pointer and keyboard listeners are never bound. The programmatic
  surface (`setCurrentSlide`, `markDirty`, `render`, …) stays live so
  the host shell can still drive navigation; remote peer edits flow
  through `markDirty()` + `render()` exactly as in the editable case.
- `mountThumbnailPanel(panel, store, editor, { readOnly: true })` —
  click-to-navigate stays wired, but each item's `draggable` flag is
  cleared and the `dragstart` / `dragover` / `drop` / `contextmenu`
  bindings are skipped, so drag-reorder and the bulk-delete context
  menu are inert.
- `mountNotesPanel(notes, store, editor, { readOnly: true })` — the
  textarea is rendered with the native `readOnly` attribute set and
  the `input` listener (which calls `store.withNotes`) is skipped, so
  visitors can read speaker notes but never overwrite them.

`SlidesView` (frontend) passes its `readOnly` prop through to all
three. `SharedSlidesLayout` wires the share-link viewer role to it
(`shared-document.tsx`) and additionally suppresses the empty-deck
seed so a viewer arriving before the owner has saved the first slide
never mutates the doc on their behalf.

### Presentation mode

See [slides-presentation-mode.md](./slides-presentation-mode.md) for
the v1 design.

Shape at a glance:

- `view/present/presenter.ts` (slides package, framework-free) +
  `slides-presentation-mode.tsx` (frontend React shell).
- `requestFullscreen` on a host element, single canvas re-using
  `SlideRenderer` with fit-to-screen sizing; overlay fallback when
  fullscreen is denied.
- Keyboard navigation: ←/→, Space, PgUp/PgDn, Home/End, Esc. All
  other keys are swallowed so editor shortcuts cannot fire.
- Click-to-advance, cursor auto-hide after 3 s, end-of-slideshow
  black screen.
- Entry: a "Present" split-button in the slides header plus the
  existing `Cmd/Ctrl+Enter` shortcuts.
- **Local-only in v1**: no presence broadcast, no follow-along.
  Speaker notes display and the dual-screen presenter view stay in
  v2 (see Non-Goals).

### Error handling

- **Image load failure** — render a placeholder box with the alt text
  and a retry affordance.
- **Element deleted by collaborator while editing text** — close the
  contenteditable overlay and surface a non-blocking toast.
- **Resize on a rotated element** — covered by exhaustive unit tests
  on the rotation/resize matrix in `frame.ts`.
- **Layout removed by collaborator** — fall back to the system default
  layout for the affected slide.
- **Empty presentation** — render an empty-state placeholder and an
  explicit "Add slide" call to action.

### Integration points

Naming uses `'slides'` (plural) for the type identifier and the
package name. This trades a small inconsistency with the existing
singular `'sheet'` / `'doc'` for a name that matches the package and
reads naturally in English.

- **Prisma** — `Document.type` is already a free-form `String`; no
  schema change.
- **Backend Yorkie types** — add `SlidesDocument` to
  `packages/backend/src/yorkie/yorkie.types.ts`.
- **Frontend types** — extend `DocumentType` in
  `packages/frontend/src/types/documents.ts`:
  ```ts
  type DocumentType = 'sheet' | 'doc' | 'slides';
  ```
  and add a `type === 'slides'` branch in
  `packages/frontend/src/documents/document-detail.tsx` that lazy-loads
  `SlidesView`.
- **CLI** — new `packages/cli/src/commands/slides.ts` mirroring the
  docs CLI shape:
  - `slides list`
  - `slides create [--title ...]`
  - `slides delete <id>`
  - `slides content <id>` — print a JSON dump of the presentation for
    debugging / inspection (matches `docs content`).
  - `slides export <id> --format pdf`
  - `slides import <file>` — imports a `.pptx` deck as a new or
    replacement presentation (shipped after v1, once PPTX import
    landed; see
    [slides-themes-layouts-import.md](slides-themes-layouts-import.md)).
- **REST API** — no slide- or element-level endpoints in v1. Existing
  `/api/v1/workspaces/:wid/documents` endpoints accept the new type
  unchanged.
- **Design docs** — this directory (`docs/design/slides/`) plus a new
  Slides section in `docs/design/README.md`.

### Phasing (historical — P1–P5 all shipped)

The v1 rollout was delivered in five phases. All five have landed; the
table is retained for historical context only. Subsequent feature work
(themes, layouts, PPTX import, presentation mode, mobile, group, etc.)
lives in its own design docs under `docs/design/slides/`.

| Phase | Deliverable | Verification |
|---|---|---|
| P1. Foundation | Package scaffold, `model`, `MemSlidesStore`, unit tests | `pnpm slides test` |
| P2. Static rendering | Canvas slide-renderer + element-renderer, sample fixtures | Standalone HTML harness |
| P3. Editor (single user) | 2-pane shell, contextual toolbar, select/drag/resize/rotate, undo/redo | Vitest interaction tests + manual |
| P4. Yorkie + multi-user | `YorkieSlidesStore`, presence, peer cursors, backend type registration, frontend routing | `two-user-slides-yorkie.ts` integration tests |
| P5. Text + Present + Export | docs RichText bridge, presentation mode, PDF export, CLI | Integration tests + visual PDF check |

### Testing strategy

- **Unit (Vitest)** in `packages/slides/src/**/*.test.ts`.
  - `model/frame.ts` — coordinate math and rotation matrices, with
    fast-check property tests for round-trip invariants.
  - `model/element.ts` — element construction and validation.
  - `store/memory.ts` — every mutation, including `batch`.
  - `view/canvas/element-renderer.ts` — call sequences against a mock
    `CanvasRenderingContext2D`.
- **Integration** in `packages/frontend/tests/app/slides/`.
  - `yorkie-slides-store.test.ts` — `MemSlidesStore` and
    `YorkieSlidesStore` produce equivalent state for the same
    operation sequence.
  - `two-user-slides-yorkie.ts` helper — concurrent add / move / delete
    converge. Modeled on `two-user-yorkie.ts` and
    `two-user-docs-yorkie.ts`.
- **Visual / browser** (P5) — extend `verify:browser:docker` with at
  least one slides scenario covering thumbnails and presentation mode.
- **E2E (backend)** — `slides-cli-roundtrip.e2e-spec.ts` mirroring
  `docs-cli-roundtrip.e2e-spec.ts`.

Verification gates:

- End of each phase: `pnpm verify:fast`.
- End of P4: `pnpm verify:integration` (requires Postgres + Yorkie).
- End of P5: `pnpm verify:browser:docker`.

### Risks and Mitigation

| Risk | Impact | Mitigation |
|---|---|---|
| The docs rich-text bridge is harder than expected — docs assumes a paginated flow, and isolating a single text-box layout call may require non-trivial refactoring inside docs. | P5 slips. | Run a one-day spike inside docs at the end of P3 to identify where page assumptions live. If the surface is large, expose a dedicated text-box layout function from docs rather than reusing the page path. |
| Resize on rotated elements is a common bug surface. | UX regressions, hard-to-reproduce reports. | Exhaustive unit-test matrix in `frame.ts` covering 8 handles × representative rotation angles, plus property tests for round-trip invariants. |
| Concurrent element insertion produces an unintuitive z-order. | Collaborator confusion. | Document the rule ("array order is z-order; concurrent inserts append in deterministic Yorkie order"). Revisit explicit z-order in v2 if real users complain. |
| PDF export must handle Korean fonts (Noto KR) consistently with docs. | Garbled output. | Reuse `packages/docs/src/export/pdf-fonts.ts` for font loading and embedding rather than reimplementing. |
| The single-Yorkie-document assumption breaks at very large decks. | v2 carries unscoped work. | Document the v1 ceiling (~100 slides). The migration path to per-slide documents is a stepwise change similar to `docs-intent-preserving-edits`. |
| Depending on `@wafflebase/docs` couples slides to docs evolution. | PRs block each other. | Pin the surface slides uses to explicit exports from `packages/docs/src/index.ts`. Internal docs changes are free; surface changes require coordinated PRs. |

### Future parity with Google Slides

Slides v1 is intentionally a slice of Google Slides, not a clone.
A gap with Google Slides is expected at launch and the explicit goal
across subsequent releases is to **close that gap over time**.
The list below is the working backlog — not promises, but the items
that should be evaluated first when planning future versions.

**Tracked for v1.1** (in scope, deferred only because they are not
required for the first useful release):

- Hyperlinks on shapes and images (text hyperlinks come for free with
  the docs engine).
- External-URL image embed (in addition to the v1 upload / drag-drop /
  paste paths).
- Pinning a fixed text-box height (toggle in the contextual toolbar).

**Shipped (post-v1):**

- Group / ungroup elements (Cmd+⌥+G) — shipped. See
  [slides-group.md](./slides-group.md).

**Shipped since v1** (were tracked here, now done — see each doc):
Animations & transitions, the 4-tier theme/master/user-editable-layout
system, PPTX import **and** export, embedded charts, the right-side
Format options panel (+ effects), and mobile view/light-edit. Their
design docs are indexed under **Slides** in
[docs/design/README.md](../README.md).

**Still tracked:**

- Speaker-notes presenter view (notes on a second screen during
  presentation; data model and per-slide notes panel are already in
  v1).
- Suggestions.
- Per-slide Yorkie documents with lazy loading (when presentations
  routinely exceed ~100 slides).
- Slide- / element-level REST API endpoints.

**Not currently planned but worth revisiting if asked for:**

- Embedded sheets and ranges inside a slide.
- Audience tools (Q&A, live captions, polls).

When closing items off this list, update both this section and the
matching Non-Goals entry above so the spec stays honest about where
the product is relative to its reference.
