---
title: xlsx-style-import
target-version: 0.5.0
---

# XLSX Style Import — Preserving Formatting on Excel Import

> Companion to [file-import.md](file-import.md), which explicitly defers XLSX
> **style/formula fidelity** ("tracked separately"). This doc is that tracker:
> it closes the gap where importing a formatted `.xlsx` drops all visual
> formatting.

## Summary

`importXlsxWorkbook` now parses `xl/styles.xml` and resolves each cell's `s=`
(style index) attribute into a `CellStyle` (Phase 1, shipped): **fills, borders,
font weight/style (bold/italic/underline/strike), family and size, text color,
horizontal/vertical alignment, number format, column widths, row heights, and hidden rows/columns**
are imported. The per-cell patches are compacted into maximal rectangles before
they land on the worksheet (Phase 2 compaction, shipped), keeping the Yorkie
document small.

Conditional formatting and hyperlinks are imported where the sheet has an
equivalent ([section 5](#5-conditional-formatting), [section 7](#7-hyperlinks)),
and so are the font family and size of a cell. A link field on the cell itself
(`Cell.lk`) stays future work.
Originally none of this was imported (the importer read only cell values,
formulas, and merges); this doc tracked closing that gap.

## Motivation — the observed gap

Reference file: `Yorkie Task List.xlsx` (8 sheets). Unzipping it shows how much
formatting a real Google-Sheets-exported workbook carries. The table records the
gap that motivated this work and the current import status after Phase 1/2:

| Element in the file | Count / example | Imported now? |
|---|---|---|
| Fonts | 27 (Arial/Roboto, bold, underline, strike, 10/11pt) | ✅ |
| Fills (background) | 9 (`D9EAD3` green, `C9DAF8` blue, `FFF2CC` yellow, `F4CCCC` red…) | ✅ |
| Borders | 13 (thin, per-side) | ✅ (per-side boolean) |
| Cell formats (`cellXfs`) | 117 (alignment, wrapText, vertical-center) | ⚠️ alignment ✅; wrapText ❌ |
| Number formats | percent (9/10), text (49), custom currency `"$"#,##0.00` (164) | ✅ |
| Column widths / hidden cols | `<cols>` customWidth ×9 + `hidden="1"` | ✅ |
| Conditional formatting | 5 `conditionalFormatting` blocks (dxf-based) | ✅ for the rules the sheet has |
| Hyperlinks | 20 in sheet 1 alone | ✅ web and mail, through `HYPERLINK()` |
| Comments | 12 legacy + threaded | ✅ |
| Drawings (images) | `drawing1`–`drawing8` | ✅ ([sheet-shape.md](sheet-shape.md)) |
| Merges | — | ✅ |

### Root cause (addressed for styles in Phase 1)

Originally the importer discarded styles because `parseCell()` read only `<f>`
and `<v>` (the `s` attribute was ignored) and `importXlsxWorkbook()` never read
`xl/styles.xml`. Phase 1 fixed this:

- `parseWorksheet()` now reads each cell's `s` attribute and resolves it via
  `styleTable.resolveCellStyle` (`xlsx-importer.ts:351-354`).
- `importXlsxWorkbook()` parses `xl/styles.xml` once per workbook via
  `parseStyleTable` (`xlsx-importer.ts:420`, `xlsx-styles.ts`); the resolved
  styles flow onto `worksheet.rangeStyles`.
- The frontend wiring (`xlsx-actions.ts`) still copies `sheet.worksheet`
  verbatim, so the imported styles reach the store with no downstream change.

## Goals / Non-Goals

### Goals

Phase 1 (populate the existing model) and the Phase 2 range-style compaction
have shipped, and so have conditional-format import and the font family and
size part of Phase 3. A hyperlink field on the cell remains open.

- **Populate the styles the model already supports** from `xl/styles.xml` + the
  per-cell `s` index: fills, borders, bold/italic/underline/strike, text color,
  horizontal/vertical alignment, number format, column widths, row heights,
  hidden rows/columns.
- **Import conditional formatting** where it maps onto the existing
  `ConditionalFormatRule` / `ConditionalFormatStyle` model.
- **Extend the model minimally** for the two high-value things it can't express:
  per-cell **font family** and **font size**, and **cell hyperlinks**.
- Keep the importer **client-side** and dependency-light (continue using the
  built-in `DOMParser` + `JSZip` already in place — do not pull in a heavy
  workbook library).

### Non-Goals

- **Cell-internal rich-text runs** (different formatting within one cell) —
  `CellStyle` is per-cell; run-level styling is out of scope.
- **Images / drawings** — see [sheet-shape.md](sheet-shape.md).
- **Export** of styles back to `.xlsx` — see
  [xlsx-export.md](xlsx-export.md).
- Theme-color resolution beyond a basic indexed/theme→RGB fallback.

## Proposal Details

### 1. Style resolution pipeline

`xlsx-styles.ts` parses `xl/styles.xml` into an indexable style table
(`parseStyleTable`), then resolves each cell's `s` index to a `CellStyle`:

```text
styles.xml
  ├─ <numFmts>   numFmtId → formatCode        (custom, id ≥ 164)
  ├─ <fonts>     fontId   → { b,i,u,st,color,name,size }
  ├─ <fills>     fillId   → fgColor (solid patternFill)
  ├─ <borders>   borderId → { left,right,top,bottom present? }
  └─ <cellXfs>   s index  → { fontId, fillId, borderId, numFmtId, alignment }
```

`resolveCellStyle(s: number): CellStyle` composes the four sub-tables plus the
`<alignment>` on the `xf` into one `CellStyle`. Empty/default styles resolve to
`undefined` so we don't write noise patches.

### 2. Mapping table — XLSX → `CellStyle`

| XLSX | `CellStyle` field | Notes |
|---|---|---|
| `<font><b/>` `<i/>` `<u/>` `<strike/>` | `b` / `i` / `u` / `st` | boolean |
| `<font><color rgb>` / `theme` | `tc` | `#RRGGBB`; strip leading `FF` alpha; theme→RGB fallback |
| solid `<fill><fgColor rgb>` | `bg` | ignore `patternType="none"`/`lightGray` |
| `<border>` side present | `bt`/`br`/`bb`/`bl` | boolean per side (style/color detail dropped) |
| `<alignment horizontal>` | `al` | `left`/`center`/`right`; `general`→omit |
| `<alignment vertical>` | `va` | `top`/`center`→`middle`/`bottom` |
| numFmtId 9,10 | `nf: 'percent'` | `dp` from `0.00` decimals |
| numFmtId 164 `"$"#,##0.00` | `nf: 'currency'`, `cu` | infer currency from symbol; `dp` from format |
| numFmtId 14–22, custom date codes | `nf: 'date'` | date/time format codes |
| numFmtId 1–4, `#,##0` | `nf: 'number'`, `dp` | |
| numFmtId 49 (`@`) | `nf: 'plain'` | text |
| `<font><name>` / `<sz>` | `ff` / `fs` | unset when it is the font of the Normal style → §4 |

**Number-format mapping** is the fiddliest: parse `formatCode` heuristically
(contains `%`→percent, currency symbol→currency, date tokens `y/m/d/h/s`→date,
else number) and count decimal places from the mantissa. A small lookup covers
the built-in ids (0–49); custom ids (≥164) go through the heuristic.

### 3. Cell-level vs range-level storage

XLSX styles are per-cell, but the model favors **range-scoped** patches
(`rangeStyles: RangeStylePatch[]`) plus `colStyles` / `rowStyles`. The shipped
importer collects one 1×1 patch per styled cell, then runs
`coalesceRangeStylePatchesMaximal` (`range-styles.ts`) to tile identical
adjacent cell styles into **maximal rectangles** before writing
`worksheet.rangeStyles`. Excel stamps a style on every cell of a formatted
table's used range, so this compaction is what keeps the Yorkie doc small.
Lifting whole-column/row uniform styles into `colStyles` / `rowStyles` is a
further optimization not yet applied.

Column widths → `colWidths` (Excel character-width units × 7px; the stored
width already includes the 5px padding), row
heights → `rowHeights` (points→px), `hidden="1"` → `hiddenColumns` /
`hiddenRows`.

### 4. Model extension — font family, size, hyperlinks

`CellStyle` had no font family or size, and `Cell` has **no hyperlink field**.
The first two have shipped (see
[sheet-style.md](sheet-style.md#font-family-and-size)).

Every cell of a file has a font, mostly the file's default one. Import takes
the font of the Normal style (`cellStyles` with `builtinId="0"`, else font 0)
as that default and leaves a family or size equal to it unset, each on its own.
A Calibri 11 workbook is then shown in Arial 10, as before, instead of storing
two more keys on every styled range. The document is held in memory by nodes,
and they are limited. Arial and 10, our own defaults, are left unset as well.

```ts
// CellStyle additions
ff?: string;   // font family (e.g. "Arial", "Roboto")
fs?: number;   // font size in pt

// Cell addition
lk?: string;   // hyperlink target URL
```

Hyperlinks (`lk`) render as clickable text and are similarly
self-contained.

### 5. Conditional formatting

Map `<conditionalFormatting sqref><cfRule>` onto `ConditionalFormatRule`:

- `sqref` → `ranges: Range[]`.
- `cfRule type` → `op`: `notContainsBlanks`→`isNotEmpty`,
  `containsBlanks`→`isEmpty`, `containsText`→`textContains`, and `cellIs` with
  number literals → `greaterThan` / `between`.
- Excel has one comparison for numbers and dates. When the numeric cells of the
  range are all whole days, `greaterThan` / `lessThan` become `dateAfter` /
  `dateBefore`. A range with times, or with days and numbers, has no equivalent.
  `lessThan` on numbers has none either.
- Everything else is **skipped** and counted in `skippedConditionalFormats`:
  `colorScale`, `dataBar`, `iconSet`, formulas (except the exporter's own date
  rule), other operators, wildcards in a text search, and `x14` rules. A rule
  is never replaced by one that means something else.
- `priority` → order, reversed: priority 1 wins in Excel, the last rule here.
- `stopIfTrue` has no equivalent, since the sheet applies every match. A rule
  under a stopping one, on an overlapping range, is kept only when it sets
  nothing the stopping rule does not set; otherwise it is skipped. A skipped
  rule that stops still counts as one.
- One sheet keeps at most 2,000 ranges, the first priorities first, because
  every painted cell is tested against each.
- `dxfId` → resolve the `<dxfs>` differential style into
  `ConditionalFormatStyle`. Only `b/i/u/tc/bg` are representable; borders,
  strikethrough and number formats are dropped. A rule left with nothing, or
  with a theme or indexed color that cannot be resolved, is skipped.

Edge that differs: Excel ranks text above numbers and reads a blank as 0, so a
comparison can color a header or an empty cell there and not here.

### 6. Importer shape changes

`parseWorksheet` takes a `styleTable` parameter (parsed once per workbook) and,
per cell, resolves `s` → `CellStyle` and records it. The
`ImportedXlsxSheet.worksheet` carries `rangeStyles`/`colWidths`/`rowHeights`/
`hiddenRows`/`hiddenColumns`, and the frontend wiring needs **no change** — it
already copies the whole worksheet.

### 7. Hyperlinks

`xlsx-hyperlinks.ts` reads `<hyperlinks>` and the sheet's relationships. There
is no `Cell.lk`, so a link uses what a cell already has:

- Text that is the address stays as it is; the grid links it
  ([sheet-hyperlink.md](sheet-hyperlink.md)).
- Any other constant becomes `=HYPERLINK("url","label")`. Its value stays the
  same text, so formulas over it compute the same.
- A formula cell, an empty cell, a link inside the workbook, and any target
  other than http, https or mailto are skipped and counted in
  `skippedHyperlinks`.

### 8. Formulas and frozen panes

Excel writes a filled formula once and refers to it by index.
`xlsx-shared-formula.ts` gives each cell its own text, moving relative references
by the distance from the master, also those to other sheets. A reference that
leaves the grid becomes `#REF!`. A cell whose master is missing keeps its value
and is counted in `skippedFormulas`, as is a what-if data table.

The block of an array formula is marked as spilled cells when our engine spills
the formula into the same block. Other blocks stay values, since a recalculation
would clear them.

A frozen pane sets `frozenRows` and `frozenCols`. A split pane is ignored, an axis
over `MaxSnappedFreeze` is left unfrozen, and the line moves past a merge it would
cut.

### 9. Comments, validation rules and filters

- **Comments** are found by relationship type: threaded comments, else legacy
  notes. The author id is `import:<name>`, which matches no account, so nobody can
  edit one as its author or be notified through it ([comments.md](comments.md)).
- **Validation rules** are the inverse of the export
  ([xlsx-export.md](xlsx-export.md#validation-rules)). A list that refers to cells
  is skipped: a copy of its values would refuse the ones added later.
- **Filters**: Excel stores a filtered row as an ordinary hidden row. One inside
  the range that fails a kept condition goes to the filter; the others stay hidden
  by hand. Conditions without an equivalent are counted. A year or a month becomes the
  dates in it. A sheet has one filter, so that of an Excel table is read when the
  sheet has none of its own; the conditions of other tables are counted.

## Current Limitations

1. Border style/width/color collapse to a boolean per side (model has no border
   weight/color).
2. Theme/indexed colors use a static fallback palette — exotic theme overrides
   may resolve approximately.
3. Rich-text runs are not imported.
4. Conditional formats beyond the mapped rules are skipped rather than
   approximated.
5. A cell in Arial or at 10 points in a file with another default font is shown
   like the default cells, since both are unset.

## Rollout

- **Phase 1 — core visual styles (biggest win). ✅ Shipped.** Parses
  `xl/styles.xml`; maps fills, borders, bold/italic/underline/strike, text
  color, alignment, number format; column widths / row heights / hidden. Stored
  as `rangeStyles`. No model change. (`xlsx-styles.ts`, `xlsx-importer.ts`.)
- **Phase 2 — compaction + conditional formatting. ◐ Partly shipped.** Range-
  style compaction via `coalesceRangeStylePatchesMaximal` ships in Phase 1
  already, and conditional-format import has shipped; whole-column/row lifting
  is **not yet built**.
- **Phase 3 — model extension. ◐ Partly shipped.** `CellStyle.ff`/`fs` (font
  family/size) ship; `Cell.lk` (hyperlink) is not started.
- **Phase 4 — images & comments. ✅ Shipped**, with frozen panes, validation rules
  and filters.

## Risks and Mitigation

| Risk | Mitigation |
|---|---|
| One `rangeStyles` patch per cell bloats the Yorkie doc | Phase 1 tiles per-cell patches into maximal rectangles via `coalesceRangeStylePatchesMaximal`; col/row-uniform lifting and a hard patch-count cap with unstyled fallback remain future work. |
| Number-format heuristic misreads custom codes | Built-in id lookup first; heuristic only for custom ids; default to `plain` on ambiguity (never corrupt the value). |
| `CellStyle` field additions ripple across renderer/schema | Isolated in Phase 3; Phases 1–2 use only existing fields. |
| Theme-color resolution incomplete | Static indexed+theme fallback palette; document as approximate. |
| Large workbooks slow the client-side parse | Styles parsed once per workbook (not per cell) and resolved styles memoized per `s` index; reuse existing `DOMParser` path. |

## References

- Importer: `packages/sheets/src/import/xlsx-importer.ts`
- Style parser: `packages/sheets/src/import/xlsx-styles.ts` (`parseStyleTable`,
  `resolveCellStyle`, `mapNumberFormat`, `normalizeColor`)
- Frontend wiring: `packages/frontend/src/app/spreadsheet/xlsx-actions.ts`
- Model: `packages/sheets/src/model/workbook/worksheet-document.ts`,
  `packages/sheets/src/model/core/types.ts` (`CellStyle`, `NumberFormat`,
  `ConditionalFormatRule`), `packages/sheets/src/model/worksheet/range-styles.ts`
- [file-import.md](file-import.md) — parent import doc (defers this)
- [sheet-style.md](sheet-style.md) — style layers, merge & compaction semantics
- [data-validation.md](data-validation.md) — conditional-format / range-rule model
- ECMA-376 SpreadsheetML styles: `xl/styles.xml` (`fonts`/`fills`/`borders`/`cellXfs`/`dxfs`)
