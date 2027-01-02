# Import and export files

> Documentation index: https://wafflebase.io/docs/llms.txt

This page lists the file formats each editor can bring in and take out, what each conversion keeps, and the limits that apply.

Importing always creates a new document; it never changes an open one. To import, [upload the file](https://wafflebase.io/docs/files/upload.md). Exporting downloads a file and leaves the document unchanged.

## Formats at a glance

| Editor | Import | Export in the app |
|---|---|---|
| [Sheets](https://wafflebase.io/docs/sheets/index.md) | Excel (`.xlsx`), CSV (`.csv`), TSV (`.tsv`), JSON (`.json`, `.jsonl`, `.ndjson`), Parquet (`.parquet`) | Excel (`.xlsx`), CSV (`.csv`) |
| [Docs](https://wafflebase.io/docs/docs-editor/index.md) | Word (`.docx`), Hangul (`.hwp`, `.hwpx`) | Word (`.docx`), Hangul (`.hwpx`), PDF (`.pdf`), Markdown (`.md`), plain text (`.txt`) |
| [Slides](https://wafflebase.io/docs/slides/index.md) | PowerPoint (`.pptx`) | PowerPoint (`.pptx`), PDF (`.pdf`) |
| [Notes](https://wafflebase.io/docs/notes/index.md) | Markdown (`.md`, `.markdown`) | Markdown (`.md`) |
| [Board](https://wafflebase.io/docs/board/index.md) | A Miro board, with **New > Import from Miro…** | PNG, PDF (whole board or selection) |
| [Forms](https://wafflebase.io/docs/forms/index.md) | None | None. Responses are rows in the form's [response sheet](https://wafflebase.io/docs/forms/review-responses.md). |
| [PDF](https://wafflebase.io/docs/files/pdfs.md) | `.pdf`, stored as-is | Download the original |
| [Image](https://wafflebase.io/docs/files/images.md) | `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, stored as-is | Download the original |
| Other files | Any other extension, stored as-is | Download the original |

## Where to export

| Document | How to export |
|---|---|
| Sheet | Click the download icon (**Export**) in the header, then choose a format. Excel exports every tab; CSV exports the tab you have open. |
| Doc or note | Click the download icon (**Export**) in the header, then choose a format. |
| Presentation | Click the download icon (**Export**) in the header, then choose a format. It is unavailable while the deck has no slides. |
| Board | Click the download icon (**Download**) in the top-right corner of the canvas. |
| PDF, image, or other file | Click the download icon in the header (**Download PDF**, **Download image**, or **Download file**). |

On a phone, a sheet, doc, note, or presentation lists its formats under **Export** in the ⋮ menu (**More**) in the header. The board's **Download** button stays on the canvas.

Sheets, docs, notes, and presentations export from the editor in your workspace, not from a share link. Anyone who can open a board, including a viewer, can download it.

## Limits

| Limit | Value |
|---|---|
| Any uploaded file | 100 MB |
| Image file (including types stored as plain files, such as HEIC) | 25 MB |
| Each image inside an imported `.docx`, `.hwp`, `.hwpx`, or `.pptx` | 10 MB |
| CSV or TSV import | 40,000 cells, plus an overall size limit |
| Parquet import | 40,000 cells |
| Excel or JSON import | No cell limit |
| Markdown import | 4 MB, UTF-8 text |

A CSV or TSV file over its limit is cut short rather than rejected. The sheet keeps the rows that fit, and the upload shows `Only the first N rows were imported.` If even the first row is too large, the upload fails with a message such as `This file has too many columns to import`.

A Markdown file that is larger, or in another encoding, is kept as a stored file instead of a note.

A Parquet file over 40,000 cells is rejected before anything is imported.

## What import keeps

| File | Kept |
|---|---|
| `.xlsx` | Every worksheet as a tab, with values, formulas, merged cells, column widths, row heights, hidden rows and columns, and cell formatting: fill, borders, bold, italic, underline, strikethrough, font and font size, text color, alignment, and number format. Links and most simple [conditional formatting](https://wafflebase.io/docs/sheets/conditional-formatting.md) rules are kept. Bar, line, area, pie, doughnut, and scatter charts are kept as [charts you can edit](https://wafflebase.io/docs/sheets/charts.md). Pictures, shapes, comments, dropdowns and validation rules, filters, and frozen panes are kept too. |
| `.csv`, `.tsv` | The values, in one tab named after the file. A `.csv` can use a comma, semicolon, tab, or pipe between values; the separator is detected for you. |
| `.json`, `.jsonl`, `.ndjson` | One row per object, with the keys as a bold header row. A file can hold one object, an array of objects, or one object per line. |
| `.parquet` | The rows, in one tab, with the column names as a bold header row |
| `.md`, `.markdown` | The text exactly as written, in a note named after the file. Windows line endings are converted. |
| `.docx` | Paragraphs, headings, lists, tables, images, links, inline formatting, formatting from styles, headers and footers, and page size and margins |
| `.hwp`, `.hwpx` | Paragraphs, headings, text formatting (font, size, bold, italic, underline, strikethrough, color, highlight, superscript, subscript, letter spacing), alignment, indents, line and paragraph spacing, tables (merged cells, column widths, borders, cell fills), inline images, headers and footers, page breaks, and page size and margins. See [Hangul documents](#hangul-documents). |
| `.pptx` | Slides, text boxes, shapes, images, tables, charts, SmartArt, groups, theme colors, transitions, and animations |

When a `.pptx` needs fallbacks, the upload shows a warning that counts them, for example `Imported with 2 image(s) skipped.` Charts that can't be read appear as placeholders. An embedded object, such as an Excel sheet, shows as a picture, and its file goes back into the deck when you export it. Ink and 3-D models become pictures, and objects hidden in PowerPoint's Selection Pane are left out. TIFF, EMF, and WMF pictures are converted. Comments and sections are kept; reactions to comments and tasks are not.

Conditional formatting is kept for the rules Wafflebase has: empty, not empty, text contains, greater than, between, and date before or after a fixed day. Of a rule's format, bold, italic, underline, text color, and fill color are kept. Other rules are skipped, such as color scales, data bars, icon sets, formulas, and comparisons with another cell. So is a rule whose colors come from the workbook's theme, or one that Excel's **Stop If True** would hold back in a way Wafflebase can't match.

A link to a web or email address is kept. If the cell shows other text or a number, the cell becomes a [`HYPERLINK`](https://wafflebase.io/docs/sheets/functions.md) formula with the same label. Links to a place in the workbook, to a file, or on a cell with a formula are skipped. The upload shows how many rules and links were left out.

Comments keep their replies, dates, and resolved state. They show the author's name from the file and are marked as imported. Old-style notes become comments.

A dropdown that takes its options from cells is skipped, as are validation rules and filter conditions Wafflebase doesn't have, such as a filter by color or by top 10. A filter by year or month becomes a list of the dates in it. A sheet keeps one filter: its own, or that of an Excel table when it has none. Rows hidden by a filter that was left out stay hidden. Prompt and error messages of validation rules aren't imported. The upload shows how many rules, conditions, and comments were left out, and how many formulas were kept as values.

An Excel chart is skipped when Wafflebase can't draw its type, such as radar or waterfall, or when its data isn't one block of cells in one worksheet. The upload then shows how many were left out, for example `2 chart(s) that sheets can't show skipped`.

## Hangul documents

Wafflebase opens files made in Hancom Hangul (한글) as docs. These versions are supported:

| Format | Versions |
|---|---|
| `.hwpx` | HWPX (OWPML), the default format in Hangul 2014 and later |
| `.hwp` | HWP 5.x (Hangul 2002 and later), including distribution (배포용) documents |
| `.hwp` | HWP 3.x (Hangul 96/97) |

The file type is detected from the file's contents, so a renamed file still opens.

Import is best effort. When something can't be converted, the upload finishes with a warning that counts what was changed:

- Equations become plain text, such as `√(x+1)`.
- Drawing shapes, such as lines, rectangles, and arrows, become pictures. Text art becomes plain text in HWPX files and is dropped in HWP files. Image fills are left out, and a pattern fill becomes a solid color.
- Embedded OLE objects and charts are dropped. A chart stored as a WMF or EMF picture is kept as a picture.
- Text boxes become one-cell tables you can edit. In files from Hangul 3.x, they become ordinary paragraphs.
- Floating pictures keep their place. Floating tables and text boxes move into the body where they are anchored.
- Endnotes are added as text at the end. Footnotes stay footnotes, on their page.
- Multi-column sections become one column. Columns inside a table cell stay side by side.
- If there is a header or footer for both pages, ones for even or odd pages only are dropped.
- Images in formats that can't be converted, such as EPS, are left out. WMF and EMF pictures are converted to PNG.

Password-protected files can't be imported. The upload fails with `Password-protected Hangul documents can't be imported.` Save an unprotected copy in Hangul, then upload that.

> 본 제품은 한글과컴퓨터의 한글 문서 파일(.hwp) 공개 문서를 참고하여 개발하였습니다.

## What export keeps

| Export | Kept |
|---|---|
| Excel (`.xlsx`) | Every sheet tab, with values, formulas and their results, cell formatting, conditional formatting, links, number formats, merged cells, column widths, row heights, hidden rows and columns, frozen panes, charts, images, shapes, comments, validation rules, and filters |
| CSV (`.csv`) | The open tab as a plain grid, with values as they look on screen, hidden rows included |
| Word (`.docx`) | The full document, including tables, headers, and footers |
| Doc PDF (`.pdf`) | Paginated pages that match the page layout on screen |
| Hangul (`.hwpx`) | Paragraphs, headings, text formatting, lists, tables, images, page size and margins, headers, and footers. See [Export to Hangul](#export-to-hangul). |
| Doc as Markdown (`.md`) | Headings, lists, tables, links, images, bold, italic, and strikethrough |
| Plain text (`.txt`) | Text only, one paragraph per line, with table cells separated by tabs and images shown as `[image]` |
| PowerPoint (`.pptx`) | An editable deck with slides, sections, shapes, text, images, tables, comments, and the theme |
| Note as Markdown (`.md`) | The note's text exactly as written |
| Slides PDF (`.pdf`) | One slide per page |
| Board PNG or PDF | The whole board, or only the selected items |

Excel export leaves out tabs connected to a database or lakehouse. A pivot table, and a formula Excel doesn't have, are saved as the values they show. A message after the export lists what was left out.

Charts are Excel charts that read the same cells, so you can go on editing them. A few things look different or can't be written:

- A checkbox becomes a dropdown with TRUE and FALSE.
- A dropdown with a comma in an option, or with more than 255 characters in all, is left out. So is a rule that asks for a web address.
- A filter condition is left out when Excel would pick other rows with it. The rows it hides stay hidden.
- If a cell has several comment threads, Excel shows them as one.
- WebP images are converted to PNG, which Excel can show.

A cell that holds only a web or email address, or a `HYPERLINK` formula with a fixed address and label, becomes an ordinary Excel link. An address inside longer text stays text, because an Excel link covers a whole cell. In Excel, a "greater than" rule also highlights cells with text.

A text value in a CSV that starts with `=`, `+`, `-`, or `@` gets a `'` in front, so a spreadsheet app opening the file can't run it as a formula.

Exporting a doc to Markdown drops alignment, indents, line spacing, color, font and size, underline, superscript and subscript, merged and nested table cells, and headers and footers. A link that is not an ordinary web address is dropped, and its text stays. An image that is neither a web address nor embedded image data becomes the text `[image]`.

### Export to Hangul

A `.hwpx` export follows the published OWPML format. If something in the doc can't be written, a message after the export says what. To keep the original of an imported Hangul document, keep the file you uploaded: parts that import simplified stay simplified in the export.

## Fidelity notes

- `.docx`, `.hwp`, `.hwpx`, and `.pptx` import is best effort. Rare features, such as embedded objects and macros, may be simplified or dropped. Video and audio embedded in a `.pptx` play in the slideshow; media linked from the web is dropped, and its picture stays.
- If an imported file uses a font that Wafflebase doesn't have, a close substitute is shown.
- Exporting a file you imported keeps its structure and content, but the file is not identical to the original.

## Related

- [Upload files](https://wafflebase.io/docs/files/upload.md) to import a file.
- [Board export and import](https://wafflebase.io/docs/board/export-and-import.md) to download a board or bring one in from Miro.
- [Documents and notes on the CLI](https://wafflebase.io/docs/developers/cli/documents.md#notes) to import and export notes from a script.
- [Sheets on the CLI](https://wafflebase.io/docs/developers/cli/sheets.md) to export cells as CSV or JSON from a script.
