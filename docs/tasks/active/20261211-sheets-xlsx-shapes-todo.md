# TODO — XLSX shape & picture import in sheets

Design doc: [sheet-shape.md](../../design/sheets/sheet-shape.md)

One PR (`feat/xlsx-shapes`), built by three parallel agents against a
contract commit (types + stubs), then integrated and verified.

## Contract (done first)

- [x] `SheetShape` + `Worksheet.shapes` (seeded `{}`)
- [x] `importXlsxWorkbook(data, XlsxImportOptions)` signature
- [x] `parseXlsxDrawingObject` stub + `XlsxDrawingObjectInput` in slides

## A — sheets: drawing reader

- [ ] Resolve worksheet `<drawing>` → drawing part + rels + theme
- [ ] Anchor → CSS px box (two/one/absolute) from imported col/row sizes
- [ ] Box → `anchor` Sref + `offsetX/Y`
- [ ] Pictures → `SheetImage` via `uploadImage`
- [ ] Other objects → `SheetShape` via `parseDrawingObject`
- [ ] Shift `shapes` anchors on row/col insert/delete like images
- [ ] Tests

## B — slides: `parseXlsxDrawingObject`

- [ ] Wrap `parseSpTree` with EMU→CSS px scale
- [ ] Resolve theme colors to sRGB
- [ ] Resolve `fillRef`/`lnRef`/`fontRef` style refs (shared with PPTX `p:style`)
- [ ] Normalize frame to `(0,0,w,h)`; free-standing connectors
- [ ] Tests

## C — frontend: wiring + layer

- [ ] `importXlsx` passes `uploadImage` + `parseXlsxDrawingObject`
- [ ] `ShapeObjectLayer` paints via slides `drawElement`
- [ ] Select / move / resize / delete shapes
- [ ] Tests

## Integration

- [ ] Merge A/B/C, `pnpm verify:self`
- [ ] Browser smoke: import the fixture, shapes visible
- [ ] `/self-review`, PR

## Review

_(filled at the end)_
