---
title: slides-shapes
target-version: 0.4.1
---

# Slides Shape Library

## Summary

The `@wafflebase/slides` package draws every OOXML preset shape
(`ST_ShapeType`, 187 names) from its ECMA-376 definition, plus the
data-driven `freeform` (`<a:custGeom>` / scribble) kind.
Lines and arrows are no longer `ShapeKind` values — they were extracted
into a first-class `ConnectorElement` (see the `Connectors` note below and
`slides-connectors.md`). Per-shape
adjustments are stored as `data.adjustments?: number[]` and edited via
yellow-diamond drag handles on the canvas. The catalog now exceeds the
Google Slides shape menu (full PowerPoint Stars & Banners, the complete
flowchart set, double brackets) and a freehand scribble tool, with
naming chosen to map 1:1 onto OOXML `prstGeom` presets for
forward-compatible PPTX import.

This document covers the architectural contract — data model,
renderer dispatch, adjustments abstraction, picker UX, OOXML alignment
— and references a brief phase roadmap. Per-phase implementation
plans (catalogs, test strategy, file layouts, baselines) live as
task docs under `docs/tasks/`.

## Goals

- One source for a preset: outline, faces, text box, connection sites,
  adjustment handles, icon, hit test and picture clip all come from its
  definition at the shape's real size and adjustments. Only `freeform`
  (data-driven `<a:custGeom>` path) is special-cased.
- One storage contract for parametric shapes: `data.adjustments`
  mirrors OOXML `<a:avLst><a:gd>` so per-shape parameters round-trip
  to PPTX without an extra encoding layer.
- One editing contract for adjustments: a single `AdjustmentHandle`
  abstraction backs the yellow-diamond drag handles.
- Naming aligned to OOXML preset names (`roundRect`, `chevron`,
  `flowChartDocument`, `wedgeRectCallout`, …) so the future PPTX
  importer is a `prst → ShapeKind` table lookup, not a per-shape
  translation layer.
- No geometry written by hand, so there is nothing to disagree with
  PowerPoint about.

## Non-Goals

- **Connector behaviour** *(now shipped as a separate workstream).*
  Lines, arrows, and elbow / curved connectors that snap between two
  source elements are handled by the first-class `ConnectorElement`
  type (`model/connector.ts`, `model/connection-site.ts`,
  `view/canvas/connector-renderer.ts`), not the shape library — see
  `slides-connectors.md`.
- **Path-precise hit-testing.** Selection still uses the rotated
  frame AABB. Click-through-the-hole-of-donut behaviour using
  `ctx.isPointInPath(path, x, y)` is a follow-up.
- **Number-input UI for adjustments.** Drag handles are the
  canonical UX (matches Google Slides). A typed-value popover is
  recorded as a possible follow-up but is not required.
- **Multi-selection adjustment.** Drag handles only show on
  single-selection — there is no defined "what does dragging mean
  across heterogeneous shapes" semantic in any reference product.

## Proposal Details

### Data model

`packages/slides/src/model/element.ts`:

```ts
export type ShapeKind =
  // (Lines / arrows are NOT ShapeKinds — see ConnectorElement.)
  // Basic shapes (P1: 15, P3-B: +29) — rect, …, snipRoundRect
  // Block arrows (P1: 8, P3-B: +13) — rightArrow, …, swooshArrow
  // Banners (P3-B: 5) — ribbon, …, leftRightRibbon
  // Callouts (P1: 4, P3-B: +3 line callouts, P3-C: +7 arrow callouts) — wedgeRectCallout, …, quadArrowCallout
  // Brackets/braces (P3-C: 4) — leftBracket, rightBracket, leftBrace, rightBrace
  // Equation (6) — mathPlus, …, mathNotEqual
  // Stars (6) — star4, …, star10
  // Flowchart (14) — flowChartTerminator, …, flowChartDisplay
  // Action buttons (P3-B: 12) — special-cased renderer (body + glyph)
  | …;

export type ShapeElement = ElementBase & {
  type: 'shape';
  data: {
    kind: ShapeKind;
    /**
     * OOXML-aligned per-shape adjustments (mirrors <a:avLst><a:gd>).
     * Path builders read this with sensible defaults when missing.
     * Units are per-shape — typically OOXML "thousandths" (25000 =
     * 25% of the relevant dimension); see each builder's
     * `*_ADJUSTMENTS` constant for the exact interpretation.
     */
    adjustments?: number[];
    fill?: ThemeColor;
    stroke?: ShapeStroke;
    /**
     * Optional inline text body painted on top of the fill/stroke.
     * Absent on freshly-inserted shapes. See `Shape text body` below.
     */
    text?: TextBody;
  };
};
```

`adjustments` is optional from day one. When absent or shorter than a
builder expects, each builder falls through to its declared
`AdjustmentSpec.defaultValue`. This means newly-added shapes never
require a Yorkie schema migration — existing documents keep
rendering with defaults, and the first user-driven drag populates
the array.

#### `math*` vs `plus` disambiguation

OOXML has both `plus` (a thick `+` block) and `mathPlus` (a thin
arithmetic glyph). We ship both as separate kinds; the future
importer disambiguates by inspecting host context. Wafflebase-
authored decks always pick the unambiguous kind from the picker.

#### No `'preset'` escape hatch yet

The full OOXML catalog has ~187 `prstGeom` presets. The remaining
~130 are deferred behind a DrawingML formula evaluator (P4); when
it lands, `ShapeKind` will gain a `'preset'` variant with
`data.presetName: string`. We don't reserve the slot up front
because an unused field would expose noise in the live schema.

### Shape text body

Shapes can carry inline text directly via `data.text`, painted on
top of the fill/stroke. Matches PowerPoint and Google Slides where
every autoshape is a text container (double-click / Enter / type-
to-edit all enter text editing inside the shape).

```ts
// packages/slides/src/model/element.ts
export type TextBody = {
  blocks: Block[];
  autofit?: AutofitMode;
  verticalAnchor?: VerticalAnchorMode;
};
```

The same `TextBody` shape backs `TextElement.data` (via intersection
with `{ fill?, stroke? }`) so the docs text-box editor, the canvas
text renderer, and the autofit / vertical-anchor wiring all reuse
one structural type across both element kinds.

**Render order.** `shape-renderer.ts:drawShape` paints fill → stroke
→ `paintTextBody(ctx, size, data.text, theme, {padding, defaultVerticalAnchor})`
in that order, where `paintTextBody` is exported from
`text-renderer.ts` and shared with `drawText`. Shape callers pass
`SHAPE_TEXT_PADDING = { x: 14.4, y: 7.2 }` (PowerPoint's default
`<a:bodyPr lIns="91440" tIns="45720">` converted at the deck scale)
and `defaultVerticalAnchor: 'middle'`.

**Imported per-body insets.** When a PPTX `<a:bodyPr>` sets explicit
`lIns/tIns/rIns/bIns`, `import/pptx/text.ts:detectBodyInset` converts them
to deck px (per-axis `scale.sx/sy`, OOXML defaults filling absent sides)
and stores them on `TextBody.inset`. The renderer prefers this over its
default padding: shape callers thread it through `shapeTextInset(kind, w,
h, pad)` (composed with the preset text rect), and text-element callers
let `paintTextBody` fall back to `body.inset` (its native inset is
otherwise `0`). This is what keeps Google-Slides-style number-in-circle
labels — tiny `txBox="1"` boxes centered purely by large symmetric insets
— centered instead of pinned to the top-left corner. Absent ⇒ prior
per-kind default. The in-place editor stays consistent: `buildEditTarget`
threads the same inset into the edit frame (`shapeTextFrame(kind, frame,
inset)` for shapes, `insetFrame(frame, inset)` for text elements), so the
caret and glyphs land where the committed paint puts them.

**Editor entry.** Double-click and the type-to-edit / F2 / Enter
keyboard rules accept `el.type === 'shape'` in addition to
`'text'`. `enterEditMode` builds an `EditTarget` descriptor that
papers over the per-kind differences:

| | TextElement | ShapeElement |
| --- | --- | --- |
| blocks | `data.blocks` | `data.text?.blocks ?? [seed]` |
| edit frame | `element.frame` | element frame inset by `SHAPE_TEXT_PADDING` |
| autofit default | `'grow'` (frame tracks content) | `'none'` (frame is user-sized) |
| verticalAnchor default | `'top'` | `'middle'` |
| commit bridge | `store.withTextElement` | `store.withShapeText` |
| post-commit frame fit | yes (auto-grow) | no |

**Store API.** `SlidesStore.withShapeText(slideId, elementId, cb)`
mirrors `withTextElement` but reads/writes `data.text.blocks`. It
seeds an empty body on first entry and drops `data.text` again on
commit when the body ends up empty so freshly-inserted shapes never
accumulate empty `<p:txBody>` cruft on round-trips.

**PPTX mapping.** OOXML `<p:sp>` always pairs `<p:spPr>` (shape
props) with `<p:txBody>`; the importer folds `<p:txBody>` directly
into `ShapeElement.data.text`. Stand-alone text boxes (`txBox`
preset, no `prstGeom`) keep producing a `TextElement` — `txBox` is
OOXML's text-box-only preset and has no shape geometry. Pre-feature
imports of labelled shapes layered (`ShapeElement` + paired
`TextElement`); the new form is one element.

**v1 limitations.**
- *Two import formats coexist in Yorkie storage.* Pre-feature decks
  imported a labelled shape as two layered elements (`ShapeElement`
  with no text + paired `TextElement` overlay); those documents keep
  rendering in the layered form indefinitely (no migration). Decks
  imported after this feature use the folded form (one `ShapeElement`
  with `data.text`). Visually the two differ only in the default
  inset and anchor — the folded form picks up the PowerPoint default
  inset (`SHAPE_TEXT_PADDING`) and `'middle'` anchor; the layered form
  uses whatever the paired TextElement was positioned at. Both render
  fine; future contributors editing this branch should be aware that
  the `parseSp` prstGeom branch and the legacy reader paths can both
  appear in a single workspace.

### Renderer architecture

```
packages/slides/
├── scripts/
│   ├── presetShapeDefinitions.xml   # vendored, see PROVENANCE.md
│   └── gen-preset-shapes.mjs        # `pnpm slides gen:shapes`
└── src/view/canvas/
    ├── shape-renderer.ts            # drawShape, shape text
    ├── connection-sites/            # stored site indices → preset sites
    └── shapes/
        ├── preset-shapes.generated.ts  # every definition as one string
        ├── preset.ts                # parses and evaluates them
        ├── index.ts                 # PATH_BUILDERS, adjustmentSpecs(),
        │                            # adjustmentHandles()
        └── freeform.ts
```

The generator only shortens the XML: guides, paths, text rectangle, sites and
handles stay formulas. `preset.ts` parses a kind's string on first use and
evaluates it per call (about 5 µs), so nothing is cached per size. The table
is some 27 KB gzipped, less than the hand-written builders it replaced
(30 KB), which scaled adjustments by the width, laid text out on a unit
square and lacked 40 presets.

The vendored file has defects, which the generator repairs: `leftArrow`
misspells a guide, `upArrow` carries the guides of `upDownArrow`, and the
handles of `star24` / `star32` are limited by a length.

`drawShape` paints `presetLayers(kind, size, adjustments)`, one layer per
`<a:path>`, in order: fill, then stroke. A path may be lines only (a callout's
leader, a cube's edges), fill only, or a face lighter or darker than the
shape's fill. `shadeFill` (`model/paint.ts`) shades solids, gradients and
patterns; a picture gets white or black over it. ECMA-376 only names the four
tones: 20% (`lightenLess`, `darkenLess`) and 40% (`lighten`, `darken`) towards
white and black are our reading of how Office looks, not a published number.

Three rules matter in the evaluator:

- `<a:arcTo>` angles are those of the ray from the center, not the ellipse's
  parameter. `cloud` only closes and fills its box when read so.
- A path with its own `w` / `h` is stretched after its arcs are worked out.
- Size and adjustments are stored by peers: what cannot be computed is 0, only
  declared adjustments are read, and handle searches are bounded.

`PATH_BUILDERS` gives the silhouette (all filled paths) for hit tests, picture
clips, gradients that follow the outline, and validation of a stored `kind`.
Holes wind the other way, so the nonzero rule is right everywhere. The MCP
preview reads the same layers through a recording `Path2D`.

`presetTextInset` is where text goes: the definition's rectangle at the shape's
size and adjustments, mirrored with a flipped outline, plus the body's insets.
The canvas, the in-place editor, the lint and the preview share it.

An unknown kind (a newer client's) paints a placeholder rectangle.

`test/view/canvas/shapes/preset-definitions.test.ts` evaluates the XML on its
own, with a second parser and evaluator, and compares paths, text rectangles,
sites and handles of every preset at three sizes and three sets of
adjustments.

### Adjustments model

`data.adjustments[i]` is the i-th `<a:gd>` of the definition's `avLst`, in
OOXML units; missing or unusable entries take the default.
`adjustmentSpecs(kind)` lists names, defaults and which are angles. Import
matches the file's `<a:gd>` by name and export writes the names the preset
declares (`adj`, `adj1`, `hf`, …).

Two kinds stored theirs in another order before they were drawn from the
definitions: `upDownArrow` (head length, head width; now shaft width, head
length) and `mathDivide` (its dot and gap). Values dragged in an old deck
read swapped; imported ones, stored in file order, are now right.

`adjustmentHandles(kind)` are the definition's `<a:ahLst>`:

```ts
export type AdjustmentHandle = {
  controls: ReadonlyArray<{ index: number; axis: 'x' | 'y' | 'angle' | 'radius' }>;
  position: (frame: FrameSize, adjustments: number[]) => Point;
  apply: (frame: FrameSize, startAdjustments: number[], pointer: Point) => number[];
};
```

Both functions work in **element-local coords** (origin = frame
top-left, axes = pre-rotation). The editor applies the rotation
transform once at paint and inverse-rotates once at hit-test, so
shapes never have to know about rotation.

A definition says where a handle is for an adjustment, not the reverse. So
`apply` searches: for each adjustment the handle controls, a grid over its
range (which may depend on the size) and then a golden-section search for the
value that brings the handle nearest the pointer. It returns the full array.

#### Drag interaction

The editor's `startAdjustmentDrag` mirrors the existing
`startResize` path:

1. `pointerdown` on a yellow-diamond hits the handle (8px square
   hit area against an 8px visual diamond; adjustment handles are
   in the DOM overlay above resize handles).
2. `pointermove` invokes `handle.apply(frame, startAdjustments, localPointer)`,
   live-paints the new geometry, and updates a tooltip with what the handle
   controls (`"25.0%"`, `"x: 75.0% / y: 100.0%"`, `"angle: 90° / radius: 25.0%"`).
   Shift snaps to the defaults within 5% or 18 degrees.
3. `pointerup` commits a single `store.batch` that writes
   `data.adjustments = live`.
4. Pre-threshold drags (< 2px movement) commit nothing.

Concurrent edits are last-write-wins, same as `frame` resize and
`fill` changes — `adjustments` is a JSON array inside the element's
`data` object, not OT-aware. Per-index OT could be added later if
the use-case ever justifies it.

#### Handle / resize collision

A handle inside the frame is drawn at least 8px from its edges, clear of the
resize handles. The underlying data still reaches the boundary value.

### Picker UI

The frontend toolbar exposes one **Shape ▾** button
(`packages/frontend/src/app/slides/shape-picker.tsx`, with its catalog
in `shape-picker-helpers.ts`) that opens a Radix `Popover`:

- ~280 px wide, scrollable.
- Sections in fixed order (8 categories): **Shapes · Block Arrows ·
  Banners · Flowchart · Callouts · Equation · Stars · Action
  Buttons**. Mirrors Google Slides' picker order, with Banners next
  to Block Arrows (visual affinity) and Action Buttons at the end.
  Lines and arrows are no longer in this picker — they moved to a
  dedicated sibling **Line ▾** dropdown (`line-picker.tsx`) with an
  endpoint-anchored insertion UX (they are `ConnectorElement`s, not
  shapes). An invariant test asserts exactly these 8 categories with
  no `lines` entry.
- Each section is a 6-column grid of 32 × 32 px buttons with
  24 × 24 px previews.
- Previews render from the same definitions — a
  `renderShapeIcon(kind, ctx, size)` helper strokes the preset's lines at
  `2 × DPR` in `currentColor`; no SVG icon assets to maintain.
- Clicking calls `editor.setInsertMode(kind)`; the next pointer
  drag on the slide creates that shape (existing `dragAdd` flow
  in `insert.ts`).

`SHAPE_PICKER_CATEGORIES` (in `shape-picker-helpers.ts`) is the
source of truth for which kinds appear in which section with which
labels. An invariant test (`shape-picker.test.ts`) asserts every
category entry has a registered `PATH_BUILDERS` builder. Presets no
reference menu offers (the plain and accent line callouts, gears, tabs, chart
marks, lines as shapes) are drawn when imported but not listed.

`InsertKind` (in `editor.ts`) is
`ShapeKind | 'text' | ConnectorInsertKind` (connectors ride the same
insert-mode plumbing but build a `ConnectorElement`). The
`buildInsertElement` dispatcher in `insert.ts` looks up a per-kind
`STYLE_BY_KIND` style (`'filled' | 'outlined' | 'lineSpecial'`)
for the initial fill / stroke. Conventions across all families:

| Category | Default fill | Default stroke |
|---|---|---|
| Open-path shapes (`arc`, `bracketPair`) — `lineSpecial` | (none) | `role: 'text'`, width 2 |
| Basic / Block Arrows / Banners / Equation / Stars | `role: 'accent1'` | `role: 'text'`, width 1 |
| Callouts / Flowchart | `role: 'background'` | `role: 'text'`, width 2 |
| Action buttons | `role: 'background'` | `role: 'text'`, width 1 |

### Drag-move

Dragging a selected element repositions it via a ghost preview rather
than live-mutating the element under the cursor. Hovering a selected
element's bbox shows a `move` cursor (mouse pointers only). During the
drag the original shape and its selection handles stay anchored in
place; a semi-transparent ghost copy (`GHOST_ALPHA`, the same constant
the insert-mode hover preview uses) follows the cursor. Selection
handles anchor to the original bbox; smart-guide / snap overlays anchor
to the ghost bbox.

Rendering reuses the renderer's existing ghost path:
`drawSlide` / `forceRender` accept `ghosts?: ReadonlyArray<Element>`
(generalized from a single `ghost?`), and each ghost is painted through
the normal `drawElement` path inside a `GHOST_ALPHA` alpha band — no
extra canvas layer and no synthesized slide. Connectors are excluded
from the `ghosts` array on this path: they keep rendering against their
original endpoints during the drag.

The move commits only on `pointerup`, inside a single `store.batch`:

- Non-connector elements commit through `updateElementFrame`
  (world delta → scope-local).
- Connectors commit through `commitTranslate` (free endpoints move,
  attached endpoints stay put).
- A zero-delta gesture (a click without drag) opens no batch.

### OOXML alignment

Every `ShapeKind` name matches an OOXML `prstGeom` preset value,
**except** the equation prefix `math*` (disambiguating the basic
`plus` block from the equation `+` glyph — see Data model §`math*`).
One OOXML name maps onto a kind of ours, and back on export:

| OOXML preset | Maps to | Reason |
|---|---|---|
| `homePlate` | `pentagonArrow` | historical synonym — same baseball-home-plate pentagon |

`flowChartProcess`, `flowChartDecision` and `flowChartAlternateProcess` look
like `rect`, `diamond` and `roundRect`, but are kinds of their own so their
names survive an export. They arrive only by import; no picker lists them.

The importer (when shipped — tracked under
`slides-themes-layouts-import.md`) maps these aliases through its
`prst → ShapeKind` table. Adjustment-array indices and ranges
match OOXML units (typically thousandths) so
`<a:avLst><a:gd fmla="val 25000"/>` round-trips through
`data.adjustments[i] = 25000` without conversion.

### Phase roadmap

The library is delivered incrementally:

| Phase | Cumulative shapes | Adds | Adjustments UX | Status |
|---|---|---|---|---|
| P1 — Foundation | 35 | 2 lines + 15 basic + 8 block arrows + 4 callouts + 6 equation | defaults only | shipped |
| P2 — Practical | 55 | + 14 flowchart + 6 stars | defaults only | shipped |
| P3 — Handles + GS parity | 128 | + 22 basic + 7 snip/round rects + 13 block arrows + 5 banners + 3 line callouts + 12 action buttons + 7 arrow callouts + 4 brackets/braces; `homePlate` import alias | drag handles for all parametric shapes (4 axis types incl. `angular` for arc-based shapes) | shipped |
| P3.5 — PPT-parity catalog | 154 | + 2 explosions (`irregularSeal1/2`) + 2 waves (`wave`, `doubleWave`) + 2 curved ribbons (`ellipseRibbon/2`) + 4 high-point stars (`star12/16/24/32`) + 2 double brackets (`bracketPair`, `bracePair`) + 10 remaining flowchart shapes. Plain/accent line-callout variants deferred (duplicate geometry in the single-path model) | drag handles where parametric | shipped |
| P4 — OOXML full | 187 | every preset, old and new, drawn from its ECMA-376 definition | handles from the definitions | shipped |
| P5 — Freeform drawing | — | promote import-only `freeform` to a user-authored Scribble tool (toolbar toggle → `startScribbleInsert` pointer-capture → normalized `FreeformPath`). Later: midpoint-quadratic smoothing stored as `Q` commands, screen-px decimation + coalesced events + RDP on commit, Shift = straight 15° line, a live-ink layer instead of a per-move scene re-render (`interactions/ink-capture.ts`, `live-ink-layer.ts`), and path-accurate hit-testing (`freeform-hit.ts`, so a stroke no longer swallows clicks across its bbox). Click-vertex polyline deferred | new insert interaction | shipped (scribble) |

Gap analysis vs PowerPoint / Google Slides (which presets these phases
close) is tracked in
`docs/tasks/archive/2026/06/20260620-slides-shape-gaps-todo.md`. The catalog is at
**Google Slides parity** today; P3.5/P5 close the PowerPoint-side
extensions (explosions, waves, high-point stars, double brackets, full
flowchart set) and the user-drawable freeform tool — the one reference-product
shape capability `freeform` currently covers for *import only*.

Each phase is tracked as a task pair in `docs/tasks/` (search
`slides-shapes` in the archive index). Architectural decisions
locked at P1 — adjustment storage shape, picker model, OOXML-aligned
naming — propagate through every later phase without doc churn.

## Risks and Mitigation

### Picker icon legibility at 24 px

Densely-pointed shapes (`star10`) can compress visually into a
near-circle outline at picker size, defeating the icon's purpose.

**Mitigation**: render previews at `2 × DPR` with 1.5 px stroke;
contrast measured during baseline regen. If a particular kind
reads as ambiguous, the picker can override that kind's preview
stroke locally without touching the canvas-render path.

### Concurrent adjustment drags are last-write-wins

Two users dragging the same shape's `adjustments[0]` simultaneously
both see live local paint; on `pointerup`, the second commit
silently overwrites the first.

**Mitigation**: this matches the existing `frame` resize and
`fill` model. Per-index OT would be additive and is out of scope —
adjustments are infrequent edits with small blast radius.

### Handle / resize-handle collision

A parametric handle whose position lands on a resize handle
becomes unhittable.

**Mitigation**: a handle inside the frame is drawn at least 8 px from its
edges. Adjustment handles are appended **after** resize handles in the DOM
overlay so they win hit priority where they do overlap.

## Out-of-scope follow-ups

| Phase | Item |
|---|---|
| P3-A.3 | Optional: typed number-input popover fallback for users who prefer keyboard entry. Reads / writes the same `data.adjustments`. |
| P3-C | Action-button click handlers in presentation mode (`data.action: { type: 'slide' \| 'url' \| 'sound', target: string }`), separate Insert > Action button menu entry. |
| Theming | Beveled fill gradients on action buttons (and the `bevel` shape). Path data unchanged; renderer reads a per-shape style hint. |
| Importer | `prst → ShapeKind` mapping table for the PPTX importer (tracked under `slides-themes-layouts-import.md`). |
| Selection | Path-precise hit-testing via `ctx.isPointInPath`. Particularly relevant for stars (currently selects through the inner concave regions). |
| Connectors | *Shipped* as a separate workstream: elbow / curved connectors that snap to two source elements are the first-class `ConnectorElement` type (`model/connector.ts`, `view/canvas/connector-renderer.ts`), not part of the static shape library — see `slides-connectors.md`. |
