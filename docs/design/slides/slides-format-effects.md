---
title: slides-format-effects
target-version: 0.4.7
---

# Slides Format options — per-type editable properties

## Summary

The slides Format options panel (right side) currently exposes only
`Size & Position` for shapes, `Text fitting` for text, and
`Adjustments (transparency)` + `Alt text` for images. This design
brings it to **Google Slides parity**, routed by **element type**:
each type surfaces the effect sections GS shows for it.

Fill colour and Border stay in the contextual toolbar
(`shape-controls.tsx`) — Google Slides keeps them toolbar-only and so
do we. The panel grows the effect sections GS puts there: Drop shadow,
Reflection, Recolor, Adjustments (brightness/contrast), Alt text.

Effects round-trip through PPTX: the importer parses the OOXML effect
elements, and the exporter (`packages/slides/src/export/pptx/effects.ts`,
`effectsToXml`) serializes drop shadow / reflection back to
`<a:outerShdw>` / `<a:reflection>`.

## Per-type menu

| Element type | Sections (in order) |
|---|---|
| shape | Size & rotation · Position · Drop shadow · Reflection · Alt text |
| image | Size & rotation · Position · Recolor · Adjustments · Drop shadow · Reflection · Alt text |
| text | Size & rotation · Position · Text fitting · Drop shadow · Reflection · Alt text |
| connector | Size & rotation · Position |
| table | Size & rotation · Position · Alt text |
| group | Size & rotation · Position |
| mixed | Position |

Drop shadow / reflection are routed to single-silhouette leaves only
(shape / image / text). Tables and groups are multi-draw, so a per-cell
/ per-child `ctx.shadow*` would shadow every border / child; they are
excluded from those sections in v1.

## Data model

`packages/slides/src/model/element.ts`:

```ts
export type DropShadow = {
  color: ThemeColor | string;  // <a:outerShdw><a:srgbClr>
  opacity: number;             // 0..1  ↔ <a:alpha>
  angle: number;               // radians ↔ <a:outerShdw dir> (60000ths)
  distance: number;            // px ↔ dist (EMU)
  blur: number;                // px ↔ blurRad (EMU)
};

export type Reflection = {
  opacity: number;   // 0..1 start alpha ↔ <a:reflection stA>
  distance: number;  // px ↔ dist
  size: number;      // 0..1 fade length ↔ endPos
};

export type Effects = { shadow?: DropShadow; reflection?: Reflection };
```

`effects?: Effects` is added to `ShapeElement.data`, `ImageElement.data`,
`TextElement.data`, `TableElement.data`, `GroupElement.data`. `alt?: string`
is added to the `data` of shape / text / table (image already had
`data.alt`) so every object type the panel routes Alt text to carries it.

All fields optional ⇒ no migration; absent ⇒ no effect.

Image-only (shipped): `image.recolor?: 'none' | 'grayscale' | 'sepia' | Duotone`
(the presets via `ctx.filter`; a `Duotone` comes from PPTX import and has no
control, but picking a preset replaces it),
`image.brightness?: number` (-1..1), `image.contrast?: number` (-1..1).

## Rendering

`element-renderer.ts` wraps the per-type paint:

- **Shadow**: set `ctx.shadowColor/Blur/OffsetX/OffsetY` from
  `effects.shadow` (offset = distance·cos/sin angle) before the
  geometry pass, clear before the text pass so glyphs aren't
  double-shadowed.
- **Reflection**: after the element paints, draw a vertically-mirrored
  copy below it with a top-down alpha gradient mask (offscreen
  canvas), `globalAlpha = reflection.opacity`.
- **Recolor / brightness / contrast**: `ctx.filter`, and a recolored copy of
  the bitmap for a duotone, in `picture-renderer.ts`.

### Imported effects

A PPTX import also brings `glow`, `innerShadow`, `softEdge`, and shadows with
`scaleX/Y`, `skewX/Y`, `align` and `rotWithShape`. The panel has no controls for
them; editing the shadow keeps the fields it does not show. `readEffects`
(`model/effects.ts`) checks and bounds stored values for every renderer.

`rotWithShape` is always written by the importer, and its presence selects the
second way to paint. An app-made shadow keeps the canvas shadow above, whose
offset and blur are device pixels and do not follow the zoom.

`paintWithEffects` (`view/canvas/silhouette-effects.ts`) takes a callback that
paints the body, so shapes, pictures, text boxes, bare text and whole groups
share it:

- The body goes into a layer at device resolution (`paint-layer.ts`, at most
  4096² pixels). Shadow, glow and inner shadow are blurs of its silhouette,
  made with the canvas's own shadow: `ctx.filter` is missing in Safari, and
  reading pixels back fails for pictures from other origins.
- A plain shadow under a body of one drawing call needs no layer.
- Glow widens the silhouette by half its radius and blurs the rest; a soft edge
  does the same to what surrounds the silhouette and cuts it out. ECMA-376
  gives only the radius; the halves are LibreOffice's.
- Text on a filled or outlined shape is left out. Without fill and line the
  text itself has the effects.
- A shadow turns with its shape (unless `rotWithShape` is false) but is not
  mirrored by a flip. Scale and slant leave the `align` point in place.
- Where no layer can be made (Node, jsdom) the older shadow is painted.

Connectors have the same `effects`, at their top level. They are painted for the
box around the line and its heads (`lineBounds`), which has a height even when
the line is level. A connector keeps no rotation, so the importer adds that of
its box, and of its groups, to the angles of a shadow (`turnEffects`). Turning a
group in the app does not turn the shadows of its connectors.

A compound line (`stroke.compound`) on a connector has no inside to clip to.
`compoundGaps` (`model/stroke-compound.ts`) gives its gaps as lines beside the
path, cleared from one plain stroke. The outer line is on the left of the way
the connector runs, as on an outline drawn clockwise. No specification says so.

Preset shadows (`prstShdw`) import as plain ones, those with a perspective
counted. An imported reflection keeps what a plain one has not (`ReflectionCopy`:
blur, angle, scale, slant, both ends of its fade); the panel changes only the
fields it shows.

### Bevels, depth and cameras

`effects.threeD` holds `<a:scene3d>` and `<a:sp3d>`; `TextBody.threeD` those of
`<a:bodyPr>`. They are typed values, not markup: `readThreeD`
(`model/three-d.ts`) knows the enumerations and bounds the numbers, and an
export writes them back whatever else was edited. Older clients draw the flat
shape.

ECMA-376 only names the cameras, light rigs, materials and bevels. Their numbers
are tables of [MS-OI29500], in `model/three-d-presets.ts`. No mesh is built:

- `model/distance-field.ts` gives the distance of every point to the outline of
  the shape, or to the ink of text. A bevel is a function of that distance, so
  the field is a height map.
- `bakeSolid` (`model/three-d-bake.ts`) lights the height map. Seen from the
  front, each cell is one lookup; for a turned camera, or depth seen aslant, a
  ray is marched through the solid. The result is maps of what to multiply the
  color by, what to add, and the masks of front, sides and contour. The number
  of cells is capped, so the cost is bounded: about 10 ms from the front and
  up to 150 ms turned.
- `view/canvas/solid-renderer.ts` lays the maps over the element with blend
  modes. The element's own pixels are not read, so pictures from other origins
  work. Text is the exception: its outline is read from a canvas of its own.
- Bakes are kept by outline, size and settings (`pixel-cache.ts`), so dragging
  or recoloring repaints a picture (0.1 ms). Resizing takes a bake per frame,
  so what is painted inside `drafting()` (the ghosts of a drag, and a shape whose
  adjustments are dragged) is baked coarsely when it is not in the cache: 15–45 ms
  instead of 35–200. The repaint after the drop bakes in full.
- The light rig stands with the viewer, not with the shape. Its `rot` turns the
  light the other way round than the same angles turn the camera.
- Sides have the color of the front unless `extrusionClr` says otherwise.
- A bevel is on the shape and not on its text. A turned shape takes its text
  with it. A turned group is one plane; text with `flatTx` in it faces the viewer,
  at the place where the camera shows its middle.
- Lines are solids of their stroke and heads. `lineOutline` (`shapes/outline.ts`)
  makes the outline; a dashed or compound line is read back from a canvas.
- `cell3D` is `CellStyle.threeD`. The cells of a table with the same bevel and
  fill share a bake (`model/table-solids.ts`), as a table can have thousands.
- `legacyWireframe` draws no faces: `wireLines` (`model/three-d-wire.ts`) gives
  the two outlines and the lines between them. Bevels are left out.
- `backdrop` is kept and counted: shadows are drawn on the slide, not on it.
- PDF and thumbnails go through the canvas. The server preview uses `bakeSolid`
  too ([mcp-preview.md](../mcp-preview.md)).

Without a source: `SLANT_GAIN`, set by eye against the images of the standard,
and how many lines a wireframe has around a curve (one per 11.25°, counted in one
of them) and how wide they are. Counted in `effectsApproximated`: `backdrop`,
wireframes of lines and table cells, and `blur` and `fillOverlay` of a shape.

## Panel

`pick-sections.ts` returns the section list per `selectionType`. New
sections: `drop-shadow-section.tsx`, `reflection-section.tsx`,
`recolor-section.tsx`; `alt-text-section.tsx` extended to all
object types; `image-adjustments-section.tsx` extended with
brightness/contrast.

Commit pattern mirrors existing sections: read current
`el.data.effects`, compute merged object, write via
`store.updateElementData(slideId, id, { effects })` inside
`store.batch`. Multi-select shows common value or blank.

## Rollout

Shipped over two PRs on branch `slides-format-effects`:

1. Panel IA + object effects (shadow, reflection, alt text) across
   shape/image/text/table/group + PPTX import/export + tests.
2. Image-only recolor + brightness/contrast + import + tests.

Each commit kept `pnpm verify:fast` green; code review over the
branch diff; manual smoke in `pnpm dev`.
