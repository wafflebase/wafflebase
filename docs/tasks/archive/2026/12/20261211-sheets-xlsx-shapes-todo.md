# TODO — XLSX shape & picture import in sheets

Design doc: [sheet-shape.md](../../../../design/sheets/sheet-shape.md)

One PR (`feat/xlsx-shapes`), built by three parallel agents against a
contract commit (types + stubs), then integrated and verified.

## Contract (done first)

- [x] `SheetShape` + `Worksheet.shapes` (seeded `{}`)
- [x] `importXlsxWorkbook(data, XlsxImportOptions)` signature
- [x] `parseXlsxDrawingObject` stub + `XlsxDrawingObjectInput` in slides

## A — sheets: drawing reader

- [x] Resolve worksheet `<drawing>` → drawing part + rels + theme
- [x] Anchor → CSS px box (two/one/absolute) from imported col/row sizes
- [x] Box → `anchor` Sref + `offsetX/Y`
- [x] Pictures → `SheetImage` via `uploadImage`
- [x] Other objects → `SheetShape` via `parseDrawingObject`
- [x] Shift `shapes` anchors on row/col insert/delete like images
- [x] Tests

## B — slides: `parseXlsxDrawingObject`

- [x] Wrap `parseSpTree` with EMU→CSS px scale
- [x] Resolve theme colors to sRGB
- [x] Resolve `fillRef`/`lnRef`/`fontRef` style refs (shared with PPTX `p:style`)
- [x] Normalize frame to `(0,0,w,h)`; free-standing connectors
- [x] Tests

## C — frontend: wiring + layer

- [x] `importXlsx` passes `uploadImage` + `parseXlsxDrawingObject`
- [x] `ShapeObjectLayer` paints via slides `drawElement`
- [x] Select / move / resize / delete shapes
- [x] Tests

## Integration

- [x] Merge A/B/C (cherry-picked, no conflicts)
- [x] Unswap anchors of shapes turned 45°–135° (integration fix)
- [x] `pnpm verify:self` (exit 0)
- [x] Browser smoke: import the fixture, shapes visible
- [x] `/self-review` (2 rounds; round 2 clean)
- [x] PR #1268

## Review

- Browser smoke on `pnpm dev`: the 13-anchor fixture dropped onto the
  documents list imports with every shape, the text box, the group, the
  freeform, the connector and the picture visible. The default-styled rect
  shows the theme fill, outline and white text. Select, drag-move and Delete
  work, with no console errors.
- Visible drift: Wafflebase's default column widths differ from Excel's, so
  shapes keep Excel's size while cells shift (documented in sheet-shape.md).
- Follow-ups: real Excel-saved file check; z-order between shapes and
  images; connector attachment across anchors; XLSX export.
