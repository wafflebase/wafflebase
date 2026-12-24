---
title: slides-gradient-fill
target-version: 0.5.0
---

# Slides gradient fill

## Summary

Shapes filled with a linear gradient in PPTX (`<a:gradFill>`) previously
imported with no fill and rendered invisible — `parseShapeFill` handled only
`<a:solidFill>`. This adds a first-class **linear gradient** fill for shapes,
threaded through the model, importer, canvas renderer, and PPTX export. PDF
export inherits it for free (it rasterizes `drawSlide()`).

## Goals / Non-Goals

**Goals**
- Model a linear gradient fill and preserve it on PPTX import → render →
  PPTX export round-trip.
- Keep every existing solid-fill path working unchanged.

**Non-Goals**
- A gradient *editing* UI. The color picker collapses a gradient to a
  representative solid; picking a color replaces the gradient.

## Proposal Details

### Model (`model/theme.ts`)

```ts
export type GradientStop = { pos: number; color: ThemeColor }; // pos 0..1
export type GradientFill = {
  kind: 'gradient';
  type: 'linear' | 'radial' | 'rect';
  angle: number;                       // linear only
  center?: { x: number; y: number };   // radial / rect: origin, 0..1 of the box
  size?: { w: number; h: number };     // radial / rect: what the first stop fills
  stops: GradientStop[];
};
export type Fill = ThemeColor | GradientFill;                  // discriminated on `kind`
export function representativeColor(fill: Fill): ThemeColor;    // gradient → first stop
```

`ShapeElement.data.fill` widens from `ThemeColor` to `Fill`. `angle` is in
radians (clockwise from the positive x-axis; `0` = left→right). The
`kind: 'gradient'` discriminator turns every `resolveColor(data.fill)` into a
compile error, so no consumer is silently missed. Freeform shapes share the
field and renderer, so they get gradients for free. Migration (`wrapColor`)
already passes a `kind`-tagged object through unchanged.

### Import (`import/pptx/shape.ts`)

`parseShapeFill` gains a `<a:gradFill>` branch (`parseGradientFill`): stops
from `<a:gsLst><a:gs pos>` (`pos` 1000ths-of-a-percent → `0..1`) via the
existing `parseColorFromContainer`, and `<a:lin ang>` (60000ths-of-a-degree →
radians). A missing `<a:lin>` (common in exported decks) defaults to
top→bottom (90°).

### Render (`view/canvas/`)

`resolveFillStyle(ctx, fill, theme, w, h)` in `render-context.ts` returns a
CSS string for a solid or a `CanvasGradient` for a gradient, laid out across
the element's local `w × h` box along `angle` (the box's corners project onto
`[start, end]`, matching CSS/PowerPoint extent). It replaces the fill-style
sites in `paintFillStroke`, `drawPlaceholderRect`, and the action-button
special renderer. 3D shaded faces (`paintFaces`) collapse a gradient to its
representative solid so per-face lightening/darkening still works.

### PPTX export (`export/pptx/`)

`color.ts` adds `gradFillXml(g)` (inverse of `parseGradientFill`) and
`fillXml(fill)` dispatching solid vs gradient; the shape writer uses
`fillXml`. Verified by the importer-fixture model-equivalence round-trip.

### Frontend

`readShapeFill` returns a representative solid for the `ThemeColor`-typed
picker; the write path is unchanged (setting a solid replaces the gradient).
`representativeColor` and the new types are exported from the package index.

## Paints on outlines, text boxes and table cells

Everything that stores one colour (`Stroke.color`, a text box or cell `fill`,
`CellBorder.color`) can carry a richer paint, as can a shape fill for patterns:

```ts
export type PatternFill = { kind: 'pattern'; preset: string; fg: ThemeColor; bg: ThemeColor };
export type Paint = GradientFill | PatternFill;
export type PaintedColor = ThemeColor & { paint?: Paint }; // the colour is the paint's average
```

- **Why not a new `kind`.** An older client resolves an unknown `kind` to
  `undefined`. Here it reads the average colour and ignores `paint`.
  Replacing the colour, in any client, replaces the paint with it. A shape's
  own gradient fill stays a plain `GradientFill`.
- **One validator.** `readPaint` (`model/paint.ts`) returns the paint only if
  its colours, stops and preset are well formed. Canvas, export, preview, lint
  and pickers all go through it, so a malformed peer value draws as the solid.
- **Patterns** are 8 × 8 bitmaps for the 54 OOXML presets, tiled at
  `PATTERN_PIXEL` (1.5) slide px per cell. The average uses the bitmap's
  coverage. The cell size is a chosen constant, not measured from PowerPoint.
- **Gradient box**: the frame for shapes, pictures and text boxes, the path's
  bounds for connectors, the cell or edge for tables. A connector bakes flips
  and rotation into its end points, so import turns the angle with them.
- **Pickers** show the average. Width and dash edits keep the paint, opacity
  fades the paint's own colours too, and picking a colour replaces it.

### Path gradients

`<a:path path="circle|rect">` with `<a:fillToRect>` becomes `radial` / `rect`.
They are always stored as `paint` on their average, shape fills and backgrounds
included, because a client that knows only `linear` would paint a plain
`GradientFill` sideways. The average weighs stops by the area of their ring.

- `gradientFocus` is the shared geometry. The first stop fills the circle
  inscribed in `fillToRect` ([MS-OI29500] 2.1.1296). The last one is reached at
  the box's farthest corner. That radius is our reading, not documented.
- Canvas has no rectangular gradient, so `rect` is a 256 px tile stretched over
  the box and cached; the SVG preview builds it from four linear ones.
- `path="shape"` is drawn as `rect`, and counted in `paintsApproximated` unless
  the shape is a rectangle.

### Patterns at small sizes

A pattern cell scales with the slide, so it shrinks in thumbnails. Below two
device px per cell the tile is first blended down to device size, because
sampling the full one shows a false, coarser pattern. Below half a px (the
slide strip) the average colour is painted.

Still approximated: an unknown pattern preset becomes one colour, counted in
`paintsApproximated`. Theme style-matrix gradients (`<a:fillRef>`,
`<p:bgRef>`) are still a solid.

## Risks and Mitigation

- **Type ripple.** Widening `data.fill` is surfaced by the compiler at every
  consumer; each was updated or coerced. The frontend `tsconfig.app.json` is
  not a CI gate (122 pre-existing errors); ESLint + tests are.
- **3D approximation.** Shaded faces fall back to a representative solid /
  linear approximation — colors are preserved, only fine geometry differs.
