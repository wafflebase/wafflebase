# DOCX import fidelity: images, styles, lists, links

100 public DOCX files (50 Korean, 50 English, from docx-corpus) were run
through the importer and compared with an independent read of their XML.
Text survives; structure and formatting mostly do not. The files are
third-party documents and stay out of the repository.

## Baseline (documents affected out of 100)

| Problem | Docs |
|---|---|
| Import aborts on a WMF/EMF image (upload rejected with 400) | 5 |
| Font or size differs on >10 % of the text | 73 |
| Line spacing differs on >10 % of paragraphs | 80 |
| Lists imported as plain paragraphs (0 of 989 kept) | 52 |
| Link targets lost (0 of 152 kept) | 33 |
| Table-style borders lost | 24 |

## Result

Both importers measured with one revised script (it now resolves theme fonts
by language, table-style text and text labels, so its "before" differs a
little from the baseline above). Same 100 files; jsdom and xmldom agree.

| | Before | After |
|---|---|---|
| Imports that abort | 5 | 0 |
| Docs with font or size wrong on >10 % of the text | 74 | 0 |
| Docs with line spacing wrong on >10 % of paragraphs | 75 | 7 |
| Docs with paragraph spacing wrong on >10 % | 74 | 0 |
| List paragraphs with their marker | 0 of 989 | 989 (some as text) |
| Links kept | 0 of 152 | 152 |
| Docs that lose table-style borders | 23 | 0 |

"Before" rows count the 95 files that imported. The 7 left on line spacing use
`lineRule="atLeast"`. The script and the importer read the same specification,
so this shows agreement with the XML, not with how Word paints a page.

## Design

- **Styles** (`docx-styles.ts`): resolve docDefaults → table style →
  paragraph style chain → character style → direct formatting into one
  merged `w:pPr` / `w:rPr`, then reuse the existing mappers. Theme fonts and
  the East Asian font slot are resolved. Values are written onto the blocks,
  not into `Document.styles`: the DOCX exporter and markdown read blocks only.
- **Lists** (`docx-numbering.ts`): Word's counters are run at import. A label
  the model can count itself (`1.`, `(a)`, `iv)`) becomes a native list item
  with authored margins. One it cannot (`1.1`, `제1조`, `가.`) and any numbered
  heading keep the label as text, so the reader sees the right number.
- **Links**: external `w:hyperlink` and `HYPERLINK` fields, gated by
  `isSafeUrl`. Internal anchors stay plain text.
- **Images**: sniff bytes; convert WMF/EMF/BMP/TIFF through an injected
  converter; skip and count what cannot be shown. A failed upload of a
  supported image still fails the import, so the user can retry.

## Tasks

- [x] Failing tests for each of the four areas
- [x] Images
- [x] Styles
- [x] Lists
- [x] Links
- [x] Re-measure the same 100 files
- [x] Design doc
- [x] Verify, self-review (3 rounds), PR

## Out of scope

Floating images, text boxes, footnotes, page-number fields, conditional table
style formatting (header-row shading), and exporting lists and links to DOCX.
