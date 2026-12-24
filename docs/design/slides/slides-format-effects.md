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

Preset shadows (`prstShdw`) import as plain ones. `effects.threeD` holds bevels,
depth and the camera (`<a:scene3d>`, `<a:sp3d>`). They are not drawn, since the
standard names light rigs and materials without saying how they shade, but an
export writes them back. They are typed values, not markup: `readThreeD`
(`model/three-d.ts`) knows the enumerations and bounds the numbers. A scene's
`<a:backdrop>` is dropped. 3-D, and whatever is drawn in a simpler form, is
counted in `effectsApproximated`.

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
