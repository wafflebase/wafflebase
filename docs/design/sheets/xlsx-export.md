---
title: xlsx-export
target-version: 0.7.5
---

# XLSX and CSV Export

## Summary

The spreadsheet header has an Export menu: the whole workbook as `.xlsx`, or
the current tab as `.csv`. Both exporters live in `packages/sheets/src/export/`
as pure functions over the stored document, with no DOM and no dependency
beyond the JSZip the importer already uses.

### Goals

- Every sheet tab in order, with typed values, formulas and their cached
  values, all `CellStyle` fields, number formats, conditional formats, links,
  merges, sizes, hidden rows and columns, and frozen panes.
- A file Excel opens without a repair prompt or a `#NAME?`.
- Say what the file leaves out rather than dropping it silently.
- Stay responsive on large sheets, and never walk an empty grid.

### Non-Goals

- Charts, images, shapes, comments, validation rules, filter criteria and pivot definitions. They are counted in the report.
- Data source and lakehouse tabs, which hold no cells.

## Proposal Details

```ts
exportXlsxWorkbook(doc, { locale, onProgress }): Promise<{ bytes, report }>;
exportWorksheetCsv(worksheet, { locale, onProgress }): Promise<string>;
```

Both yield while they run ([export-progress.md](../export-progress.md)), so the
caller passes a detached copy. The frontend loads them on first use
(`sheet-export-actions.ts`), and the success toast lists the report.

### Values

The model stores text. `xlsx-value.ts` types it with the sheet's own
`inferInput`, so a cell is a number in Excel when it is one here. Dates become
serials with a date format, counting Excel's phantom February 29, 1900. Integers
over 15 digits stay text unless the cell has a numeric format, because Excel
would zero the rest.

### Formulas

`xlsx-formula.ts` walks the ANTLR parse tree and rewrites the source text:

- Functions newer than Excel 2007 get `_xlfn.` / `_xlws.`, and `LET` / `LAMBDA`
  names get `_xlpm.`. The importer strips them (`xlsx-function-names.ts`).
- Sheet names follow the exported tab names, which must fit Excel's rules.
- Half-open ranges (`B2:B`) are closed at Excel's last row or column.
- Array arithmetic is written as a one-cell array formula. A spilled result is
  one dynamic array formula (`cm` plus `metadata.xml`) over the whole block.

Excel refuses a file with one malformed formula. Anything not known to be valid
there (a missing function, wrong arity, a reference past XFD) is written as its
value and reported.

### Styles

A cell without a font is written as Arial 10, the font the grid shows, which is
also the default font of the file. Excel cuts font names at 31 characters.

Cells are resolved with the grid's own `resolveWorksheetCellStyle`. Sheet,
column and row styles go on `<cols>` and `<row>`; empty cells are written only
where a range style, a merge, or a row and column style crossing needs them.
That is capped at 500,000 per workbook, after which formats on empty cells are
dropped and reported.

Column width is `px / 7`: the stored width includes padding. The importer added
the 5px padding a second time, so each round trip would have widened every
column; `columnWidthToPixels` now follows ECMA-376.

### Conditional formats

`xlsx-conditional-format.ts` writes one `<conditionalFormatting>` per rule and
its style as a `<dxf>`. Later rules win in the grid and priority 1 wins in
Excel, so the order is reversed. Both apply every rule that matches, so
`stopIfTrue` is never set.

| Rule | `cfRule` |
| --- | --- |
| `isEmpty` / `isNotEmpty` | `containsBlanks` / `notContainsBlanks` |
| `textContains` | `containsText`, with `*`, `?` and `~` escaped |
| `greaterThan` / `between` | `cellIs` |
| `dateBefore` / `dateAfter` | `expression`: `AND(ISNUMBER(A1),INT(A1)<45323)` |

The date rules are formulas because `cellIs` would also match an empty cell,
which is 0, and the later hours of the day itself. The importer recognizes that
one formula. A formula is relative to the first cell of the rule's ranges, and
readers differ on which that is when no range holds both the top row and the
left column. Such a rule is written once per range.

A rule is counted as left out when Excel cannot hold it: no usable operand or
color, a date before March 1900, a keyword over 255 characters, or no range
inside Excel's grid.

### Links

`xlsx-hyperlinks.ts` writes `<hyperlink>` elements for a cell whose whole text
is an address, and for `=HYPERLINK("…","…")` with literal arguments. The latter
is written as its label, which is what the cell was before an import; a URL
over 255 characters would not fit in an Excel formula either. Other
`HYPERLINK` formulas stay formulas. Only targets `isLinkTarget` accepts are
written. Excel allows one link per cell and 65,530 per sheet; past that an
address stays text and is counted.

### CSV

Displayed values from A1 to the last non-empty cell, RFC 4180 quoting, CRLF, and
a byte order mark so Excel reads Korean. Text that would start a formula gets a
leading apostrophe, as in the CLI; plain negative numbers do not. Hidden rows
are included.

### Risks and Mitigation

- **Different results in Excel.** Excel recalculates on load, so a function
  whose semantics differ can show another value than the cached one.
- **Round trip.** The importer reads spilled cells as plain values, ignores
  frozen panes, and folds time, scientific and accounting formats into its
  nearest one. Tests therefore also assert on the raw XML.
- **Greater than, on text and blanks.** Excel ranks text above every number and
  reads a blank as 0, so `cellIs` can color cells there that the grid does not.
  The native rule was kept because it stays editable in Excel.
- **Renamed tabs.** Names inside text, such as `INDIRECT("'a/b'!A1")`, are not
  rewritten.
