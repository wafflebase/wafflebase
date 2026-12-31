---
title: sheet-shape
target-version: 0.6.24
---

# Sheet Shape — XLSX drawing import

## Summary

Excel's Insert → Shapes writes DrawingML objects into
`xl/drawings/drawingN.xml`. Until now the XLSX importer never opened drawing
parts, so shapes **and pictures** were dropped silently. This change imports
both: pictures become the existing `SheetImage`, and shapes, text boxes,
connectors and groups become a new `SheetShape` that the frontend paints with
the slides renderer.

## Feasibility findings (2026-12-11)

A hand-built fixture mirroring Excel's output (13 anchors: default-styled
rect, explicit roundRect, gradient ellipse, rotated arrow, flipped star,
text box, connector, group, absolute callout, freeform, cell-linked text,
stale `xfrm`, picture) was checked against LibreOffice and the Open XML SDK
validator (Microsoft 365 schema).

- Spreadsheet DrawingML is PresentationML's `sp`/`spPr`/`txBody` under an
  `xdr:` prefix. The slides PPTX parser matches on local names, so
  `parseSpTree` parsed all 13 objects with only `scale = 1/9525`
  (EMU → CSS px).
- **Anchors win over `<a:xfrm>`.** LibreOffice places by `from`/`to`; the
  object's own `xfrm` can be stale after a column resize.
- **`xdr:style` theme refs were unresolved.** Excel's default shapes carry no
  explicit fill/line — only `fillRef`/`lnRef`/`fontRef` into the theme — so
  they imported transparent with black text. The same gap exists for
  PowerPoint's `p:style`.
- Export via the slides serializers (prefix rewrite, `nvPr` dropped,
  px→EMU 9525) validated with 0 schema errors, so the XLSX exporter can
  reuse them ([Export](#export)).

## Design

### Model (`packages/sheets`)

```ts
type SheetShape = {
  id: string;
  anchor: Sref;               // top-left cell, like SheetImage
  offsetX: number; offsetY: number;
  width: number; height: number;
  element: { type: string; [k: string]: unknown }; // slides Element, authored frame
  name?: string;
};
Worksheet.shapes?: { [id: string]: SheetShape };   // seeded {} by createWorksheet
```

`element` is opaque to sheets: the sheets package must not depend on
slides. Row/column insert and delete shift `anchor` the same way they shift
images and charts.

### Import seam

`importXlsxWorkbook(data, { uploadImage?, parseDrawingObject? })`. Sheets
reads each worksheet's `<drawing r:id>`, resolves the drawing part and its
rels, and computes each anchor's CSS-px box from the imported column widths
and row heights (`twoCellAnchor` from/to, `oneCellAnchor` from+ext,
`absoluteAnchor` pos+ext). Pictures upload through `uploadImage` and become
`SheetImage`; every other object goes to `parseDrawingObject`. A missing
callback skips that kind of object.

`@wafflebase/slides` exports `parseXlsxDrawingObject(input)`, which wraps
`parseSpTree`. It resolves theme colors and `xdr:style` refs to concrete
sRGB (sheets has no theme roles) and normalizes the element frame to
`(0, 0, width, height)`. The frontend passes it as `parseDrawingObject`.

Anchor details settled in implementation:

- Box sizes use **Excel's** layout of the sheet (`<col width>`, `<row ht>`,
  `sheetFormatPr` defaults, else 64px × 20px; hidden = 0), so a shape keeps
  its authored size. Its top-left follows the anchor cell in Wafflebase's
  grid.
- A shape turned 45°–135° (or 225°–315°) is anchored by Excel through its
  rotated bounding box, so width and height are swapped back around the
  centre.
- `mc:AlternateContent` reads the first `mc:Choice`, else `mc:Fallback`.
  Hidden objects (`cNvPr hidden`) are skipped.

### Export

`serializeXlsxDrawingObject` in slides runs the PPTX serializers at 9525 EMU per
px, and the frontend passes it as `serializeShape` after refitting the element to
its box. It numbers objects from 1 and leaves link addresses in `r:id`; the
drawing writer ([xlsx-export.md](xlsx-export.md)) makes both unique to the part.
Pictures and tables inside a group, picture fills and connector labels are not
written; imported shapes have none.

### Style references (`packages/slides`, shared with PPTX)

`<xdr:style>` / `<p:style>` refs now apply in the shared DrawingML shape
parser, so PowerPoint's default-styled shapes improve too:

- `fillRef` idx ≥ 1 gives a solid fill when `spPr` has no fill element.
- `lnRef` idx ≥ 1 gives a stroke when `<a:ln>` carries no fill. The width
  comes from the theme's `lnStyleLst`, else 6350 × idx EMU. An explicit
  `<a:ln><a:noFill/>` still wins.
- `fontRef` sets the default run color.

Not covered: a `fillRef` into a gradient fill style collapses to a solid
fill, `effectRef` is ignored, and `fontRef` sets color only, not the font
family.

### Rendering (`packages/frontend`)

A `ShapeObjectLayer` mirrors `ImageObjectLayer`: it positions each shape
from anchor + offset, paints it with the slides `drawElement`, and supports
select, move, resize and delete, writing to the Yorkie document the same way
images do. The element keeps its authored frame and is refit to the box at
paint time, so a move or resize writes only the placement scalars.

## Known losses

- Cell-linked text (`textlink`) imports as static text (LibreOffice also
  drops the link).
- Two-cell "move and size with cells" semantics collapse to the one-cell
  anchor model.
- Connectors attached to shapes in other anchors import as free-standing
  lines.
- SmartArt, form controls and ink are not imported. Charts are, as
  `SheetChart`s; see [file-import.md](file-import.md#charts).
- No inserting or editing of shape geometry or text in sheets yet.
- Wafflebase's default column width and row height differ from Excel's. A
  two-cell shape keeps Excel's pixel size, so its far edge can drift off its
  `to` cell.
- Pictures upload to the access-gated workspace image route (the upload
  queue passes the workspace id) and are typed by their bytes (PNG, JPEG,
  GIF, WebP). An import without a workspace, or an EMF/WMF/SVG picture,
  skips them.
- Shapes paint above images, so the source file's z-order between the two
  is not kept.
- Pictures inside groups and picture-filled shapes lose the picture (the
  shape parser gets no uploader); rotation and flips on pictures are dropped
  because `SheetImage` has neither.
- Skipped objects (SmartArt, EMF/WMF pictures) are not reported to the user;
  skipped charts are.

## Risks

- The fixture is hand-written in Excel's structure; confirm against a file
  saved by real Excel before calling it done.
