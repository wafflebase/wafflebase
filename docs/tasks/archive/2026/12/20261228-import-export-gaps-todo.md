# Import and export gaps

An audit of the import/export matrix
(`packages/documentation/files/import-export.md`) found three holes: Sheets
has no export in the app, Notes has no Markdown import or export in the app,
and an imported Hangul document cannot go back to HWPX. This closes all three
in one PR.

## Decisions

- **Sheets**: `.xlsx` (whole workbook) and `.csv` (current tab, one row per
  line). XLSX carries values, formulas, cell styles, merges, row and column
  sizes, hidden rows and columns, frozen panes, and every sheet tab. Charts,
  images, shapes, comments, conditional formats and validation rules are not
  written yet; the export says what it left out instead of dropping it
  silently.
- **Notes**: `.md` / `.markdown` uploads become notes. They were stored as
  plain files. A note exports as `.md`.
- **HWPX**: Docs exports `.hwpx` in the app and in `wafflebase docs export`.
  Written from the published OWPML format; no copyleft code is read or copied.
- Exporters are pure and client-side, load on demand, and take no new
  dependency (JSZip is already there).

## Tasks

- [x] XLSX and CSV exporters in `packages/sheets`, Export menu in the sheet header
- [x] Markdown upload to a note, Export menu in the note header
- [x] HWPX exporter in `packages/docs`, Docs menu row, CLI format
- [x] User docs, compare pages, design index
- [x] Round trip each format in the running app, phone width and keyboard
- [x] `/self-review`, `verify:self`, PR

## Review

- Round trip in the running app: an `.xlsx` made by openpyxl was uploaded,
  edited, exported by keyboard, and read back by openpyxl (values, formulas,
  formats, merge, hidden row, sizes). A note exports byte-identical `.md`.
  A document exports well-formed `.hwpx`. CSV by keyboard and by mouse.
- The JS chunk count went from 372 to 375, all of it lazy; the budget moved
  from 374 to 380.
- Not verified: `.hwpx` in Hangul (hyperlink fields first), `.xlsx` in Excel.
- Found, not fixed here: a formula that names a sheet in quotes
  (`='My Sheet'!A1`) reads empty. `Sheet` keys the resolved grid by the
  unquoted name and the evaluator looks up the quoted one.
