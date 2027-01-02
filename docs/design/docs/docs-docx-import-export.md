---
title: docs-docx-import-export
target-version: 0.3.2
---

# DOCX Import / Export

## Summary

Import Microsoft Word (.docx) files into the Docs editor and export documents
back to .docx format. This is **shipped** (released in v0.3.2): the importer
lives at `packages/docs/src/import/docx-importer.ts`, the exporter at
`packages/docs/src/export/docx-exporter.ts`. It builds on three supporting
features that also shipped: inline images (`ImageData` + `image` field on
`InlineStyle` in `model/types.ts`), image resource management (the backend
S3/MinIO `image` module), and web font loading for Korean typefaces
(`packages/docs/src/view/fonts.ts`).

The phases below describe the design as it was built; they are retained as an
architectural reference, not a forward-looking plan.

## Goals

- Import a .docx file and produce an editable `Document` (blocks, tables,
  styles, images, headers/footers, page setup).
- Export the current `Document` back to a valid .docx file that opens in
  Word / Google Docs.
- Support inline images backed by S3-compatible object storage.
- Render Korean web fonts (Malgun Gothic, Batang, etc.) with a fallback chain.

## Non-Goals

- Round-trip fidelity (preserving every Word-specific attribute is not a goal).
- Text that wraps around a picture, and floating text boxes, in the model.
  Import turns them into inline pictures and paragraphs. Only a picture behind
  or in front of the text floats (see "Floating pictures and text boxes").
- Form controls, SmartArt, WordArt, embedded OLE objects (only the preview
  picture of a control or object is imported).
- Comments, track changes; endnotes as such (import lists them at the end).
- Real-time collaborative import (single-user import, then collaborate).

---

## Phase 1 — Prerequisite Features

### 1.1 Inline Image Support

#### Model Changes

Add an `image` field to `InlineStyle` and introduce an `ImageData` type:

```typescript
// model/types.ts

export interface ImageData {
  src: string;         // URL to the image resource
  width: number;       // Display width in pixels
  height: number;      // Display height in pixels
  alt?: string;        // Accessible alt text
}

export interface InlineStyle {
  // ... existing fields ...
  image?: ImageData;   // When set, this inline is an image, text is ignored
}
```

An image inline is a single `Inline` element whose `text` is the Unicode
Object Replacement Character (`\uFFFC`) and whose `style.image` carries the
image metadata. This approach:

- Keeps the `Block → Inline[]` hierarchy unchanged.
- Images participate naturally in cursor navigation (offset +1 per image).
- Selection, delete, copy/paste work with no structural changes.
- Layout and rendering treat the image as a measured inline element.

#### Layout Changes (`layout.ts`)

During word-wrap, when an inline has `style.image`:

1. Use `image.width` and `image.height` instead of `measureText`.
2. The image inline is never word-broken — it stays as a single unit.
3. If the image is wider than the content area, scale it down proportionally.

#### Rendering Changes (`doc-canvas.ts`)

1. Maintain an `ImageCache` (`Map<string, HTMLImageElement>`) to avoid
   re-fetching on every repaint.
2. When rendering an inline with `style.image`, call
   `drawCropped` (`model/image-crop.ts`), which draws the part of the picture
   that `ImageData.crop*` leaves.
3. Images load asynchronously — trigger a re-render when the `onload` fires.

#### Editing Behavior

| Action | Behavior |
|--------|----------|
| Cursor movement | Arrow keys skip over the image (offset +1) |
| Backspace / Delete | Removes the image inline |
| Selection | Image is part of the selection range |
| Copy / Paste | Copies image URL; paste re-inserts the image inline |
| Typing at image position | Text is inserted before/after the image |

### 1.2 Image Resource Management

#### Architecture

```
┌────────────┐     POST /images      ┌──────────────┐     PutObject     ┌──────────┐
│  Frontend   │ ──────────────────►   │   Backend    │ ─────────────────► │  S3 /    │
│  (upload)   │ ◄────────────────── │  ImageModule │ ◄───────────────── │  MinIO   │
│             │    { url, id }      │              │    stored          │          │
└────────────┘                      └──────────────┘                    └──────────┘
```

#### Backend — ImageModule

New NestJS module at `packages/backend/src/image/`:

```
image/
  image.module.ts        # Module definition, S3 client provider
  image.controller.ts    # Upload / read endpoints
  image.service.ts       # S3 operations, URL generation
  image.config.ts        # S3 configuration (bucket, region, endpoint)
```

**Endpoints:**

| Method | Route | Auth | Description |
|--------|-------|------|-------------|
| `POST` | `/images` | JWT | Upload image (multipart), returns `{ id, url }` |
| `GET` | `/images/:id` | Public | Redirect / proxy to S3 object |

**S3 Configuration (env vars):**

```env
IMAGE_STORAGE_ENDPOINT=http://localhost:9000    # MinIO for dev
IMAGE_STORAGE_BUCKET=wafflebase-images
IMAGE_STORAGE_REGION=us-east-1
IMAGE_STORAGE_ACCESS_KEY=minioadmin
IMAGE_STORAGE_SECRET_KEY=minioadmin
```

**Upload Flow:**

1. Frontend sends `multipart/form-data` with the image file.
2. Backend validates: file type (png, jpg, gif, webp), max size (10 MB).
3. Backend generates a UUID key, uploads to S3 with `PutObject`.
4. Returns `{ id: "<uuid>", url: "/images/<uuid>" }`.

**Dependencies:** `@aws-sdk/client-s3` for S3 operations.

#### Frontend Integration

- Image insert toolbar button opens a file picker.
- On file select → `POST /images` → receive URL → insert image inline.
- DOCX import extracts embedded images → uploads each → inserts URL refs.

#### Development Environment

MinIO is part of the default `docker-compose.yaml` stack:

```yaml
minio:
  image: pgsty/minio
  ports:
    - "9000:9000"
    - "9001:9001"   # Console
  environment:
    MINIO_ROOT_USER: minioadmin
    MINIO_ROOT_PASSWORD: minioadmin
  command: server /data --console-address ":9001"
  volumes:
    - minio-data:/data
```

### 1.3 Web Font Loading

#### Approach

Use CSS `@font-face` with Google Fonts or self-hosted font files to load
Korean typefaces on demand.

**Font Mapping (DOCX → Web):**

| DOCX Font Name | Web Font | Fallback Chain |
|----------------|----------|----------------|
| 맑은 고딕 | Malgun Gothic | `'Malgun Gothic', 'Wafflebase Malgun Latin', 'Wafflebase Gothic', 'Gothic A1', 'Noto Sans KR', sans-serif` |
| 바탕 | Batang | `'Batang', 'Noto Serif KR', serif` |
| HY헤드라인M | (no web equivalent) | `'HYHeadLine M', 'Wafflebase Heavy Gothic', 'Gothic A1', 'Noto Sans KR', sans-serif` |
| Calibri | Carlito | `'Calibri', 'Carlito', 'Arial', sans-serif` |
| Cambria | Caladea | `'Cambria', 'Caladea', 'Georgia', serif` |
| Arial | Arial | `'Arial', sans-serif` |
| Tahoma | Tahoma | `'Tahoma', sans-serif` |

#### Fonts the reader lacks

A page breaks where Word breaks it only if a line is as tall and as wide as in
the font the file names, whichever face paints it.

- **Height** comes from the font's own metrics in `font-metrics.data.ts`, never
  from the substitute. Word gives an East Asian face
  `ascent + descent + max(lineGap, 30 %)`: 1.30 em for 굴림, 바탕 and the other
  Windows and Hanyang faces, 1.73 em for 맑은 고딕. `build-font-metrics.mjs` cites
  the source of each number. An unlisted Korean-named face takes 바탕's. The
  import marks such paragraphs (`namedFontLines`); all others keep the line
  they were stored with. Line breaks of existing documents can still move where
  a font's substitute changed (Cambria, Calibri).
- **Width** comes from the closest face we can serve. Carlito and Caladea have
  exactly the widths of Calibri and Cambria; more stand-ins are listed in
  [slides-fonts.md](../slides/slides-fonts.md#fonts-the-reader-lacks). Windows Korean syllables are 1 em
  wide; Gothic A1 is scaled to that, Noto Serif KR (0.966) comes closest. Layout gives
  what they lack to the spaces of the paragraph (`view/word-widths.ts`), at most
  0.4 em each: painters have no spacing for Hangul alone. It measures the face
  that is painted, so nothing is added where the reader has the font.
  Fixed-pitch 굴림체 and 돋움체 match Nanum Gothic Coding.
- **Spaces** follow two settings of the file. With
  `w:balanceSingleByteDoubleByteWidth` a single space between Hangul is half an
  em (`halfEmSpaces`). From compatibility mode 15 a justified line takes one more
  word if its spaces shrink by at most 20 % and by less than they would grow
  without it (`shrinkSpaces`). Text that breaks inside Korean words
  (`w:wordWrap` off) does not shrink. Export writes both settings back when a
  paragraph has them.
- Not done: `w:autoSpaceDE` and `w:autoSpaceDN`, the quarter em between Hangul
  and Latin letters or digits.
- Every web font of the catalog, and faces that only stand in for others
  (`SUBSTITUTE_FONTS`), load when a document first uses them
  (`setUsedFontLoader`). PDF export embeds the twin (`metricTwin`), or falls
  back to Helvetica or Times as before. It draws Hangul in Noto KR (0.92 em)
  and spreads the syllables over the 1 em they were laid out in.

#### Implementation

1. **Font registry** in `packages/docs/src/view/fonts.ts`:
   - Maps font family names to `@font-face` sources.
   - Tracks load status per font (pending → loading → loaded → error).
   - Triggers layout invalidation + re-render when a font finishes loading.

2. **`document.fonts.load()`** — use the browser Font Loading API:
   ```typescript
   async function ensureFont(family: string): Promise<void> {
     if (document.fonts.check(`12px "${family}"`)) return;
     await document.fonts.load(`12px "${family}"`);
     // Trigger re-layout
   }
   ```

3. **measureText cache invalidation** — when a new font loads, clear cached
   measurements for that font family (existing optimization infrastructure in
   `docs-rendering-optimization`).

---

## Phase 2 — DOCX Import

### 2.1 Architecture

```
┌──────────────┐    ArrayBuffer    ┌──────────────┐    Document    ┌──────────────┐
│  File Input   │ ───────────────► │ DocxImporter  │ ────────────► │  DocStore     │
│  (Frontend)   │                  │ (packages/    │               │  (editor)     │
│               │                  │  docs)        │               │               │
└──────────────┘                   └──────────────┘               └──────────────┘
                                         │
                                    POST /images
                                         │
                                         ▼
                                   ┌──────────┐
                                   │  Backend  │
                                   │  (S3)     │
                                   └──────────┘
```

Location: `packages/docs/src/import/docx-importer.ts`

### 2.2 Parsing Pipeline

```
.docx (ZIP) ──► Extract XML + media ──► Parse document.xml ──►
  Map paragraphs to Block[] ──► Map tables to table Block[] ──►
  Upload images ──► Resolve styles ──► Assemble Document
```

**Steps:**

1. **Unzip** the .docx using JSZip.
2. **Parse `word/document.xml`** into an XML DOM.
3. **Parse `word/styles.xml`**, the theme and `settings.xml` to resolve
   inherited formatting (see "Style resolution").
4. **Parse `word/numbering.xml`** and run Word's counters (see "Lists").
5. **Parse `word/_rels/document.xml.rels`** to map relationship IDs to media files.
6. **Walk `<w:body>`** and convert each element:

| OOXML Element | Docs Block Type |
|---------------|-----------------|
| `<w:p>` | `paragraph` (or `heading` / `list-item` based on style) |
| `<w:tbl>` | `table` (top-level only) |
| `<w:tbl>` inside `<w:tc>` | Flattened to text paragraphs |
| `<w:drawing>` with `<wp:inline>` or `<wp:anchor>`; `<v:imagedata>` in `<w:pict>` / `<w:object>` | Image inline within the parent paragraph |
| `<w:txbxContent>` (text box) | Blocks after the paragraph it is anchored in |
| `<w:sectPr>` | `PageSetup` |
| `<w:headerReference>` | `HeaderFooter` (parse referenced header XML; `<w:p>` and `<w:tbl>` children both convert) |
| `<w:footerReference>` | `HeaderFooter` (parse referenced footer XML; `<w:p>` and `<w:tbl>` children both convert) |

Header and footer parts reuse the same `<w:p>`/`<w:tbl>` walk as the body:
`parseHeaderFooter` dispatches tables through `convertTable` with the
part-scoped image map, so a letterhead layout table in a header imports as
a native `table` block (rendered via the shared `computeLayout`). On export,
a paragraph 1 pt high follows a last block that is a table, since OOXML
requires that a header/footer part not end with one (see "Tables" in 3.3).

Word has up to three headers and footers per section, the model one set of
three for the document. `import/docx-header-footer.ts` takes the default part
that most of the text is laid out under, and with `w:evenAndOddHeaders` the
even part likewise, following Word's rule that a section inherits the
references it leaves out. `firstHeader` / `firstFooter` get what the first
section shows on page one (its first-page part with `w:titlePg`, otherwise its
default part) where that differs. A page Word gives no part, such as a title
page without a first-page reference, gets a region without blocks: an empty
header, as in Word. The first pages of later sections are not kept.

A paragraph in a frame (`w:framePr`, mostly a page number) is aligned by
`w:xAlign`; `inside` and `outside` swap on even pages. It takes the line of the
paragraph after it if that one is empty, since a frame adds no line in Word.
Beside a paragraph with text it still has a line of its own, and a frame placed
by a distance (`w:x`) stays where the text starts.

The exporter writes one part per region with blocks. As `w:titlePg` and
`w:evenAndOddHeaders` count for header and footer at once, the one without a
special version refers to its usual part again (`export/docx-regions.ts`).
`word/settings.xml` is written only for `w:evenAndOddHeaders`.

`PAGE` fields in a header or footer become `pageNumber` inlines in the style of
their cached result, and export as `PAGE` fields. Number formats (`\* roman`)
and section restarts are lost. `PAGE` in the body and all other fields
(`NUMPAGES`, `STYLEREF`) keep the cached text: the editor counts pages only in
headers and footers.

7. **Upload extracted images** to the image service, replace embedded
   references with URLs.

#### Style resolution

`import/docx-styles.ts` merges the layers of ECMA-376 §17.7.2, lowest first:
Word's built-in defaults, `w:docDefaults`, the table style chain, the
paragraph style chain, the character style chain, direct formatting. The
merged `w:pPr` / `w:rPr` goes through the mappers below, which therefore see
inherited values as if they were direct.

- Values land on the blocks, not in `Document.styles`: the DOCX exporter,
  markdown and the content API read blocks only.
- Spacing is marked authored, as in the Hangul importer, so a page looks as it
  did in Word. Redefining a named style afterwards therefore does not move
  imported paragraphs; applying a style to one does, since that clears the
  markers.
- The built-in defaults (single spacing, 10 pt Times New Roman) apply only when
  the file has `w:docDefaults`. Word and Google Docs always write it; this
  package's own export does not, and leaves the gaps to the named styles.
- Block type comes from the style *name* (`heading 1`, `Title`), followed
  through `basedOn`. Style ids are localized and arbitrary, so they are only a
  fallback for an id `styles.xml` does not define.
- A run with Hangul, kana or ideographs takes the East Asian font slot whole,
  Latin letters and digits included, where Word switches font per character.
  `eaFontFamily` would say it exactly, but it is a presentation-only field
  the document codec does not store. Theme fonts resolve through the theme,
  by `w:themeFontLang` script when the slot itself is empty.
- Headings store `bold: false` / `italic: false` when Word says so, because the
  named style would add its own. Automatic color is left unset: a stored black
  would be unreadable on the dark page, so an automatically colored Heading
  3 to 6 shows the named style's grey. The painters (canvas, PDF, MCP preview)
  work the color out from the nearest fill under the text, run shading then
  cell (`automaticColor` in `model/color.ts`): white on a dark one, black on a
  light one of the dark page. Nothing is stored, so export stays automatic.
  Paragraph shading is not imported, so it does not count.
- A negative or hanging indent puts text in the left margin, and it shows
  there: pages, headers and footers clip at the top, bottom and right, split
  rows only at the top and bottom.
- An exact line pitch of next to nothing keeps its text readable, where Word
  cuts it away; only the number of an empty item is left out
  (`isMarkerCollapsed`), as it would lie over the next line.
- `w:lineRule="atLeast"` is `minLineHeightPt`: each line is single-spaced but
  never shorter than that. `lineHeight` keeps an approximate multiple for
  clients that do not know the field, and for slides and boards.
- A line fits on a page where its text does: Word lets the space that a multiple
  line height puts below go into the bottom margin. Import marks paragraphs with
  more than single spacing (`spacingOverflow`); stored documents keep their page
  breaks. The page breaks Word stored in double-spaced files show it. `exact`,
  `atLeast` and the document grid are left out: no file tells.
- Between two paragraphs Word leaves the larger of the space after and the
  space before, unless `w:doNotUseHTMLParagraphAutoSpacing` is set; the layout
  adds them up, so the import drops the smaller. Automatic spacing
  (`w:beforeAutospacing`) is 14 pt, and none between list items or against the
  edge of a cell.
- A `w:trHeight` without `w:hRule` is a minimum: that is how Word writes "At
  least". `exact` is a minimum too, as nothing clips a row.
- A document grid (`w:docGrid` of type `lines` or `linesAndChars`) makes a line
  whole steps of `w:linePitch`, times the line spacing; it is stored as
  `minLineHeightPt` (`import/docx-line-grid.ts`). Without a type there is no
  grid, though Word still writes a pitch. `w:snapToGrid` off, `exact` and
  `atLeast` opt out, and so do tables unless the file has
  `w:adjustLineHeightInTable`. The character pitch counts only in indents
  given in characters (below).
- `w:wordWrap` off, the default style of Korean Word, is `breakCjk`: lines may
  break inside a Korean word. Otherwise Korean breaks at spaces.
- Tab stops (`w:tabs`, `import/docx-tabs.ts`) are `tabStops` with `defaultTab`
  (`w:defaultTabStop`, 48 px without it) and `wordTabs`, on paragraphs with a
  tab, a stop or a number; all others keep a tab as wide as its glyph. Each
  layer of styles adds stops and clears those below it. Layout is the one
  slides use (`model/tab-stops.ts`, `view/layout.ts`): a hanging indent is a
  stop, and the text up to the next tab decides where a right, centre or
  decimal one starts. `wordTabs` adds what only Word does: a tab with no stop
  left on its line moves to the next, a right, centre or decimal stop may stand
  in the right indent, and one past the column puts its text against the edge.
  Older Word lets such text run into the page margin; we do not. Leaders (dots,
  hyphens, a line) are drawn on a grid shared by all lines
  (`view/tab-leader.ts`) on the canvas, in PDF and in the MCP preview. Bar tabs
  are dropped. `w:ptab` becomes a stop in the middle or at the end of the text
  column.
- Indents in characters (`w:leftChars`, `w:firstLineChars`, ...) win over
  twips from any layer, and 0 turns them off (`import/docx-geometry.ts`). Files
  where Word stored both show what a character is: at the sides the size of the
  default paragraph style, at the first line that of the text it starts with,
  times its scale, plus twice its letter spacing; the character grid adds
  `w:charSpace` to both. With a hanging indent, `w:leftChars` is where the
  first line starts. `w:beforeLines` and `w:afterLines` count lines of the
  document grid, or of 12 pt.
- The paragraph mark sizes an empty paragraph, and the empty line after a line
  break at the end (`markFontSize`). Next to text it is left out: counting it
  there made three files of the corpus a page longer than Word has them.

#### Lists

`import/docx-numbering.ts` counts as Word does, across the whole document. The
editor counts a list from its neighbours, so a paragraph becomes a native
`list-item` only when the editor would show the same label, with
`marker.marginLevel`, `marker.numbering` and `marker.startAt` set to make that
so. Otherwise the label is written into the text: multi-level numbers (`1.1`),
templates (`제1조`), formats without a scheme (`가.`), numbered headings, and in
table cells anything but `1.` counted from the start of the cell. (A cell shows a
scheme only of an item with a `startAt`, see `cellListLabels`; the export writes
that one, the import does not make it.) Such a label is right at import but does not renumber.
Each header and footer counts on its own.

#### Links and images

`import/docx-links.ts` handles links: external `w:hyperlink` targets and `HYPERLINK` fields become `href` when
`isSafeUrl` accepts them; internal anchors stay plain text. Images are
identified by their bytes, under the policy the Hangul importer uses
(`toDisplayable`). WMF, EMF, BMP and TIFF go through the caller's
`convertImage` (the web app shares the Hangul importer's), and an uncompressed
BMP through `bmpToPng` where there is none (the CLI); what cannot be shown
is skipped and reported through `onImageSkipped` rather than failing the
import. A failed upload of a supported image still fails it, so it can be
retried.

#### Page breaks and sections

`import/docx-page-breaks.ts` turns a `w:br w:type="page"` in a body paragraph
into a `page-break` block, splitting the paragraph around it; what follows is
the same paragraph going on, so it takes no space before, first-line indent or
list label. `w:pageBreakBefore` and a section break also start a page, unless
the next section is `continuous` or `nextColumn`. In a table cell, header or
footer, where the model holds no page break, it stays a line break. A paragraph
with only a page background (a picture behind the text over half the page or
more) starts a page where Word stored one (`w:lastRenderedPageBreak`). An empty
paragraph that only ends its section is left out, since the break stands for
it: on a full page it would take one of its own.

Only one page setup is kept: the last section's, or, when that is just a line or
two (a page number) under a continuous break, that of the section its page began
with. A section on the same paper with other top or bottom margins stores them
on its first block (`BlockStyle.pageTop`, `pageBottom`;
`import/section-margins.ts`), and pagination applies them from the page the
block starts, or the next one when it starts further down. Side margins, and
those of a section on other paper, are lost: the text has one width. Export
writes a section for each such block that follows a page break.

#### Columns

The model has no columns. `import/docx-columns.ts` turns a multi-column section
into a borderless one-row table for each page it takes: a cell per column, and
an empty one per gap. Content splits at column breaks and `nextColumn`
sections, else where an estimate of the heights evens the columns out (or fills
them in turn, when no continuous break follows). A text box wider than a column
goes above or below the table. A column break outside columns starts a page, as
in Word.

A section that goes over a page fills the columns of each page in turn, to 90%
of its height by the estimate, with a page break between the tables; only the
last page is evened out. The first page starts under what is above it, or on a
new page when less than 15% is left. The split is made once, at import: text
edited later does not flow from one column or page to the next, a paragraph is
never split between columns, and where the estimate is off, a page ends early
or its table runs over. The section is flattened into one column when a block
is taller than a column can be (a long table).

#### Footnotes, endnotes and hidden text

A footnote numbered in decimals becomes one of the document
([docs-footnotes-sections.md](docs-footnotes-sections.md)) and is written back to
`word/footnotes.xml`. For endnotes and other footnotes `import/docx-notes.ts` puts
a superscript number at the reference and the notes, in the order of their
references, after a horizontal rule at the end of the document. Numbers
follow the file's `w:numFmt` but run through the whole document, even where
Word restarts them. Text hidden with `w:vanish` is left out, along with
paragraphs whose mark is hidden too.

#### Cropped pictures

`a:srcRect` and the VML `crop*` attributes become `ImageData.crop*`, stored as
`image.crop*` attributes and exported as `a:srcRect`. The whole picture is
uploaded. A negative edge, which adds room around the picture, is ignored.

#### Floating pictures and text boxes

`import/docx-drawings.ts` lists what each child of a run draws, in document
order.

- A picture behind or in front of the text (`wrapNone`) floats: it stays in the
  paragraph of its anchor and keeps its place in `ImageData.float`, below.
- Any other floating picture becomes an inline one at its anchor, at its own
  size (in a group, scaled with the group). Layout already fits a picture to the line, so
  the importer does not cap its width. `import/docx-floating.ts` then moves it
  near its place, see below.
- Left out: Word's picture watermarks, and pictures behind the text that cover
  at least half the page both ways when their place is not known. Inline, such
  a background would push the text that belongs on it off the page.
- `w:object` (embedded objects, form controls) imports as its preview picture.
- The content of a text box follows the paragraph that anchors it, in a table
  cell or header too; the box's border and fill are lost. A box with nothing to
  see adds nothing. Boxes and tables share the nesting cap
  (`MAX_TABLE_NESTING_DEPTH`).
- Word stores a shape twice in `mc:AlternateContent`. Only the first copy with
  text or a picture is read, for uploads as well.

`ImageFloat` is a place and a layer: `x` from the left edge of the column, `y`
from the top of the paragraph or, with `fromPage`, of the page, and `behind`.
It is stored as the attributes `image.floatX`, `floatY`, `floatFrom` and
`floatBehind`, all four each time, since attributes merge. A picture without it
is in the line, as every one stored before. Layout gives one that floats no
room (`LayoutRun.floating`), and `view/floats.ts` works out where it is for the
canvas, the PDF, the preview and the hit test, which draw it below or above all
text of its page. On screen it can be dragged with the mouse within its page;
one behind the text is picked where no text covers it. Export writes a
`wp:anchor` with `wrapNone`. The view without pages shows it in the line.
Import counts a place on the page from the margins of the section, so it holds
in a later column too. In a table cell only an offset from the text is known. A
picture beside a text box of its paragraph does not float: the box goes into
the text, and needs a column of its own to stay clear of it.

`DocxFloats` places the floating tables, the other pictures and the text boxes
of the body, a header or a footer once its blocks are converted. It estimates
paragraph heights (from the font's line) and line widths (without the spaces at
the end, unless underlined) to find the paragraph an object is drawn at. A
picture or box with free room beside that text shares a borderless one-row table
with it; otherwise it goes on a line of its own, aligned or indented to its
place. Objects drawn over the text (`wrapNone`) take the room of the blank
paragraphs they cover. Those that only blank ones wrap around, with half an inch
free, replace as many of them as they are tall here: in Word the lines go on
beside them, and the text below stays where it was. Text beside a `wrapNone`
object keeps its right edge in the column (a negative `marginRight` in its
cell), since Word does not narrow it: spaces and tabs at its end do not wrap.
Paragraphs that start beside a floating table (`w:tblpPr`) go into such a row
with it when an inch is left for them; blank ones alone beside it are dropped,
from half an inch on. A box over the page margin, with no blank paragraph under
it, still takes room of its own: the model has no floating text. Nothing moves
across a page or section break, past a table, or when its place is not clear,
and table cells are left alone.

`import/docx-shapes.ts` draws a diagram as one picture: three or more shapes
anchored to a paragraph with no text of its own, at least two of them without
text. It builds an EMF, as the Hangul importer does, for the injected
`convertImage` to rasterize, and keeps the shapes' text as the picture's `alt`.
Without a converter, or past the Hangul importer's drawing limits, the diagram
counts as a skipped image and its text boxes import as above. A shape it does
not know, a picture or a table in the diagram leaves the paragraph as it was.

### 2.3 Style Mapping

#### Paragraph Properties (`<w:pPr>`)

| OOXML Property | Docs BlockStyle Field |
|----------------|-----------------------|
| `<w:jc w:val="center">` | `alignment: 'center'` |
| `<w:jc w:val="both">` | `alignment: 'justify'` |
| `<w:jc w:val="distribute">` | `alignment: 'justify'`, `justifyKind: 'distribute'` |
| `<w:jc w:val="right">`, `"end"` | `alignment: 'right'` |
| `<w:spacing w:line="360">` | `lineHeight: 1.5` (line/240 = multiplier) |
| `<w:spacing w:before="120">` | `marginTop` (twips → px: value / 20 × 96/72) |
| `<w:spacing w:after="120">` | `marginBottom` (twips → px) |
| `<w:ind w:firstLine="720">` | `textIndent` (twips → px) |
| `<w:ind w:hanging="360">` | negative `textIndent` (twips → px) |
| `<w:ind w:left="720">` | `marginLeft` (twips → px) |
| `<w:ind w:right="720">` | `marginRight` (twips → px, may be negative) |
| `<w:wordWrap w:val="0">` | `breakCjk`: Hangul words may break at any syllable |
| `<w:widowControl>`, `<w:keepNext>`, `<w:keepLines>` | the flag of that name; widow control is on unless the file, or a style, turns it off |
| `<w:spacing w:line="400" w:lineRule="exact">` | `lineHeightPt: 20` |
| `<w:spacing w:line="400" w:lineRule="atLeast">` | `minLineHeightPt: 20` |
| `<w:pStyle w:val="1">` | `type: 'heading'`, map style ID to heading level |

#### Run Properties (`<w:rPr>`)

| OOXML Property | Docs InlineStyle Field |
|----------------|------------------------|
| `<w:b/>` | `bold: true` |
| `<w:i/>` | `italic: true` |
| `<w:u w:val="single"/>` | `underline: true` |
| `<w:strike/>` | `strikethrough: true` |
| `<w:sz w:val="24"/>` | `fontSize: 12` (half-points → points) |
| `<w:rFonts w:ascii="Arial"/>` | `fontFamily: 'Arial'` |
| `<w:spacing w:val="20"/>` | `letterSpacing: 1` (twips → points), both ways |
| `<w:color w:val="FF0000"/>` | `color: '#FF0000'` |
| `<w:highlight w:val="yellow"/>` | `backgroundColor: '#FFFF00'` |
| `<w:shd w:fill="FFFF00"/>` | `backgroundColor: '#FFFF00'` (`pctN` mixes in `w:color`) |
| `<w:vertAlign w:val="superscript"/>` | `superscript: true` |
| `<w:noBreakHyphen/>` | text `U+2011` |
| `<w:sym w:font="Wingdings" w:char="F0FE"/>` | text, mapped to Unicode where the Hangul importer's table has it |

#### Table Properties

| OOXML Property | Docs Table Field |
|----------------|------------------|
| `<w:tblGrid><w:gridCol w:w="N"/>` | `columnWidths` (shares of the text width of the last section) |
| `<w:jc>`, `<w:tblInd>`, `<w:tblpPr>` (across the page) | the table block's `marginLeft`; before Word 2013 mode the first cell's text, not the edge, lines up |
| `<w:hidden/>` in `<w:trPr>` | the row is left out, unless it is in a vertical merge, holds text that is not hidden, or no other row is left |
| `<w:gridSpan w:val="2"/>` | `colSpan: 2` |
| `<w:vMerge w:val="restart"/>` | `rowSpan` (count consecutive vMerge cells) |
| `<w:vMerge/>` (continue) | `colSpan: 0` (covered cell); the export writes one per row, as wide as the merged cell |
| `<w:shd w:fill="E7E6E6"/>` | `style.backgroundColor: '#E7E6E6'` |
| `<w:vAlign w:val="center"/>` | `style.verticalAlign: 'middle'`, both ways |
| `<w:tcBorders>` | `style.borderTop/Right/Bottom/Left`; `w:tl2br`/`w:tr2bl` → `borderDiagonalDown`/`Up`, both ways |
| `<w:tcMar>`, `<w:tblCellMar>`, table style: left/right | `style.padding` (the larger; 108 twips when absent, as in Word) |
| `<w:tblHeader/>` on the leading rows | `TableRow.repeatHeader` |
| `<w:trHeight w:hRule="exact"/>` | `rowHeights` with `TableRow.exactHeight`; any other rule is a least height |
| `<w:tcMar>`, `<w:tblCellMar>`, table style: top/bottom | `style.paddingY` (half their sum, which keeps the row height; cell over table over style; 0 when absent, as in Word) |

Row heights depend on the last line and on paragraph spacing inside cells: see
"Line placement" in [docs-tables.md](docs-tables.md). Export writes the
vertical margin as `<w:tcMar>` top and bottom unless it is 0, and `padding` as
left and right unless it is our 4 px default.

The parts of a table style (`w:tblStylePr`) are resolved cell by cell at import
(`import/docx-table-styles.ts`), into plain fills, borders, margins, run and
paragraph styles. The whole table comes first, then column bands, row bands,
the last and first column, the last and first row, and the corners; direct
formatting goes on top. `w:tblLook` decides which parts apply. `w:cnfStyle`,
which repeats Word's own answer, is not read. A part's outer borders are drawn
around it and its inside borders between its cells. Rows added later in the
editor do not take part.

A side with no border anywhere in the file becomes a border of kind `none`,
since an absent one is our default line. A file without `w:docDefaults`, as our
own export writes, keeps it absent.

#### Page Setup (`<w:sectPr>`)

| OOXML Property | Docs PageSetup Field |
|----------------|----------------------|
| `<w:pgSz w:w="11906" w:h="16838"/>` | A4 paper (twips → px at 96 DPI) |
| `<w:pgMar w:top="1440" .../>` | `margins` (twips → px); another section's top and bottom go on its first block |
| `<w:pgSz w:orient="landscape"/>` | `orientation: 'landscape'` |
| `<w:pgMar w:header="720" w:footer="720"/>` | `HeaderFooter.marginFromEdge` (last section's, like the page itself) |

**Unit Conversions:**

```
1 inch = 1440 twips = 914400 EMUs = 72 points = 96 CSS px
twips → px: value × 96 / 1440
EMUs → px: value × 96 / 914400
half-points → points: value / 2
```

### 2.4 Image Import Flow

1. Parse `word/_rels/document.xml.rels` to build `rId → filename` map.
2. For each picture of a run (DrawingML shown; VML gives its size in CSS):
   a. Extract the relationship ID from `<a:blip r:embed="rId5"/>`.
   b. Read the image bytes from the zip (`word/media/image5.png`).
   c. Read `<wp:extent cx="..." cy="..."/>` for dimensions (EMUs → px).
   d. Upload to image service → receive URL.
   e. Create an inline with `text: '\uFFFC'` and `style.image: { src, width, height }`.

### 2.5 Nested Table Handling

When a `<w:tbl>` is encountered inside a `<w:tc>` (table cell), it is
imported as a native nested `table` block:

1. `convertTable` recurses on the inner `<w:tbl>` (see `convertTable` in
   `docx-importer.ts`, which calls itself for `<w:tbl>` cell children).
2. The resulting `table` block is appended to the parent cell's `blocks`,
   so structure, widths, merges, and styling are preserved rather than
   flattened to text.

The grid walk is direct-child only (`findDirectChild`) so a nested grid
never inflates the outer table's column count.

### 2.6 Frontend Integration

Add an "Import" option to the document creation UI:

1. User clicks "Import DOCX" in the document list or editor toolbar.
2. File picker opens, filtered to `.docx`.
3. File is read as `ArrayBuffer` via `FileReader`.
4. `DocxImporter.import(buffer, imageUploader)` is called:
   - `imageUploader: (blob: Blob, filename: string) => Promise<string>` is
     provided by the frontend to abstract the upload API call.
5. Returns a `Document` object.
6. A new document is created via the backend API, and the imported `Document`
   is set as the initial content.

### 2.7 Dependencies

- **JSZip** (`jszip`) — .docx unzipping in the browser.
- No XML parser library needed — use browser-native `DOMParser`.

---

## Phase 3 — DOCX Export

### 3.1 Architecture

```
┌──────────────┐   Document    ┌──────────────┐    Blob     ┌──────────────┐
│  DocStore     │ ────────────► │ DocxExporter  │ ──────────► │  Download    │
│  (editor)     │              │ (packages/    │             │  (browser)   │
│               │              │  docs)        │             │              │
└──────────────┘               └──────────────┘             └──────────────┘
                                     │
                                GET /images/:id
                                     │
                                     ▼
                               ┌──────────┐
                               │  Fetch   │
                               │  images  │
                               └──────────┘
```

Location: `packages/docs/src/export/docx-exporter.ts`

### 3.2 Generation Pipeline

```
Document ──► Build XML strings ──► Fetch images ──►
  Package into ZIP ──► Generate Blob ──► Trigger download
```

**Steps:**

1. **Generate `word/document.xml`** by walking `Document.blocks`:
   - Each `paragraph` block → `<w:p>` with `<w:pPr>` and `<w:r>` runs.
   - Each `table` block → `<w:tbl>` with rows, cells, merged cells.
   - Each image inline → `<w:drawing><wp:inline>` with embedded relationship.
2. **Generate `word/styles.xml`** with default styles and heading definitions.
3. **Generate `word/headerN.xml` / `word/footerN.xml`** from the headers and
   footers of the `Document`, one each.
4. **Fetch image blobs** from their URLs and add to `word/media/`.
5. **Generate `word/numbering.xml`** when the document has a list
   (`export/docx-lists.ts`). The editor starts a list over by what stands
   between two items (`computeListCounters`), Word only where the `w:num`
   changes, so every run of numbers is a `w:num` with `w:startOverride`, and
   runs that look the same share a `w:abstractNum`. In table cells every level
   is `1.` unless the item has a start of its own (`cellListLabels`). The paragraph carries the
   place of text and marker as `w:ind`, over the indent of the level.
   An empty paragraph writes its style on the paragraph mark, which gives the
   line its height in Word. `w:eastAsia` names the run's own font when that has
   Hangul (`hasHangul`, by catalog or by name), else Noto Sans KR.
6. **Generate `word/_rels/document.xml.rels`** with image, link, numbering and
   header/footer relationships. A header or footer has a `.rels` of its own.
   A link is written only when the importer's `externalHref` accepts it.
7. **Generate `[Content_Types].xml`** registering all parts.
8. **Package** all parts into a ZIP using JSZip.
9. **Generate Blob** and trigger a browser download via `<a>` click.

### 3.3 Style Mapping (Reverse of Import)

The export maps Docs model properties back to OOXML XML attributes using the
inverse of the tables in Section 2.3 (px → twips, points → half-points, etc.),
with one asymmetry: **import is lenient, export is not**.

The model holds whatever string reached it — DOCX/PPTX import copies
`w:shd/@w:fill` verbatim, the HTML-paste path stores browser-normalized CSS
such as `rgb(255, 0, 0)`, and the issue #728 "reset color" used to store `''`.
Those are not OOXML values, so writing them verbatim yields a file Word
refuses to open, and (for values that reach an attribute unescaped) an
injection sink. Every value-typed attribute is therefore resolved through a
converter that can fail closed:

| Sink | Converter | Failure behavior |
|------|-----------|------------------|
| `<w:color w:val>`, `<w:shd w:fill>` (run + cell) | `toRgbHexColor` (`model/color.ts`, DOCX-facing alias `toDocxHexColor`) | attribute dropped; the run/cell inherits the document default |
| `<w:jc w:val>` | `DOCX_ALIGNMENTS` lookup, or the literal `distribute` | falls back to the `left` default (no element emitted) |
| `<w:pStyle w:val="HeadingN">` | `toHeadingStyleId` (integer 1–6) | element dropped; the paragraph exports unstyled |
| `<w:rFonts w:ascii/@w:eastAsia>` | `escapeXmlAttr` | escaped, never dropped (any family name is legal) |

`toRgbHexColor` accepts `#RGB`, `#RRGGBB`, `#RRGGBBAA` and `rgb()`/`rgba()`,
normalizes to the six upper-case hex digits `ST_HexColor` requires, clamps
out-of-gamut channels, and returns `undefined` for everything else. A **fully
transparent** color (`rgba(0,0,0,0)`, `#00000000`) also returns `undefined`:
these attributes carry no alpha, so keeping the triplet would paint an opaque
black block where the screen shows nothing. Partial alpha keeps the triplet and
renders opaque, which is closer to what the user sees than dropping the color.
Because the converter returns only `[0-9A-F]{6}`, these attributes are
injection-proof by construction rather than by escaping.

The same normalizer backs the PPTX exporter's `<a:srgbClr val>` — see
[slides-pptx-export.md](../slides/slides-pptx-export.md).

#### Tables

- Columns are written in whole twips with `w:tblLayout` `fixed`, else Word
  widens one for its longest word. A column of none, which Hangul files have
  under merged cells, is 1 twip wide: a grid with a 0 counts as having no widths.
- Word joins two tables that follow each other, and wants a paragraph after one
  that ends a cell, a header, a note or the body. Between and after them goes a
  paragraph 1 pt high (`TABLE_SPACER`), with the margins of the tables above it;
  the one that ends the body has none, as it could open a page. The importer
  knows it by its paragraph style, takes it out again and gives the margins back
  (`withoutTableSpacers`).
- Word draws the lines of every cell a merged one covers, so those below the
  first repeat its left and right line, and the last one its bottom line.
- A table that has a cell without a border of its own gets `w:tblBorders` with
  our default line, and every table `w:tblCellMar` with our 4 px: Word's
  defaults are no line and 5.4 pt.
- A line break inside a paragraph (`\n`) is a `w:br`.

#### Documents that came from Hangul

`export/docx-hangul.ts` puts a document of the Hangul importer into what Word
knows before anything is written. Only paragraphs marked `hangulWidths`, those
in `cellLayout: 'hwp'` tables and the tables themselves are changed; every
other document is written as it is. A form fills its page to the last
millimetre, so a row that is a little too high is a page more.

- **Line pitch**: Hangul's goes by the size of the text, Word's by the face it
  finds. Where the pitch is no lower than the line Word has for the faces of the
  paragraph (`letLinesGrow`: 1.30 em for 돋움 and the other Windows faces, 1.73
  for 맑은 고딕 and for any face Word may have to replace), `w:line` is `atLeast`:
  the same height, and the line grows with larger text. So is a line with a
  picture in it, which an exact pitch would cut off. Elsewhere it stays
  `exact`, as Word would make the line higher: pitches under 130 %, lines lowered
  for their cell, and text with characters outside KS X 1001 (`➔`), which Word
  takes from a face we do not know. Text made larger there is cut off until the
  pitch is changed too. About half of the paragraphs of the official forms may
  grow. The paragraph mark counts for the height of an `atLeast` line, so it is
  written in the face and size of the text, not left at the 11 pt Arial of the
  style. This rests on the line heights above; it was not opened in Word.
- **Tabs of a hanging paragraph**: Word stops at the hanging indent, Hangul does
  not. The default stops before the indent are written out (`stopsBeforeIndent`),
  since Word passes them by for it, and `w:noTabHangInd` turns the stop off. That
  setting goes for the whole file, so a document with a list, or with such a
  paragraph that is not Hangul's and has no stop of its own at the indent, does
  without. Our importer does not read it.
- **Cells**: Hangul leaves out the space under the last line, Word counts it and
  takes the line above the row from its height as well. Where the row has no
  room for that, the lines of the last paragraph give it up, down to 0.95 of the
  text size, then the margins of the cell. The number of lines is an estimate.
- **Table margins** go to the paragraph beside the table: Word's tables have none.
- **Indents** wider than the cell are cut to what the editor shows
  (`fitIndents`), and `oneLine` text gets letter spacing that makes it fit.
- **Page end**: Hangul lets the last line, and a table that is one character of
  its line, run into the bottom margin. The margin is smaller by that much
  (`makeRoomUnderPages`). Only tables as high as a page are looked at: a low one
  that hangs over the end where it happens to land still moves to the next page.
- **Headers and footers** higher than their margin push the text in Word and not
  in Hangul. They start nearer to the edge of the page, as the editor has them.
- An empty paragraph under a table that ends a page is 1 pt high, and so is the
  paragraph of a page break, in every document. At the end of the body the
  spacer after the table stands for it, so it does not come back on import.
- Not carried over: Hangul's width of spaces and `spaceSqueeze`, `breakLatin`,
  and the names of its own faces (`hangulFaces`), for which Word takes the
  substitute's name.

### 3.4 Image Export Flow

1. For each inline with `style.image`:
   a. Fetch the image from `image.src` URL.
   b. Determine the content type from the response.
   c. Add the image bytes to `word/media/imageN.{ext}`.
   d. Create a relationship entry `rIdN → media/imageN.{ext}`.
   e. Generate `<w:drawing>` XML referencing `rIdN` with dimensions in EMUs.

### 3.5 Frontend Integration

- "Export as DOCX" button in the editor toolbar / file menu.
- Click → `DocxExporter.export(document, imageFetcher)` → Blob → download.
- `imageFetcher: (url: string) => Promise<Blob>` abstracts image fetching.
- A failed image fails the export. `DocxExporter.export`'s fourth argument,
  `onImageError`, opts the caller out of that: the failure is reported there
  and the run is omitted instead. Only the CLI passes one — behind its SSRF
  guard a refused `src` is ordinary — while the browser keeps the throw its
  export UI can report. See
  [`docs-pdf-export.md`](docs-pdf-export.md#surviving-a-failed-image-onimageerror).

### 3.6 Dependencies

- **JSZip** (`jszip`) — packaging the .docx ZIP.
- No additional libraries — XML is generated as template strings.

---

## Fidelity against Word (local only)

`pnpm frontend compare:docx <corpus> --out <dir>` imports each document of a
local corpus, lays it out and paints its pages with the editor's own code, and
compares them with the PDF Word exported from the same file
(`docx/<id>.docx`, `word/<id>.pdf`). It reports page counts and the share of
painted cells that differ (`inkScore`), and writes side-by-side page images.

- Pages are compared at true size on a 1 pt grid. A cell matches when its value
  lies in the range of its neighbours on the other side; without that, text
  half a point off already scored 25%. With it, text up to 1 pt off scores at
  most about 9%, and that is the noise floor.
- `missingFonts` names the fonts the machine lacks. Those documents also
  measure the substitute font, not only the importer.
- The corpus holds third-party documents and stays out of the repository, so no
  CI lane runs this; pin what it finds with synthetic unit fixtures.

---

## File Structure

```
packages/docs/src/
  model/
    types.ts                    # + ImageData, image field on InlineStyle
    image-float.ts              # Place of a picture behind or in front of the text
  view/
    floats.ts                   # Where such pictures are on a page
  import/
    docx-importer.ts            # Main importer entry point
    docx-parser.ts              # XML parsing utilities
    docx-drawings.ts            # Pictures and text boxes of a run
    docx-floating.ts            # Place of floating tables, pictures and boxes
    docx-shapes.ts              # Diagrams of shapes, drawn as one picture
    docx-header-footer.ts       # Which header and footer parts to show
    docx-notes.ts               # Footnotes and endnotes
    docx-page-breaks.ts         # Page breaks and sections
    docx-columns.ts             # Multi-column sections as layout tables
    docx-style-map.ts           # OOXML → Docs style conversion
    units.ts                    # OOXML unit conversions (twips/EMUs/half-points → px/pt)
  export/
    docx-exporter.ts            # Main exporter entry point
    docx-templates.ts           # XML generation utilities
    docx-style-map.ts           # Docs → OOXML style conversion
  view/
    fonts.ts                    # Font registry and loading

packages/backend/src/
  image/
    image.module.ts
    image.controller.ts
    image.service.ts
    image.config.ts

docker-compose.yaml             # MinIO service (part of the default stack)
```

---

## Risks and Mitigation

| Risk | Mitigation |
|------|------------|
| Complex OOXML edge cases (theme colors, inherited styles) | Start with direct property values; add theme resolution later if needed |
| Large image files slowing import | Validate file size (10 MB limit per image); show progress indicator |
| Korean fonts not available on user's system | Fallback to Noto Sans/Serif KR from Google Fonts |
| Export fidelity — Word may render differently | Test with Word, Google Docs, LibreOffice; focus on structural correctness over pixel-perfect |
| S3 credentials in dev environment | MinIO with default creds for local dev; real S3 for production |
