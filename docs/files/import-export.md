# Import and export files

> Documentation index: https://wafflebase.io/docs/llms.txt

This page lists the file formats each editor can bring in and take out, what each conversion keeps, and the limits that apply.

Importing always creates a new document; it never changes an open one. To import, [upload the file](https://wafflebase.io/docs/files/upload.md). Exporting downloads a file and leaves the document unchanged.

## Formats at a glance

| Editor | Import | Export in the app |
|---|---|---|
| [Sheets](https://wafflebase.io/docs/sheets/index.md) | Excel (`.xlsx`), CSV (`.csv`), TSV (`.tsv`), JSON (`.json`, `.jsonl`, `.ndjson`), Parquet (`.parquet`) | None. Use the [CLI](https://wafflebase.io/docs/developers/cli/sheets.md) for CSV or JSON. |
| [Docs](https://wafflebase.io/docs/docs-editor/index.md) | Word (`.docx`), Hangul (`.hwp`, `.hwpx`) | Word (`.docx`), PDF (`.pdf`), Markdown (`.md`), plain text (`.txt`) |
| [Slides](https://wafflebase.io/docs/slides/index.md) | PowerPoint (`.pptx`) | PowerPoint (`.pptx`), PDF (`.pdf`) |
| [Notes](https://wafflebase.io/docs/notes/index.md) | None. Use the [CLI](https://wafflebase.io/docs/developers/cli/documents.md#notes) for Markdown. | None. Use the [CLI](https://wafflebase.io/docs/developers/cli/documents.md#notes) for Markdown. |
| [Board](https://wafflebase.io/docs/board/index.md) | A Miro board, with **New > Import from Miro…** | PNG, PDF (whole board or selection) |
| [Forms](https://wafflebase.io/docs/forms/index.md) | None | None. Responses are rows in the form's [response sheet](https://wafflebase.io/docs/forms/review-responses.md). |
| [PDF](https://wafflebase.io/docs/files/pdfs.md) | `.pdf`, stored as-is | Download the original |
| [Image](https://wafflebase.io/docs/files/images.md) | `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, stored as-is | Download the original |
| Other files | Any other extension, stored as-is | Download the original |

A Markdown (`.md`) upload is stored as a file. It does not become a note.

## Where to export

| Document | How to export |
|---|---|
| Doc | Click the download icon (**Export**) in the header, then choose a format. |
| Presentation | Click the download icon (**Export**) in the header, then choose a format. It is unavailable while the deck has no slides. |
| Board | Click the download icon (**Download**) in the top-right corner of the canvas. |
| PDF, image, or other file | Click the download icon in the header (**Download PDF**, **Download image**, or **Download file**). |

On a phone, a doc or presentation lists its formats under **Export** in the ⋮ menu (**More**) in the header. The board's **Download** button stays on the canvas.

Docs and presentations export from the editor in your workspace, not from a share link. Anyone who can open a board, including a viewer, can download it.

## Limits

| Limit | Value |
|---|---|
| Any uploaded file | 100 MB |
| Image file (including types stored as plain files, such as HEIC) | 25 MB |
| Each image inside an imported `.docx`, `.hwp`, `.hwpx`, or `.pptx` | 10 MB |
| CSV or TSV import | 40,000 cells, plus an overall size limit |
| Parquet import | 40,000 cells |
| Excel or JSON import | No cell limit |

A CSV or TSV file over its limit is cut short rather than rejected. The sheet keeps the rows that fit, and the upload shows `Only the first N rows were imported.` If even the first row is too large, the upload fails with a message such as `This file has too many columns to import`.

A Parquet file over 40,000 cells is rejected before anything is imported.

## What import keeps

| File | Kept |
|---|---|
| `.xlsx` | Every worksheet as a tab, with values, formulas, merged cells, column widths, row heights, hidden rows and columns, and cell formatting: fill, borders, bold, italic, underline, strikethrough, text color, alignment, and number format. Bar, line, area, pie, doughnut, and scatter charts are kept as [charts you can edit](https://wafflebase.io/docs/sheets/charts.md). |
| `.csv`, `.tsv` | The values, in one tab named after the file. A `.csv` can use a comma, semicolon, tab, or pipe between values; the separator is detected for you. |
| `.json`, `.jsonl`, `.ndjson` | One row per object, with the keys as a bold header row. A file can hold one object, an array of objects, or one object per line. |
| `.parquet` | The rows, in one tab, with the column names as a bold header row |
| `.docx` | Paragraphs, headings, lists, tables, images, links, inline formatting, formatting from styles, headers and footers, and page size and margins |
| `.hwp`, `.hwpx` | Paragraphs, headings, text formatting (font, size, bold, italic, underline, strikethrough, color, highlight, superscript, subscript, letter spacing), alignment, indents, line and paragraph spacing, tables (merged cells, column widths, borders, cell fills), inline images, headers and footers, page breaks, and page size and margins. See [Hangul documents](#hangul-documents). |
| `.pptx` | Slides, text boxes, shapes, images, tables, charts, SmartArt, groups, theme colors, transitions, and animations |

When a `.pptx` needs fallbacks, the upload shows a warning that counts them, for example `Imported with 2 image(s) skipped.` Charts that can't be read appear as placeholders. An embedded object, such as an Excel sheet, shows as a picture, and its file goes back into the deck when you export it. Ink and 3-D models become pictures, and objects hidden in PowerPoint's Selection Pane are left out. TIFF, EMF, and WMF pictures are converted. Comments and sections are kept; reactions to comments and tasks are not.

Excel font family, font size, hyperlinks, and conditional formatting are not imported.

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

- Equations become a text placeholder.
- Drawing shapes (lines, rectangles, polygons), embedded OLE objects, and charts are dropped.
- Text boxes keep their text, which moves into the body.
- Floating tables and pictures are placed inline where they are anchored.
- Footnotes and endnotes are added as text.
- Multi-column sections become one column.
- Headers and footers for even or odd pages only are dropped; the one for both pages stays.
- Images in formats a browser can't show, such as WMF or EMF, are left out.

Password-protected files can't be imported. The upload fails with `Password-protected Hangul documents can't be imported.` Save an unprotected copy in Hangul, then upload that.

> 본 제품은 한글과컴퓨터의 한글 문서 파일(.hwp) 공개 문서를 참고하여 개발하였습니다.

## What export keeps

| Export | Kept |
|---|---|
| Word (`.docx`) | The full document, including tables, headers, and footers |
| Doc PDF (`.pdf`) | Paginated pages that match the page layout on screen |
| Markdown (`.md`) | Headings, lists, tables, links, images, bold, italic, and strikethrough |
| Plain text (`.txt`) | Text only, one paragraph per line, with table cells separated by tabs and images shown as `[image]` |
| PowerPoint (`.pptx`) | An editable deck with slides, sections, shapes, text, images, tables, comments, and the theme |
| Slides PDF (`.pdf`) | One slide per page |
| Board PNG or PDF | The whole board, or only the selected items |

Markdown export drops alignment, indents, line spacing, color, font and size, underline, superscript and subscript, merged and nested table cells, and headers and footers. A link that is not an ordinary web address is dropped, and its text stays. An image that is neither a web address nor embedded image data becomes the text `[image]`.

## Fidelity notes

- `.docx`, `.hwp`, `.hwpx`, and `.pptx` import is best effort. Rare features, such as embedded objects and macros, may be simplified or dropped. Video and audio embedded in a `.pptx` play in the slideshow; media linked from the web is dropped, and its picture stays.
- If an imported file uses a font that Wafflebase doesn't have, a close substitute is shown.
- Exporting a file you imported keeps its structure and content, but the file is not identical to the original.

## Related

- [Upload files](https://wafflebase.io/docs/files/upload.md) to import a file.
- [Board export and import](https://wafflebase.io/docs/board/export-and-import.md) to download a board or bring one in from Miro.
- [Documents and notes on the CLI](https://wafflebase.io/docs/developers/cli/documents.md#notes) to import and export notes as Markdown.
- [Sheets on the CLI](https://wafflebase.io/docs/developers/cli/sheets.md) to export a tab as CSV or JSON.
