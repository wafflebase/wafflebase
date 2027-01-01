---
title: slides-pptx-export
target-version: 0.5.0
---

# Slides PPTX Export

## Summary

A Node-safe PPTX (OOXML) writer for `@wafflebase/slides` that is the
inverse of the existing PPTX importer (`src/import/pptx/`). It serializes
a `SlidesDocument` into a valid `.pptx` byte stream, mirroring the
architecture of the docs `DocxExporter` (string-based DrawingML +
`jszip`, no DOM/Canvas). The CLI's `slides export <doc-id> <file>`
command wraps it, completing the Slides CLI's parity with the Docs CLI
(which already has `docs export pdf|docx`).

The fidelity target is **full round-trip**: every element type, theme,
master, layout, effect, animation, and transition the importer reads is
written back, charts included (see [slides-charts.md](slides-charts.md)). Success
is defined by a **model-equivalence round-trip** —
`import(.pptx) → export → re-import` yields a `SlidesDocument` that is
deep-equal to the first import under a defined normalization (§6).

**Status:** Shipped. The exporter lives in
`packages/slides/src/export/pptx/` (the modules below), is re-exported
from `packages/slides/src/node.ts`, and backs the `wafflebase slides
export` CLI command; the round-trip and per-module tests live in
`packages/slides/test/export/pptx/`.

## Goals / Non-Goals

### Goals

- Serialize a `SlidesDocument` to a valid `.pptx` that opens in
  PowerPoint and Google Slides.
- Cover every element type the importer handles: text boxes, shapes
  (parametric `prstGeom` + `freeform` `custGeom`), images (crop /
  opacity / recolor), tables (merges / per-side borders), connectors,
  and nested groups.
- Preserve rich text (`Block[]`/`Inline` → `<a:p>`/`<a:r>`/`<a:rPr>`),
  theme color roles (`ThemeColor` → `schemeClr`/`srgbClr`), effects
  (drop shadow / reflection), speaker notes, and best-effort
  animations/transitions (round-tripping preserved `pptxPreset` data).
- Be DOM-free and exposed from `@wafflebase/slides/node` so the CLI and
  backend can call it.
- Expose `wafflebase slides export <doc-id> <file>` with schema entry,
  bundled skill, and `cli.md` documentation.
- Verify with a model-equivalence round-trip over the existing importer
  fixtures.

### Non-Goals

- Pixel-perfect visual parity with PowerPoint's own renderer (we emit
  semantically faithful OOXML; final layout is the consumer's renderer's
  job).
- Exporting fields the importer never reads (no new model data is
  invented to satisfy OOXML completeness).
- A separate PDF export (tracked separately; PDF needs Canvas raster).
- Editing/streaming `.pptx` in place — export always writes a fresh deck.
- Image *upload* — images already in the deck (`data:` URLs or server
  URLs) are embedded as media parts; the CLI resolves them via the
  existing `ImageFetcher`.

## Proposal Details

### 1. Package Structure

The directory `packages/slides/src/export/pptx/` mirrors the
importer's module split (so each importer module is the reference spec
for its inverse). Architecture follows the docs `DocxExporter`:
string-interpolated XML + `jszip`, zero DOM/Canvas.

```text
index.ts        exportPptx(deck, opts): Promise<Uint8Array> — orchestrator
zip.ts          JSZip assembly + part / rels / [Content_Types] registry
xml.ts          escapeXmlText / escapeXmlAttr / attribute builders
units.ts        px ↔ EMU (914400 EMU/inch; slide 12192000×6858000 EMU)
color.ts        ThemeColor → <a:solidFill> (srgbClr / schemeClr + alpha)
text.ts         TextBody / Block[] / Inline → <a:txBody>/<a:p>/<a:r>/<a:rPr>
shape.ts        ShapeElement → <p:sp> (prstGeom from kind + adjustments)
freeform.ts     FreeformPath → <a:custGeom><a:pathLst>
image.ts        ImageElement → <p:pic> + media part (crop / opacity / recolor)
table.ts        TableElement → <p:graphicFrame><a:tbl> (merges / borders)
connector.ts    ConnectorElement → <p:cxnSp>
group.ts        GroupElement → <p:grpSp> (recursive, group-local child coords)
effects.ts      Effects → <a:effectLst>, groups included
animation.ts    SlideAnimation / SlideTransition → <p:timing>/<p:transition>
slide.ts        Slide → ppt/slides/slideN.xml (+ notes slide)
theme.ts        Theme → ppt/theme/themeN.xml (clrScheme / fontScheme)
master.ts       Master → ppt/slideMasters/slideMasterN.xml
layout.ts       Layout → ppt/slideLayouts/slideLayoutN.xml
presentation.ts ppt/presentation.xml (slide size, slide/master id lists)
sections.ts     sections → <p14:sectionLst> of ppt/presentation.xml
comments.ts     comment threads → modern comment parts + ppt/authors.xml
guid.ts         stable GUIDs for ids that are not one
templates.ts    [Content_Types].xml, _rels/.rels boilerplate builders
physical-scale.ts toExportScale / withPaintedDefaults / withPaintedListIndents — pre-pass (§3)
```

Roughly 2,000–3,000 LOC of source plus tests. Module isolation keeps
each file reviewable and independently testable; each module ships with
its own unit test under `packages/slides/test/export/pptx/`.

### 2. Part / Relationship Assembly (`zip.ts`)

A `PptxWriter` accumulates parts and their relationships, mirroring the
DOCX exporter's counter pattern but scaled to PPTX's multi-part layout:

```ts
class PptxWriter {
  addPart(path: string, xml: string, contentType?: string): void;
  addMedia(bytes: Uint8Array, ext: string): string;   // → media path
  addRel(ownerPart: string, type: string, target: string): string; // → rId
  build(): Promise<Uint8Array>;                        // jszip.generateAsync
}
```

OOXML parts emitted:

- `[Content_Types].xml` — Default (rels, xml, png/jpeg/…) + Override per
  slide/layout/master/theme/notes/presentation part.
- `_rels/.rels` → `ppt/presentation.xml`.
- `ppt/presentation.xml` + `ppt/_rels/presentation.xml.rels` — slide
  size (`<p:sldSz cx cy>`), `<p:sldIdLst>`, `<p:sldMasterIdLst>`,
  `<p:notesMasterIdLst>` (if notes present).
- `ppt/slides/slideN.xml` + `_rels` — one per `deck.slides[]`.
- `ppt/slideLayouts/slideLayoutN.xml` + `_rels` — one per
  layout of each master written.
- `ppt/slideMasters/slideMasterN.xml` + `_rels` — the deck's
  own master, then each other one a slide is on.
- `ppt/theme/themeN.xml` — one per master written.
- `ppt/notesSlides/notesSlideN.xml` (+ a `ppt/notesMasters/…` when any
  slide has notes).
- `ppt/media/imageN.{ext}` — deduplicated by `src`.
- `ppt/comments/…` + `ppt/authors.xml` — when `comments` is given; see
  [slides-comments-sections.md](slides-comments-sections.md).
- `ppt/fonts/fontN.fntdata` + `<p:embeddedFontLst>` — the deck's own embedded
  fonts, when `fetchFont` is given; see [slides-fonts.md](slides-fonts.md).

Relationships wire slide→layout→master→theme exactly as the importer
expects to resolve them.

### 3. Coordinates, Colors, Text

- **Units (`units.ts`)**: model frames are slide-logical px against
  `SLIDE_WIDTH`/`SLIDE_HEIGHT`. EMU = `round(px / SLIDE_WIDTH * 12192000)`
  on X and `/ SLIDE_HEIGHT * 6858000` on Y (the importer's inverse
  factor). Rotation: degrees → 60000ths in `<a:xfrm rot>`.
- **Colors (`color.ts`)**: `ThemeColor` →
  - `{ kind: 'role', role }` → `<a:schemeClr val="…">` (role → OOXML
    scheme name map, inverse of the importer's scheme→role map),
  - `{ kind: 'srgb', hex }` → `<a:srgbClr val="RRGGBB">`, where the hex goes
    through the shared `toRgbHexColor` (docs `model/color.ts`, also used by
    the DOCX exporter). `ST_HexColorRGB` is six hex digits, but the model
    holds whatever string reached it (PPTX/DOCX import, HTML paste's
    `rgb(255, 0, 0)`, the legacy `''` reset of issue #728), so the value is
    normalized rather than trusted. The normalizer returns only
    `[0-9A-F]{6}`, which makes the attribute injection-proof by
    construction. What happens to a value it cannot express — including a
    **fully transparent** one, which has no opaque equivalent — depends on
    whether the sink may omit the color:
    - **Omittable sinks** (`text.ts`: run fill, highlight, underline fill,
      bullet color) normalize *before* building the `ThemeColor`, in
      `storedColorToThemeColor`, and emit **no color child at all** — the run
      inherits the theme/placeholder default, matching the canvas painters.
    - **Mandatory sinks** (shape / gradient-stop / background fills, which
      must emit some color) normalize inside `colorChildXml` itself and fall
      back to `000000`, the same fallback the unknown-`role` arm uses. The
      12 `<a:clrScheme>` slots (`theme.ts`) are mandatory sinks too — a slot
      cannot be dropped, since the scheme *is* the definition every
      `<a:schemeClr>` reference resolves against — so `Theme.colors[role]`
      goes through the same `toRgbHexColor` and a value it cannot express
      exports as black rather than being passed through. See §5.
  - alpha → child `<a:alpha val="…">` (partial alpha only; at an omittable
    sink a fully transparent color drops the whole color instead).
- **Text (`text.ts`)**: `TextBody.blocks` → `<a:txBody>` with
  `<a:bodyPr>` (autofit: none→`noAutofit`, shrink→`normAutofit`,
  grow→`spAutoFit`; `verticalAnchor`→`anchor`; `direction`→`vert`,
  on `<a:tcPr>` for a table cell; `wrap`→`wrap`;
  `columns`, `anchorCenter`, `rotation`, `upright`→`numCol`/`spcCol`/`rtlCol`,
  `anchorCtr`, `rot`, `upright`). Each `Block` → `<a:p>`
  with `<a:pPr>` (alignment, list level, numbering scheme and start, bullet
  character or picture, indent, tab stops, `rtl`); each `Inline`
  → `<a:r>` with `<a:rPr>` (bold/italic/underline/strike, size in
  hundredths of a point, color, font family via `<a:latin typeface>`),
  link → `<a:hlinkClick>` (a slide link through a relationship to
  `../slides/slideN.xml`, dropped when that slide is gone), field →
  `<a:fld>` with its current text. Reuses the docs `Block`/`Inline` types
  already shared with slides.
  An explicit `TextBody.inset` is written as `lIns/tIns/rIns/bIns`
  (a non-finite side as `0`; negative sides are kept, as OOXML allows).
- **Physical scale (`physical-scale.ts`)**: the page is written at
  `SLIDE_PX_PER_PT` (= 2 canvas px/pt, `model/presentation.ts`), but a
  deck authored in wafflebase has no `meta.pxPerPt` and is painted at the
  docs canvas's 96 DPI. `toExportScale` therefore rescales every painted
  text body (slides, layouts, masters; not speaker notes) by
  `deckFontScale(meta) × DOCS_PX_PER_PT / SLIDE_PX_PER_PT` — font sizes,
  margins, indents, markers and letter spacing — on a clone. Imported
  decks already run at 2 and pass through unchanged.
- **List indents (`withPaintedListIndents`)**: a list made in the app has no
  margins of its own, and PowerPoint gives a list without `marL` no indent.
  Before the rescale, its painted indent is written out as `marL` / `indent`.
  Imported lists without margins keep having none. Read back, the list has
  authored margins, so it no longer follows the size of its text. Text that
  shrinks to fit is written with the indent of its full size.
- **Painted defaults (`withPaintedDefaults`)**: for native decks only, the
  defaults the canvas paints with are written out, because the receiving
  app's own defaults differ: a font-less run gets the docs default family
  as `<a:latin>` (otherwise the theme font substitutes and Keynote drops
  its bold), and a text element without `inset` gets explicit zero insets
  (otherwise OOXML's 0.1in/0.05in defaults re-wrap it). This writes the
  renderer's own value, not invented data; imported decks are left alone
  so their theme-font and default-inset inheritance survives.

### 4. Elements

| Element     | OOXML target            | Notes                                                                 |
| ----------- | ----------------------- | --------------------------------------------------------------------- |
| Text        | `<p:sp>` + `<a:txBody>` | `<a:prstGeom prst="rect">`; placeholder via `<p:ph>` when `placeholderRef` set |
| Shape       | `<p:sp>`                | `kind`→`prstGeom prst` (inverse of importer's `prst`→`kind`); `adjustments`→`<a:avLst><a:gd>`; fill/stroke; optional `text` body |
| Freeform    | `<p:sp>` + `<a:custGeom>` | normalized path → `<a:pathLst>` with moveTo/lnTo/cubicBezTo/close      |
| Image       | `<p:pic>`               | `<a:blip r:embed>` + media part; `crop`→`<a:srcRect>`; `stroke`→`<a:ln>`; `opacity`→`<a:alphaModFix>`; `recolor`→`<a:grayscl>`/`<a:duotone>`/`<a:biLevel>`; `colorChange`→`<a:clrChange>`; `filters` as they came; brightness/contrast→`<a:lum>`. A tiled one is a `<p:sp>` with `<a:blipFill><a:tile>`, since a `<p:pic>` always stretches |
| Table       | `<p:graphicFrame><a:tbl>` | `columnWidths`→`<a:gridCol>`; rows→`<a:tr>`; merges via `gridSpan`/`rowSpan` (and `hMerge`/`vMerge` on covered cells); per-side borders→`<a:lnL/R/T/B>`; `style.threeD`→`<a:cell3D>`, before the fill as the schema wants |
| Connector   | `<p:cxnSp>`             | endpoint geometry + `<a:prstGeom>` line/elbow/curve; the frame spans the two ends, and `rot` / `flipH` / `flipV` carry the drawing direction (`connectorExportFrame`). An imported preset is written back with its `prst`, `avLst`, `rot` and flips; an app-made elbow or curve as the `bentConnectorN` / `curvedConnectorN` that looks like its route (exact for elbows, close for curves). A glued end is written as `<a:stCxn>`/`<a:endCxn>` with the shape's final id and the site's number in its definition (`exportedSiteIndex`); one whose shape is not in the file is only drawn there |
| Group       | `<p:grpSp>`             | `<a:grpSpPr>` with `<a:chOff>/<a:chExt>` so child coords match the importer's group-local read; recurse |

Effects (`effects.ts`) attach an `<a:effectLst>` to any element's `spPr`, and
to a group's `grpSpPr`, then the imported `<a:scene3d>` and `<a:sp3d>`
(those of text go into `<a:bodyPr>`). A reflection always says `sy`, `dir` and `algn`: without them PowerPoint
draws an upright copy on the shape. A freeform writes one `<a:path>` per part. Its arcs are
stored by ellipse parameter and written by ray angle, which is what OOXML has.

Strokes write their `cap`, `join` and dash. A dash imported from a PPTX is
written back under its own preset name; the toolbar's `dashed` / `dotted`
become `dash` / `sysDot`. `Slide.hidden` becomes `<p:sld show="0">`.

### 5. Theme / Master / Layout / Animation

- **Theme**: `ColorScheme` → `<a:clrScheme>` (12 OOXML slots),
  `FontScheme` → `<a:fontScheme>` major/minor. Emit one `themeN.xml` per
  master, holding the theme that master shows (for the deck's own,
  `meta.themeId`), because PowerPoint wants a theme part per master. Each slot value is a
  **mandatory color sink** (§3): `Theme.colors[role]` is typed as a string but
  holds whatever JSON was persisted (the content `PUT` API lets a caller store
  an arbitrary string), so it is normalized through the shared
  `toRgbHexColor`, which returns only `[0-9A-F]{6}`, and degrades to `000000`
  when it cannot be expressed — the slot cannot simply be omitted.
- **Master / Layout**: emit `<p:sldMaster>`/`<p:sldLayout>` with the
  stored background + placeholder specs + `staticElements`. A layout belongs to
  one master in OOXML, so each master gets its own copy of the layouts its
  slides use, with its `<p:bg>` when it has a background. The first is a plain one, where a slide with an unknown
  layout lands. `hideMasterShapes` becomes `showMasterSp="0"`. The master's `<p:sldLayoutIdLst>`
  lists every master→layout relationship (ids from 2^31,
  unique among all layouts and masters); Keynote
  refuses a package whose list is empty. Layout carries `type="…"` in
  `<p:sldLayout matchingName>`/`<p:cSld>` so the importer re-derives the
  same built-in layout id on re-import (round-trip stability — §6).
- **Backgrounds** (`backgroundToXml`): a slide without a background of its own
  writes no `<p:bg>` and inherits. Otherwise the part writes what it shows, a
  `<a:blipFill>` or a fill. The model lets the two inherit separately and paints
  the fill under the picture; OOXML has one property.
  - Where the fill would show (opacity below 1, or a crop reaching outside the
    picture), the slide's `<p:bg>` holds the fill and the picture becomes its
    lowest shape (`liftBackgroundPicture`). The decoration of the layout and
    master belongs above it, so the slide takes a copy, with
    `showMasterSp="0"`. Such a picture re-imports as an element.
  - A white fill keeps the plain translucent `<a:blipFill>`: PowerPoint paints
    the same.
  - Compositing the two into one bitmap was rejected. The exporter also runs in
    Node without a canvas, and the picture would lose its link to the theme.
  - Not covered: transparent pixels in the file itself, and the `<p:bg>` of the
    master and layout parts, which new slides in PowerPoint would inherit.
  - A picture that cannot be fetched leaves the fill.
- **Animations / transitions (`animation.ts`)**: three nested `par`s per click,
  with `<p:bldLst>`, as PowerPoint writes them; durations and auto-advance go
  into a `p14` `<mc:AlternateContent>` where they need it. The
  importer preserves OOXML preset ids on `SlideAnimation`/
  `SlideTransition` (`pptxPreset`-style fields); the exporter writes them
  straight back into `<p:timing>` / `<p:transition>`. Where the model
  carries only the abstracted form, emit the closest preset. Both kinds of
  attribute source are untrusted here, the same as everywhere else in the
  exporter, because the backend never validates `slide.animations`: the
  enumerated ones (transition `type`/`direction`, animation
  `start`/`category`/`effect`) resolve through closed `Map`s with an explicit
  fallback (`cut`, no `dir`, `clickEffect`, `entr`) so an inherited
  `constructor` can never reach a tag or attribute, and the numeric ones
  (`durationMs`, `delayMs`, `pptxPreset.id`/`.subtype`) go through an integer
  coercion that emits only `String(Math.round(n))` of a finite number, or the
  fallback — injection-free by construction rather than by escaping.
  Behaviors, triggers, exact transitions and Morph names are written from their
  checked form ([slides-animation.md](slides-animation.md#imported-slideshows)).
- **Video and sound**: the poster as `<p:pic>` with `<a:videoFile>` or
  `<a:audioFile>` and `<p14:media>`, the file as a media part. `fetchMedia`
  gets its bytes; without them only the poster is written.
- **Sounds** of transitions, links and effects: `<p:sndAc>`, `<a:snd>` and
  `<p:sndTgt>`, one media part per file, from `fetchMedia` too.
- **Custom shows**: `<p:custShowLst>`, without slides that are gone.

### 6. Round-Trip Verification & Normalization

The acceptance bar is a **model-equivalence round-trip**, reusing the
importer's existing fixtures:

```text
for each fixture .pptx:
  a = importPptx(fixture)
  bytes = exportPptx(a, { fetchImage: fromDataUrl })
  b = importPptx(bytes)
  expect(normalize(b)).toEqual(normalize(a))
```

`normalize()` projects out fields that cannot survive a round-trip by
construction, so the test asserts *semantic* equivalence:

- **Generated ids**: `Slide.id` and `Element.id` come from
  `generateId()` (random). Normalization strips/zeroes them (and any
  intra-deck references are compared structurally, not by id value).
- **Order-insensitive collections**: sorted before compare where the
  model does not guarantee order.
- **Render-derived fields**: live-derived values never stored (e.g.
  autofit shrink scale) are excluded.
- **Known importer loss**: spots where the *importer itself* is lossy or
  approximating (documented per-case in code + this section) are
  excluded from the projection. "Full round-trip" therefore means
  *deep-equal on the normalized projection*, not byte-identical OOXML.

A second, lighter test tier emits a tiny synthetic deck and asserts the
zip contains the required parts with well-formed XML (parseable by the
importer's `DOMParser`), guarding the part/rels wiring independently of
fixture coverage.

### 7. CLI Integration

Mirrors `docs export`:

- `packages/cli/src/slides/pptx-export.ts` — `exportPptxCli(deck, opts)`
  thin wrapper returning `Uint8Array` (like `docx-export.ts`). It also
  passes `onImageError`, which is what opts the CLI into dropping an image
  the fetcher could not deliver (the element is skipped, the deck still
  exports) — the same bargain the docs exporters make behind the SSRF
  guard. `exportPptx` without a reporter still fails the whole export, so
  the browser export path is unchanged; see
  [`cli.md` §10](../cli.md). The same fetcher downloads embedded fonts.
- `packages/cli/src/commands/slides.ts` — new
  `slides export <doc-id> <file>` action: `getSlidesContent` → resolve
  images via the existing `createImageFetcher` (handles `data:` URLs and
  server-relative `src`) → `exportPptxCli` → `writeBinary` with
  `--force`. Format inferred from the `.pptx` extension or `--format
  pptx`.
- `schema/registry.ts` — `slides.export` entry (`read-only`; file write
  is local), aliases `slide.export`/`deck.export`.
- `skills/slides-export-pptx.md` + SKILL.md index row.
- `docs/design/cli.md` — documents `slides export` in the command tree and
  schema tables (the "PPTX export has no engine" deferral note is gone).

### 8. Public Surface

- `packages/slides/src/export/pptx/index.ts` exports `exportPptx` +
  `ExportPptxOptions`.
- `packages/slides/src/node.ts` re-exports both (DOM-free audit per the
  file's existing contract). The browser entry (`packages/slides/src/index.ts`)
  re-exports them too for the in-app "Download as .pptx" path; the editor
  button is wired via `packages/frontend/src/app/slides/slides-export-button.tsx`
  and `packages/frontend/src/app/slides/pptx-actions.ts`.

## Risks and Mitigation

| Risk | Mitigation |
|------|-----------|
| Large surface (~2–3k LOC + tests) | Strict module isolation (§1); each element module ships with its own unit test; round-trip fixtures gate the whole. Reviewable file-by-file. |
| 100% model equivalence is impossible where the importer is lossy | Define success as deep-equal on a normalized projection (§6); document every excluded field in code and the spec. |
| Generated ids defeat naive deep-equal | `normalize()` strips ids and compares references structurally. |
| Layout/theme round-trip instability (importer maps OOXML→built-in ids) | Emit `type`/`matchingName` so the importer re-derives the same id; covered by the round-trip test. |
| OOXML invalidity (PowerPoint refuses to open) | Lighter test tier asserts required parts + well-formed XML; spot-check generated decks in PowerPoint/Google Slides during review. |
| DOM leak into the node entry | Audit transitive imports before re-exporting from `node.ts`; the exporter uses only `jszip` + string building, like `DocxExporter`. |
| Freeform/connector geometry drift | Reuse the model's normalized path + the importer's connection-site math as the inverse reference; round-trip fixtures with freeform/connectors cover it. |
| Bundle size | Negligible — `jszip` is already a slides dependency (used by the importer). |
