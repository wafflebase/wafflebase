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
- [x] Import: shared formulas and frozen panes
- [x] Export: charts
- [x] Export: drawing part, images, shapes, frontend wiring
- [x] Comments, both ways
- [x] Validation rules and filters, both ways
- [x] Round trip of a workbook with everything, checked by another reader
- [x] Run in the app: import and export
- [x] User docs (en, ko), compare page, design docs
- [x] `/self-review`, `verify:self`, PR

## Review

- Ran the app on a scratch database: imported a workbook with a chart, image,
  shape, threaded comments, validation, filter, conditional format, link and
  shared formulas. Everything showed, and editing `B4` recalculated the cells
  that had been filled down. Exported it from the menu; every value, formula
  and object was in the file.
- The exported parts match the ISO 29500 schemas, apart from the extension
  attributes Excel writes too. No schema was at hand for threaded comments and
  persons.
- macOS Quick Look draws the chart, image and shape in place. It leaves out
  text inside shapes, also for the source file.
- Not opened in Excel: none was available. Do that before relying on the
  threaded comments.
- Self-review ran its three rounds. The third blocked on two new findings, fixed
  after it with a test each and not reviewed again: links on shapes now pass the
  rule of cell links, and a test checks the order of worksheet elements.
- 389 JS chunks against 383 on main; the cap went from 388 to 394.
- After the PR opened: filters by year or month, filters of Excel tables, and the
  colors of points in charts too large to cache. These came after the three
  review rounds.
- CodeRabbit's findings on the PR are fixed, apart from one; see the lessons.
