/**
 * PPTX export orchestrator.
 *
 * `exportPptx` assembles a complete `.pptx` archive from a `SlidesDocument`:
 *   1. Pre-scans all elements for image `src` values (deduped).
 *   2. Optionally fetches each image via `opts.fetchImage` and adds media parts.
 *   3. Emits theme / master / layout parts with the correct rel chain.
 *   4. Emits each slide part; wires slide→layout rels and image rels per slide.
 *   5. Emits `ppt/presentation.xml` with slide-id list and master-id list.
 *   6. Returns `writer.build()` — a complete in-memory zip as `Uint8Array`.
 *
 * ## Rel chain (mirrors what import/pptx/index.ts traverses)
 *   _rels/.rels              → ppt/presentation.xml (officeDocument)
 *   ppt/_rels/presentation.xml.rels
 *     → ppt/theme/theme1.xml     (theme)
 *     → ppt/slideMasters/slideMaster1.xml  (slideMaster)
 *     → ppt/slides/slideN.xml    (slide, one per slide)
 *   ppt/slideMasters/_rels/slideMaster1.xml.rels
 *     → ppt/theme/theme1.xml     (theme)
 *     → ppt/slideLayouts/slideLayoutN.xml  (slideLayout, one per layout)
 *   ppt/slideLayouts/_rels/slideLayoutN.xml.rels
 *     → ppt/slideMasters/slideMaster1.xml  (slideMaster)
 *   ppt/slides/_rels/slideN.xml.rels
 *     → ppt/slideLayouts/slideLayoutM.xml  (slideLayout — the slide's layout)
 *     → ppt/media/imageK.{ext}             (image, one per image element)
 *
 * ## Image handling
 *   If `opts.fetchImage` is absent and a slide has image elements whose `src`
 *   is a data-URL or remote URL that cannot be resolved at build time, we
 *   throw a clear error rather than silently writing broken rId references.
 *   Callers that don't need images can pass a deck with no image elements and
 *   omit `opts.fetchImage`.
 *
 * ## Content types added
 *   - presentation.xml:    presentationml.presentation.main+xml
 *   - theme/themeN.xml:    theme+xml
 *   - slideMasters/…:      presentationml.slideMaster+xml
 *   - slideLayouts/…:      presentationml.slideLayout+xml
 *   - slides/slideN.xml:   presentationml.slide+xml
 *   - slides/notesN.xml:   presentationml.notesSlide+xml
 */

import type { Layout, SlidesDocument } from '../../model/presentation.js';
import { resolveBackgroundFill } from '../../model/presentation.js';
import { BUILT_IN_LAYOUTS } from '../../model/layout.js';
import { yieldToPaint } from '../yield.js';
import type { Element, ImageElement } from '../../model/element.js';
import { flattenElements, buildElementWorldLookup } from '../../model/group.js';
import { connectorExportFrame } from './connector-frame.js';
import { connectorLabelTextBox } from './connector-label.js';
import { PptxWriter } from './zip.js';
import { REL_TYPES } from './templates.js';
import { themeToXml } from './theme.js';
import { masterToXml, sldLayoutIdLstXml } from './master.js';
import { layoutToXml } from './layout.js';
import { slideToXml, notesSlideToXml } from './slide.js';
import { presentationToXml } from './presentation.js';
import type { ElementXmlCtx } from './group.js';
import { imageNaturalSize } from '@wafflebase/core/image-size';
import { toExportScale, withPaintedDefaults } from './physical-scale.js';

// ---------------------------------------------------------------------------
// Public interface
// ---------------------------------------------------------------------------

export interface ExportPptxOptions {
  /**
   * Called once per unique image `src` across all slides and layouts. Must return the
   * raw image bytes and MIME type so the exporter can embed the file in the
   * `ppt/media/` directory.
   *
   * Required if the deck contains `ImageElement` elements. Omit only when
   * the deck has no images — attempting to export a deck with images without
   * this option throws a clear error rather than writing broken XML.
   */
  fetchImage?: (src: string) => Promise<{ bytes: Uint8Array; mime: string }>;
  /**
   * Opt in to surviving an image `fetchImage` could not deliver: the failure
   * is reported here and the element is left out of its slide, instead of
   * failing the whole deck.
   *
   * Supplying it is the choice, so it never happens by default. The CLI
   * passes one because its SSRF guard makes a refused `src` an ordinary
   * outcome — the same reason the docs PDF/DOCX exporters take a reporter —
   * while the browser export keeps the loud failure its UI can report.
   */
  onImageError?: (src: string, error: unknown) => void;
  /** Progress callback: `(done, total, 'slides')` once before work, then after each serialized slide. */
  onProgress?: (done: number, total: number, phase: string) => void;
}

// ---------------------------------------------------------------------------
// MIME → file extension helper
// ---------------------------------------------------------------------------

/** Map a MIME type to the file extension used in `ppt/media/`. */
function extFromMime(mime: string): string {
  switch (mime.toLowerCase()) {
    case 'image/png':
      return 'png';
    case 'image/jpeg':
    case 'image/jpg':
      return 'jpg';
    case 'image/gif':
      return 'gif';
    case 'image/webp':
      return 'webp';
    case 'image/bmp':
      return 'bmp';
    default:
      return 'png';
  }
}

// ---------------------------------------------------------------------------
// Content-type constants
// ---------------------------------------------------------------------------

const CT_PRESENTATION =
  'application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml';
const CT_THEME =
  'application/vnd.openxmlformats-officedocument.theme+xml';
const CT_SLIDE_MASTER =
  'application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml';
const CT_SLIDE_LAYOUT =
  'application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml';
const CT_SLIDE =
  'application/vnd.openxmlformats-officedocument.presentationml.slide+xml';
const CT_NOTES =
  'application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml';

// ---------------------------------------------------------------------------
// Main orchestrator
// ---------------------------------------------------------------------------

/**
 * Export a `SlidesDocument` to a `.pptx` binary (zip archive) returned as
 * `Uint8Array`. The bytes can be written directly to a file or served as a
 * download response.
 *
 * Node consumers should import this from `@wafflebase/slides/node`. Browser
 * consumers can import from `@wafflebase/slides` (same symbol, same code —
 * the orchestrator itself is DOM-free).
 */
export async function exportPptx(
  input: SlidesDocument,
  opts: ExportPptxOptions = {},
): Promise<Uint8Array> {
  // Write the page at its physical scale, spelling out the font and insets
  // wafflebase paints with — see `toExportScale` and `withPaintedDefaults`.
  const deck = toExportScale(withPaintedDefaults(input));
  const writer = new PptxWriter();

  // -------------------------------------------------------------------------
  // Step 1: Pre-scan all image elements across all slides and the layouts to
  // emit (dedup by src).
  // -------------------------------------------------------------------------
  const layoutsToEmit = selectLayouts(deck);
  const allImageSrcs = new Set<string>();
  for (const elements of [
    ...layoutsToEmit.map((l) => l.staticElements ?? []),
    ...deck.slides.map((s) => s.elements),
  ]) {
    for (const el of flattenElements(elements)) {
      if (el.type === 'image') {
        allImageSrcs.add(el.data.src);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Step 2: Fetch + add media; build src→mediaPath map.
  // -------------------------------------------------------------------------
  // src → the relative path under ppt/ (e.g. "media/image1.png")
  const srcToMediaPath = new Map<string, string>();
  // src → natural pixel size, for baking `data.fit` (null when unreadable)
  const srcToSize = new Map<string, { w: number; h: number } | null>();

  if (allImageSrcs.size > 0) {
    if (!opts.fetchImage) {
      throw new Error(
        'exportPptx: deck contains image elements but `opts.fetchImage` is not provided. ' +
          'Supply a `fetchImage` implementation that returns { bytes, mime } for each image src.',
      );
    }
    for (const src of allImageSrcs) {
      let fetched: { bytes: Uint8Array; mime: string };
      try {
        fetched = await opts.fetchImage(src);
      } catch (error) {
        // No reporter means the caller never opted into a partial deck, so
        // the failure is theirs to handle. With one, the src stays out of the
        // media map and `resolveImageRId` drops the element.
        if (!opts.onImageError) throw error;
        opts.onImageError(src, error);
        continue;
      }
      const ext = extFromMime(fetched.mime);
      const mediaPath = writer.addMedia(fetched.bytes, ext);
      srcToMediaPath.set(src, mediaPath);
      srcToSize.set(src, imageNaturalSize(fetched.bytes));
    }
  }

  // Builds the serializer context of one slide or layout part. Image and
  // hyperlink rels are part-local (each part has its own .rels file), so they
  // are deduped per part.
  const elementContext = (partPath: string, elements: readonly Element[]): ElementXmlCtx => {
    const worldLookup = buildElementWorldLookup(elements);
    const rIds = new Map<string, string>();
    const once = (key: string, add: () => string): string => {
      const rId = rIds.get(key) ?? add();
      rIds.set(key, rId);
      return rId;
    };
    return {
      resolveImageRId: (el: ImageElement) => {
        const mediaPath = srcToMediaPath.get(el.data.src);
        // Every src was pre-scanned, so the only way one is missing is a fetch
        // the caller chose to survive via `onImageError`. `null` drops the
        // element rather than writing an invalid `r:embed=""`; with no
        // reporter the fetch loop above already threw.
        if (!mediaPath) return null;
        return once(`image:${el.data.src}`, () =>
          writer.addRel(partPath, REL_TYPES.image, `../${mediaPath}`),
        );
      },
      resolveImageSize: (el) => srcToSize.get(el.data.src) ?? null,
      connectorFrame: (el) => connectorExportFrame(el, worldLookup),
      connectorLabel: (el) => connectorLabelTextBox(el, worldLookup),
      // The target is an external URL (`TargetMode="External"`).
      resolveHyperlinkRId: (href) =>
        once(`link:${href}`, () => writer.addRel(partPath, REL_TYPES.hyperlink, href, true)),
    };
  };

  // -------------------------------------------------------------------------
  // Step 3: Theme parts.
  //
  // The importer picks up the theme via a `theme` rel from
  // ppt/presentation.xml. We emit the deck's first theme (which, after an
  // import, is the imported theme). If there are no themes at all, fall back
  // to the built-in default-light via a minimal synthetic XML — importPptx
  // always populates at least BUILT_IN_THEMES so this path should be rare.
  // -------------------------------------------------------------------------
  const themes = deck.themes.length > 0 ? deck.themes.slice(0, 1) : [];
  const themePaths: string[] = [];
  for (let i = 0; i < themes.length; i++) {
    const theme = themes[i];
    const themePath = `ppt/theme/theme${i + 1}.xml`;
    writer.addPart(themePath, themeToXml(theme, i + 1), CT_THEME);
    themePaths.push(themePath);
  }

  // If no theme was available (extremely unlikely), emit a placeholder path
  // so the rest of the wiring doesn't need to branch.
  const primaryThemePath = themePaths[0] ?? null;

  // -------------------------------------------------------------------------
  // Step 4: Master + layout parts.
  //
  // We emit one master (the deck's first master or DEFAULT_MASTER) and the
  // layouts `selectLayouts` picked. The rel chain expected by the importer:
  //   presentation → master (slideMaster)
  //   master → theme (theme)
  //   master → each layout (slideLayout)
  //   layout → master (slideMaster)
  //   slide → one layout (slideLayout)
  // -------------------------------------------------------------------------
  const masterObj = deck.masters.length > 0 ? deck.masters[0] : null;

  // Final guard: if the deck has no layouts at all, synthesise a minimal blank
  // layout so every slide's layout rel resolves to a valid part.
  const useFallbackLayout = layoutsToEmit.length === 0;
  const FALLBACK_LAYOUT_ID = '__fallback_blank__';

  const masterPath = 'ppt/slideMasters/slideMaster1.xml';

  // Emit layout XMLs and build layoutId → layoutPath map.
  const layoutIdToPath = new Map<string, string>();

  if (useFallbackLayout) {
    // No layouts at all — emit a single minimal blank layout so every slide's
    // layout rel resolves to a valid part.
    const layoutPath = 'ppt/slideLayouts/slideLayout1.xml';
    writer.addPart(layoutPath, fallbackLayoutXml(), CT_SLIDE_LAYOUT);
    layoutIdToPath.set(FALLBACK_LAYOUT_ID, layoutPath);
    writer.addRel(layoutPath, REL_TYPES.slideMaster, '../slideMasters/slideMaster1.xml');
  } else {
    for (let i = 0; i < layoutsToEmit.length; i++) {
      const layout = layoutsToEmit[i];
      const layoutPath = `ppt/slideLayouts/slideLayout${i + 1}.xml`;
      writer.addPart(
        layoutPath,
        layoutToXml(layout, i + 1, elementContext(layoutPath, layout.staticElements ?? [])),
        CT_SLIDE_LAYOUT,
      );
      layoutIdToPath.set(layout.id, layoutPath);

      // layout → master rel
      writer.addRel(layoutPath, REL_TYPES.slideMaster, '../slideMasters/slideMaster1.xml');
    }
  }

  // master → theme rel (importer looks for this via `pickRelTarget(presRels,'theme')` on
  // ppt/presentation.xml, but also the master carries a theme rel for color mapping).
  if (primaryThemePath) {
    writer.addRel(masterPath, REL_TYPES.theme, '../theme/theme1.xml');
  }

  // master → layout rels. Their ids go into the master's
  // `<p:sldLayoutIdLst>`, so the master XML is emitted after them.
  const layoutRIds: string[] = [];
  if (useFallbackLayout) {
    layoutRIds.push(
      writer.addRel(masterPath, REL_TYPES.slideLayout, '../slideLayouts/slideLayout1.xml'),
    );
  } else {
    for (let i = 0; i < layoutsToEmit.length; i++) {
      layoutRIds.push(
        writer.addRel(
          masterPath,
          REL_TYPES.slideLayout,
          `../slideLayouts/slideLayout${i + 1}.xml`,
        ),
      );
    }
  }

  const masterXml = masterObj
    ? masterToXml(masterObj, 0, layoutRIds)
    : fallbackMasterXml(layoutRIds);
  writer.addPart(masterPath, masterXml, CT_SLIDE_MASTER);

  // -------------------------------------------------------------------------
  // Step 5: Slide parts — emit each slide, wire image + layout rels.
  // -------------------------------------------------------------------------
  const slideRIds: string[] = [];

  const onProgress = opts.onProgress;
  const slideTotal = deck.slides.length;
  onProgress?.(0, slideTotal, 'slides');

  for (let i = 0; i < slideTotal; i++) {
    const slide = deck.slides[i];
    const slidePath = `ppt/slides/slide${i + 1}.xml`;

    const ctx = elementContext(slidePath, slide.elements);

    // Always serialize the *resolved* effective fill (slide → layout →
    // master → role) so master/layout background edits round-trip. A real
    // slide override returns itself; an inheriting slide — whether it has
    // no fill OR a bare `{role:'background'}` fill (the legacy default,
    // which resolveBackgroundFill also treats as inherit) — resolves to
    // the master/layout color. Background *images* are still not exported
    // (see backgroundToXml).
    const slideForXml = {
      ...slide,
      background: {
        ...slide.background,
        fill: resolveBackgroundFill(slide, deck),
      },
    };

    // Emit slide XML.
    writer.addPart(slidePath, slideToXml(slideForXml, ctx), CT_SLIDE);

    // Determine this slide's layout. Fall back to first layout or blank.
    const resolvedLayoutPath =
      layoutIdToPath.get(slide.layoutId) ?? 'ppt/slideLayouts/slideLayout1.xml';

    // Image rels are added during slideToXml() via resolveImageRId.
    // Add the layout rel after so it follows any image rels in rId order.
    writer.addRel(slidePath, REL_TYPES.slideLayout, `../${resolvedLayoutPath.slice('ppt/'.length)}`);

    // Notes slide — if the slide has non-empty notes, emit a notes part.
    if (slide.notes && slide.notes.length > 0) {
      const notesPath = `ppt/notesSlides/notesSlide${i + 1}.xml`;
      writer.addPart(notesPath, notesSlideToXml(slide.notes), CT_NOTES);
      writer.addRel(slidePath, REL_TYPES.notesSlide, `../notesSlides/notesSlide${i + 1}.xml`);
    }

    // Collect the rId for this slide in presentation.xml.rels (added below).
    const slideRId = writer.addRel(
      'ppt/presentation.xml',
      REL_TYPES.slide,
      `slides/slide${i + 1}.xml`,
    );
    slideRIds.push(slideRId);
    onProgress?.(i + 1, slideTotal, 'slides');
    // Only yield on the interactive (progress-reporting) path; headless/CLI
    // exports gain nothing from the extra event-loop turn per slide.
    if (onProgress && i + 1 < slideTotal) await yieldToPaint();
  }

  // -------------------------------------------------------------------------
  // Step 6: presentation.xml → master rel + theme rel.
  // -------------------------------------------------------------------------
  const masterRId = writer.addRel(
    'ppt/presentation.xml',
    REL_TYPES.slideMaster,
    'slideMasters/slideMaster1.xml',
  );

  if (primaryThemePath) {
    writer.addRel('ppt/presentation.xml', REL_TYPES.theme, 'theme/theme1.xml');
  }

  // -------------------------------------------------------------------------
  // Step 7: presentation.xml part.
  // -------------------------------------------------------------------------
  writer.addPart(
    'ppt/presentation.xml',
    presentationToXml(deck, slideRIds, masterRId),
    CT_PRESENTATION,
  );

  // -------------------------------------------------------------------------
  // Step 8: Build and return the zip.
  // -------------------------------------------------------------------------
  return writer.build();
}

/**
 * The layouts to write: the exported master's, plus any decorated one a slide
 * uses. The first is where a slide with an unknown layout lands, so it must
 * not decorate the slide: a deck with decorated ones only gets a blank.
 */
function selectLayouts(deck: SlidesDocument): Layout[] {
  const masterId = deck.masters[0]?.id ?? 'default';
  const used = new Set(deck.slides.map((s) => s.layoutId));
  const isPlain = (l: Layout): boolean => !l.staticElements?.length;
  const picked = deck.layouts.filter(
    (l) => l.masterId === masterId || (!isPlain(l) && used.has(l.id)),
  );
  if (picked.length === 0) return picked;
  const plain =
    picked.find(isPlain) ??
    deck.layouts.find(isPlain) ??
    BUILT_IN_LAYOUTS.find((l) => l.id === 'blank');
  return plain ? [plain, ...picked.filter((l) => l !== plain)] : picked;
}

// ---------------------------------------------------------------------------
// Fallback layout XML (used when the deck has no layouts at all)
// ---------------------------------------------------------------------------

/**
 * Emit a bare-minimum blank slide layout when the deck has no layout records.
 * This ensures every slide's layout rel resolves to a valid part even for
 * programmatically constructed decks that omit layout data.
 */
function fallbackLayoutXml(): string {
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<p:sldLayout` +
    ` xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"` +
    ` xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"` +
    ` xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"` +
    ` type="blank"` +
    `>` +
    `<p:cSld>` +
    `<p:spTree>` +
    `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>` +
    `<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>` +
    `</p:spTree>` +
    `</p:cSld>` +
    `<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>` +
    `</p:sldLayout>`
  );
}

// ---------------------------------------------------------------------------
// Fallback master XML (used when the deck has no masters at all — rare)
// ---------------------------------------------------------------------------

/**
 * Emit a bare-minimum slide master when the deck has no master records.
 * This avoids a crash while still producing a structurally valid archive.
 */
function fallbackMasterXml(layoutRIds: readonly string[]): string {
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<p:sldMaster` +
    ` xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"` +
    ` xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"` +
    ` xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"` +
    `>` +
    `<p:cSld>` +
    `<p:bg><p:bgPr><a:solidFill><a:schemeClr val="bg1"/></a:solidFill></p:bgPr></p:bg>` +
    `<p:spTree>` +
    `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>` +
    `<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>` +
    `</p:spTree>` +
    `</p:cSld>` +
    `<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>` +
    sldLayoutIdLstXml(layoutRIds) +
    `</p:sldMaster>`
  );
}
