import {
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  type PDFObject,
  type PDFRef,
} from 'pdf-lib';
import type { Document } from '../model/types.js';
import { resolvePageSetup } from '../model/types.js';
import {
  PdfFonts,
  scanFontsUsed,
  customFontKey,
  type FontUsage,
  type PdfFontResolver,
} from './pdf-fonts.js';
import { computeLayout, computeListCounters, DOCS_LAYOUT_OPTIONS } from '../view/layout.js';
import { docsLayoutOptions } from '../view/footnote-area.js';
import type { RegionSide } from '../model/page-regions.js';
import { contentWidths } from '../view/section-setup.js';
import { layoutForPage, layoutRegions, pushPageMargins, regionOnPage } from '../view/header-footer-layout.js';
import { pageMargins, paginateLayout } from '../view/pagination.js';
import type { TextMeasurer } from '../view/measurer.js';
import { subsettingFontkit } from './cff-subset.js';
import { skipUnplaceable } from './pdf-page.js';
import { PdfPainter } from './pdf-painter.js';
import {
  collectAndEmbedImages,
  type ImageErrorReporter,
  type ImageFetcher,
} from './pdf-image-painter.js';
import { yieldToPaint } from './yield.js';

const PX_PER_PT = 96 / 72;

export interface PdfExportOptions {
  fonts?: PdfFonts;
  imageFetcher?: ImageFetcher;
  /**
   * Opt in to surviving an image the fetcher could not deliver: the failure
   * is reported here and the image is dropped instead of failing the export.
   * Omit it — as the browser exporter does — and a failed image still throws,
   * so the caller's own error path reports it rather than the user receiving
   * a silently incomplete document.
   */
  onImageError?: ImageErrorReporter;
  metadata?: { title?: string; author?: string; subject?: string; keywords?: string[] };
  /**
   * Text measurer used for layout and pagination. **Required.** The
   * browser editor passes its `CanvasTextMeasurer`; the Docs CLI passes
   * its `fontkit`-backed measurer; tests pass a deterministic stub.
   * No silent fallback — supplying the wrong measurer (or none) is
   * almost always a programming error that produces a PDF whose line
   * breaks do not match what the user sees on-screen.
   */
  measurer: TextMeasurer;
  /**
   * Resolves a font family to embeddable TTF URLs so curated Google Fonts
   * export with their real face instead of a Helvetica/Times fallback.
   * Injected by the frontend from `font-files.data.ts` (the docs package
   * can't import the frontend catalog). Omit and export behaves as before.
   */
  fontResolver?: PdfFontResolver;
  /** Progress callback: `(done, total, 'pages')` once before paint, then after each painted page. */
  onProgress?: (done: number, total: number, phase: string) => void;
}

/** The layout a PDF of `doc` is painted from: its body, its headers, footers and notes, and its pages. */
export function layoutForPdf(doc: Document, measurer: TextMeasurer) {
  // Through the resolver, not raw. This is the model's single read path
  // for a stored page setup, and export is one of the places that most
  // needs it: `EditorAPI.setPageSetup` validates the write it owns, but a
  // `.docx` import stores its parsed geometry through `setDocument`, and a
  // collaborator's CRDT write lands in `document.pageSetup` with no local
  // check — where `YorkieDocStore.readPageSetup` renders a missing or
  // non-numeric field as `NaN`. Read raw, that NaN reaches the content
  // width, the pagination, and finally `addPage`, which rejects it with an
  // opaque type error from inside pdf-lib.
  const setup = resolvePageSetup(doc.pageSetup);
  // `DOCS_LAYOUT_OPTIONS` carries no `surface`, and that omission is
  // load-bearing rather than incidental: this exporter runs *in the browser*,
  // in the same module instance where the editor may have already called
  // `setThemeMode('dark')`. Resolving the named styles on the light surface
  // is what keeps a PDF exported from a dark-mode editor black-on-white
  // instead of baking `#B0B0B0` headings onto white paper. Never pass the
  // editor's options object here (see `LayoutOptions.surface`).
  const { layout } = computeLayout(doc.blocks, measurer, contentWidths(doc.blocks, setup), undefined, undefined, undefined, doc.styles, docsLayoutOptions(doc));
  // Headers and footers do not depend on how the body is paginated: each is
  // laid out once and reused by every page that shows it (with only
  // `pageNumber` sized and substituted per page below).
  const regionLayouts = layoutRegions(doc, setup, (blocks, width) =>
    computeLayout(blocks, measurer, width, undefined, undefined, undefined, doc.styles, DOCS_LAYOUT_OPTIONS).layout, measurer);
  const pagination = paginateLayout(layout, pushPageMargins(doc, setup, regionLayouts));
  return { layout, regionLayouts, pagination };
}

export class PdfExporter {
  /**
   * Export a `Document` to a PDF blob using the full layout +
   * paginate + paint pipeline. Images are stubbed out for now;
   * Phase 5 wires `collectAndEmbedImages` in.
   */
  static async export(doc: Document, opts: PdfExportOptions): Promise<Blob> {
    if (!opts || !opts.measurer) {
      // The earlier silent fallback (8-px-per-char approximation in jsdom,
      // Canvas probe in browsers) hid two real bugs: tests forgetting to
      // pass a stub, and SSR/CLI callers picking up a Canvas path that
      // would never agree with their actual renderer. Fail loudly so
      // those mistakes surface at the call site.
      throw new Error('PdfExporter.export requires opts.measurer');
    }
    const fonts = opts.fonts ?? new PdfFonts();
    const usage = scanFontsUsed(doc, opts.fontResolver);

    // 1. Pre-load Noto KR into document.fonts so Canvas measureText is consistent.
    await ensureCanvasFontsLoaded(usage);

    // 2. Compute layout using the caller-supplied measurer (browser:
    // CanvasTextMeasurer; CLI: fontkit-backed; tests: stub).
    const measurer = opts.measurer;
    const { layout, regionLayouts, pagination } = layoutForPdf(doc, measurer);
    const regionAt = (side: RegionSide, pageIndex: number) => {
      const page = pagination.pages[pageIndex];
      const { left, right } = pageMargins(pagination, pageIndex);
      const region = regionOnPage(doc, regionLayouts, side, pageIndex, page.width - left - right);
      return region && { ...region, layout: layoutForPage(region.layout, pageIndex + 1, measurer) };
    };

    // 3. Ordered list counters: computed once over the body block list
    // so every page sees the same item numbers regardless of where the
    // block falls in pagination.
    const listCounters = computeListCounters(doc.blocks);

    // 4. PDF setup. `updateMetadata: false` keeps pdf-lib from
    // overwriting Producer/Creator with its own default during save().
    const pdfDoc = await PDFDocument.create({ updateMetadata: false });
    pdfDoc.registerFontkit(subsettingFontkit({
      // The dot a Hangul import draws for `ㆍ` (`HANGUL_DOT_FACE`) reads as that.
      readAs: usage.chars?.has('\u318D') && !usage.chars.has('\u30FB') ? { '\u30FB': '\u318D' } : {},
    }));

    // Set metadata
    if (opts.metadata?.title) pdfDoc.setTitle(opts.metadata.title);
    if (opts.metadata?.author) pdfDoc.setAuthor(opts.metadata.author);
    if (opts.metadata?.subject) pdfDoc.setSubject(opts.metadata.subject);
    if (opts.metadata?.keywords) pdfDoc.setKeywords(opts.metadata.keywords);
    pdfDoc.setCreationDate(new Date());
    pdfDoc.setModificationDate(new Date());
    pdfDoc.setProducer('Wafflebase Docs');
    pdfDoc.setCreator('Wafflebase Docs');

    const embeddedFonts = await PdfPainter.embedAllFonts(pdfDoc, fonts, usage);

    // Only families whose regular face actually embedded count as
    // embeddable — a fetch/embed failure leaves the key out of
    // `embeddedFonts`, so the painter falls back to the standard faces.
    const embeddableFamilies = new Set<string>();
    for (const family of usage.customFamilies.keys()) {
      if (embeddedFonts[customFontKey(family, false)]) {
        embeddableFamilies.add(family);
      }
    }

    // 5. Image fetch + embed. Walks the body, header and footer block
    // lists for image inlines, fetches each unique src via the caller-
    // supplied fetcher, and embeds them into the PDF up-front so the
    // painter can look them up by src in O(1) per draw.
    const imageMap = await collectAndEmbedImages(
      doc, pdfDoc, opts.imageFetcher, opts.onImageError,
    );

    // 6. Per-page paint. While painting we also build a mapping from
    // body block id → page index (the first page on which the block
    // appears) so the outline tree can later resolve heading targets.
    const blockIdToPage = new Map<string, number>();
    const onProgress = opts.onProgress;
    const pageTotal = pagination.pages.length;
    onProgress?.(0, pageTotal, 'pages');
    for (let i = 0; i < pageTotal; i++) {
      const lp = pagination.pages[i];
      const pageWidthPt = lp.width / PX_PER_PT;
      const pageHeightPt = lp.height / PX_PER_PT;
      const page = skipUnplaceable(pdfDoc.addPage([pageWidthPt, pageHeightPt]));
      PdfPainter.paintPage(page, lp, pagination.pageSetup, embeddedFonts, {
        doc,
        imageMap,
        pageNumber: i + 1,
        header: regionAt('header', i),
        footer: regionAt('footer', i),
        listCounters,
        layoutBlocks: layout.blocks,
        embeddableFamilies,
        hangul: usage.hangul,
        pages: pagination.pages,
      });

      for (const pl of lp.lines) {
        const block = layout.blocks[pl.blockIndex]?.block;
        if (block && !blockIdToPage.has(block.id)) {
          blockIdToPage.set(block.id, i);
        }
      }

      onProgress?.(i + 1, pageTotal, 'pages');
      // Only yield on the interactive (progress-reporting) path; headless/CLI
      // exports gain nothing from the extra event-loop turn per page.
      if (onProgress && i + 1 < pageTotal) await yieldToPaint();
    }

    // 7. Outline tree. Built after all pages exist so getPage(i) works.
    addOutlineFromHeadings(pdfDoc, doc, blockIdToPage);

    const bytes = await pdfDoc.save();
    // pdf-lib types `bytes` as `Uint8Array<ArrayBufferLike>` which the lib DOM
    // typings refuse to accept as a BlobPart. Cast to a concrete view.
    return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' });
  }
}

/**
 * Build a flat PDF outline (bookmark) tree from heading blocks.
 *
 * Phase 1: every heading is a sibling of the root regardless of
 * `headingLevel` — nesting by level is a follow-up. Each item links
 * to the first page on which the heading appears via a `[page /Fit]`
 * destination array.
 *
 * The outline tree is a doubly-linked list of `/Outlines` items where
 * each item carries `Title`, `Parent`, `Dest`, optional `Prev`/`Next`,
 * and the root carries `First`/`Last`/`Count`. We allocate refs up
 * front via `ctx.nextRef()` so siblings can reference each other
 * before they are written, then `ctx.assign()` the dictionaries.
 */
function addOutlineFromHeadings(
  pdfDoc: PDFDocument,
  doc: Document,
  blockIdToPage: Map<string, number>,
): void {
  const headings = doc.blocks
    .filter(b => b.type === 'heading')
    .map(b => ({
      title: b.inlines.map(i => i.text).join(''),
      level: b.headingLevel ?? 1,
      page: blockIdToPage.get(b.id) ?? 0,
    }))
    .filter(h => h.title.trim().length > 0);

  if (headings.length === 0) return;

  const ctx = pdfDoc.context;
  const outlinesRef = ctx.nextRef();
  const itemRefs = headings.map(() => ctx.nextRef());

  for (let i = 0; i < headings.length; i++) {
    const h = headings[i];
    const pageRef = pdfDoc.getPage(h.page).ref;
    const dest = ctx.obj([pageRef, PDFName.of('Fit')]);
    // PDFHexString.fromText handles non-ASCII safely (UTF-16 BE w/ BOM).
    const itemDict: { [name: string]: PDFObject | PDFRef } = {
      Title: PDFHexString.fromText(h.title),
      Parent: outlinesRef,
      Dest: dest,
    };
    if (i > 0) itemDict.Prev = itemRefs[i - 1];
    if (i < headings.length - 1) itemDict.Next = itemRefs[i + 1];
    ctx.assign(itemRefs[i], ctx.obj(itemDict));
  }

  const outlinesDict = ctx.obj({
    Type: PDFName.of('Outlines'),
    First: itemRefs[0],
    Last: itemRefs[itemRefs.length - 1],
    Count: PDFNumber.of(headings.length),
  });
  ctx.assign(outlinesRef, outlinesDict);
  pdfDoc.catalog.set(PDFName.of('Outlines'), outlinesRef);
}

async function ensureCanvasFontsLoaded(usage: FontUsage): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts) return;
  const families: string[] = [];
  if (usage.needsKR) families.push('Noto Sans KR');
  if (usage.needsKRSerif) families.push('Noto Serif KR');
  await Promise.all(families.map(f =>
    document.fonts.load(`12px "${f}"`).catch(() => {/* ignore */}),
  ));
}
