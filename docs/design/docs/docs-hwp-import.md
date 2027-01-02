---
title: docs-hwp-import
target-version: 0.7.5
---

# HWP / HWPX Import

## Summary

Import Hancom Hangul word-processor files — `.hwpx` (OWPML, ZIP + XML),
`.hwp` (HWP 5.0 binary, OLE2/CFB + deflate record streams, including
distribution documents) and legacy `.hwp` (HWP 3.x) — into the Docs
editor as an editable `Document`, the same way `.docx` import works today
(see [docs-docx-import-export.md](docs-docx-import-export.md)).

The importer is a hand-written, client-side TypeScript parser inside
`@wafflebase/docs`, mirroring the DOCX importer: no server-side conversion,
no copyleft dependencies, and untrusted bytes never reach the backend. It has
three front-ends (HWPX XML reader, HWP 5.0 binary reader, HWP 3.x binary
reader) that produce one shared intermediate representation (HwpIR,
`packages/docs/src/import/hwp/ir.ts`), and one IR → `Document` mapper.
Format coverage targets rhwp (MIT), which served as the reading reference
for record layouts alongside Hancom's published specifications.

### Why now

- Korean public-sector documents are overwhelmingly `.hwp`/`.hwpx`. Central
  government 온나라 has required HWPX since 2022, local governments since
  2026-05, the 공직자통합메일 blocks `.hwp` attachments since 2026-10, and
  Hancom announced (2026-11-24) HWPX as the default save format. The existing
  corpus is still mostly HWP 5.0 binary, so both are needed.
- Today an uploaded `.hwp`/`.hwpx` falls through `upload-kind.ts` to the
  generic `file` blob type: users can store it but not open or edit it.

### Goals

- Upload / drag-drop / CLI `docs import` of `.hwpx` and `.hwp` produces an
  editable `doc` with: paragraphs and runs (font, size, bold/italic/underline/
  strike, color, highlight, super/subscript, letter spacing), paragraph
  alignment / indents / spacing / line height, headings from outline levels,
  lists (once the DOCX importer gains list support, same mapping), tables
  (merges, column widths, borders, cell fills), inline images, page setup,
  default header/footer, page breaks.
- Same `ImageUploader` contract and progress callback as `DocxImporter`.
- A lossy-conversion `ImportReport` (pattern from the PPTX importer) so the
  UI can tell the user what was dropped (equations, shapes, OLE, footnotes…).
- Bounded, hostile-input-safe parsing (size/ratio/depth caps).

### Non-Goals

- Export: `.hwpx` has a writer of its own, see
  [docs-hwp-export.md](docs-hwp-export.md); binary `.hwp` has none.
- HWPML (`.hml`, the pre-OWPML XML format) — rare; revisit on demand.
- Password-encrypted documents (rejected with a clear error). Distribution
  (배포용) documents *are* supported: their ViewText is decrypted (the key is
  embedded in the file by design).
- Equations as editable math (they import as linear Unicode text; see
  [Equations](#equations)).
- Tables and text boxes with text beside, over or under them, and editable
  shapes. Simple drawing objects become pictures (see
  [Drawing objects](#drawing-objects)) and text boxes tables of one cell (see
  [Floating objects and text boxes](#floating-objects-and-text-boxes));
  anything else is reported as dropped.
- Endnotes as such (they go to the end), comments, track changes, fields other than page number
  (same non-goals as DOCX import).
- Pixel-exact layout parity with Hancom Office.

## Options Considered

| Option | Verdict |
|---|---|
| **A. Own TS parser, client-side (chosen)** | Fits the existing DOCX/PPTX/XLSX pattern (JSZip + DOMParser, `ImageUploader`, Node entry for CLI). All deps Apache/MIT. Cost: writing the HWP5 record reader. |
| B. `rhwp` (MIT, Rust→WASM, `@rhwp/core`) | Most complete OSS implementation (HWP5/HWPX/HWP3/distribution, very active, v0.9.x). But the npm WASM is ~30 MB uncompressed, the API is editor/renderer-oriented with no AST export, and it is pre-1.0 with fast churn. **Used as a reading reference** (MIT; ported logic is marked), not a runtime dependency. Re-evaluate if it ships a slim parser-only build with a JSON model. |
| C. LibreOffice + H2Orestart (GPL-3.0) server conversion → DOCX → existing importer | Two lossy hops (char spacing, line spacing, table borders, outline numbering), ~1 GB image, 1–5 s conversions, new sandboxed service, long LibreOffice CVE history. Keep only as a possible future fallback. |
| D. hwplib / hwpxlib (Java, Apache-2.0) backend | Mature models but adds a JVM to a NestJS stack and still needs our own mapping. Use as a **reading reference** for record layouts. |
| E. pyhwp (AGPL), hwp.js (dormant since 2020/2024), text-only npm converters (kordoc, unhwp…) | Rejected: license, maintenance, or styling loss. |
| F. Hancom DocsConverter / Synap / Polaris (commercial) | Best fidelity, but per-volume cost, vendor lock-in, and typically PDF/HTML output rather than an editable model. |

## Proposal Details

### Architecture

```
            ┌──────────── packages/docs/src/import/hwp/ ─────────────┐
 .hwpx ──►  │ hwpx-reader.ts   (JSZip + DOMParser)  ──┐              │
            │                                          ├─► HwpIR ──► │ hwp-to-document.ts ──► Document
 .hwp  ──►  │ hwp5-reader.ts   (cfb + inflate-raw)  ──┘              │        │
            │   hwp5-records.ts / hwp5-docinfo.ts / hwp5-bodytext.ts │        └─► ImportReport
            └────────────────────────────────────────────────────────┘
                                   │ images (BinData)
                                   ▼
                        ImageUploader (POST /images, or data: URL in CLI)
```

Public entry, parallel to `DocxImporter`:

```ts
// packages/docs/src/import/hwp/index.ts
export type HwpFormat = 'hwp' | 'hwpx';
export function sniffHwpFormat(buf: ArrayBuffer): HwpFormat | null;
  // D0 CF 11 E0 (CFB) + "HWP Document File" FileHeader → 'hwp'
  // PK + mimetype "application/hwp+zip" → 'hwpx'
export class HwpImporter {
  static async import(
    buffer: ArrayBuffer,
    imageUploader?: ImageUploader,
    onProgress?: (done: number, total: number) => void,
  ): Promise<{ document: Document; report: ImportReport }>;
}
```

Sniff by magic bytes, not extension (users rename files). Exported from
`src/index.ts` and the Node-safe `src/node.ts` (CLI uses the existing
`@xmldom/xmldom` DOM polyfill).

### Shared intermediate representation (HwpIR)

Both formats carry the same logical model: HWP5 `DocInfo` ≈ HWPX
`Contents/header.xml`, HWP5 `BodyText/SectionN` ≈ HWPX
`Contents/sectionN.xml`. The IR keeps ID-referenced tables so each reader
stays a thin decoder:

```ts
interface HwpIR {
  fontFaces: Record<Lang, string[]>;      // 7 language slots (Hangul, Latin, Hanja, …)
  charShapes: HwpCharShape[];             // height (1/100 pt), fontRef per lang, ratio, spacing, bold, italic, underline, strike, color, shade, super/sub
  paraShapes: HwpParaShape[];             // align, margins/indent (HWPUNIT), line spacing (type+value), spacing before/after, outline level, heading/numbering ref
  borderFills: HwpBorderFill[];           // 4 sides + fill color
  styles: HwpStyle[];                     // name, paraShapeRef, charShapeRef (개요 1..7 → heading)
  numberings: HwpNumbering[];             // for lists, later
  binData: Map<string, { ext: string; bytes: () => Promise<Uint8Array> }>;
  sections: HwpSection[];                 // pageDef (paper, margins, orientation), header/footer subLists, paragraphs
}
interface HwpParagraph { paraShapeRef; styleRef; runs: HwpRun[]; controls: HwpControl[]; breakBefore?: 'page' | 'column' }
interface HwpRun { charShapeRef; text: string }       // text already stripped of control chars
type HwpControl = HwpTable | HwpPicture | HwpEquation | HwpHeaderFooter | HwpUnsupported;
```

### HWPX reader (Phase 1)

- Unzip with JSZip, verify `mimetype`, read `Contents/content.hpf` (OPF
  manifest) for section order and BinData item ids.
- `header.xml` (`hh:` ns): `hh:fontfaces`, `hh:charProperties/hh:charPr`,
  `hh:paraProperties/hh:paraPr`, `hh:borderFills`, `hh:styles`,
  `hh:numberings`. Booleans are child elements (`<hh:bold/>`), not attributes.
- `sectionN.xml` (`hp:` ns): `hp:p[paraPrIDRef, styleIDRef] > hp:run[charPrIDRef] > hp:t`;
  `hp:secPr/hp:pagePr` for page setup; tables `hp:tbl > hp:tr > hp:tc`
  (`hp:cellAddr`, `hp:cellSpan`, `hp:cellSz`, `hp:subList`); pictures
  `hp:pic` → `hc:img@binaryItemIDRef`; `hp:header`/`hp:footer` subLists;
  `hp:equation` → `HwpEquation{script}`.
- Element and attribute names must be verified against real files (the
  research notes are partly secondhand) — fixtures first, mapping second.

### HWP5 reader (Phase 2)

- Container: SheetJS `cfb` (Apache-2.0) — new dependency, pure JS, small.
- `FileHeader`: signature, version, flags bit 0 = compressed, bit 1 =
  password (reject), bit 2 = distribution (Phase 4).
- Inflate: compressed streams are **raw deflate**. Use
  `DecompressionStream('deflate-raw')` in browsers; `node:zlib`
  `inflateRawSync` in Node; `fflate` only if we hit an environment without
  either. (`pako` is already in the lockfile transitively via JSZip, but do not
  rely on a transitive dep.)
- Records: 32-bit header = TagID (10 bits) | Level (10) | Size (12, 0xFFF →
  next u32). Build a tree by `Level`.
- `DocInfo`: `ID_MAPPINGS`, `FACE_NAME`, `BORDER_FILL`, `CHAR_SHAPE`,
  `PARA_SHAPE`, `STYLE`, `NUMBERING`, `BIN_DATA`.
- `BodyText/SectionN`: `PARA_HEADER` → `PARA_TEXT` (UTF-16LE, with inline
  control chars: char controls are 1 unit, inline/extended controls occupy 8
  units and must be skipped/linked to the next `CTRL_HEADER`) →
  `PARA_CHAR_SHAPE` (position → charShape id runs; split text into runs) →
  `CTRL_HEADER` children: `secd` (section/page def), `tbl ` (+ `LIST_HEADER`
  cell subLists), `gso ` with `SHAPE_COMPONENT_PICTURE` (picture → BinData id),
  `head`/`foot`, `eqed` (equation script), others → unsupported.
- References for record layouts: Hancom spec rev 1.3 (primary), hwplib
  (Apache-2.0) and hwp.js (Apache-2.0). Copy no code from AGPL/GPL projects.

### IR → Document mapping

| HWP concept | Docs model |
|---|---|
| Paragraph | `Block{type:'paragraph'}` |
| Style 개요 N / paraShape outline level N (N ≤ 6) | `heading`, `headingLevel` N |
| Bullet / numbering paraShape | `list-item` (`listKind`, `listLevel`) with its own margins (see "List indents" below) |
| charShape height (1/100 pt) | `fontSize` pt |
| fontRef (Hangul slot first, then Latin; the Latin one in a paragraph with letters and no Korean, Chinese or Japanese, if it names a Western face the editor has: `isWestern`) | `fontFamily` (Hancom 명조/바탕 faces → Noto Serif KR, 고딕/굴림 faces → Gothic A1, 돋움 and the fixed-pitch faces kept by name; see [Font substitution](#font-substitution)) |
| bold / italic / underline / strike / color / shade / super / sub | matching `InlineStyle` fields (heavy display faces also set `bold`; see [Font substitution](#font-substitution)) |
| Symbol-font private-use text (`U+F020–U+F0FF`, Hancom plane-15 symbols) | Unicode equivalents (`symbol-chars.ts`; see below) |
| Page-number position (쪽 번호 매기기) with side/prefix/suffix chars | synthesized header/footer paragraph `"- " + [page] + " -"` (see below) |
| char spacing (%) | `letterSpacing` (pt, percent × size) + `wordSpacing` (pt) for Hangul's half-em space (see [Character and space advance](#character-and-space-advance)) |
| char ratio (장평) | `charScale` (1 = normal) |
| align, left/right margin, indent, spacing before/after | `BlockStyle` (HWPUNIT → px: `v / 7200 * 96`) |
| line spacing percent / fixed | `lineHeight`; below the font size also `lineHeightPt` (see [Line pitch](#fidelity-rules-learned-against-rhwp)) |
| Hangul break unit (글자 / 어절) | `breakCjk` for 글자: HWP 5.0 `PARA_SHAPE` attribute 1 bit 7; HWPX `breakNonLatinWord="KEEP_WORD"` (Hangul uses the names the wrong way round, and the HWPX export follows it); HWP 3.x has no field, so justified paragraphs, as in Hangul's own conversion. The Latin unit (bits 5–6, `breakLatinWord`) is `breakLatin` for 글자; hyphenation is not kept |
| minimum space (최소 공백) | `spaceSqueeze`: HWP 5.0 `PARA_SHAPE` attribute 1 bits 9–15, HWPX `condense`; HWP 3.x has no verified field (see [Where a line is full](#where-a-line-is-full)) |
| Table, cellSpan, cellSz, borderFill | `TableData` (`colSpan`/`rowSpan`, covered cells `colSpan:0`, then `normalizeTableMerges`), `columnWidths`, `CellStyle` borders + background; line type → `dotted` (dot, circle), `dashed` (dash, long dash, dash-dot, dash-dot-dot), `double` (double and thin/thick stacks, width split in three), wave → `solid`; colour kept verbatim |
| Table page-break policy / treat-as-char | `TableData.keepTogether` / `TableRow.cantSplit` (see [Table page breaks](#table-page-breaks)) |
| Table width and place | shares of the text width (body or cell inside), so they add up to less than 1 for a narrow table; `marginLeft` from the paragraph's alignment (treat-as-char, after the spaces before it on its line) or the object position (floating), with the outer margins. Clamped into the text, but a table wider than the text keeps its width up to the edge of the paper. A floating table that starts below its paragraph's first line follows the paragraph |
| Table outer margin above / below | `marginTop` / `marginBottom` of the table block, with the line's own spacing (see "Room around a table" below) |
| Column grid | boundaries solved from cell widths left to right (`deriveColumnWidths`); where rows disagree most of them win, but the right edge is the widest row's, to which Hangul stretches the others |
| Nested table | same depth cap as DOCX (`MAX_TABLE_NESTING_DEPTH`), deeper → flattened |
| Text of a cell in columns (다단 inside a cell) | a nested table of one row without lines, a cell for each column (see [Columns in a cell](#columns-in-a-cell)) |
| Picture | `'\uFFFC'` inline with `style.image`, size from object extent; the description (`hp:shapeComment`) is `alt`, the angle (`hp:rotationInfo`, SHAPE_COMPONENT) `rotation` (see [Pictures](#pictures-turned-and-wide)); with `image.float` when it takes no room (see [Floating objects and text boxes](#floating-objects-and-text-boxes)) |
| Text box, or a group with one | table of one row with its frame, size, fill and margins |
| Line / rect / ellipse / arc / polygon / curve, or a group of only these | picture rasterized from the shape (see [Drawing objects](#drawing-objects)) |
| Header cells of a table that repeats them | `TableRow.repeatHeader` of the first rows (official PDFs repeat them on every page the table is on). In HWP5 bit 2 of the table's attributes says so for the title cells, bit 2 of the cell's flags |
| Empty paragraph with a line under it and no other | `horizontal-rule` |
| Equation | linear Unicode text in the run's style, top-level scripts as superscript/subscript runs + report (see [Equations](#equations)) |
| Section pageDef | `PageSetup` through `resolvePageSetup` (clamps hostile values) |
| Header/footer (both/odd page) | `Document.header`/`footer`; the last control of a kind wins (see below). Without one for both, `evenHeader` / `evenFooter` hold that of the even pages, empty where they have none |
| 감추기 on the first page | `firstHeader` / `firstFooter` with what is left (see below) |
| Master page (바탕쪽) text boxes | header, when the section has no header with content, placed where the box sits (see below); otherwise reported |
| Page break | `page-break` block. The first paragraph of a section asks for no second one, and one that starts a page with nothing on it, at the end of a document without header or footer, is left out with that page: the official PDFs of such forms do not have it |
| Later section with other top or bottom margins on the same paper | `pageTop` / `pageBottom` of its first block, header and footer areas included, as in the DOCX import (`import/section-margins.ts`) |
| Later section with other side margins on the same paper | its blocks are set in from the text of the widest section (see below) |
| Later section with the paper turned | `pageOrientation` and its four margins on the first block, see [docs-footnotes-sections.md](docs-footnotes-sections.md) |
| Footnote | `Document.footnotes` and a reference in the text; spacing and `)` from the section's footnote shape |
| Later section with other paper, or a header or footer at another height or width | the first section's; report (`sectionsMerged`) |

Shared unit helpers go in `units.ts` (`hwpUnitToPx`, `hwpHeightToPt`).

### Fidelity rules learned against rhwp

Checked by rendering samples side by side with rhwp's SVG export:

- **Cell padding.** A cell uses its own margins only when "안 여백 지정"
  is on (HWP5 LIST_HEADER flag bit 0, HWPX `hasMargin="1"`); otherwise
  the table's default inner margin applies. The side margin becomes
  `padding` and the vertical one `paddingY`, each the mean of its two
  sides: HWP row heights are line height + top + bottom margin, so the
  sum must be kept and the side margin must not reach them. A margin below
  nothing (HWPX writes −1 as `4294967295`) is none.
- **Strikeout.** Hangul writes `<hh:strikeout shape="3D">` on charPrs
  whose strikeout is *off*; only the 13 real line shapes enable it.
  (HWPX `DOT` is the long dash and `DASH` the dotted line, as in rhwp.)
- **Paragraph units.** HWP5 ParaShape margins, indent and spacing (and
  non-percent line spacing) are stored at 2× HWPUNIT; an odd value
  counts characters of the base style's size (rhwp
  `para_margin_hwpunit`). `rhwp dump` prints the stored 2× values;
  its layout (`dump-pages`, SVG) halves them as the importer does.
- **Margins below 0.** Hangul lets a paragraph start left of its cell and end
  right of it, and breaks its lines for that width. Both margins keep their sign.
- **Justify.** HWP runs split wherever the char shape changes, often
  mid-word. The editor's justify now stretches only word gaps
  (whitespace on either side of a run boundary), falling back to every
  run boundary on a line without spaces.
- **Table cell text** now paints `letterSpacing` and super/subscript like
  body text; layout already measured them, so tight 자간 overlapped.
- **Indents in narrow cells.** Forms set hanging indents wider than the cell.
  In `cellLayout: 'hwp'` tables a line left without room for two characters
  starts where the first one does, or as far right as leaves that room
  (`fitIndents`); the stored indents stay as they are. The right margin gives
  way first: it never takes the room for two characters.
- **Text in cells.** Read off the official PDFs of 20 government forms:
  a label stacks one character per line in a column with room for one; aligned
  text, filled lines too, ignores the letter spacing after its last character
  (at −5.5 pt a divided label otherwise ends 5 pt past its margin). In filled
  lines that is the author's spacing alone, not what stands in for a narrower glyph; a justified
  line that ends in a manual break keeps its natural spaces; paragraph spacing counts except below the last paragraph;
  a merged cell's lines run on past its row borders. All follow
  `cellLayout: 'hwp'`. In the body a line of `hangulWidths` text that ends in a
  manual break is not stretched either (109 of 116 lines in 44 PDFs end short).
- **Where a line ends.** Read off the line ends that public files record, for
  `hangulWidths` text (`canBreakBefore` with `'hangul'`, `wrapBlanks`):
  - Never before `·` (0 of 670), unless a space is before it. `ㆍ` and `‧` may
    start a line.
  - After a fixed-width space, after a hyphen between digits and between `∼` and
    a digit. `~` does not break (one case each way).
  - Two spaces hang past the end. Each further one stays only if it starts
    inside the line, and the rest go on the next line, also where no text
    follows (60 of 62 runs). The text before them is still the last of its
    paragraph and is not justified (`endsText`).
  - Text in 맑은 고딕 may be 0.26 px too wide: it stays up to 19 HWPUNIT and wraps
    from 31. In the other faces 4 units are forgiven; no other value or rounding
    of widths does better there.
- **Divided text** (나눔, `justifyKind: 'divide'`). It is justified text whose last
  line is filled too, between its words: "성 명" reaches both sides of its cell.
  Without a space it stays as it is, and spaces at its end take the room
  themselves. Measured in the official PDFs of 12 forms. DOCX has no such
  alignment, so its export is plain justified text.
- **Fields to fill (누름틀).** The hint in one nobody has filled is on the screen
  only, so it is left out. HWP 5.0 says by bit 15 of the field's attributes, and
  HWPX by `dirty`, that someone has typed in it.
- **List numbers** (`list-numbers.ts`). Hangul counts by the numbering a
  paragraph refers to, through plain paragraphs and tables between two items:
  "1, 2, 가, 나, 3, 4". A list that starts over has another numbering, with a start
  of its own. The editor ends a list at every paragraph that is none of its
  items, so an item it would number wrongly gets `marker.numbering` and
  `marker.startAt`; all others are left as they are. Of 613 public forms three
  need it. Where a list starts over at the very `startAt` of the one before it,
  with items of a third in between, it goes on counting: the marker has no way to
  tell the two apart. The look is still the editor's (`1.`, `a.`, `i.`; in a cell `1.`), not
  the format of the file.
- **List indents.** Hangul adds no indent per level. The importer keeps the
  paragraph's margins (`marker.marginLevel`). It starts the text of the first
  line half an em after the marker, whatever the indent: 1 em after the left
  edge of `-`, 1.5 em after that of `■` or `▪` (199 of 201 items in 42
  documents). "1." is taken at 1.4 em, each further digit at half an em. A
  hanging indent of the file is for the lines after that, so the first one has
  `marker.textRoom`; without one they start below its text, and a wider number
  pushes the text. A file that turns
  the gap off is not detected. The bullet itself is kept in `marker.char`.
- **Deflate tails.** Chrome's `DecompressionStream` drops everything a
  failing write had decoded when junk follows the final block (HWP 3.x
  bodies, AES-padded distribution streams). The decoder replays the
  failing chunk byte by byte, which loses nothing. HWP 3.x keeps its
  pictures at the very end of the body, so before this fix every HWP 3.x
  image was lost in the browser while the Node corpus run looked clean.

- **Table heights.** Hangul's stored cell heights are exact results, so
  tables set `TableData.cellLayout: 'hwp'` (see
  [docs-tables.md](docs-tables.md#computation)): no 20 px row floor, no
  line gap after a cell's last line (rhwp: "뒤에 줄이 없으면 줄간격은
  제외한다"; a cell with no blocks trims its placeholder line too), and
  merged cells do not grow their rows. Where they must, the cells that end
  higher up settle their rows first, the shorter ones before. Empty
  paragraphs keep their own char shape (`HwpParagraph.charShapeId`):
  spacer cells hold 1 pt empty paragraphs whose style says 10 pt. On the
  sample this took the 12×9 table from 346 px to 226.6 px (Hangul 226.5)
  and the 1×1 title from 80.2 px to 70.4 px (Hangul 70.4), and the table
  is back on page 1.

- **Rows without a height of their own.** A stored height of 0 means "as low as
  the content", so such a row has none in the model and no floor. A row may also
  be lower in its own cells than a merged cell asks for: `map-table.ts` gives the
  last row of the merged cell what the others leave of its height
  (`growRowsToMergedCells`). Some of these heights are out of date and far too
  great, and what tells them apart is how high the rows had grown when Hangul
  laid the file out. That is read from the line records (HWP5 `PARA_LINE_SEG`,
  HWPX `hp:linesegarray`) as `HwpParagraph.laidOutBottom`, which serves this
  only. A row that adds nothing to the merged cells over it gets 0.01 px, as none
  would leave it the editor's 20 px. Without the records, as in HWP 3.x, our own export and files of other writers,
  the rows stay as stored, and only one that no cell has to itself gets what is left. With this rule the records give the stored height of the table
  within 1 px for 64 of the 67 tables of the 30 forms measured.
- **Line pitch.** Hangul's pitch is a share of the text's size, whatever the
  face. `lineHeight` is solved for the first of the paragraph's tallest runs, so
  the layout measures every line of a `hangulWidths` paragraph with that run's
  face (`tallestStyle`, `view/layout.ts`); a second face with a higher single
  line used to spread its lines. A multiple is never laid out below the font
  size, so a pitch below it (90 %) is also stored as `lineHeightPt`. The baseline
  of such a line stays 85 % of the text size down (all 1,914 recorded), below
  the line itself when the pitch is that small. The gap of
  a percentage is a whole multiple of 4 HWPUNIT (`percentPitchPt`; all 19,120
  line records measured).
- **Paragraph mark.** It is one more character of the last line, and raises it
  when larger than the text (`markFontSize`; 201 of 201 records).
- **Line of a picture or table.** It is as high as the object, and the gap below
  is that of the largest text of the paragraph, mark included. Below 100 % the
  gap is negative: the next line comes up over the object.
- **Top and bottom of a page.** A line fits where its text does; the gap below
  may go over the end, and a pitch below the text size does not make it lower.
  The space before a paragraph is kept at the top of a page. The import sets
  `spacingOverflow` for this, so documents stored before keep their pages. A
  header or footer taller than its area runs into the body, which does not move
  (`hangulPaging`, `pushPageMargins`); one that is only a table or a text box is
  known by the text in it. With 빈 줄 감추기 (HWP5 `secd` bit 19,
  HWPX `hideFirstEmptyLine`) up to two empty paragraphs that would start a page
  take no room at the end of the one before (`hideAtPageTop`).
- **A footer taller than its area.** It starts at the top of the area and runs
  down towards the edge of the paper (21 of 21 in official PDFs), where one that
  fits stays at the bottom (`layoutRegions`). Neither the page nor a PDF export
  cuts it at its area.
- **Room around a table.** A treat-as-char table is a character of its
  paragraph: its line is as high as the table with its outer margins, and has
  the paragraph's line gap below, except at the end of a cell. The importer
  writes that to the table block's `marginTop` and `marginBottom` (`tableRoom`),
  with the paragraph's spacing when it holds no text. A floating table has its
  outer margins and its offset from the paragraph (see
  [Floating objects and text boxes](#floating-objects-and-text-boxes)). The
  layout keeps the room above at the top of a page too.
  A paragraph of several tables or text boxes has its spacing once, above the
  first and below the last. A line break right after a table ends the line the
  table is on, and one before it the line above: neither has a line of its own,
  except when the paragraph ends there and its mark is alone on the next line.
  Beside a table wider than its line, spaces and controls that show nothing (a
  bookmark, a header) have a line of their own, which is added to that room; the
  definitions of the section and its columns do not count.
- **Caption of a table.** Hangul makes one box of the two, with the caption's gap
  between them, so the room around the table goes around both and the last line
  of the caption has no gap (45 tables of 15 documents). One above keeps with its
  table. A caption at the left or right is put below.

- **Trailing table.** In Hangul a table is a character of its host
  paragraph, so nothing follows one that ends the document. The importer
  still appends an empty default paragraph for the caret, and statutory
  forms whose table fills the page got a blank last page from it.
  Pagination now lets that paragraph hang into the bottom margin while it is
  empty and last. The file's own empty last paragraph is treated the same.
  Where the margin is lower than the line, it comes up over the end of the
  table; a click there is still one in the table.

- **Picture as the fill of a cell** (`fillCells`). Ministries set their
  letterhead so. The model has no such fill: it becomes a picture behind the text
  of the cell's first paragraph. Its place and size come from laying the finished
  table out, not from the file, whose text may be of another height. It does not
  follow a cell that is edited to another size. Only one stretched to the
  cell (57 of 58 in the corpus); a tiled one is left out.
- **Logo in the top margin** (`inTopMargin`). One that text goes above and below,
  but that ends above the first paragraph of its page, takes no room.
- **Cell without a border fill.** It has no lines and no fill in Hangul, also
  where the table names one, which is not a default for its cells.

- **Spaces beside a table.** In a paragraph of only a treat-as-char table and
  spaces, the spaces are on the table's line, so they are dropped. As
  paragraphs of their own they pushed tables that fill a page to the next one.
  The same goes for a group of pictures, such as the licence mark that ends
  many press releases: it is a block of its own here too.

- **Header/footer replacement.** A later header/footer control of the
  same apply kind replaces the earlier one, even when it is empty (rhwp
  `ActiveHeaderFooter::accumulate`). The mapper keeps the last `both`,
  else the last `odd` and `even`; replaced controls are not reported, and the
  even/odd notice counts one per other page kind that still has content.
- **감추기.** A paragraph can hide the header, footer or page number of its page
  (`pghd`, `hp:pageHiding`), and a section those of its first page
  (section-def bits 0, 1 and 5, `hp:visibility`). The model tells only the
  first page from the others, so what page 1 hides goes into `firstHeader` /
  `firstFooter`; its end is the first page break, or the line that starts
  higher than the one before it. Covers of reports do this (3 of 400 files);
  the later pages 12 files hide something on keep it.
- **Side margins of sections.** The document has one page setup. Its side
  margins are the smallest of the sections on its paper, and the paragraphs,
  tables and page-placed pictures of a section with wider ones move in by the
  difference, so that lines break and tables end where they did (6 of 400
  files). A section with the paper turned has margins of its own.
- **Master pages.** HWP5 stores 바탕쪽 as LIST_HEADERs under `secd`
  (section-def bits 29/30/31 name both/even/odd and the lists are stored
  in that bit order, so even precedes odd; a bit/list count mismatch falls
  back to both, odd, even; 0×0 lists are not master pages); HWPX
  references `masterpageN.xml` parts from `hp:secPr`. A part referenced
  more than once in a section is read once, and a section keeps at most
  `maxMasterPages` (8) master pages; the rest are reported without being
  read. The model has no page layer, so the text of the chosen master
  page's text boxes stands in for an empty header (the same text near the
  top of every page). Other master pages with content are reported;
  master pages bound to the last page or page N get their own notice
  (`pageMasterPagesDropped`), since the model has headers for the first,
  even and other pages only, and this import fills just the last.
- **Master text placement** (`master-page.ts`). Readers keep a floating
  object's position (HWP5 common attr bits 3–12 and the signed offsets,
  HWPX `hp:pos`) and a text box's frame (inner margins, vertical
  alignment, outline, fill: the HWP5 text-box LIST_HEADER and shape
  component, HWPX `hp:drawText`/`hp:textMargin`/`hp:lineShape`/
  `hc:fillBrush`). The mapper resolves the box on the first page as rhwp
  does for master pages (paper = the sheet, page = the body box, column/
  paragraph = the body horizontally and the paper vertically; the first
  page is odd, so inside/outside read as left/right), then:
  - *x*: the header band spans the body width with only a left indent,
    so left/justified text gets `marginLeft` = the box's text edge less
    the band's left; centred text gets the indent that centres
    `[band left + indent, band right]` on the box's text centre; right
    text stays right when the box reaches the band's right edge. A centred
    box left of the band's centre, or a right-aligned box short of the
    band's right edge, falls back to left alignment at the box's text
    edge (there is no right indent).
  - *y*: Hangul's first baseline (box top/middle/bottom of the inner area
    by the box's vertical alignment, the text block's height from each
    paragraph's line pitch, the baseline at 85 % of the first line's
    height) minus the docs layout's first baseline (block top margin plus
    the font's `above` share of a single line) becomes `marginFromEdge`.
    Only a box whose text starts above the body top moves the edge; one
    lower on the page keeps the default edge.
  - The box's outline or a non-white fill has no `BlockStyle` equivalent
    (no paragraph border or shading): counted as `textBoxesFlattened`.
  On the reference sample (a 268.8 × 42.2 px notice box at (263.05,
  33.03) px) the header line lands at baseline y 58.80 px against rhwp's
  58.80 px, with its centre ~0.2 px from rhwp's.

- **Symbol characters** (`symbol-chars.ts`). Hangul stores a character
  picked from a symbol font as `U+F000 + code` (the Windows symbol-font
  convention), often under an ordinary Korean face: the sample's
  "신고·신청서" stores U+F09E under 한양중고딕. Web fonts have no glyph
  there, so the mapper decodes each run's text: a run whose face (symbol
  slot first, then Latin, Hangul, user) is `Symbol` uses the Adobe Symbol
  table; `Wingdings 2/3` and `Webdings` keep the codes; every other face
  uses the Wingdings table (rhwp `map_pua_bullet_char`, checked against
  Hancom output; 0x9E → "·"). Hancom's own plane-15 symbols in that table
  (`U+F0854` 『, `U+F080F` ─ …) are decoded for every face. Codes not in a
  table are kept as stored, not guessed, and not reported.
  U+F012B, the seal mark of forms ("인" in a circle), becomes ㊞, and so does
  U+F00E1, the same in a square, and U+F0099. U+F0095, before a postal code, is
  ㉾. U+F0035 and U+F0036 are ↑ and ↓, U+F0039 and U+F003B the heavier ⬅ and ⬇,
  U+F0852 and U+F0853 “ and ”. U+F02CE–U+F02D6, 1–9 in white on a black
  square, become ❶–❾, the nearest Unicode has. U+F02FC becomes ►.
  U+F02B0–U+F02C4 are the numbers 0–20 in a box (rhwp `boxed_pua_number`).
  Unicode has them only as digits with U+20DE, which no font of ours joins, so
  `drawnPieces` marks them and the canvas and PDF painters draw the box and
  the smaller digits in 1 em, as Hangul does. The digits stay text.
  Circled numbers of two digits (글자 겹침) are stored as a tens and a units
  character, U+F0289–U+F0291 and U+F0292–U+F029B, and become ⑩–㊿. Some files
  have U+A289–U+A29B for them; only a pair of those is read so. Unicode has no
  51 and on: they are digits with U+20DD, drawn in a circle like the boxed ones.
  Two digits in a box are U+F02BA–U+F02C2 and U+F02C3–U+F02CC. In a pair the tens
  have the shape, and the units may come first (one form prints U+F028A U+F02C6
  as ㉓ and U+F02CC U+F02BF as a boxed 69).
- **Tab stops.** A paragraph with a tab gets Hangul's stops, every 40 pt from the
  cell's or column's inner left edge, and those of its tab definition (HWP5
  `TAB_DEF`, HWPX `hh:tabPr`; places are stored doubled, like margins). The
  automatic stop at the right edge (attribute bit 1, `autoTabRight`) is one
  more right stop there. The automatic left stop and another default distance
  are not read. Word also stops at the hanging indent; Hangul does not, so
  `tabRuler` leaves that stop out of `hangulWidths` paragraphs.
- **글꼴에 어울리는 줄 높이** (HWP5 para-shape bit 22, HWPX `fontLineHeight`)
  makes a line as high as its font. Of the faces in our forms only 맑은 고딕 is
  not 1 em (1.332, from Hangul's own `LineSeg` records), so the pitch is scaled
  for it, and so are the height of the last line of a text box and its baseline
  (1.089 em down). The last line of a table cell still counts 1 em.
- **Dingbat arrows** (`➔`, `⬅` and their like, typed or decoded). No Korean face has
  them. Hangul takes them from a symbol font, 1 em wide, and our chains found
  them in a fixed-pitch one, half as large. They get a run of their own in
  `Noto Sans Symbols 2`.
- **Cell diagonals.** A border fill keeps the *shape* of its diagonals (HWP5
  attribute bits 2–4 for `/`, 5–7 for `\`; HWPX `hh:slash`/`hh:backSlash`
  `type`) apart from their *line* (type, width, colour; `hh:diagonal`), and
  both must be set: real forms keep the shape of a diagonal that was turned
  off, with line type 0. HWP 3 has one byte (1 = `\`, 2 = `/`, 3 = both).
  Bent diagonals and several lines from one corner become the plain one; a
  center line (중심선, bit 13) is dropped and reported.
- **Cell zones** (셀 구역; HWP5: a list at the end of the TABLE record, HWPX
  `hp:cellzoneList`). A zone lays a border fill over a range of cells; its last
  address names a cell, whose span counts. The mapper resolves it to the cells:
  its lines replace theirs around the range, on both sides of the edge, and a
  side of type none changes nothing (rhwp `apply_cellzone_border_fill`). Its
  fill goes to covered cells without one. A diagonal over a whole zone is
  dropped. HWP5's field order (rows first) is rhwp's; no file of ours has one.
- **Room of the page number.** The synthesized footer is marked as Hangul text,
  so it takes no room of the body, unless the bottom margin of some section
  could not hold its text. On a page with a low bottom margin a footer of such
  text starts at the end of the body (`footerFromEdge`), not over it. Any other
  footer still pushes the body up.
- **Page-number decoration.** The 쪽 번호 매기기 control carries the number
  format and decoration characters: HWP5 `pgnp` (표 149: WCHAR user
  symbol, prefix, suffix, dash after the attribute word), HWPX
  `hp:pageNum sideChar`, HWP 3.x position-control formats 3–5 (dashed
  arabic/roman). Hangul draws it at the end of the area whatever a footer of
  the file has there; the import puts it on a line below that text, unless
  that shows a page number itself. The synthesized paragraph draws the prefix
  and suffix against the field and the dash one space out, as rhwp and
  Hangul do: `- 1 -`. NUL or blank characters mean none. The number
  format (roman, circled, Hangul) is dropped: the model's page-number
  field paints decimal only.

Known gaps: a floating table or text box takes room of its
own where Hangul sets text beside, over or under it, since only pictures float
in the model (each reported); the caption of a floating picture is a paragraph
after its text; a header, footer or page number hidden on a page other than the
first is shown; multi-column sections are flattened
into the flow (reported).

### Pictures, turned and wide

- **Turned.** The size of the object is that of the box the turned picture
  takes, clockwise about its middle, and `ImageData.width` / `height` are the
  same box, so layout knows nothing of the angle. `drawCropped` and the PDF
  painter turn the picture in it. A negative height in the shape's current size
  is no flip: the PDFs show those pictures upright.
- **Wider than its line.** Hangul keeps the size (60 of 400 files, never shrunk
  in their PDFs). The picture starts where the line does, whatever the
  alignment, and runs over to the right: the paragraph gets a negative
  `marginRight`. In a table it is cut at the edge of the cell, which is a
  `cropRight` here. Beside text in one paragraph it is still made to fit.

### Floating objects and text boxes

`objects.ts` says where an object goes and `HwpMapper.mapParagraph` puts it
there. The rules are read off the layouts Hangul stored in 241 press releases
with their PDFs; the readers keep the text wrap, stacking order, outer margins
and "keep on the page" flag of each object, and where the lines of a paragraph
were laid out (`HwpParagraph.laidOut`, a hint that may be stale).

| Text wrap | In the document |
|---|---|
| 자리차지, above and below | A block of its own. In a paragraph without text the next one starts at the offset, height and outer margins of the object, or at the end of the empty line when that is lower. With text it stands above the text, or below when the first line ends above its offset. A line of no height takes no room |
| 글 앞으로 / 글 뒤로, or placed from the page | `image.float` in the paragraph, the lower in the stack first. Tables and text boxes cannot: as above, counted as `floatingObjectsInlined` |
| 어울림, beside | As 자리차지 when it leaves less than 16 px on both sides (Hangul set text in 23 px, not in 9), or when nothing was laid beside it. Else `image.float`, and the paragraphs Hangul laid beside it are indented as it did. The empty lines beside a table are dropped, since the table takes their room |

- **Pictures of one paragraph.** The lowest one is the line of a paragraph no
  higher than it, and the others float from there, so they keep their places
  whether they overlap or not.
- **Pictures of a paragraph with only a table.** A line of next to no height
  before the table has them, and is kept with its first row. Those placed from
  the page are on the page of the paragraph's line. Below a table with text above
  and below (자리차지) that is the page the table ends on, so their line comes
  after it: the arrowheads of two procedure charts were printed on the page
  before.
- **A picture in a cell placed from the paper.** A float counts its x from the
  text of its cell, and Hangul from the paper. Where the cell is, only the
  layout knows (centred and nested tables, shares of a width), so the paragraph
  is laid out once and the x corrected (`fromTheirCells`). The emblem in the
  corner of two petition forms was printed 21 mm too far right.
- **Kept on the page.** An object that would end below the text area moves up
  until it does not.
- **A text box at the end of a page.** One that need not stay in the text area,
  and has no text beside it, is on the page of its line and hangs into the
  bottom margin, while the next paragraph starts a page (14 of 14 boxes). The import keeps the height of that
  line (`TableData.anchorHeight`), and pagination leaves the box there unless
  it would run off the paper. A box whose line is only a table stays where the
  paragraph starts, and the table moves on.
- **A box within a line of text.** A treat-as-char box of one cell, no higher
  than two lines and no wider than half of one, becomes a run with its fill,
  padded with no-break spaces to its width (`labelInText`). A table there would
  break the line twice. Its frame is lost. One that holds only a picture is that
  picture (`onlyPicture`). A drawing in the line takes the size of its shape, not
  that of the picture with its outline (`withoutOutline`).
- **After a table with text above and below.** The table starts above the spacing
  of its own paragraph, which the recorded line is below. The line after it
  starts at its bottom: the spacing above that line does not add to it (10 of
  10 recorded places).
- **Drawings over an empty cell.** Authors leave an empty cell as wide as the
  table and float a chart over it. The drawing becomes the content of that cell
  (`intoEmptyCells`) instead of a block that takes its room again.
- **A box over the free end of a line of pictures** (`boxBesidePictures`) is one
  group with them, when it stands to the right of all and within their height.
- **A table over the free end of the next paragraph's pictures**
  (`tablesBesidePictures`). A row of two cells holds the pictures and the table,
  which would take its height once more above them. It may start up to 6 px over
  the last picture, and is moved off it. Only in the body, for a table that is
  alone with its text, and pictures without margins, spacing or a number.
- **Empty lines above a table.** A table with text above it may start further
  down than that text ends. The empty paragraphs after it that fit in between
  stand there, by the lines of the file where it has them.
- **Room of a picture line.** It is as high as the picture plus the pitch less
  the font size (76 of 82 lines). In `hangulWidths` paragraphs the layout adds
  that gap in full; it may hang into the bottom margin, and the last line of a
  header or footer has none (`endAtPicture`).
- **Text box.** A table of one cell with the size, frame, fill, inner margins
  and vertical alignment of the box. Its text is edited in place, and it grows
  with it.
- **Group.** The box of a member is its own size put through its rendering
  matrix (`memberBox`): the size stored with it is the one from before the group
  was resized. Pictures go where they are in the group. With text boxes the
  group is a table, mostly of one row, with the pictures and frames behind the
  text.
  Boxes that overlap from left to right share a column (`textColumns`), the
  others have one of their own, so that a flow chart of two columns is no taller
  than Hangul's. A box under several columns would make one of them, so it
  starts a row of its own (`textRows`). Text boxes and pictures side by
  side on one line are treated as a group too.

### Drawing objects

Simple drawing objects (그리기 개체) are drawn, not dropped. The readers
decode each primitive into format-neutral paths on `HwpShape.drawing`
(`HwpDrawItem[]`, HWPUNIT, in the displayed box with the rendering
matrix — scale, rotation, flip — already applied); `drawing.ts` holds the
shared geometry (matrix composition, rectangle with rounded corners,
ellipse and quarter arc as béziers, polygon, rhwp's curve smoothing) and
HWP's packed line attribute (line type, arrowheads).

| Source | Decoded |
|---|---|
| HWP 5.0 `gso ` | `SHAPE_COMPONENT` rendering matrices, line info (colour, width, type, arrows) and fill (solid colour; a gradient's first colour), plus the LINE / RECTANGLE / ELLIPSE / ARC / POLYGON / CURVE record |
| HWPX | `hp:renderingInfo`, `hp:lineShape`, `hc:fillBrush` and the primitive points (`hc:pt0..3`, `center`/`ax1`/`ax2`, `startPt`/`endPt`, `hc:pt`, `hp:seg`) of `rect`, `ellipse`, `arc`, `line`, `connectLine`, `polygon`, `curve` |
| HWP 3.x | each object's common header (size, position in the picture frame, rotation parallelogram, 표 69 line / arrow / fill attributes, gradient colours) plus the line flip bits and polygon / curve points of its detail block, for line, rectangle (rounded corners), ellipse (plain and rotated), polygon, closed polygon, curve and an empty text box (drawn as its frame) |

A line whose `isReverseHV` is set (the last value of an HWP 5.0 LINE record) is
stored from its far end, so its ends, and with them its arrowheads, are swapped.
A connector (`$col`, `hp:connectLine`) of kind 3–5 bends at right angles and is
drawn through its stored corner points; the curved kinds 6–8 are still straight
lines. Equal drawings share one picture, and each keeps a place of its own.

HWP 3.x follows rhwp's rules (`hwp3/drawing.ts`). Coordinates are
HWP 3.x units × 4; an object's frame position already includes every
parent container's offset, and the rotation parallelogram (three
displayed corners) becomes the matrix, except that an axis-aligned line
keeps its stored length and an all-zero parallelogram is ignored. The
colour `0x10000000` is a "no colour" marker, not black: on a line it
means no outline, on a plain rectangle (no pattern, no gradient) no
fill; elsewhere a set high byte over black RGB is the default white face
(text boxes). Line style 0 with a width is solid and style 2 is HWP
5.0's dot; arrow kinds pack into the shared line attribute. A gradient
fills with the mean of its two colours: HWP 3.x clip art shades nearly
every face white-to-colour, so the start colour alone (the HWP 5.0
rule) turned whole pictures white. Arcs (types 4 and 9) and extended
curves (type 10) store too little to place and stay undrawn, as in
rhwp. Checked against rhwp's SVG on `hwp3-curve.hwp` (line end points
and flips, the ellipse diameter, the curve's control points within
4 HWPUNIT), `issue1892_hwp3_drawing_group_roundtrip.hwp` (grouped
arrow lines: lengths, offsets, spear heads) and the clip-art groups of
`hwp3-sample11.hwp` (member offsets, 180° parallelograms). Point counts
are checked against the bytes left (past them the drawing is
truncated) and against `maxDrawingPoints` (the points are skipped, the
stream stays aligned).

Group members keep the coordinates of the top-level group (as Hangul
and rhwp do), so a group made only of drawable shapes becomes one
picture. The mapper encodes the paths as a small EMF (`shape-emf.ts`;
logical unit = HWPUNIT, frame = displayed size plus stroke and arrowhead
overhang, arrowheads added as paths) and sends it through the same
`convertImage` → upload pipeline as embedded metafile charts, so the
browser rasterizes it with the metafile player into a PNG and no second
canvas path or converter contract exists.

Node has no canvas. There `drawingSvg` (`metafile/svg.ts`) turns a simple
metafile into an SVG, which resvg draws: in the importer of official forms
(`import-form.ts`, in its own process) and in the CLI (a process for each, as
for the SVGs of a deck). It takes only filled and stroked paths, at 3 px for
one of the page. Text, bitmaps, clips, hatches, unknown records, a truncated
stream, more than 256 KB or 5000 points, or a point far outside the picture
make it leave the picture out, which is counted as before. The raster is at
most 1 MP, and at most 64 KB in a form. The same drawing gives the same bytes,
so a form lists all its arrows in its provenance as one asset; the importer
writes and prints what to list. The SVG has only numbers and colours in it, so
it can name no file.

In a group that mixes text boxes or pictures with shapes, each drawable
member, and the frame of each text box, is a picture cropped to its own
bounds. Not drawn: text art, OLE, image or pattern fills, shadows, and shapes with
neither a line nor a fill. Only these, and shapes whose conversion
fails, count toward the `shapes` notice. Hostile input is bounded by the
record size (point counts are clamped to the bytes present),
`maxDrawingPoints` (20k points per drawing, groups included; past it the
geometry is discarded), `maxDrawings` (500 distinct drawings rasterized
and uploaded per import — a `gso` record is ~200 bytes, so without it a
small file could demand hundreds of thousands of canvas renders; past it
shapes are dropped and counted), `maxDrawingBytes` (16 MB of encoded EMF
per import: synthetic EMF is built in memory and is not counted by
`maxTotalBytes`), `maxDrawingPixels` (16 M px² of displayed drawing area:
raster and upload cost follows a shape's declared box, which a ~200-byte
record can make page-sized) and the metafile rasterizer's caps (4 MP /
8192 px output). Identical encodings share one picture, so repeated
shapes cost one render. Drawings are keyed in their own namespace and
resolved in a second pass after the pictures (one progress run over
both), never mixed with bin ids, which a hostile HWPX manifest chooses.
A master-page reference is read only when its manifest item is an `.xml`
part, so a section cannot make a BinData blob inflate as XML.
A group picture that fails to render counts each member it stands for.

Group members are not scaled again by the container's own matrix: when
a group is resized, Hangul rewrites every member's matrix to the group's
displayed box, and rhwp likewise draws members with only their own
matrix offset by the group origin.

### Table page breaks

Hangul's table property "쪽 경계에서" is HWP5 `HWPTAG_TABLE` attribute
bits 0–1 and HWPX `hp:tbl/@pageBreak`. The readers decode it into
`HwpTable.pageBreak` (HWP 3.x has no equivalent and leaves it
undefined). The HWPX names read opposite to their meaning, as rhwp's
`renderer/typeset.rs` (`none_table_is_atomic_here`) and
`serializer/hwpx/table.rs` document from Hangul-saved twin files:

| HWP5 bits | HWPX | Hangul label | IR | Docs model |
|---|---|---|---|---|
| 0 | `NONE` | 나누지 않음 | `none` | `keepTogether` |
| 1 | `TABLE` | 셀 단위로 나눔 (rows never split) | `cell` | `cantSplit` on every row |
| 2 | `CELL` | 나눔 (split mid-row) | `split` | — |

A row is split between its lines only, where a middle- or bottom-aligned cell
draws them: when all of them fit but the row does
not, Hangul moves it to the next page whole
([docs-tables.md](docs-tables.md#computation)). A table that may
be split has an exception: its last row, or a higher one before it
(`MIN_CUT_ROW`), ends with the page when what does not fit is less
than a line of blank (`MAX_LOST_BLANK`). The files record it: the height of the
table is then that of the part Hangul kept. What is centred or at the bottom of
the row moves up by what its last line would lack (`rowContentSpan`). A split row has a rule at both sides
of the cut, on canvas as in the PDF export.

A line of text goes to the next page unless a unit (1/75 px) of the page is
left below it (`hangulPageEnd`): of 672 page ends in the corpus with no object
around, none with room moved and one that fit exactly did. A4 is 1122.5 px high
in Hangul, half a px less than ours.

The baseline is 85 % down the text, or down the picture, of a line, whatever the
font (`HANGUL_BASELINE_RATIO`; 73,382 of the 76,059 lines the HWPX files record),
and the spacing is below. By the font's own line, press releases had their text
6 px low. Documents imported before keep that: only `hangulPaging` ones follow.

The gap below a table in the line is that of the largest character on its line.
The file records each line with its height and gap (`HwpLaidOut.sizes`, kept
next to tables only), so the table takes them from the line as high as itself,
with the blanks behind it that had to go to the next. Without such a line the
gap is worked out from the text.

Treat-as-char tables (`placement: 'inline'`) also get `keepTogether`,
whatever their policy: the table is one character on one line and a line
never splits. rhwp learned this against Hancom's PDFs (its task #991:
"한컴 2022 PDF는 이 표를 분할하지 않고 통째로 배치", fixed by moving any
treat-as-char table that fits a page to the next one, falling back to
splitting only when it is taller than a page — the same rule our
paginator applies). The motivating sample's 12×9 table is treat-as-char
with policy 2 (`attr=0x04000006`); Hangul keeps it whole on page 1.
Pagination behaviour, and how `keepTogether` survives a DOCX export
(`w:cantSplit` rows chained by `w:keepNext`), is in
[`docs/design/docs/docs-tables.md`](docs-tables.md#pagination).

### Columns in a cell

A column definition (HWP5 `cold`, HWPX `hp:colPr`) among the paragraphs of a
cell sets the text after it in columns, as far as the next definition
(`cell-columns.ts`), at most Hangul's 255. The model has no columns, so they are
a table of one row without lines or padding, with one cell for all columns that
have no text, which edits and exports as any nested table:

- **Which paragraph goes where.** A new column starts at a column break, and
  where the file has a paragraph laid out higher than the one before it: text
  that is only full in the first column has no break. A break before a
  paragraph laid out further down the same column is left from an earlier
  edit, and does not count (the item before it starts the column in the
  official PDF). When that gives more
  columns than there are (the cell went on to another page, where they start
  over), only breaks count. Without either, each column gets an even share of
  the lines.
- **Sizes.** Columns of one width share the cell; others come with a share of
  the whole for each and for the gap after it. The gap is the `marginRight` of
  the paragraphs, as cell padding is the same on both sides, so lines break
  where they do in Hangul.
- **Row height.** `laidOutHeight` measures each column from the same top.
- Not kept: the line drawn between columns, a break in the middle of a
  paragraph (it stays in the column it starts in), and columns past the
  nesting cap, whose text follows in order. Columns of the body are still
  flattened and reported.

### Tables on a line of text

A treat-as-char table (글자처럼 취급) is a character of its line; here a table is
a block, which would stack the digit boxes after 사업장관리번호 below each other.
A paragraph whose recorded layout is one line, with such tables next to text or
to each other, becomes a one-row table without lines (`tablesOnOneLine`): a cell
for each table, nested in it, and one for each text between, aligned to the
bottom. Text cells are as wide as their text measures, plus 2 px, on one line
(`oneLine`); text at the end of a left-aligned line has the rest of it. Blanks
before a table are room beside it. The row has the indent and alignment of the
paragraph. When it is wider than the line the text is squeezed, by 15 % at most.

As before: a paragraph of several lines or without a recorded layout, one with
any other object, a caption or a floating table, and one whose tables all pass
for characters of its text (`labelInText`).

### Font substitution

`import/hwp/fonts.ts` maps each Hancom face to one face the editor loads
eagerly (Noto Sans/Serif KR, Nanum Gothic/Myeongjo, Gothic A1, Gowun
Dodum/Batang). 돋움 keeps its name, by which layout knows its widths (see
[Where a line is full](#where-a-line-is-full)); it is painted in Gothic A1. The fixed-pitch 돋움체 and 굴림체 keep their names: `view/fonts.ts`
draws them in Nanum Gothic Coding, whose digits, marks and spaces are the same
0.5 em, where those of Gothic A1 are 0.34–0.56 em. Hangul lays Hancom faces out with **1 em syllables and a
half-em space** (rhwp's metric DB and `measure-width`; Hangul's re-layout
uses a half-width space unless `useFontSpace`), while every web face has
narrower syllables (0.91–0.97 em) and spaces (0.22–0.31 em). Substituted
text therefore always runs narrower than in Hangul, and the closest match
is the widest face of the same class.

Measured on the 1,444 characters of a government-form sample (Hancom
widths from rhwp, web widths from Chromium canvas with the Google Fonts
files; delta = substituted total width vs Hangul):

| Hancom face | Before | Δ | After | Δ |
|---|---|---|---|---|
| 휴먼명조 | Noto Serif KR | −9.1 % | Noto Serif KR (kept) | −9.1 % |
| 한양신명조 / 신명조 | Noto Serif KR | −9.8 % | Noto Serif KR (kept) | −9.8 % |
| 함초롬바탕 | Noto Serif KR | −7.9 % | Noto Serif KR (kept) | −7.9 % |
| 한컴바탕 / HY신명조 | Noto Serif KR | −10.9 / −11.3 % | Noto Serif KR (kept) | same |
| 한양중고딕 | Noto Sans KR | −13.7 % | Gothic A1 | −9.3 % |
| 휴먼고딕 | Noto Sans KR | −13.7 % | Gothic A1 | −9.3 % |
| 함초롬돋움 | Noto Sans KR | −12.3 % | Gothic A1 | −7.8 % |
| HY헤드라인M / 한컴돋움 | Noto Sans KR | −14.1 / −15.0 % | Gothic A1 | −9.7 / −10.7 % |
| 굴림 / 돋움 / HY중고딕 | Noto Sans KR | −15.0 … −15.6 % | Gothic A1 | −10.6 … −11.2 % |

Syllable advance per web face: Noto Serif KR 0.966, Gothic A1 0.961,
Nanum Myeongjo 0.950, Nanum Gothic 0.940, Noto Sans KR 0.920, Gowun
0.896–0.908 em. No serif face beats Noto Serif KR; Gothic A1 is the
widest sans (Nanum Gothic is within one percentage point, but its digits are wider and its
syllables narrower). Gothic A1 covers the full Hangul syllable block and
its chain still ends in Noto Sans KR. Line height is unaffected: the
importer solves the multiplier against the mapped face's single line.

**Heavy faces.** HY헤드라인M, (HY)견고딕, (HY)견명조 and (HY)태고딕 are
black-weight display faces that Hangul draws heavy even when the char
shape is not bold, but they map to regular-weight families. `fonts.ts`
marks them (`isHeavyHwpFont`, a name pattern so unlisted 견고딕-style
faces match too) and the style mapper sets `bold` on their runs; titles
and □ headings in government forms otherwise rendered regular.

Width is not why this sample's page 1 overflowed. With either mapping the
docs layout (real Chromium widths) gives every paragraph Hangul's line
count, e.g. `* 약 25만개 …` is 518 px (Noto Sans KR) / 549 px (Gothic A1)
against Hangul's 627 px on a 642.5 px line. The overflow came from height:
the 12×9 table laid out 346 px tall against Hangul's 226.5 px (fixed; see
"Table heights" above).

### Character and space advance

How Hangul spaces glyphs, measured in the official PDFs of statutory forms:
a glyph advances `base × (장평 + 자간)`. (rhwp has `base × 장평 × (1 + 자간)`,
0.02 px too much a syllable at 97 % and −7 %, which adds up to a syllable on a
full line.) 자간 is a percent of **each glyph's own
advance**, not of the font size, and it applies to spaces and to the last
glyph too. In the sample's `* 약 25만개 …` line (13 pt 한양중고딕,
자간 −14 %): syllable 17.33 → 14.88 px, digit 8.69 → 7.47 px, space
8.64 → 7.41 px, `:` 4.32 → 3.68 px. Hancom faces have 1 em syllables and
a half-em space.

The model's `letterSpacing` is one constant per character, so the mapper
solves it for the glyphs that carry a Hangul line (`hangulAdvanceSpacing`
in `map-style.ts`):

- `charScale = 장평` — every glyph, spaces included.
- `letterSpacing = size × 자간` — exact for a 1 em syllable. Some faces have
  others (`syllableEm` in `view/hangul-faces.ts`): 0.97 em in 함초롬돋움 and
  함초롬바탕, 0.91 em in 경기천년바탕, 0.875 em in KoPub돋움체 Light. The last is
  not measured in the font: 0.87 to 0.885 fits the 19 line ends a file records. Hangul's own outline fonts (HFT: 한양, 신명)
  add 0.05 em when bold, TrueType ones nothing. There it is
  `size × (syllable × (장평 + 자간) − 장평)`.
- `wordSpacing = size × (0.5 × (장평 + 자간) − 장평 × spaceEm) − letterSpacing` —
  added to every space (U+0020/U+00A0) on top of `letterSpacing`, so a
  space lands on Hangul's width. `spaceEm` is the mapped web face's space
  (Noto Serif KR 0.256, Gothic A1 0.244, Noto Sans KR 0.224, Nanum
  0.27–0.28, Gowun 0.31, 돋움체/굴림체 0.5, 맑은 고딕 0.352; 0.25 for a face
  outside the table). It is `webSpaceEm` in `view/word-widths.ts`, which layout
  shares.

Before, a web space (~0.25 em) also took the full syllable spacing:
4.2 px − 2.4 px left 1.8 px per space at −14 %, and even at 0 % a space
was half Hangul's. Visible line widths in the sample (real Chromium,
docs layout) against rhwp:

| Line | Before | After | rhwp |
|---|---|---|---|
| `* 약 25만개 : 법령·행정규칙서식 …` (−14 %) | 527.9 | 588.9 | 591.8 |
| `※ 국내 워드 프로그램 시장점유율 …` | 452.3 | 496.7 | 496.7 |
| `개인이나 기업의 ｢한글｣ 사용률이 …` | 485.6 | 527.1 | 543.1 |
| `- ‘한글뷰어(무료)’로 hwp파일 …` | 557.1 | 592.5 | 606.2 |
| `* 한글 유료 소프트웨어 : …` | 514.3 | 545.4 | 558.4 |

Lines went from ~10 % short to ~0–3 % short, and every paragraph of the
sample now wraps at the same word as Hangul (before, e.g. `민원` and
`불가능` sat on the wrong line). The remaining gap is the web face's
narrower syllable (0.92–0.97 em), which `hangulWidths` makes up for (next
section). Padding *every* glyph to 1 em was tried and rejected: web digits,
Latin and brackets already run wider than Hancom's, so mixed lines overshot and
wrapped early (the sample's table fell to page 2).

`wordSpacing` is a plain `InlineStyle` field (CSS `word-spacing`, pt).
`spacingWidth` in `view/measurer.ts` adds both spacings in every measurer
(Canvas, the CLI's fontkit), and `fillSpacedText` sets `ctx.letterSpacing`
/ `ctx.wordSpacing` around `fillText`. Both fields persist as Yorkie Tree
attributes (`letterSpacing` was not persisted before, so imported 자간
was lost on the first save); `parseSpacingAttrs` reads them back
finite-only, clamped to ±`MAX_FONT_SIZE`. No editor control sets
`wordSpacing`. The PDF painter draws every character of a Hangul document
where the layout has it ([docs-pdf-export.md](docs-pdf-export.md)).

The half-em space is Hangul's layout rule for every face, Arial included,
unless the run turns on 글꼴에 어울리는 빈칸 (HWP5 char-shape bit 25, HWPX
`useFontSpace`). Such a run takes the space of its
**Latin-slot** face, as Hangul does: a few known faces have their width in
`SOURCE_SPACE_EM`, and any other keeps the web face's own space.

장평 is `InlineStyle.charScale`, a horizontal glyph scale. `advanceWidth`
in `view/measurer.ts` multiplies the face's advance by it and then adds the
two spacings, which stay absolute points. Canvas paints it with
`ctx.scale`, the PDF painter with `Tz`; both divide the letter spacing by
the scale, because the transform would shrink it too. DOCX round-trips it
as `w:w`. Like 자간, only the Hangul slot's ratio is used for a run. No
editor control sets it.


### Where a line is full

Against the official PDFs of 20 public forms, one line in six ended at another
syllable. Each paragraph of an HWP import now carries `BlockStyle.hangulWidths`, and
`layoutBlock` then does what Hangul does. A paragraph without the two fields
below is laid out exactly as before.

- **Widths** (`withHangulWidth` in `view/word-widths.ts`). A syllable is 1 em
  whatever the face: what it lacks is measured and becomes letter spacing. The
  brackets `「」` and their like are 1 em in Hangul and half that in web faces,
  so they are drawn in Noto Sans/Serif KR. 맑은 고딕 has narrow ones itself.
  Units such as `㎡` follow the brackets. The middle dot `ㆍ` (U+318D) is 1 em
  too, but a speck in web faces, so `・` of Noto Serif KR is drawn for it.
  Digits, Latin and marks take the widths they have in the face the file names
  (next point), and 자간 as a percent of that width. A
  space comes out at the width the import solved, also where the reader's own
  face has another one. All of it is zero where the reader has the font and the
  text has no 자간.
- **Wide Latin words are drawn narrower.** 굴림체 and its like have every letter
  half an em wide, and the capitals of the painted face have 0.7 em. Made up
  for with letter spacing, `NGUYEN THI PHUONG THAO` in a filled form was printed
  letter over letter. A word of two or more Latin letters, digits and marks alone that has
  less than 0.84 of its own width (0.95 with two capitals in a row, so that the
  words of a name look alike) gets a `charScale` for that share, times the
  author's 장평, and only the author's 자간. The word is exactly as wide as with
  spacing, so lines and pages stay; inside it the letters are where they are
  drawn, for the caret as well. In a centred or right-aligned line that ends in
  such a word the text moves by half or all of the spacing that is gone: that
  was counted as 자간 after the last letter, which hangs past the edge. The
  style is that of the laid-out run only, never of the document. Digits, and
  small letters that are not bold, nearly fit and are drawn as before, and so is
  a word with Korean in the same run, whose syllables take part of what the letters lack.
- **The "mm" of a paper size** ("210mm×297mm[백상지") is such a word too, but only its
  two letters: digits and marks beside it keep their widths. It is cut out as a
  piece of its own, in lines that break anywhere as well.
- **So is a tick alone.** `√` has half an em in 돋움 and two thirds in 맑은 고딕,
  and 1 em or more in the painted face, so the tick of a filled box ran over its
  `]`. A run of `√` alone gets a `charScale` for the room it has, 자간 included,
  if that is under 0.84 of its own width. Not under 0.4, which is hard to see.
- **자간 comes in steps** (`trackingEm`). Hangul rounds what the percent comes to
  for each character, spaces too, to 0.04 pt, halves away from zero: -1 % of
  14 pt is -0.16 pt. The recorded lines of 177 documents tell: 14 of 4,425
  contradict this step, 87 plain percents, and about 100 the steps next to it.
- **No kerning.** The painted face pulls `D.C.` and `(4.15.` together and Hangul
  does not, so a word with such marks gets back what it measures less than its
  characters do.
- **The faces of a run** (`InlineStyle.hangulFaces`, `view/hangul-faces.ts`).
  Hangul sets syllables in the Hangul-slot face, ASCII and `‘’“”·` in the Latin
  one and other symbols in the symbol one. They often differ: the body text of
  press releases is 휴먼명조 with HCI Poppy, whose quotes are 0.28 em where those
  of 휴먼명조 are 1 em. The painted family tells none of this, so the import
  keeps the three names, unless they all are a family that is kept by name
  (돋움, 바탕, 맑은 고딕, …). The table has the widths of some 30 faces; a face
  it lacks keeps those of the painted one. The value starts with the family it
  was made for and counts only while the run still has that family, so choosing
  another font needs no cleanup. HWPX export writes the names back.
- **Bold.** 맑은 고딕 is laid out with its regular widths. 휴먼명조 exists both as
  an outline and as a TrueType font, and files call the first the second; next
  to HCI Poppy, the Latin face of the outline set, it counts as the outline one.
  Which was used depends on the author's machine, so the recorded lines of the
  file decide (`bold-face.ts`): one too long for 1.05 em a syllable speaks for
  the TrueType font, one that ended while a syllable of 1 em still fitted for
  the outline one. Of 214 press releases with bold text in it, 43 speak for the
  TrueType font; without a majority it is the outline one. A file without recorded lines, such as our own export, is taken at its word.
- **`▪`** is 1 em: Hangul takes this bullet from its own font. `￭` (U+FFED), which
  looks the same, is a halfwidth character and takes half an em.
- **A fixed-width space** (U+2007) that ends a paragraph hangs past the edge.
- **A justified line of one word** has no space to widen, so its letters are
  spread (`spreadsLetters`), except on a last line or before a manual break.
- **Distributed text** (배분) is `alignment: 'justify'` with
  `justifyKind: 'distribute'`. Choosing an alignment clears it.
- **Edges.** A line takes 0.05 px too much, for rounding. The letter spacing after
  its last character is left out, whatever the spaces behind that have.
- **A word longer than its line** (`pushLongWord`) is cut as one word, whatever
  runs it is made of: a closing mark takes a character along to the next line.
  With `breakLatin` it starts where the line is and is cut before an opening
  bracket.
- **A cell set to 한 줄로 입력** (HWP5 list header bits 19–20, `lineWrap` in HWPX)
  gives its paragraphs `BlockStyle.oneLine`: text too long for the cell loses
  letter spacing until it fits, down to half its width without the spaces at its
  end, and wraps past that. A paragraph may ask for the same (HWP5 paragraph
  shape, second word, bits 0–1; `breakSetting@lineWrap`).
  Pasting into body text drops the flag.
- **Blanks.** With `breakCjk` a line may also end between `____` and an opening
  bracket (`CjkBreaks` `'hangul'`), which Word's rules keep together.
- **Minimum space** (`BlockStyle.spaceSqueeze`, percent). Text that does not
  fit goes on the line if it does with the spaces narrowed by up to this share
  of their width before 자간. The spaces a line starts with do not count, and a
  line whose text already fills it takes no new word. `squeezeRuns` then
  narrows the spaces by what is needed, as `wordSpacing` on the runs, so canvas,
  caret, hit test and PDF read the same positions. A line with a tab squeezes
  only what follows the tab. Behind a word that began on the line before, only
  the spaces after its end count.
- **자간 of the last character** is left out of the fit. A negative one makes
  the line wider that way, except on the last line of a paragraph. Only the
  author's counts (`authoredSpacing`), not what makes up for a narrow syllable.
- **Soft hyphen** (U+00AD in the text). Hangul draws it as a hyphen, so it is
  imported as "-"; every other reader hides it.
- **Fixed-width space** (고정폭 빈칸: control 31, `hp:fwSpace`). It is U+2007 in
  the model, 0.25 em wide, and justifying does not stretch it.
- **Trailing spaces** all hang, also where their formatting changes between two
  of them.
- **Latin break unit** (`BlockStyle.breakLatin`). With 글자 a line may break
  between and beside Latin letters and digits, also inside a Korean word that
  itself stays whole: `제12조제3|항`.
  `BlockStyle.keepWords` takes it back where an answer was filled in
  ([docs-fillable-forms.md](docs-fillable-forms.md)); HWPX export then writes 단어.
- **The width of the text** is that of the file to a hundredth of a px. The paper
  is in whole px, and what that adds comes off the right margin
  (`mapPageSetup`); HWPX export takes it back.
- **The recorded lines** (`recorded-lines.ts`). Hangul fills one line 0.3 px too
  far and leaves the same out of another. Where the file records other lines
  than ours and moving the right edge by up to 1 px gives them, the paragraph
  gets that `marginRight`, which may be a little negative. It only compares lines
  that do not depend on the font of the reader: two made-up faces have to agree.
  Beside a picture only the number of lines is recorded, and compared. The
  search is bounded: most paragraphs that differ do so for another reason, which
  the two ends of the range tell, and a document gets 300,000 characters of
  layout (`MAX_LAID_OUT`). Without that a 500-page book took 31 s to import.
- **A lone word** may pass the line by 2 % (`FACE_SLACK`) before it is broken
  inside: marks of the web face can be a little wider than the author's.

Simulated on the line starts stored in the files with the author's widths, these
rules give 183 of 192 breaks.

List paragraphs carry `marker.marginLevel`, so their margins are Hangul's own:
the marker at the left margin and the text right after it, not the editor's
36 px a level. The right margin of a paragraph is `marginRight`.

**The editor and the PDF break alike.** The editor paints web faces and the PDF
is laid out in Noto Sans/Serif KR (`PdfFaceMeasurer`), so whatever `hangulWidths`
does not give a width was as wide as each of them has it. Two rules make the
editor follow the PDF; measured with the PDF's faces both come to nothing:

- `hangulWidths: false` is not the same as absent. Official forms set it on a
  paragraph for an answer in Latin letters, which keeps the glyphs' own widths.
  Those are the PDF's (`withPdfWidth`, with the advances in
  `view/pdf-face-widths.ts`), and the difference becomes spacing. Nothing else
  of Hangul's way applies to it. The Tree attribute `0` reads back as `false`.
- With `hangulWidths`, a character or space of a face that no table knows has
  the PDF's width too.

Before, a space of 돋움체 was 0.5 em in the editor and 0.224 em in the PDF, and
"(서명 또는 인)" after a long blank fell to the next line. Of 516 filled forms
(70,988 lines) 276 paragraphs broke elsewhere than in the PDF, and now 2. What is
left: the PDF kerns Latin words in a `false` paragraph and the editor's face
kerns its own way (a few hundredths of an em a word), and a line that is full to
0.05 px can go either way.

Not covered: Hangul rounds each advance and so accepts lines that are up to
0.3 px longer than their characters add up to. Allowing every line that much
was tried: it fixed a line in one form and moved lines in four others.

### Equations

The model has no math type, so an equation script (Hancom equation-editor
language) becomes the text a person would type: `{2} over {3}` → `2/3`,
`sqrt {x+1}` → `√(x+1)`, `lim _{x -> 2}` → `lim` + subscript `x→2`, Greek
names and operators → Unicode (`≤ ≠ ∞ → × ·`), `cases`/`matrix` → rows
joined with `; ` inside `{…}`/`[…]`. Top-level scripts become separate
inlines with `superscript`/`subscript`; nested scripts use Unicode script
letters or `^(…)`/`_(…)`. Decorations use combining marks (`x̄`, `AB⃗`).
Unknown commands and Korean or quoted text pass through. `equation.ts`
ports rhwp's (MIT) token rules and symbol tables, not its layout; its
recursive-descent parser is depth-capped, and scripts over 4 KB or that trip
a guard fall back to `[수식: <script>]`. The `equations` notice reports the
count converted to text.

### Images

- BinData may hold BMP, WMF/EMF, EPS, TIFF, OLE besides PNG/JPEG/GIF. The
  backend `/images` accepts png/jpeg/gif/webp only (10 MB cap).
- Sniff magic bytes (ignore the declared extension). PNG/JPEG/GIF pass
  through; BMP (and TIFF if cheap) are re-encoded to PNG on an
  `OffscreenCanvas` in the browser. Without one (CLI, form store) `bmpToPng`
  (`bmp-png.ts`) converts an uncompressed BMP of at most 16 M pixels with the
  bitmap decoder of the metafiles; RLE and TIFF are dropped and reported. None
  of the 26 BMPs in 2,066 form files is compressed.
- WMF/EMF (charts and clip art in government documents) go to the same
  `convertImage` hook as `image/wmf` / `image/emf`. The browser converter
  plays them back with our own GDI subset (`import/hwp/metafile/`, ported
  from rhwp (MIT)): bounds-checked parsing into a display list, then
  Canvas2D drawing to a PNG on an `OffscreenCanvas`. No platform decoder
  and no EMF+ — the GDI records that dual-mode files also carry are used.
  Caps: 200k records, 65k objects, 2M points, 16 MP per bitmap, 4 MP /
  8192 px output; failures return nothing and count as unsupported.
- **Never** decode EPS/PS or OLE — drop and report. Historic HWP malware
  relies on EPS (Ghostscript) and embedded OLE.
- Line multipliers are solved against `docsSingleLineMetrics`, and stored. Its
  values for a paragraph without `namedFontLines` must therefore never change:
  with other ones a stored 160 % line of 바탕 would shrink to 1.11 em.
- Picture crops are baked into the upload: `convertImage(bytes, mime,
  insets)` re-encodes only the visible window (the browser converter draws
  it onto the canvas), uploaded as `<id>-crop.<ext>` under
  `cropKey(id, crop)`. The hidden part is lost, which an import can
  afford; it dates from when a model crop was not painted. A crop that cannot
  be baked (the CLI, whose converter only draws simple metafiles, a WMF/EMF source, a failed re-encode, a bitmap
  whose header size is unreadable or over `maxDecodePixels` /
  `maxTotalCropPixels`)
  falls back to the uncropped upload with the model fields set, which
  `model/image-crop.ts` stores, paints and exports.
  HWPX gives insets against `hp:imgDim`. An HWP 5 record keeps the visible
  rectangle in HWPUNIT against the *image's* extent, which the component's
  original size (the object's) often is not: when the rect does not line
  up with it, the IR keeps `cropRect` raw and `cropRectToInsets` places it
  against the decoded pixel size (rhwp's rule: a zero-origin axis proposes
  `end / px` HWPUNIT per pixel, the larger proposal holds if both far
  edges stay inside the image, else 75 per pixel). The sample's
  868×349 px screenshot keeps 0,0–65100,23424, so 10.5 % of it is cropped
  off the bottom.

### Frontend / CLI integration

- `packages/frontend/src/app/documents/upload-kind.ts`: `hwp: "doc"`,
  `hwpx: "doc"`.
- `upload-queue.ts` doc branch: dispatch by extension to a new
  `importHwp` dep (lazy-loaded like `importDocx`), wrapper
  `packages/frontend/src/app/docs/hwp-actions.ts` next to `docx-actions.ts`.
- The importer ships as its own entry, `@wafflebase/docs/hwp`
  (`src/hwp.ts`, built to `dist/hwp.*`), not from the main
  `@wafflebase/docs` entry: kept there it pushed the eagerly loaded
  `slides-editor-engine` chunk past its 2000 kB budget. The frontend
  aliases the subpath ahead of the package root in `vite.config.ts`; the
  Node entry (`src/node.ts`) still re-exports it for the CLI.
- Run parsing in a Web Worker if profiling on large government docs shows
  main-thread stalls > 100 ms; image upload stays on the main thread.
- Surface `ImportReport` in the upload panel ("가져오기 중 일부 요소가
  생략되었습니다" + details), reusing the PPTX report UI.
- CLI: `wafflebase docs import` accepts `.hwp`/`.hwpx` (sniffed);
  `InvalidHwpError` code `INVALID_HWP`; update the `docs-import-docx` skill
  references.
- i18n strings for errors (encrypted, distribution, corrupt).

### Legal / compliance

- Hancom's HWP 5.0 spec (rev 1.3, 2018-11-08) permits implementation, but
  requires the notice **"본 제품은 한글과컴퓨터의 한글 문서 파일(.hwp) 공개
  문서를 참고하여 개발하였습니다."** in the product's UI/about, manual/help,
  and source. It appears in the account settings footer ("Help and legal",
  next to the version), the documentation site import page, and
  `packages/docs/src/import/hwp/THIRD_PARTY_NOTICES.md`.
- Confirm the license terms of Hancom's HWPX/OWPML developer docs before
  Phase 1 ships (unverified). KS X 6101 itself is paid.
- New dep: `cfb` (Apache-2.0). Raw deflate uses the platform
  (`DecompressionStream`, `node:zlib`). No GPL/AGPL/MPL.
- Code ported from rhwp (MIT) carries a "ported from rhwp (MIT)" comment;
  rhwp's MIT notice and the Hancom sentence live in
  `packages/docs/src/import/hwp/THIRD_PARTY_NOTICES.md`.

### Testing

- Unit tests (`packages/docs/test/import/hwp/`, vitest + jsdom):
  - HWPX: synthetic in-memory builders (like `createMinimalDocx`) per feature.
  - HWP5: a tiny record-stream builder for `DocInfo`/`BodyText`, plus a CFB
    writer via `cfb` to assemble whole files.
- Golden fixtures: a small set of **self-authored** `.hwp`/`.hwpx` files saved
  from Hancom Office (cleanest licensing) covering each feature; KOGL Type 1
  public documents for realistic size. Commit only files whose license
  allows it; record provenance next to them.
- Oracle check (dev-only, not CI-gated): every HWP 5.0 file carries a
  `PrvText` stream and most HWPX files a `Preview/PrvText.txt` — the
  writer's own plain-text preview of the first ~1 KB. Comparing it with the
  IR's text is a format-independent check that needs no third-party
  binary.
- Fuzz/hostile tests: truncated records, size field overflow, cyclic CFB
  sector chains, deflate bombs, deep nesting, huge cell spans.
- Visual: add a docs visual scenario rendering an imported fixture (keep
  harness scenario ids in lockstep).
- Backend e2e: extend `docs-cli-roundtrip.e2e-spec.ts` with an HWPX fixture.

### Rollout

Shipped as a single PR, built by parallel agents against a contract that
landed first (`ir.ts`, `limits.ts`, `report.ts`, `hwp5/records.ts`, the
`HwpImporter` orchestrator and stubs). Ownership was split by file so the
agents never touched the same module:

| Workstream | Files |
|---|---|
| HWPX reader | `import/hwp/hwpx/**` |
| HWP 5.0 container, DocInfo, distribution decryption | `import/hwp/hwp5/{index,container,inflate,docinfo,crypto,distribution}.ts` |
| HWP 5.0 BodyText and controls | `import/hwp/hwp5/bodytext.ts` + control decoders |
| HWP 3.x reader | `import/hwp/hwp3/**` |
| IR → Document mapper, images, fonts, report text | `import/hwp/hwp-to-document.ts`, `map-*.ts`, `images.ts`, `fonts.ts` |
| Frontend, CLI, docs site, skills | `packages/frontend`, `packages/cli`, `packages/documentation` |

Validation ran every reader over a local copy of rhwp's sample corpus
(~1,900 HWPX, ~1,500 HWP 5.0, 35 HWP 3.x files; not committed because the
files' licences are unknown), checking no-throw rate and text containment
against each file's own `PrvText` preview stream.

### Risks and Mitigation

| Risk | Mitigation |
|---|---|
| HWP5 binary edge cases (control chars, bit-packed fields) blow up effort | Phase HWPX first (shipping value early); spec + hwplib as references; rhwp as oracle; strict "unknown → skip + report" policy |
| Hostile files (zip/deflate bombs, cyclic CFB, deep nesting, XXE) | Caps on decompressed bytes per stream/entry and total, entry count, record count, nesting depth; DOMParser has no external entity resolution; parsing stays client-side |
| Malicious embedded objects (EPS, OLE) | Never decode/render; only sniffed PNG/JPEG/GIF/BMP pass |
| Typography mismatch (장평, 자간, Korean fonts) | Map to closest `InlineStyle`; font fallback chain; report dropped attributes once per document |
| Spec license wording / HWPX doc terms | Ship mandatory notice; legal check of HWPX docs before Phase 1 release |
| Test corpus licensing | Self-authored fixtures + provenance file; KOGL Type 1 only |
| Bundle size | Lazy chunk loaded only on HWP import; `cfb` is small; chunk budget checked by `verify:self` |
