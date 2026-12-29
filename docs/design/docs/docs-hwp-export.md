---
title: docs-hwp-export
target-version: 0.7.5
---

# HWPX Export

## Summary

Export a Docs `Document` as `.hwpx` (OWPML, KS X 6101), the file format of
Hancom Hangul, from the Export menu and from
`wafflebase docs export <id> file.hwpx`. It is the counterpart of
[docs-hwp-import.md](docs-hwp-import.md), whose units and mapping it inverts.

**Opening the files in Hangul is unverified.** No copy of Hangul was available
during development. The writer follows Hancom's published object model and is
tested against it and against our own importer; neither proves that Hangul
accepts or lays out a file as intended.
Check that by hand before announcing
the feature.

### Goals

- Paragraphs, headings (outline levels with Hangul's own style names), run
  formatting, lists, tables, images, links, page breaks, page setup, headers,
  footers and page numbers.
- The API of `DocxExporter`: an image fetcher, progress, no DOM, no Canvas. The
  browser and the CLI run the same code.
- A report of everything left out or changed, shown after the export.

### Non-Goals

- Binary `.hwp`, which Hangul reads but no longer saves by default.
- Copying the layout to the line. Hangul measures with its own fonts and line
  breaker.
- `hp:linesegarray` (a layout cache) and `Preview/*` (thumbnails). Both are
  optional and Hangul recreates them.

## Proposal Details

### Code

`packages/docs/src/export/hwpx/`, exported from `@wafflebase/docs/hwp` and
`node.ts`, not from the main browser entry, so that it stays out of the editor
chunk.

| Module | Role |
| --- | --- |
| `index.ts` | `HwpxExporter.export()` → `{ blob, report }`; package parts |
| `section.ts` | Blocks → `section0.xml` |
| `tables.ts` | The id tables of `header.xml`, deduplicated |
| `map-style.ts` | Run, paragraph and cell formatting → shapes |
| `lists.ts` | Which numbering each ordered item belongs to |
| `images.ts` | Fetches each source once, sniffs its format |
| `report.ts` | Counters and their messages |

The section is written first, because writing it fills the header's tables.

### Format decisions

- **Ids.** Character and paragraph shapes, tab stops, fonts and styles count
  from 0; border fills, numberings and bullets from 1.
- **Units.** 1 px is 75 HWPUNIT, 1 pt is 100. Paragraph lengths are written
  twice in an `hp:switch`: physical in the `HwpUnitChar` case and doubled in
  the default, which older readers take at half.
- **Order.** Elements follow Hancom's OWPML model. `mimetype` is the first
  entry and is stored.
- **Line spacing.** Hangul's percentage is of the font size, ours of the font's
  single line, so the value is solved for the same pitch with the tallest font
  of the paragraph.
- **Broken lines.** `DASH` draws dots and `DOT` draws dashes, so the names are
  swapped, as in the importer.
- **Break rule.** `breakNonLatinWord` is named the wrong way round too:
  `KEEP_WORD` breaks between syllables.
- **Minimum space.** `BlockStyle.spaceSqueeze` is `condense`, in whole percents.
- **Cell diagonals.** `/` and `\` share one line in Hangul.
- **Headings.** Hangul numbers its outline. The section's outline numbering has
  no text, so that headings stay unnumbered.
- **Lists.** Hangul counts on for as long as the numbering stays the same. A
  list that starts over gets a numbering of its own, by the rules of
  `computeListCounters`.
- **Tables.** A table hangs on a paragraph. For one that may split between
  pages that paragraph is set in 1 pt, so that it adds no visible line. One
  that is kept together is placed as a character. The margins an import gave it
  (`authoredMarginTop`, `authoredMarginBottom`) are its outer margins, and a row
  of a `cellLayout: 'hwp'` table without a height is written as 0.
- **Header band.** Hangul's page margin and header height add up to our margin.
- **Links.** Only targets the importer's `safeHref` accepts become fields.

### What is lost

Reported: images that cannot be loaded or are not PNG, JPEG, GIF or BMP (the
app converts what the browser can decode, the CLI cannot), rotation of images,
first-page headers with content, page margins that change in mid-document (each
would need a section part of its own),
other links, capitals and text effects, list markers Hangul lacks, exact row
heights and rows that differ in splitting.

Not reported, because the result looks the same or nearly so: two diagonals of
a cell that differ both get the falling one's line, borders snap to
Hangul's widths, letter spacing to whole percents within ±50, and headings lose
no text but take Hangul's style names. On the way back through our importer a
title or subtitle
becomes a styled paragraph, a horizontal rule an empty one, a floating image stands in the
line, and tab stops and alternative text are not read.

### Sources and licences

Written for this repository, from the importer's knowledge of the format and
three references that were read, not copied: Hancom's
`hancom-io/hwpx-owpml-model` (Apache-2.0), `neolord0/hwpxlib` (Apache-2.0) and
`edwardkim/rhwp` (MIT, credited in the importer's `THIRD_PARTY_NOTICES.md`).
No copyleft code was read. The parameters of a hyperlink field are the one part
none of them spells out; they follow what files saved by Hangul carry.

### Risks and Mitigation

- **Exporter and importer share a misunderstanding.** A round trip would hide
  it, so the tests also assert on the package itself: entry order, child order,
  references, counts and units.
- **Hangul rejects or repairs a file.** Unverified, see above. The most likely
  places are hyperlink fields and the paragraphs tables hang on.
- **Bundle size.** The menu row loads its chunk when it is chosen.
