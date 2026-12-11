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
  px→EMU 9525) validated with 0 schema errors, so a future XLSX exporter can
  reuse them. There is no XLSX exporter yet; export is out of scope here.

## Design

### Model (`packages/sheets`)

```ts
type SheetShape = {
  id: string;
  anchor: Sref;               // top-left cell, like SheetImage
  offsetX: number; offsetY: number;
  width: number; height: number;
  element: { type: string; [k: string]: unknown }; // slides Element, frame (0,0,w,h)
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

### Rendering (`packages/frontend`)

A `ShapeObjectLayer` mirrors `ImageObjectLayer`: it positions each shape
from anchor + offset, paints it with the slides `drawElement`, and supports
select, move, resize and delete, writing to the Yorkie document the same way
images do.

## Known losses

- Cell-linked text (`textlink`) imports as static text (LibreOffice also
  drops the link).
- Two-cell "move and size with cells" semantics collapse to the one-cell
  anchor model.
- Connectors attached to shapes in other anchors import as free-standing
  lines.
- Charts, SmartArt, form controls, ink and `mc:AlternateContent` are not
  imported.
- No inserting or editing of shape geometry or text in sheets yet.

## Risks

- The fixture is hand-written in Excel's structure; confirm against a file
  saved by real Excel before calling it done.
