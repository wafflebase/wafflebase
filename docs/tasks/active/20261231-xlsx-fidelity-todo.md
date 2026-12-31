# XLSX fidelity: import and export

Excel export leaves out charts, images, shapes, comments, validation rules and
filters. Import loses formulas: Excel writes a filled-down formula once and
refers to it from the other cells (`<f t="shared" si="0"/>`), and those cells
arrived as plain values without a warning. Import also ignores frozen panes,
comments, validation rules and filters. This closes all of it in one PR.

## Decisions

- Charts are native Excel charts that refer to the cells, not pictures.
- `sheets` must not depend on `slides`, so the frontend passes `fetchImage` and
  `serializeShape`, as it passes `uploadImage` and `parseDrawingObject` on import.
- Comments are threaded comments with a legacy note beside each, as Excel does.
- What still cannot be carried is counted in the report, never dropped silently.
- Every writer adds parts through `XlsxPackage` / `PartRelationships`.
- Pivot definitions stay out: a pivot table is saved as the values it shows.

## Tasks

- [x] Shared seams: package writer, module stubs, importer wiring, messages
- [ ] Import: shared formulas and frozen panes
- [ ] Export: charts
- [ ] Export: drawing part, images, shapes, frontend wiring
- [ ] Comments, both ways
- [ ] Validation rules and filters, both ways
- [ ] Round trip of a workbook with everything, checked by another reader
- [ ] Run in the app: import and export
- [ ] User docs (en, ko), compare page, design docs
- [ ] `/self-review`, `verify:self`, PR

## Review
