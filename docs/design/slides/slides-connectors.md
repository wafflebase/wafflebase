---
title: slides-connectors
target-version: 0.4.1
---

# Slides Connectors — Endpoint-Driven Lines with Connection Points

## Summary

Replace the bbox-based `line` / `arrow` shape kinds with a new
`Connector` element type whose geometry is defined by two endpoints,
either free coordinates or attached to a specific connection site on
another element. Add a connection-sites registry so each shape kind
exposes the same per-shape anchor points Google Slides offers, plus
auto-routed elbow and curved variants with a single optional manual
bend. The result is parity with the four Google Slides connector tools
(Line, Arrow, Elbow connector, Curved connector) backed by a clean,
endpoint-first data model.

### Goals

- One new element `type: 'connector'` covering Line, Arrow, Elbow, and
  Curved variants with a single `routing` field plus per-endpoint
  arrowheads (instead of `kind: 'line'` / `'arrow'` shapes).
- Per-shape connection sites with sensible 4-direction defaults and a
  registry of per-`ShapeKind` overrides for the cases where N/E/S/W
  midpoints don't describe the natural anchor points (triangle,
  diamond, star, callouts, etc.).
- Attached endpoints follow source moves, resizes, and rotations
  without explicit cache, by re-deriving world coordinates from the
  shape + site index each frame.
- Auto-routed elbow / curved connectors driven purely by endpoint
  positions and exit directions; optional `elbowBend` field that only
  persists when the user manually drags the elbow handle.
- Insertion and endpoint-drag UX that mirrors Google Slides: hover a
  shape during draw → connection points appear → snap within 12px →
  release to attach (or release in empty space for a free endpoint).

### Non-Goals

- **Multi-point paths** — Curve, Polyline, Scribble are deferred to a
  follow-up design. Their data model is fundamentally different (path
  point list, no endpoint snap) and they don't share the routing
  pipeline.
- **Obstacle avoidance / smart suggest.** Connectors pass through other
  shapes; Google Slides does the same. No auto-pathfinding.
- **Multi-bend elbow editing.** Exactly one user-adjustable bend per
  elbow connector, matching Google Slides.
- **DOCX / PPTX import-export round-trip for connectors.** Tracked
  separately under `slides-themes-layouts-import` follow-ups.
- **Yorkie schema migration.** Yorkie-backed `YorkieSlidesStore` ships
  in this PR; the connector data path resolves through `read()` and the
  new connector-mutation methods (`updateConnectorEndpoint`,
  `updateConnectorArrowheads`), plus cascade sweep on element removal
  and dependent-frame recompute on source moves.
- **Backwards compatibility with the existing `kind: 'line'` /
  `'arrow'` shapes.** v0.1.0 alpha, no persisted user data to migrate
  — `ShapeKind` drops both values; any in-memory authored content is
  recreated.

## Proposal Details

### 1. Element Model

A new sibling of `ShapeElement`, `TextElement`, `ImageElement`,
`TableElement`, `ChartElement` in the slide element union:

```ts
// packages/slides/src/model/connector.ts

export type Endpoint =
  | { kind: 'free'; x: number; y: number }
  | { kind: 'attached'; elementId: string; siteIndex: number };

export type ConnectorRouting = 'straight' | 'elbow' | 'curved';

export type ArrowheadKind =
  | 'triangle' | 'triangle-open'
  | 'diamond'  | 'diamond-open'
  | 'circle'   | 'circle-open'
  | 'square'   | 'square-open';

export type ArrowheadStyle = {
  kind: ArrowheadKind;
  /** Notched back (`stealth`), on `kind: 'triangle'` only. */
  stealth?: boolean;
  size: 'sm' | 'md' | 'lg';
  // Imported heads only: breadth. Both are then multiples of the line width.
  width?: 'sm' | 'md' | 'lg';
};

export type ConnectorElement = ElementBase & {
  type: 'connector';
  routing: ConnectorRouting;
  start: Endpoint;
  end: Endpoint;
  arrowheads: { start?: ArrowheadStyle; end?: ArrowheadStyle };
  stroke?: ShapeStroke;
  effects?: Effects;   // imported; see slides-format-effects.md
  elbowBend?: number;  // [0, 1]; only present when user manually adjusted
  curveBend?: number;  // [0.1, 3]; only present when user manually adjusted
  preset?: ConnectorPreset;  // imported elbow / curve; see "Imported presets"
};
```

`ElementBase` (`id`, `frame`, …) is shared, so a connector carries a
`frame` — but it is a **derived cache**, never authored geometry. The
store recomputes it from the endpoints via `computeConnectorFrame`
(`packages/slides/src/view/canvas/connector-frame.ts`) inside
`addElement` and every connector mutation, storing the tight path bbox
(polyline or bezier extrema) expanded by the stroke half-width. It is
used only for selection hit-testing and `Cmd+A` selection, and is never
written directly — `updateElementFrame` rejects connectors so the cached
frame cannot drift out of sync with the endpoints.

`ShapeKind` drops `'line'` and `'arrow'`. The path-builder dispatcher's
special-cased `drawLine` / `drawArrow` branches are removed from
`shape-special.ts`.

The "Line" tool and "Arrow" tool produce the same `ConnectorElement`
shape — Arrow simply pre-fills `arrowheads.end = { kind: 'triangle',
size: 'md' }`. Format menu toggles arrowheads independently per
endpoint.

### 2. Connection Sites

```ts
// packages/slides/src/model/connection-site.ts
export type ConnectionSite = {
  x: number;     // [0, 1] in local bbox (pre-rotation)
  y: number;     // [0, 1] in local bbox (pre-rotation)
  angle: number; // radians; outward normal in local coords (pre-rotation)
};
```

`angle` follows the canvas convention: `0 = +x` (right), `π/2 = +y`
(down). Helper constants `DIR_N = -Math.PI / 2`, `DIR_E = 0`, `DIR_S =
Math.PI / 2`, `DIR_W = Math.PI`.

**Registry** (`view/canvas/connection-sites/`):

```text
index.ts       getConnectionSites(element), connectionSitesForKind(kind, size, adj),
               elementSiteIndex(element, idx), exportedSiteIndex(element, site)
defaults.ts    fourCardinal(): ConnectionSite[]  // N/E/S/W midpoints
```

`siteIndex` is stored, so what an index means is fixed:

1. Text, tables and charts have the four cardinals, N/E/S/W. So does a
   freeform, followed by its `path.sites`, and a picture, followed by the sites
   of the preset it is clipped to.
2. `ellipse` has its eight points, counterclockwise from the top.
3. Every other preset has the frame's cardinals at 0-3, as all kinds had at
   first, and then, if its definition has sites elsewhere, all of the
   definition's (`<a:cxnLst>`) from 4 on, at the shape's real size and
   adjustments. `parallelogram` has its 0 and 2 at the middles of its edges.

`elementSiteIndex` turns the `idx` of a file's `<a:stCxn>` / `<a:endCxn>` into
that index, and `exportedSiteIndex` turns it back. A file counts the
`<a:cxnLst>` of the preset's definition in order; a test compares both ways for
every preset. An imported freeform keeps only the sites a connector uses, and
is exported with a `<a:cxnLst>` of the four cardinals and those.

The importer (`connector-glue.ts`) reads both ends as free and attaches them
once the whole tree is built, so an end whose target is missing, or has no such
site, stays where the file draws it.

An older client does not know the sites from 4 on and attaches such an end to
N. The same goes the other way: a deck imported before kept some `idx` of 4 and
more unmapped, which drew at N and now reach a site.

**World coordinate transform** (pure function in
`connection-sites/index.ts`):

```ts
export function siteWorldPos(
  el: { frame: Frame },
  site: ConnectionSite,
): { x: number; y: number; angle: number } {
  const lx = site.x * el.frame.w;
  const ly = site.y * el.frame.h;
  const cx = el.frame.w / 2;
  const cy = el.frame.h / 2;
  const cos = Math.cos(el.frame.rotation);
  const sin = Math.sin(el.frame.rotation);
  const rx = cos * (lx - cx) - sin * (ly - cy) + cx;
  const ry = sin * (lx - cx) + cos * (ly - cy) + cy;
  return {
    x: el.frame.x + rx,
    y: el.frame.y + ry,
    angle: site.angle + el.frame.rotation,
  };
}
```

This is called every render frame for any attached endpoint. No cache,
no stale coordinates, no CRDT divergence risk. The cost is negligible
(few attached endpoints per slide).

`siteWorldPos` reads `el.frame.x/y/w/h/rotation` as **world** (slide-
logical) coordinates. Group children, however, store their frames in
group-local space (see `slides-group.md`) — so the lookup map handed
to `resolveEndpoint` must lift those local frames into world coords or
endpoints attached to grouped elements snap to the local offset
interpreted as world (typically near the slide origin).

For this, `buildElementWorldLookup(slide.elements)` in
`packages/slides/src/model/group.ts` walks the element tree DFS,
composes the chain of ancestor `groupToTransform`s via
`composeGroupMatrix`, and emits each leaf with its frame rewritten
through `applyGroupTransform`. Top-level elements pass through
unchanged. Free connector-endpoint coords on nested connectors are
lifted via `applyGroupTransformToPoint`. All callsites that build an
`id → Element` map for `resolveEndpoint` / `computeConnectorFrame`
use this helper:

| Callsite | Purpose |
| --- | --- |
| `slide-renderer.ts` (paint pass) | resolve attached endpoints while rendering |
| `editor.ts` (drag-move ghost) | snap ghost lines onto the dragging shape's site |
| `editor.ts` (endpoint-drag Shift constraint) | resolve the fixed-other-end pin |
| `overlay.ts` (selection handles) | place endpoint handles over the connector |
| `MemSlidesStore.elementsLookup` | shared between batched connector reflows and detach-on-delete |

`flattenElements` is kept for callers that only need tree iteration
(e.g. iterating connectors to find ones that depend on a moved
element); resolver paths must always go through
`buildElementWorldLookup`.

### 3. Routing

Three pure functions, no side effects, fully unit-testable:

```ts
// packages/slides/src/view/canvas/routing.ts
export type Point = { x: number; y: number };
export type SegmentPath = { points: Point[] };
export type BezierPath  = { p0: Point; c1: Point; c2: Point; p1: Point };

export function routeStraight(a: Point, b: Point): SegmentPath;

export function routeElbow(
  a: Point, aDir: number,
  b: Point, bDir: number,
  bend?: number,
): SegmentPath;

export function routeCurved(
  a: Point, aDir: number,
  b: Point, bDir: number,
): BezierPath;
```

**Straight**: trivial — `{ points: [a, b] }`.

**Elbow** (Manhattan routing):
1. Project unit vectors from `aDir` and `bDir` to nearest cardinal axis
   (so any free-endpoint angle resolves to N/E/S/W exit).
2. Classify the direction pair:
   - **Perpendicular** (e.g. East + South) → 1-bend L-shape. Corner at
     the intersection of the two exit rays.
   - **Parallel same** (e.g. East + East) → 2-bend Z-shape. Mid-bend
     position controlled by `bend` (default 0.5 of the axis component
     parallel to exit direction); the bend cuts perpendicular to the
     parallel exit axis.
   - **Parallel opposite** (e.g. East + West) → if there is overlap on
     the perpendicular axis, 2-bend Z. Otherwise 3-bend with mid
     segment running back the way it came.
3. `bend` (when set) overrides the default mid-segment ratio. Stored
   only when the user drags the elbow handle.

**Curved**: cubic bezier with auto control points.

```ts
const dist = euclideanDistance(a, b);
const k = dist / 3;
const c1 = { x: a.x + cos(aDir) * k, y: a.y + sin(aDir) * k };
const c2 = { x: b.x + cos(bDir) * k, y: b.y + sin(bDir) * k };
```

**Free endpoint exit direction**: when an endpoint is `kind: 'free'`,
its exit direction for routing is `atan2(other.y - self.y, other.x -
self.x)` — pointing at the opposite endpoint. A curve with **two** free
ends would then be the straight chord, so it leaves along the longer axis
instead and draws an S. That changes how existing free curves look (they were
straight lines); a curve with one attached end is untouched.

### 3b. Imported presets

PowerPoint draws the preset stored in the file, glued or not, until something
moves. Routing it again from the ends gives other shapes, so import keeps it:

```ts
preset?: {
  bends: 2 | 3 | 4 | 5;         // bentConnectorN / curvedConnectorN by `routing`
  adj?: number[];               // adj1.. as in the file, 100000 = the whole box
  angle?: number;               // the frame's turn, radians
  span: { x: number; y: number }; // end minus start when adj was written
};
```

`model/connector-preset.ts` lays the path of `presetShapeDefinitions.xml` out
between the two current ends. Mirroring needs no field: it is which corner each
end lies on. A curve is the same corners, one cubic each, joined mid-leg.

- **Ends that move.** An adjustment inside the box stays a share of it. One
  outside keeps its distance and side: a U-turn is stored as a box one point
  wide with an adjustment of 1800%, which must not grow with the box.
- **Routed again when it stops making sense.** If the ends moved more than 2 px
  against each other, and the line no longer leaves an attached end within 45°
  of its site's direction, `buildConnectorPath` auto-routes. This is decided on
  read, never stored: moving the shape back restores the preset, and concurrent
  moves cannot disagree. PowerPoint re-routes on every move; we keep the shape
  while it still works.
- **Handles.** One per adjustment (`bendHandles` / `dragBend`), committed with
  `updateConnectorPreset`. Dragging the auto-route's handle stores a bend and
  drops the preset, as does changing the routing. A bend beside a preset was
  written by an older client and wins.
- **Groups and rotation** map the angle and span with the ends
  (`mapConnectorPreset`).
- **Older clients** ignore the field and auto-route.
- **Untrusted.** `readConnectorPreset` drops malformed presets and defaults bad
  adjustments; a leg reaches at most 10000 px past the ends (our bound).

### 4. Rendering Pipeline

```text
view/canvas/
  connector-renderer.ts    Draws the resolved path (segments or bezier)
                           with the connector's stroke, then arrowheads.
  arrowhead-renderer.ts    Per-kind arrowhead path; positioned at endpoint,
                           rotated to align with the local path tangent.
```

Resolution sequence per frame (in `element-renderer.ts`):

```text
ConnectorElement
  → resolve start/end Endpoint → world Point + exit angle
     (free: use stored x/y; attached: siteWorldPos(targetElement, site))
  → routing function picks path
  → connector-renderer draws stroke
  → arrowhead-renderer draws start/end heads if defined
```

Selection bbox is computed from the path points (tight bbox of segments
or bezier sample), expanded by stroke width. Used for hit-testing and
selection rectangles.

### 5. Editor Interactions

```text
view/editor/
  interactions/
    insert-connector.ts            Connector-tool drag flow with snap.
    connector-endpoint-drag.ts     Selected-endpoint drag with snap +
                                   free/attached transitions.
    bend-drag.ts                   Elbow / curved yellow-diamond handle drag.
```

**Connection points overlay** is painted directly onto the canvas
(not a separate DOM layer) during insert / endpoint-drag modes; the
site-dot drawing and hover/snap logic live in `editor.ts`, `overlay.ts`,
and `insert-connector.ts`. Dot sizing is DPR-corrected so it stays
pixel-constant under zoom. It activates only when the user is inside
`insert-connector` or `connector-endpoint-drag` mode.

**Snap behavior** (pixel distances, screen-space, DPR-corrected):

| Distance | Behavior |
|---|---|
| pointer ↔ nearest shape ≤ 24px | Shape's connection points become visible |
| pointer ↔ nearest site ≤ 12px | Site visually emphasized (target preview) |
| Release inside 12px | Endpoint becomes `attached` to that site |
| Release over a shape's body | Shape is outlined; endpoint becomes `attached` to its nearest site |
| Release elsewhere | Endpoint stays `free` at pointer position |

Only the nearest shape's sites are displayed at a time (prevents
visual noise when shapes overlap).

**Body glue** (`interactions/connector-glue.ts`). PowerPoint, Google
Slides and FigJam all treat "released over the shape" as "connect to
it", so a pointer over a connectable shape's body glues to that
shape's nearest connection site even when no site is within 12px. The
precedence is: a site within the snap radius (any element), then the
topmost connectable shape whose frame contains the pointer, then
`free`. `findGlueTarget` in `insert-connector.ts` is the one function
both the commit (`snappedEndpoint`) and the overlay highlight call.

- **Nearest existing site, not a floating "auto" site.** The result is
  an ordinary `attached` endpoint: no model or CRDT change, a real
  `<a:stCxn idx>` on PPTX export, and it stays glued when the shape
  moves because attached endpoints resolve from the target's frame at
  paint time. The side is fixed at drop time; re-dragging the endpoint
  re-picks it.
- **Shapes only.** Text boxes, images, tables, charts and groups keep
  site-only snapping, because on slides they are routinely slide-sized
  (body placeholders, full-bleed photos) and would capture almost every
  endpoint drawn over them. `freeform` strokes and open-path kinds are
  excluded too: their frame is mostly empty space.
- **No self-loops by accident.** The body of the shape the other
  endpoint is attached to does not capture this one (`excludeBodyOf`),
  so a short drag inside one shape cannot glue both ends to it.
  Deliberate site snapping still reaches that shape.

**Endpoint handles (selected connector)**:

| Endpoint state | Handle visual |
|---|---|
| `free`     | white-filled circle, blue stroke |
| `attached` | blue-filled circle, white center dot |

Dragging an `attached` endpoint outside the source shape's 24px
hover-distance immediately converts it to `free` at the cursor
position; the converse re-attaches.

**Elbow handle**: single yellow-diamond handle at the midpoint of the
longest non-endpoint segment. Dragging updates `elbowBend` in [0, 1]
along the perpendicular-to-exit axis. The drag rounds to the nearest
0.01 to keep CRDT payload tidy.

**Curved handle**: single yellow-diamond handle at the bezier midpoint
(t=0.5). Dragging perpendicular to the chord updates `curveBend`, a
scalar multiplier on the auto control-point distance. Default 1,
stored only when the user has dragged the handle, clamped to [0.1, 3]
so an extreme value cannot blow the curve into a self-intersecting
loop. Routing change away from `'curved'` clears the field in both
`MemSlidesStore` and `YorkieSlidesStore`, matching the elbow cleanup.

**Insertion flow** (single tool, four variants from toolbar):

1. User clicks `Line` / `Arrow` / `Elbow connector` / `Curved
   connector` in the shape picker (extending the existing picker
   dropdown).
2. Cursor enters insert mode. `connection-points-overlay` activates.
3. `mousedown`: if pointer is within 12px of a site, or over a
   connectable shape's body (body glue, above) → start endpoint is
   `attached`. Otherwise → `free` at cursor.
4. While dragging: live preview line, snap behavior identical to step
   3 for the end endpoint.
5. `mouseup`: end endpoint resolves same way as start. Drag distance
   below 4px cancels insertion (prevents accidental clicks).
6. After insertion, tool auto-returns to selection mode (matching
   existing shape-insertion behavior).

**Right-click menu** (selected connector):

- Routing: `Straight` / `Elbow` / `Curved` radio.
- Arrowhead start / Arrowhead end: `none` + 8 kinds, current marked. (Not built
  yet. When it is, it must show and keep `stealth` on an imported head.)
- Stroke options (shared with existing shape menu).

**Keyboard**: `Delete` deletes; `Esc` clears selection. No special
shortcuts beyond the generic ones.

**Translating a selection** (body drag, arrow nudge, align,
distribute): routes through `commitTranslate` in
`interactions/drag.ts`, not `store.updateElementFrame`. For
connectors, free endpoints translate by `(dx, dy)` and attached
endpoints stay anchored — so a multi-select drag whose group includes
an attached connector and not its host produces a rubber-band: the
free side follows the cursor while the attached side stays pinned.
The store's `updateElementFrame` rejects connectors precisely to
prevent the derived cached frame from drifting out of sync with the
endpoints; `commitTranslate` is the only sanctioned write path for
"translate this element by `(dx, dy)`."

**Align and distribute skip connectors** (`arrangeableFrames` in
`view/editor/align.ts`). A connector's frame is derived from its
endpoints, so treating it as an object box made distribute translate it
(detaching a glued end) and count its bbox as a gap participant, which
left the real objects unevenly spaced. In a mixed selection only the
non-connector elements are arranged, and glued connectors re-route
because their shapes moved. The single-vs-multi reference is still
decided on the whole selection, so one shape plus a connector aligns
the shape to itself (a no-op), never to the slide. A selection of only
connectors keeps the old behaviour and arranges them by their frames.

**Labels** (`label?: TextBody` on `ConnectorElement`). An optional text
label, centred on the path midpoint by arc length (so an elbow's label
sits on the line, not in the empty corner) over a knockout filled with
the theme `background` role, as FigJam, Miro and Visio draw them.

- **Model.** The same `TextBody` a shape's text uses, so the in-place
  rich-text editor is reused unchanged; only `blocks` is read (the box
  is sized to its content, so autofit / anchor / inset do not apply).
  Additive and optional: a deck or board without labels reads as before.
- **Geometry.** `layoutConnectorLabel` (`view/canvas/connector-label.ts`)
  lays the text out at up to 320 px, then again at the widest line, and
  centres the padded box on the midpoint. The renderer, hit-testing
  (clicking the label selects the connector), the editor and the PPTX
  exporter all call it, so they agree on where the label is.
- **Editing.** Double-click a top-level connector, or F2 / Enter on a
  selected one, to edit its label in a box at the midpoint (an
  `EditTarget` of kind `connector-label`; the box gets the knockout
  colour and the canvas masks only the label, so the line stays). A new
  label starts as a centred 14 pt paragraph. Commit writes the whole
  body through `store.updateConnectorLabel`; clearing the text removes
  the field. Typing on a selected connector does not start a label.
- **Collaboration.** Both Yorkie stores keep `label` as a plain JSON
  field on the connector object (`app/slides/connector-label-yorkie.ts`),
  written whole: last writer wins, the same on-blur granularity shape
  text has. Paste / duplicate / group copy the element wholesale, so the
  label travels with it.
- **Export.** PDF rasterises through `drawSlide`, so labels appear. PPTX
  has no connector text (`<p:cxnSp>` has no `<p:txBody>`), so a labelled
  connector exports as the connector followed by a background-filled
  text box at the label's place (`export/pptx/connector-label.ts`, laid
  out with the Node-safe width estimate). PowerPoint shows the same
  picture, but the round trip is lossy: re-importing gives a separate
  text box that no longer follows the line. PPTX import never creates a
  label.

### 6. Store Layer

Connectors are inserted through the generic
`addElement(slideId, init)` path — `buildConnectorInit` in
`packages/slides/src/view/editor/interactions/insert-connector.ts`
pre-fills the `ConnectorElement` init, so there is no dedicated
`addConnector`. `SlidesStore` in
`packages/slides/src/store/store.ts` gains the connector-mutation
methods:

```ts
updateConnectorEndpoint(id: string, side: 'start' | 'end', endpoint: Endpoint): void;
updateConnectorRouting(id: string, routing: ConnectorRouting): void;
updateConnectorArrowheads(id: string, heads: { start?: ArrowheadStyle | null; end?: ArrowheadStyle | null }): void;
updateConnectorStroke(id: string, stroke: ShapeStroke): void;
updateConnectorElbowBend(id: string, bend: number | undefined): void;
updateConnectorCurveBend(id: string, bend: number | undefined): void;
```

Existing `removeElement(id)` gains a pre-removal sweep: iterate every
connector on the same slide; if any endpoint is `attached` to the
to-be-removed element, replace it with a `free` endpoint at the
endpoint's current world position (`siteWorldPos` snapshot). This
implements the Q4 c1 policy — attached endpoint survives source
deletion as a free endpoint at its last visible position.

`MemSlidesStore` (`store/memory.ts`) implements all of the above
synchronously. The future Yorkie-backed implementation follows the
same surface. Undo/redo wraps each call as a transaction.

### 7. File Organization

```text
packages/slides/src/
├── model/
│   ├── connector.ts                       NEW — Connector types
│   ├── connection-site.ts                 NEW — ConnectionSite type
│   └── element.ts                         MODIFY — drop line/arrow from ShapeKind
├── view/canvas/
│   ├── connector-renderer.ts              NEW
│   ├── arrowhead-renderer.ts              NEW
│   ├── routing.ts                         NEW
│   ├── connection-sites/
│   │   ├── index.ts                       NEW
│   │   └── defaults.ts                    NEW
│   ├── element-renderer.ts                MODIFY — dispatch connector
│   ├── shape-renderer.ts                  MODIFY — drop line/arrow branches
│   └── shape-special.ts                   MODIFY — drop drawLine/drawArrow
├── view/editor/
│   └── interactions/
│       ├── insert-connector.ts            NEW (incl. buildConnectorInit)
│       ├── connector-endpoint-drag.ts     NEW
│       ├── bend-drag.ts                   NEW — elbow / curved handle drag
│       └── insert.ts                      MODIFY — connector tool entries
└── store/
    ├── store.ts                           MODIFY — add connector methods
    └── memory.ts                          MODIFY — implement connector methods
                                                   + removeElement sweep
```

### 8. Testing Strategy

Unit tests are not colocated with source; they live in the mirror tree
under `packages/slides/test/` (e.g.
`packages/slides/test/view/canvas/routing.test.ts`,
`packages/slides/test/view/canvas/connection-sites/connection-sites.test.ts`,
`packages/slides/test/store/memory.test.ts`).

**Unit tests (Vitest, in `packages/slides`):**

- `routing.test.ts`: 8 direction combinations × {1-bend, 2-bend Z,
  3-bend} elbow cases; curved control-point math; free-free edge cases
  (zero-length, collinear).
- `connection-sites.test.ts`: `siteWorldPos` round-trip under 0/90/180
  rotation; default 4-cardinal correctness; override resolution.
- `memory.test.ts`: connector CRUD; `removeElement` sweep converts
  attached endpoints to free at correct world position; undo restores
  attachment.
- `arrowhead-renderer.test.ts`: each `ArrowheadKind` produces the
  expected path (snapshot or anchor-point assertion).

**Integration tests:**

- Insert flow happy path: pick tool → drag from shape A site to shape
  B site → verify resulting connector has two attached endpoints with
  expected `(elementId, siteIndex)` pairs.
- Move attached shape: connector endpoint world position updates
  automatically; no store mutations on the connector itself.
- Resize / rotate attached shape: same.
- Delete attached shape: connector remains, endpoint becomes free at
  last-rendered world position.

**Visual tests (browser, `pnpm verify:browser:docker`):**

- Endpoint visual states (free vs attached) at rest and during drag.
- Elbow bend handle drag updates path.
- Snap UX: hover shape during draw shows sites; hover near site
  emphasizes; release-far falls back to free.

### 9. Phased Rollout

Three PRs sized for independent review and verification:

**PR1 — Foundation + Straight/Arrow** (`feat/slides-connectors-base`)
- `ConnectorElement`, `Endpoint`, `ArrowheadStyle`, `ConnectionSite`
  types.
- Default 4-cardinal connection sites only (no per-kind overrides yet).
- `routing.ts` with `routeStraight` only.
- `connector-renderer.ts`, `arrowhead-renderer.ts`.
- Store methods (`updateConnectorEndpoint`,
  `updateConnectorArrowheads`, `removeElement` sweep); insertion reuses
  the generic `addElement` path via `buildConnectorInit`.
- `insert-connector.ts` and `connector-endpoint-drag.ts` for Line +
  Arrow tools.
- `connection-points-overlay.ts`.
- Drop `kind: 'line'` and `kind: 'arrow'` from `ShapeKind` and remove
  the corresponding paint paths.

**PR2 — Elbow + Curved Routing**
  (`feat/slides-connectors-elbow-curved`)
- `routeElbow` and `routeCurved` in `routing.ts`. ✅ Shipped.
- `updateConnectorElbowBend` store method + `bend` parameter in
  `routeElbow`. ✅ Shipped (yellow-diamond drag UI deferred).
- Elbow + Curved tools in toolbar. ✅ Shipped (`connector:elbow` /
  `connector:curved` insert kinds; LinePicker entries; canvas icons
  for L-shape + bezier preview).
- Right-click menu: routing change. ✅ Shipped (Straight / Elbow /
  Curved radio when selection is a single connector).
- Sites per `ShapeKind`. ✅ Shipped for every preset, from its definition
  (see Connection Sites).

> Status (2026-06-12): elbow yellow-diamond bend handle shipped for
> the Z (parallel-opposite-facing) topology. L / U / C topologies
> currently expose no routing parameter to drive — bend handle is
> suppressed there. Curved-routing bend handle shipped in parallel
> with a `curveBend` field on `ConnectorElement` that scales the
> control-point distance symmetrically (default 1, clamped [0.1, 3]).
> Tracking: `docs/tasks/archive/2026/06/20260612-slides-connector-bend-handles-todo.md`.

**PR3 — Polish + Coverage** (`feat/slides-connectors-polish`)
- Arrowhead kinds beyond `triangle`: open variants, diamond, circle,
  square, sm/md/lg sizes. Inspector panel section for arrowhead
  selection.
- A11y / keyboard polish (focus ring on endpoint handles, etc.).

## Risks and Mitigation

| Risk | Mitigation |
|---|---|
| Attached endpoint computation every frame becomes a hot path on busy slides. | The work is O(connectors), not O(elements). Slides with hundreds of connectors are unusual. If profiling shows a bottleneck, cache `siteWorldPos` results keyed on the source element's frame + rotation, invalidated when the source mutates. |
| Removing `kind: 'line'` / `'arrow'` from `ShapeKind` is a breaking change to public types. | v0.1.0 alpha; no published consumer of the type. Sweep usages in monorepo before PR1 lands. Document the rename in PR1 description. |
| Elbow routing algorithm produces awkward paths in edge cases (e.g. exit-direction angle ambiguity for free endpoints whose pair is at the same point). | Routing functions are pure and unit-tested; edge cases get explicit test coverage. Visual review during PR2 validates aesthetic correctness on real slides. |
| Connection-site override registry needs maintenance as more shapes adopt non-default anchors. | Default 4-cardinal works for ~70% of the catalog already; overrides are additive and can ship incrementally in PR3 and beyond without breaking existing slides. |
| Yorkie schema for the new element type needs to land for collaboration to work. | Yorkie-backed `YorkieSlidesStore` ships in this PR; the connector data path resolves through `read()` and the new connector-mutation methods, plus cascade sweep on element removal and dependent-frame recompute on source moves. |
| User rotates a source shape with an attached connector and the connector's path no longer makes sense (e.g. crosses through the shape). | Acceptable behavior — Google Slides behaves identically. Users reroute manually. |
