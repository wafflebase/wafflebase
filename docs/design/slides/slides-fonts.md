---
title: slides-fonts
target-version: 0.7.3
---

<!-- Make sure to append document link in design README.md after creating the document. -->

# Slides Rich Fonts

## Summary

The font picker used to be a closed, hardcoded list of ~19 families
loaded as a **single Google Fonts CSS `<link>` at bootstrap** — fine for
a small curated set but not the rich font experience users expect from
Google Slides / Canva (hundreds to thousands of families, searchable,
previewed in-place).

That rich-fonts system is now **shipped** (P0–P2). The catalog is a
**build-time-generated data file** (`font-catalog.data.ts`, ~105 curated
entries) with **per-font lazy loading** (`ensureFontLink`), a
**"More fonts…" search dialog** over the full ~1,900-family Google Fonts
library (`font-catalog.full.ts`, dynamic-imported), and a per-browser
**recent-fonts** list. On the export side, **license-aware embedding is
partly shipped** (P3-a: Docs PDF embeds curated Google Fonts, and PPTX export
writes a deck's own embedded fonts back); a per-presentation used-fonts set,
license-notices page, and PPTX embedding of catalog fonts remain (see the Phased rollout table).

The shared text-formatting components (`font-catalog.ts`,
`font-family-picker.tsx`, `fonts.ts`) are used by **both Docs and
Slides**, so this work lands in the shared layer and benefits both
editors; Slides is the driving surface.

### Goals

- Expand the available fonts from ~19 to a **curated 100+** (P1), with a
  path to the **full Google Fonts library (~1,800)** via search (P2).
- Keep first paint fast: only **fonts in use + the curated menu** load
  at bootstrap; everything else loads **on demand** (selection / hover /
  in-view preview).
- A **"More fonts…" dialog** with search, category, and script
  (Korean / Latin) filters, each row previewed in its own typeface.
- **License correctness**: every **web-font** catalog entry carries its
  license (`OFL` / `APACHE2` / `UFL`) — the non-web system faces
  (`webFont: false`, e.g. Arial/Times New Roman) omit it since we never
  embed their bytes. The data is sourced at build time from the
  authoritative `google/fonts` repo, and embedded fonts ship their
  license texts.
- **Export parity**: PDF (and later PPTX) export embeds any used Google
  Font, not just Noto KR.

### Non-Goals

- **User-uploaded brand fonts** (Canva Brand Kit style). Deferred — it
  introduces a license-attestation flow we do not need while we stay
  inside Google Fonts. Noted as a future phase only.
  `POST /fonts` exists for deck imports and is not that feature: nothing in
  the product offers a font upload.
- **Self-hosting the font files.** Deck-embedded fonts are the exception
  (see [Embedded fonts in imported decks](#embedded-fonts-in-imported-decks)).
  For the catalog we keep using the Google Fonts CSS
  API for on-screen serving. Self-hosting is revisited only if CSP /
  offline requirements force it.
- **Variable-font axis UI** (weight/optical-size sliders). Out of scope;
  we keep the current bold/regular weight model.
- Changing the Canvas text rendering or `resolveFontFamily` fallback
  semantics beyond what lazy loading requires.

## Proposal Details

### Background: how fonts flow today

| Concern | Current implementation | File |
| --- | --- | --- |
| Catalog | Generated `FONT_CATALOG = FONT_CATALOG_DATA` (~105 entries, with `license`/`eager`) | `font-catalog.ts:66`, `font-catalog.data.ts` |
| Full library | ~1,900-family `FONT_CATALOG_FULL`, dynamic-imported for the dialog | `font-catalog.full.ts`, `font-catalog-full-loader.ts` |
| Bootstrap load | One Google Fonts CSS `<link>` built from the **`eager`** entries only | `buildGoogleFontsHref()` `font-catalog.ts:102` |
| Lazy load | `ensureFontLink(family, weights)` injects a per-family CSS `<link>` on demand | `font-catalog.ts:142` |
| Fonts of an open document | `setUsedFontLoader`: the first use of a family in `resolveFontFamily` loads it if the catalog serves it, then the editors repaint | `fonts.ts`, `font-catalog.ts` |
| Runtime load | `FontRegistry.ensureFont()` → `document.fonts.load()` → re-layout | `fonts.ts` |
| Fallback chain | `resolveFontFamily()` maps family → CSS stack, injects Noto KR for Hangul | `fonts.ts` |
| Prefetch | Picker item `onPointerEnter` → `onPrefetch` → `ensureFontLink` | `font-family-picker.tsx` |
| PDF embed | Curated Google Fonts subset-embedded (P3-a); Noto KR + arbitrary curated families | `pdf-fonts.ts`, `pdf-painter.ts` |

The two original structural limits — a **closed hardcoded catalog** and a
**bootstrap that loaded the whole catalog in one CSS request** — have both
been removed: the catalog is generated data, and the bootstrap link now
covers only the small `eager` set while the long tail lazy-loads via
`ensureFontLink`.

### Fonts the reader lacks

`FONT_MAP` (`packages/docs/src/view/fonts.ts`) paints a font the reader lacks
in one of the same width, so lines break where PowerPoint broke them. The
stored name never changes, and an installed font always comes first.

Ratio of the painted width to the saved one, from 11 strings per font set in
the font file a deck embeds or, where marked, from `wrap="none"` boxes, whose
saved width is that of the text in PowerPoint:

| Named | Painted | Ratio | Before |
| --- | --- | --- | --- |
| Corbel | Carlito | 1.00 | 1.11 (Noto Sans KR) |
| Consolas | Anonymous Pro | 1.00 | 1.09 (0.60 em against 0.55) |
| Arial Black (9 boxes) | Archivo Black | 1.00 | 0.83 |
| Helvetica Neue | Arial | 1.00 | 1.03 |
| 나눔바른고딕 | IBM Plex Sans KR | 1.00 | 1.02, Light 1.08 (19 boxes) |
| 나눔고딕, 나눔명조, 배달의민족 주아 and 도현 | Nanum Gothic, Nanum Myeongjo, Jua, Do Hyeon | same design | |

Some stand-ins are **faces of our own** (`derivedFace`). CSS cannot ask for one
weight or one scale of a family inside a list of families, so the frontend takes
the rules of an open family from its Google stylesheet and registers them under
a private name with `size-adjust`, or for one weight only
(`derived-face-css.ts`). The files are the same ones, so nothing is fetched
twice, and nothing at all until a document names such a font. For the weights in
the bootstrap stylesheet that one is read again from the browser's cache.

| Named | Painted | Widths |
| --- | --- | --- |
| 굴림, 돋움, 함초롬돋움, unlisted HY…, 한양…, 휴먼…, 한컴… | Gothic A1, syllables scaled to 1 em, space to 0.333 em | those of the font in PowerPoint's PDFs |
| 맑은 고딕 | the same Hangul; Latin, digits and signs of Open Sans at 96 %, space 0.352 em | " ; 2 to 3 % a letter |
| HY견고딕, HY헤드라인M, other 견고딕 and headline names | Gothic A1 ExtraBold, as above | " |
| HY견명조 | Noto Serif KR Black | by name only: no deck with it |
| Calibri Light | Open Sans Light at 89.8 % | 2 % a letter, 0.6 % a line |

Calibri Light: Carlito fits its widths better (0.3 % a letter at 98.8 %) but has no
light weight; Lato Light, which Carlito comes from, is off by 3.3 % a letter and
12 % in capitals. Of 691 sans families in Google Fonts none with a light weight
is much closer than Open Sans.

An unlisted Korean sans of another maker is painted in Noto Sans KR (0.92 em a
syllable). PowerPoint puts 맑은 고딕, 1 em, in place of a font it lacks itself, so
a deck saved without its font comes out narrow here.

**A weight in the name** ("Poppins SemiBold", "Roboto Light", "나눔고딕
ExtraBold"): the chain is the name as it is, that weight of the family from the
catalog, then the plain family. If the family has no such weight ("Bebas Neue
Bold"), the plain one is loaded. Bold text in such a face is emboldened by the
browser up to Medium and painted as it is from SemiBold on, as PowerPoint does.

Line height stays that of before (`font-metrics.ts`), or stored documents would
move. Docs PDF export embeds the Latin stand-ins (`metricTwin`; Carlito for Calibri
Light); Hangul there is always Noto KR, so it is narrower than its line. The backend preview has its own fonts and estimated widths.
Not covered, for lack of known widths: Tw Cen MT, Gill Sans MT, Yu Gothic UI.

### License model (why "everything in Google Fonts is usable")

Every family served by Google Fonts is licensed under exactly one of
three open licenses — Google filters at intake:

| License | Share | Commercial | Web serve | Doc embed (PDF/PPTX) |
| --- | --- | --- | --- | --- |
| **OFL** (SIL Open Font License) | ~99% | ✅ | ✅ | ✅ explicit |
| **Apache 2.0** | small (Roboto family etc.) | ✅ | ✅ | ✅ |
| **UFL** (Ubuntu Font License) | tiny (Ubuntu family) | ✅ | ✅ | ✅ |

All three permit commercial use with **no attribution requirement** and
**explicitly permit embedding into documents** (OFL FAQ: embedding a
font in a document is not "redistribution of the font software"). So
there is no "forbidden" font inside Google Fonts — the only obligations
arise when we **ship font bytes** (export embed / bundling):

1. **Carry the license text** with embedded/bundled fonts. Satisfied by
   an in-app open-source notices page collecting per-license texts.
2. **OFL Reserved Font Name (RFN)**: a subset is a "modified" font;
   don't redistribute it under the original name. PDF/PPTX subset
   embedding is standard industry practice and is internal to the
   exported file — we just must not re-publish the subset as a named
   font.

#### Identifying a font's license programmatically

The official `googleapis.com/webfonts/v1` REST API **does not expose a
license field** (confirmed: it returns
`family/variants/subsets/files/category/menu/axes/lastModified` only).
The authoritative source is the **`google/fonts` GitHub repo**:

- Top-level directory = license: `ofl/`, `apache/`, `ufl/`.
- Each family folder has a `METADATA.pb` with `license: "OFL"`.

So license must be captured at **build time** from the repo metadata,
not at runtime from the API. The `fontsource/google-font-metadata` npm
package aggregates this into JSON and is a convenient build input.

### Catalog: hardcoded list → generated data

The hand-maintained `FONT_CATALOG` array was **replaced by
build-time-generated data** committed to the repo as a TS module. The
shipped entry shape (`FontEntry` in `font-catalog.ts`) is:

```ts
export interface FontEntry {
  label: string;              // display label (e.g. '나눔고딕')
  family: string;             // canonical Google Fonts family
  group: FontGroup;           // Korean | Sans-serif | Serif | Monospace | Display | Handwriting
  webFont: boolean;           // Google Fonts face (needs a CSS link) vs local/system
  weights?: string;           // wght axis values, e.g. '400;700' (default '400;700')
  license?: 'OFL' | 'APACHE2' | 'UFL';   // web-font entries only; omitted for system faces
  scripts?: string[];         // Google "subsets": 'latin', 'korean', ...
  eager?: boolean;            // true → loaded in the bootstrap CSS link
}
```

`license` is optional: the ~10 non-web system faces (`webFont: false`)
carry no license value because we never ship their bytes; only the
embeddable web-font entries are guaranteed to carry one of the three
licenses.

Generator scripts under `packages/frontend/scripts/` (run on demand —
**not** at every build, to keep the catalog deterministic and
reviewable) read `google/fonts` metadata and emit committed TS modules:

- `build-font-catalog.mjs` → `font-catalog.data.ts` (`FONT_CATALOG_DATA`,
  ~105 curated entries: Korean body + display, popular Latin sans/serif/mono,
  plus non-web system faces).
- `build-font-catalog-full.mjs` → `font-catalog.full.ts`
  (`FONT_CATALOG_FULL`, the full ~1,900-family library), consumed only by
  the "More fonts…" dialog via a dynamic import so the editor bundle isn't
  bloated.
- `build-font-files.mjs` → `font-files.data.ts` (per-family gstatic TTF
  URLs) for the PDF export-embed path.

`font-catalog.ts` keeps its existing **named exports and types** (the
`value: string` picker contract, `FONT_SIZE_PRESETS`, etc.) so call sites
don't change; only the data source is now the generated module
(`FONT_CATALOG = FONT_CATALOG_DATA`).

### Loading model: bootstrap-all → per-font lazy

The bootstrap injector was generalized into a **per-family** loader
(shipped):

- `useGoogleFontsLink` / `ensureGoogleFontsLink` still inject **one CSS
  `<link>` at view mount**, but `buildGoogleFontsHref()` now builds it
  from the **`eager`** web fonts only (the small set existing documents
  render with), not the whole catalog — so the dropdown previews are
  instant while the bootstrap request stays small.
- `ensureFontLink(family, weights)` injects a **per-family CSS `<link>`**
  the first time a non-eager family is *applied* — selection, or picker
  hover as a prefetch. It no-ops for system faces (`webFont: false`), for
  `eager` fonts already in the bootstrap link, and when a link for that
  family already exists; the DOM (`data-wafflebase-font` attribute), not
  module state, is the idempotency source so it survives HMR. It is wired
  into both editors' pickers and toolbars (Docs and Slides).
- `ensurePreviewFontLink(family, text, weights)` is the **preview**
  counterpart, and the one an in-view row calls. Merely painting a label
  needs a handful of glyphs, so it requests exactly those via the css2
  `&text=` parameter and exactly one weight (`previewWeight` — the family's
  *first* cut, never a hardcoded 400, because a family that ships no 400
  answers HTTP 400 and strands the row in a fallback face). Its links carry
  `data-wafflebase-font-preview`, a deliberately different marker from
  `data-wafflebase-font`, so a subset can never be mistaken for a full load
  and applying a previewed family still fetches the whole thing.
  - It also refuses to inject when the family is **already loaded in full by
    any stylesheet in the document** — including
    `packages/frontend/index.html`'s own app-shell link (`Inter`,
    `Fraunces`, `JetBrains Mono`), which no catalog flag describes. A
    `&text=` response has no `unicode-range`, so declared later it wins the
    cascade for every codepoint and would *remove* glyphs from a face that
    already had them.
  - A row whose weights are unknown does not preview yet: the picker's
    Recent section can name a family from the full library that the curated
    catalog has no entry for, so it pulls `loadFullFontCatalog()` and holds
    the row back until the weights resolve (or the load fails).
  - **A subset is borrowed, not owned.** The same missing `unicode-range`
    that makes a subset dangerous over an already-loaded family makes it
    dangerous over a family the *document* uses: while connected it is that
    family's face everywhere, so body text would paint the row's handful of
    glyphs and fall back for the rest. So the two preview surfaces call
    `releasePreviewFontLinks()` when their list unmounts, and the picker
    calls it once more before handing a pick to `onChange` — the caller
    immediately asks the Font Loading API about that family, and a subset
    still connected is a face `check()`/`load()` answers with. Nothing but
    these lists ever injects a subset, so releasing all of them is
    sufficient, and the browser's HTTP cache makes the next open free.
- `FontRegistry.ensureFont()` is unchanged — it already does
  `document.fonts.load()` + re-layout notification; the only addition is
  that the CSS `<link>` for that family must be present first, which
  `ensureFontLink` guarantees.
- FOUT is handled via `display=swap`; the re-layout listener repaints the
  Canvas when the real face resolves.

### UX: "More fonts…" dialog + recent / in-use

`font-family-picker.tsx` keeps its grouped dropdown of **curated +
recent** families, and has a **"More fonts…"** item at the bottom that
opens `MoreFontsDialog` (`more-fonts-dialog.tsx`, shipped):

- **Search** box over the full catalog.
- **Category** and **script** (Korean / Latin / …) filters
  (`more-fonts-filter.ts`: `FontCategoryFilter` / `FontScriptFilter`).
- Each visible row previews in its own family via an `IntersectionObserver`
  that calls `ensurePreviewFontLink` only for on-screen rows — so a row
  costs its own glyphs at one weight, not the family's whole character set.
- The dialog lazy-loads the full library through `loadFullFontCatalog()`
  (a memoized dynamic import of `font-catalog.full.ts`).
- Selecting a font adds it to the user's **recent** list, so it surfaces
  in the dropdown next time.

**Where the recent list lives:** "Recent" is a per-browser list in
`localStorage` (`font-recents.ts`: `getRecentFonts` / `addRecentFont`,
capped at `RECENT_FONTS_MAX`). The same shared dialog is reused by both
Docs and Slides.

> **Not yet built:** the originally-planned **per-presentation used-fonts
> set** (a `usedFonts: string[]` persisted on the Yorkie presentation/meta
> object, shared by collaborators and the export path) is not implemented —
> no such field exists. Only the local `localStorage` recents shipped.

### Export: license-aware embedding

**Status: P3-a shipped (Docs PDF).** Curated Google Fonts now embed their
real face in Docs PDF export. The frontend injects a `fontResolver`
(`PdfExportOptions.fontResolver`) backed by the generated
`font-files.data.ts` (per-family version-pinned gstatic TTF URLs from
`scripts/build-font-files.mjs`); `pdf-fonts.ts` `scanFontsUsed` collects
the curated families used on Latin text and `pdf-painter.ts`
`embedAllFonts` subset-embeds regular + bold (italic via oblique shim).
Scope is the curated catalog only; full-library picks and system fonts
fall back to Helvetica/Times. Slides PDF export is raster, so it embeds
nothing. License notices (P3-b) and PPTX embedding of catalog fonts (P3-c) remain. See
[`docs/design/docs/docs-pdf-export.md`](../docs/docs-pdf-export.md).

How it shipped: `pdf-fonts.ts` historically hardcoded four Noto KR URLs
in `DEFAULT_URLS`. P3-a generalized that to resolve **any curated Google
Font** to its TTF via the generated
`packages/frontend/src/components/text-formatting/font-files.data.ts` —
per-family version-pinned `fonts.gstatic.com` static URLs (regular + bold),
not GitHub/jsdelivr raw paths. The existing IndexedDB cache + fontkit
subsetting is reused, so each used family is fetched once and
subset-embedded.

Remaining work: collect the license of every embedded family and surface
it on the in-app **open-source notices** page (P3-b), and — for PPTX
(P3-c) — embed per OOXML font-embedding rules. Without the embed path a
deck using a fancy font would export with a fallback face, so P0–P2
(on-screen) and this embed path were designed together.

### Embedded fonts in imported decks

A `.pptx` can carry its fonts (`<p:embeddedFontLst>` in
`ppt/presentation.xml`). Without them, text falls back to another face with
other widths, so lines wrap differently than in PowerPoint.

**Import** (`packages/slides/src/import/pptx/embedded-fonts.ts`). Each
`<p:embeddedFont>` names a typeface and up to four parts (`regular`, `bold`,
`italic`, `boldItalic`). A part is an EOT container whose last `FontDataSize`
bytes are the font; a bare TrueType/OpenType file is accepted too. The bytes
are untrusted, so every offset is checked. XOR-encrypted and MTX-compressed EOTs
are unpacked (`mtx.ts`, after the W3C MicroType Express submission). A font that
does not add up that way is read once more, taking a composite glyph that flags
a program and is followed by another glyph as having none; it is used only when
every pushed value and byte of code is then accounted for. A font whose
OS/2 table is missing or forbids embedding is skipped. Only typefaces the deck uses are uploaded, once per part. A
face that is skipped, or whose upload fails, counts as `skippedFonts` in the
`ImportReport` and never aborts the import.

**Model.** `meta.fonts?: { family, src, weight?, style? }[]`, capped at 64.
`family` is the declared typeface, which is what text runs reference; the
file's internal name may differ. PowerPoint does not embolden a face that is
bold by itself ("X Bold", or an OS/2 weight of 600 or more), but a browser
would, so such a face is registered for `1 1000`. A lighter face stays normal:
PowerPoint emboldens it, "X Light" too, by a stroke of 1/35 em, about what
browsers do. On macOS the difference looks smaller, because the system thickens
regular text and not emboldened text. A bold part with the same bytes as
the plain one, which Google Slides writes, is left out for the same reason.

**Storage.** `POST /fonts` (session required) and `GET /fonts/:id` (public)
sit in the image module and share its bucket. The CLI uploads through
`POST /api/v1/workspaces/:wid/fonts`, guarded and throttled like the v1 image
route. Its workspace only authorizes the upload: both routes run one validator
(`packages/backend/src/image/font-upload.ts`) and store under the same `fonts/`
prefix, so the returned `src` is the same `/fonts/<id>`. The server decides from the
bytes: sfnt magic, table bounds, `fsType`, and a 10 MB cap. It serves only
`font/ttf` or `font/otf`, with `nosniff`. `src` is stored as the relative path
`/fonts/<uuid>.<ext>`.

**Loading** (`packages/frontend/src/app/slides/deck-fonts.ts`). `src` is
peer-writable, so `migrateMeta` drops, and `fontUrl` refuses, anything but that
exact path. Otherwise a collaborator could make every viewer request a URL of
their choice. The editor, mobile view, shared view, board, revision preview, PDF
export, thumbnail and `slides render` hook all use it. Presentation mode runs
over a mounted view and repaints on `loadingdone`.

**Repainting.** Every slide surface subscribes through `onFontsLoaded`
(`packages/slides/src/view/font-loads.ts`), which drops the width and text
bitmap caches and repaints on `loadingdone`. Safari never fires that event, so it also
follows each load through `document.fonts.ready`. A canvas painted before the
catalog stylesheet lands asks for no face at all, so `ensureGoogleFontsLink`
sends `loadingdone` itself once the stylesheet is in. Both view shells
(`SlidesView`, `MobileSlidesView`) must request that stylesheet.

**Private names.** `document.fonts` is one global set, while family names are
unique only per deck: a deck's "Inter" must not redraw the app's menus, nor its
"Montserrat" another document. So a face is registered under a private name,
`wafflebase-deck-font-N`, one per distinct set of files (`deckFontAliases`), and
the stored family never changes. Text is matched to it at layout time only:

- The painters, connector labels, tables and the in-place editor already copy
  blocks before layout to scale fonts. The same step (`aliasBlockFonts`) turns a
  family into `family + U+0001 + private name` (`withFontFace`).
- Docs' `resolveFontFamily`, which every canvas font string goes through, puts
  the private name first and the family's usual stack behind it, so a glyph the
  embedded file lacks still comes from the catalog face or the Noto fallback.
  Metrics and symbol bullets look at the family alone.
- PDF export matches faces by stored family and never sees the private name.
  The clipboard copies stored blocks, not laid-out ones, for the same reason.

A face is held: it stays while a surface shows its document and goes with the
last holder.

**Order.** A deck may embed 64 files of 10 MB. `trackDeckFonts` loads the faces
of the current slide and its neighbours (decoration included), then slide by
slide outwards. The other faces are not connected to `document.fonts` until the
first ones are in, or the thumbnail strip would request them all; after that,
the browser fetches a face as soon as text painted with it appears. Moving to
another slide loads its faces at once. Faces nothing uses are never fetched.
The browser fires `loadingdone` only when *no* load is pending, so one slow file
would hold back the repaint for all: each face announces its own arrival with
the same event. The editors, the text box being edited, the presenter, the
thumbnails and the board minimap drop their measurements and repaint on it.

**Rasters measure once.** `loadDeckFonts` loads the *resolved* stack
(including the injected Noto KR) with the deck's own characters, weights and
styles, then clears the width cache. Loading only the declared family, without
sample text, let `unicode-range` subsets arrive after the first measurement.
It waits for the embedded faces the pages paint with, and only those.

**PPTX export** (`packages/slides/src/export/pptx/embedded-fonts.ts`). The
faces of `meta.fonts` that the deck uses are written back as `.fntdata`:
uncompressed EOT v2.2, the form Canva writes, around the untouched file, so
export then import returns the same bytes. Weight and style choose the part; a
`1 1000` face goes to `regular`, where it came from. Bytes come from the
injected `fetchFont`, which is only ever called with a `/fonts/<id>` path. The
export checks `fsType` again. A font that cannot be fetched or embedded goes to
`onFontError` and is left out; it never fails the export.

**Copying between decks and boards.** The slides clipboard payload carries the
`meta.fonts` entries its elements use. Text copied from inside a text box carries
them under a MIME type of its own (`FONTS_MIME`), next to the docs payload. Any page can write the clipboard, so a paste keeps
only entries that pass `normalizeDeckFonts` and whose family the pasted
elements use. `SlidesStore.addDeckFonts` appends them in the paste's own batch,
one undo step. A family the target already has is left alone, because another
file under that name would redraw its existing text; the rest are added as
whole families within the cap of 64. Only the entries are copied: both decks
then point at one stored file. Boards store the same `meta.fonts` and use the
same loader, exports included. Fonts pasted into an open text box load at once
(`holdFonts`) and are stored when the text is committed, in the same undo step.

#### Licensing policy

- `fsType` decides. Restricted (`0x0002`), preview & print (`0x0004`, because
  our documents are editable) and bitmap-only (`0x0200`) fonts are refused, by
  the importer and again by the server. Installable (0), editable (`0x0008`)
  and no-subsetting (`0x0100`; we keep the whole file) are accepted.
- `fsType` is the font's own declaration, **not proof of a licence**. The
  importing user remains responsible for having the right to use the font.
- The file is served by unguessable URL, like images: anyone who can open the
  deck, or who has the URL, can download it. Fonts are never listed, offered
  to other documents, or added to the picker catalog.

#### Limits

- PPTX export embeds only fonts the deck brought with it, not catalog fonts.
- Copying a document keeps its `/fonts/` URLs, as it does `/images/` ones.
  Nothing deletes a font when its deck is deleted, also as for `/images/`.
- A paste between two servers keeps the family name only: the font's path does
  not exist on the other one. Text pasted into a word document or a sheet keeps
  its family name only as well.
- The font menus preview a family with its catalog face, not the embedded one.
- An embedded font may be a subset: characters typed later that it lacks fall
  back.

### Symbol fonts in imported decks

Text in Wingdings, Wingdings 2 and 3, Webdings and Symbol is imported as Unicode
(`import/pptx/symbol-fonts.ts`), as few readers have those fonts. Many of the
characters are in no ordinary font either, so a run or bullet that has one names
`Noto Sans Symbols 2` (`SYMBOL_FONT` in the docs package).

- `resolveFontFamily` turns that name into Noto Sans Symbols 2, Noto Sans
  Symbols, Noto Sans Math and Noto Sans KR. Between them they have every
  character of the mapping. `symbol-fonts.test.ts` keeps the list.
- Its first use calls the loader the app registers (`setSymbolFontLoader`), which
  links the three from Google Fonts. Browsers fetch only the ranges they paint.
  A deck without such text loads nothing. The fonts are not in the font menu.
- The server preview has them as npm packages; see
  [mcp-preview.md](../mcp-preview.md).
- A few characters no font has are mapped to near ones. A code the original font
  has no character for, or that Unicode lacks (the Windows and Apple logos),
  stays as it is and counts in `textApproximated`. A metafile is an image, where
  web fonts do not load, so rare symbols in it count in `metafilesApproximated`.

### Phased rollout

| Phase | Status | Scope | Primary files |
| --- | --- | --- | --- |
| **P0** | ✅ Shipped | Generated curated catalog (~105) with `license`/`eager` fields; per-family lazy `ensureFontLink`; bootstrap loads `eager` set only | `scripts/build-font-catalog.mjs`, `font-catalog.data.ts`, `font-catalog.ts`, `fonts.ts` |
| **P1** | ✅ Shipped (used-fonts set deferred) | "More fonts…" dialog: search + category/script filters + in-view `IntersectionObserver` previews; `localStorage` recents. Per-doc used-fonts Yorkie persistence **not built**. | `more-fonts-dialog.tsx`, `more-fonts-filter.ts`, `font-recents.ts`, `font-family-picker.tsx` |
| **P2** | ✅ Shipped | Full ~1,900 library in the dialog (dynamic-imported `font-catalog.full.ts` via `loadFullFontCatalog`) | `font-catalog.full.ts`, `font-catalog-full-loader.ts` |
| **P3** | ◐ Partial (P3-a shipped) | Export embed for curated Google Fonts (Docs PDF, P3-a). Open-source notices page (P3-b) + PPTX embedding (P3-c) remain. | `pdf-fonts.ts`, `pdf-painter.ts`, `font-files.data.ts`, `scripts/build-font-files.mjs` |
| **P4 (deferred)** | Deferred | User-uploaded brand fonts + license attestation | out of scope here |

### Risks and Mitigation

- **Bundle bloat from the full catalog.** Mitigation: only the curated
  JSON is in the editor bundle; `packages/frontend/src/components/text-formatting/font-catalog.full.ts` is
  dynamic-imported by the dialog and counts against the chunk gate
  (`harness.config.json`) separately.
- **Third-party request volume / CSP.** Per-font `<link>`s multiply
  requests; mitigate with preconnect (already present), `display=swap`,
  in-view-only preview loading, and dedup via the id-keyed guard. CSP
  must allow `fonts.googleapis.com` / `fonts.gstatic.com` (already
  whitelisted for the existing link).
- **Export embed misses a glyph / wrong weight.** Reuse the proven Noto
  KR subset+IndexedDB path; pin URLs to a commit; fall back to the
  current Noto/standard faces when a family fails to fetch (never block
  export).
- **License drift.** The catalog is regenerated from `google/fonts`
  on demand and committed, so license values are reviewable in PRs
  rather than silently changing at runtime.
- **RFN on subset embedding.** We embed subsets internally in the
  exported document and never republish them as named fonts, which is
  the accepted OFL-compatible practice.
- **Catalog staleness.** Acceptable — the curated list changes rarely;
  the generator is re-run when we want to refresh, and the full library
  is fetched fresh enough via the dialog's data source.
