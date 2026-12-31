import { SEPARATOR_WIDTH } from '../view/footnote-area.js';
import { defaultColorResolver } from '../model/color.js';
import { normalizeRotation, turnedSize, visiblePart } from '../model/image-crop.js';
import {
  PDFDocument, PDFPage, PDFFont, rgb,
  pushGraphicsState, popGraphicsState, concatTransformationMatrix,
  rectangle, clip, endPath,
  setCharacterSpacing, setCharacterSqueeze,
  PDFName, PDFString, PDFArray, StandardFonts,
} from 'pdf-lib';
import type { Block, Document, ImageData, InlineStyle, PageSetup, TableCell } from '../model/types.js';
import { exactUnderline, underlineSpans, underlineStrokes, wavePoints, type UnderlineStroke } from '../model/underline.js';
import { isMarkerCollapsed, listMarkerText, listMarkerX, markerShare } from '../model/list-geometry.js';
import { normalizeListLevel } from '../model/list-level.js';
import type { LayoutPage, PageLine } from '../view/pagination.js';
import { floatsInRegion, floatsOnPage, type PlacedFloat } from '../view/floats.js';
import { computeListCounters, type DocumentLayout, type LayoutBlock, type LayoutLine, type LayoutRun } from '../view/layout.js';
import { footerFromEdge, runsOver, type regionOnPage } from '../view/header-footer-layout.js';
import type { LayoutTable, LayoutTableCell } from '../view/table-layout.js';
import {
  computeCellLineLayouts,
  getBlockIndexForLine,
  isLineInBand,
  computeTableRangeForPageLine,
  tableBandsBefore,
  type TableBand,
} from '../view/table-geometry.js';
import { advanceWidth } from '../view/measurer.js';
import { hangulWidth, hasHangul } from '../view/fonts.js';
import { boxedNumber, drawnPieces, HANGUL_DOT_FACE } from '../view/drawn-text.js';
import { Theme, ptToPx, lineBaselineY, lineContentBottom } from '../view/theme.js';
import {
  FALLBACK_KEYS, PdfFonts, customFontKey, mayHaveGlyph,
  type PdfFontKey, type PdfStandardFontKey, type FontUsage,
} from './pdf-fonts.js';
import {
  fillOptions,
  resolveFontKey,
  splitMixedScript,
  inkColor,
  styleColor,
  isItalicShim,
} from './pdf-style-map.js';
import {
  paintTablePageRange,
  paintTableRows,
  type CellRect,
} from './pdf-table-painter.js';
import { visibleRight } from '../view/visible-right.js';
import { drawPlacedText } from './pdf-page.js';
import type { EmbeddedImage } from './pdf-image-painter.js';
import { tabLeaderText } from '../view/tab-leader.js';
import { hasUrlAlteringChars, isSafeUrl } from '../view/url-detect.js';

/**
 * Forward-slant approximation (~12°) used to fake italic for Korean
 * fonts that lack an italic variant. Applied as the `c` skew factor of
 * a PDF text-state transformation matrix.
 */
const ITALIC_SHIM_SKEW = Math.tan((12 * Math.PI) / 180);

/** A word with the one space that ends it, or a trailing word. */
const WORD_WITH_SPACE_RE = /[^ \u00a0]*[ \u00a0]|[^ \u00a0]+/g;

/**
 * `page.drawText` with letter and word spacing (points) and a horizontal
 * glyph scale, advancing exactly as the measurers' `advanceWidth` does.
 * The scale is the PDF `Tz` operator and letter spacing is `Tc`, which `Tz`
 * scales as well. Word spacing cannot be `Tw`: that only applies to single-byte
 * code 32, never to the embedded (two-byte) Korean fonts, so each word is
 * drawn at its own x instead.
 */
function drawSpacedText(
  page: PDFPage,
  text: string,
  opts: { x: number; y: number; size: number; font: PDFFont; color: ReturnType<typeof rgb> },
  letterPt: number,
  wordPt: number,
  charScale: number,
): void {
  if (!letterPt && !wordPt && charScale === 1) {
    page.drawText(text, opts);
    return;
  }
  page.pushOperators(pushGraphicsState(), setCharacterSpacing(letterPt / charScale));
  if (charScale !== 1) page.pushOperators(setCharacterSqueeze(charScale * 100));
  let x = opts.x;
  for (const chunk of wordPt ? text.match(WORD_WITH_SPACE_RE) ?? [] : [text]) {
    page.drawText(chunk, { ...opts, x });
    x += opts.font.widthOfTextAtSize(chunk, opts.size) * charScale + letterPt * chunk.length;
    if (/[ \u00a0]$/.test(chunk)) x += wordPt;
  }
  page.pushOperators(popGraphicsState());
}

const BUILT_IN_FONTS: ReadonlySet<string> = new Set(Object.values(StandardFonts));
const characterSets = new WeakMap<PDFFont, Set<number>>();
/** Whether `font` has a glyph for `char`. */
function covers(font: PDFFont, char: string): boolean {
  let known = characterSets.get(font);
  if (!known) characterSets.set(font, known = new Set(font.getCharacterSet()));
  return known.has(char.codePointAt(0)!);
}

/**
 * `text` in stretches of one font: `own`, or the first other embedded one that
 * has the glyph where that has none. A character no font has stays with `own`.
 */
function splitByGlyphs(text: string, own: PDFFont, fonts?: EmbeddedFonts): Array<{ text: string; font: PDFFont }> {
  const others = !fonts ? [] : (['kr-sans-regular', 'kr-serif-regular', ...FALLBACK_KEYS] as const)
    .flatMap((key) => fonts[key] ?? []);
  const out: Array<{ text: string; font: PDFFont }> = [];
  for (const char of text) {
    const font = covers(own, char) ? own : others.find((other) => covers(other, char)) ?? own;
    // A built-in font has no box for it either, and would throw.
    if (font === own && BUILT_IN_FONTS.has(own.name) && !covers(own, char)) continue;
    const last = out[out.length - 1];
    if (last?.font === font) last.text += char;
    else out.push({ text: char, font });
  }
  return out;
}

/** Draw one line of text, each stretch in a font that has it. */
function drawMarkerText(
  page: PDFPage, text: string, fonts: EmbeddedFonts, own: PDFFont,
  opts: { x: number; y: number; size: number; color: ReturnType<typeof rgb> },
): void {
  let { x } = opts;
  for (const { text: part, needsCustomFont } of splitMixedScript(text)) {
    for (const seg of splitByGlyphs(part, needsCustomFont ? fonts['kr-sans-regular'] : own, fonts)) {
      page.drawText(seg.text, { ...opts, x, font: seg.font });
      x += seg.font.widthOfTextAtSize(seg.text, opts.size);
    }
  }
}

const HANGUL_RE = /[\uAC00-\uD7A3]/;

/** Advance of a segment at `size`; a number in a square takes one em of it. */
function segmentAdvance(
  { text, boxed }: { text: string; boxed?: string }, font: PDFFont, size: number, spacing: Parameters<typeof advanceWidth>[2],
): number {
  return boxed ? advanceWidth(size, 'x', spacing) : advanceWidth(font.widthOfTextAtSize(text, size), text, spacing);
}

/**
 * What each syllable of a run lacks (points) of the width it was laid out in.
 * The faces of Windows and Hancom have syllables 1 em wide and the embedded
 * Noto ones 0.92 em, which would leave a gap after every run. Never more than
 * makes a syllable 1 em, so a line spread by justification stays as it is.
 */
function missingPerSyllable(
  widthPt: number,
  segments: Array<{ text: string; font: PDFFont; size: number; boxed?: string }>,
  spacing: Parameters<typeof advanceWidth>[2],
): number {
  const hangul = segments.filter((seg) => HANGUL_RE.test(seg.text));
  if (hangul.length === 0) return 0;
  const drawn = segments.reduce((sum, seg) => sum + segmentAdvance(seg, seg.font, seg.size, spacing), 0);
  const chars = hangul.reduce((sum, seg) => sum + seg.text.length, 0);
  const { font, size } = hangul[0];
  const upToEm = (size - font.widthOfTextAtSize('\uAC00', size)) * (spacing.charScale ?? 1);
  return Math.max(0, Math.min((widthPt - drawn) / chars, upToEm));
}

/** The item's marker, or the built-in bullet when `font` lacks an authored one. */
function drawableMarker(block: Block, font: PDFFont, label: string | undefined): string {
  const marker = listMarkerText(block, label);
  if (!block.marker?.char || block.listKind !== 'unordered') return marker;
  return [...marker].every((c) => covers(font, c))
    ? marker
    : listMarkerText({ ...block, marker: undefined }, label);
}

const PX_PER_PT = 96 / 72;
const px2pt = (px: number) => px / PX_PER_PT;

/**
 * Map from Latin PdfFontKey → pdf-lib `StandardFonts`. Latin glyphs
 * use the built-in Helvetica/Times families baked into every PDF reader,
 * so we don't embed binaries — just reference the standard names.
 */
export const LATIN_STANDARD_FONTS: Record<string, StandardFonts> = {
  'sans-regular':     StandardFonts.Helvetica,
  'sans-bold':        StandardFonts.HelveticaBold,
  'sans-italic':      StandardFonts.HelveticaOblique,
  'sans-boldItalic':  StandardFonts.HelveticaBoldOblique,
  'serif-regular':    StandardFonts.TimesRoman,
  'serif-bold':       StandardFonts.TimesRomanBold,
  'serif-italic':     StandardFonts.TimesRomanItalic,
  'serif-boldItalic': StandardFonts.TimesRomanBoldItalic,
};

/** A stretch of a run drawn in one font at one size. */
interface DrawnSegment {
  text: string;
  /** Where it begins in the stored text of the run. */
  start: number;
  font: PDFFont;
  needsCustomFont: boolean;
  /** Share of the run's font size. */
  scale: number;
  boxed?: string;
  circled?: boolean;
  /** How far above the baseline it stands, as a share of the run's font size. */
  raise?: number;
}

/**
 * Arrowheads of process charts by their size in 돋움 and 굴림, as a share of the
 * triangle of the Korean fonts: 0.60 by 0.77 em and 0.40 by 0.49 em in official
 * PDFs, where that has 0.82 by 0.94. 함초롬 has a smaller bullet.
 */
const ARROWHEADS: ReadonlyMap<string, number> = new Map([['\u25B6', 0.8], ['\u2023', 0.52]]);
const HAMCHOROM_BULLET = 0.35;
/** The middle of that triangle, which stays where it is. */
const ARROWHEAD_MIDDLE = 0.38;

/** The segments of `text` with its arrowheads on their own, drawn with the triangle of `font`. */
function sizeArrowheads(segments: DrawnSegment[], text: string, font: PDFFont, style: InlineStyle): DrawnSegment[] {
  if (!/[\u25B6\u2023]/.test(text) || !covers(font, '\u25B6')) return segments;
  return segments.flatMap((seg) => {
    if (seg.boxed) return [seg];
    const out: DrawnSegment[] = [];
    for (let i = 0; i < seg.text.length; i++) {
      const char = text[seg.start + i];
      const share = char === '\u2023' && /\|함초롬[^|]*(?:\|\+)?$/.test(style.hangulFaces ?? '') ? HAMCHOROM_BULLET : ARROWHEADS.get(char);
      const last = out[out.length - 1];
      if (share !== undefined) {
        out.push({ ...seg, text: '\u25B6', start: seg.start + i, font, scale: seg.scale * share, raise: ARROWHEAD_MIDDLE * (1 - share) });
      } else if (last && last.raise === undefined) last.text += seg.text[i];
      else out.push({ ...seg, text: seg.text[i], start: seg.start + i });
    }
    return out;
  });
}

export type EmbeddedFonts = Record<PdfFontKey, PDFFont>;

export interface PaintContext {
  doc: Document;
  imageMap: Map<string, EmbeddedImage>;
  pageNumber?: number;
  /**
   * The header and footer of this page: laid out once by `PdfExporter`,
   * with page numbers sized per page (`layoutForPage`).
   */
  header?: ReturnType<typeof regionOnPage>;
  footer?: ReturnType<typeof regionOnPage>;
  /**
   * Display strings for ordered list-items (blockId → marker like "1.").
   * Computed once over the body's block list by `PdfExporter`. Unordered
   * list markers are derived directly from `block.listLevel` against
   * `UNORDERED_MARKERS` so they don't need to live in this map.
   */
  listCounters?: Map<string, string>;
  /**
   * Per-block layout (including `layoutTable` for table blocks). The
   * table painter looks up `layoutBlocks[pl.blockIndex]` to get the
   * `LayoutTable` it needs to compute cell rectangles. Indexed by
   * `blockIndex` exactly as the body lines reference.
   */
  layoutBlocks?: LayoutBlock[];
  /**
   * Families that were successfully embedded as custom Google Fonts.
   * `resolveFontKey` / `isItalicShim` consult this so only embedded
   * families produce a `custom:` key; a fetch/embed failure drops the
   * family here and the run falls back to the standard faces.
   */
  embeddableFamilies?: ReadonlySet<string>;
  /** Every page, to tell which table lines earlier pages cut off. */
  pages?: LayoutPage[];
  /** Page-local px where a table's content starts; bounds its links. */
  clipTopPx?: number;
  /** Nor below this height. */
  clipBottomPx?: number;
  /**
   * What this page shows of a table row or note that is parted between pages,
   * in page-local px. A clip hides the rest, but hidden text is still copied
   * and searched, so a line outside is not painted at all.
   */
  band?: { top: number; bottom: number };
  /**
   * The document was imported from Hangul: its words are drawn exactly where
   * the layout has them, Latin ones in the Korean face of their run.
   */
  hangul?: boolean;
  /** Fills under the text of a table cell, nearest first. */
  fills?: ReadonlyArray<string | undefined>;
}

/**
 * Whether Latin text is drawn in the Korean face too: in a document from
 * Hangul, unless its own face is a Latin one, whose blanks do not show.
 */
function drawnInKorean({ fontFamily }: InlineStyle, fonts: EmbeddedFonts, ctx: PaintContext, text = 'x'): boolean {
  if (fonts['kr-sans-regular'] === fonts['sans-regular']) return false; // There is none.
  return ctx.hangul === true && (!fontFamily || hasHangul(fontFamily) || text.trim() === '');
}

/** The font of a list marker: a bullet is in none of the standard ones. */
function markerFont(block: Block, fonts: EmbeddedFonts, ctx: PaintContext): PDFFont {
  const fontFamily = block.marker?.fontFamily ?? block.inlines[0]?.style.fontFamily;
  if (block.listKind === 'unordered') return fonts['kr-sans-regular'];
  return fonts[drawnInKorean({ fontFamily }, fonts, ctx) ? resolveFontKey({ fontFamily }, true) : 'sans-regular'];
}

export class PdfPainter {
  /**
   * Embed every PDF font we might need for this document. Subsequent
   * draw calls index into the returned record by `PdfFontKey`. Each
   * font is subset-embedded, so the resulting PDF only carries glyphs
   * the document actually references.
   */
  static async embedAllFonts(
    pdfDoc: PDFDocument,
    fonts: PdfFonts,
    usage?: FontUsage,
  ): Promise<EmbeddedFonts> {
    const out: Partial<EmbeddedFonts> = {};

    // Latin: pdf-lib StandardFonts — no binary embed, no network fetch.
    // These are baked into every PDF reader, so a doc with only ASCII
    // text exports without ever touching `fonts.load()` or the network.
    for (const key of Object.keys(LATIN_STANDARD_FONTS)) {
      out[key as PdfFontKey] = await pdfDoc.embedStandardFont(
        LATIN_STANDARD_FONTS[key],
      );
    }

    // Korean: only fetch+embed variants the document actually uses.
    // `usage` (from `scanFontsUsed`) tells us which KR variants matter;
    // others fall back to a sibling so `resolveFontKey` always returns
    // a valid embedded font.
    const needSans  = usage?.needsKR ?? false;
    const needSerif = usage?.needsKRSerif ?? false;
    const needBold  = usage?.needsBold ?? false;

    // Named as the PDF standard asks of a subset: six capitals and a plus.
    const embedKr = async (key: PdfStandardFontKey, tag: string, name: string) => {
      const font = await pdfDoc.embedFont(
        new Uint8Array(await fonts.load(key)), { subset: true, customName: `${tag}+${name}` },
      );
      // A weight the document turns out not to use still needs a glyph to be valid.
      font.encodeText(' ');
      return font;
    };
    if (needSans) {
      const reg = await embedKr('kr-sans-regular', 'WAFKRA', 'NotoSansKR-Regular');
      out['kr-sans-regular'] = reg;
      out['kr-sans-bold'] = needBold
        ? await embedKr('kr-sans-bold', 'WAFKRB', 'NotoSansKR-Bold')
        : reg;
    } else {
      // Document has no Korean text — point KR keys at a Latin fallback
      // so any accidental resolution still produces a valid font.
      out['kr-sans-regular'] = out['sans-regular']!;
      out['kr-sans-bold']    = out['sans-bold']!;
    }

    if (needSerif) {
      const reg = await embedKr('kr-serif-regular', 'WAFKRC', 'NotoSerifKR-Regular');
      out['kr-serif-regular'] = reg;
      out['kr-serif-bold'] = needBold
        ? await embedKr('kr-serif-bold', 'WAFKRD', 'NotoSerifKR-Bold')
        : reg;
    } else {
      // Latin text of a Korean serif run lands here: rather a font that is in
      // the file than Times, which is not.
      out['kr-serif-regular'] = needSans ? out['kr-sans-regular'] : out['serif-regular']!;
      out['kr-serif-bold']    = needSans ? out['kr-sans-bold'] : out['serif-bold']!;
    }
    if (needSerif && !needSans) {
      out['kr-sans-regular'] = out['kr-serif-regular'];
      out['kr-sans-bold'] = out['kr-serif-bold'];
    }

    const korean = [...new Set([
      out['kr-sans-regular'], out['kr-sans-bold'], out['kr-serif-regular'], out['kr-serif-bold'],
    ])].filter((font) => font !== undefined);
    for (const key of FALLBACK_KEYS) {
      const lacking = [...usage?.chars ?? []].some((char) =>
        mayHaveGlyph(key, char) && ![...korean, ...FALLBACK_KEYS.flatMap((k) => out[k] ?? [])].some((font) => covers(font, char)));
      if (!lacking) continue;
      try {
        out[key] = await pdfDoc.embedFont(new Uint8Array(await fonts.load(key)), { subset: true });
      } catch {
        // Without the file the character is a box, which must not cost the export.
      }
    }

    // Custom Google Fonts: fetch + subset-embed the real face for each
    // curated family the document uses on Latin text. TrueType (glyf)
    // outlines subset cleanly (unlike the CJK CFF fonts above), so these
    // keep `subset: true`. A fetch/embed failure drops the family — the
    // family stays out of `out`, so the exporter's `embeddableFamilies`
    // set won't include it and the run falls back to Helvetica/Times.
    // Export must never be blocked by a font download.
    if (usage?.customFamilies) {
      for (const [family, u] of usage.customFamilies) {
        const regKey = customFontKey(family, false);
        const boldKey = customFontKey(family, true);
        let reg: PDFFont;
        try {
          fonts.registerCustom(regKey, u.regular);
          reg = await pdfDoc.embedFont(
            new Uint8Array(await fonts.load(regKey)),
            { subset: true },
          );
        } catch {
          continue;
        }
        out[regKey] = reg;
        // Bold reuses the regular face unless a distinct bold cut exists
        // and embeds successfully — so `boldKey` is always a valid font.
        let bold = reg;
        if (u.needsBold && u.bold) {
          try {
            fonts.registerCustom(boldKey, u.bold);
            bold = await pdfDoc.embedFont(
              new Uint8Array(await fonts.load(boldKey)),
              { subset: true },
            );
          } catch {
            bold = reg;
          }
        }
        out[boldKey] = bold;
      }
    }

    return out as EmbeddedFonts;
  }

  /**
   * Paint a single `LayoutPage` onto a `PDFPage`. Iterates each
   * `PageLine` and delegates to `paintLine` for the actual run draws.
   * Coordinate system note: pdf-lib's origin is bottom-left in points,
   * while the layout uses top-left in pixels. Conversion happens here.
   */
  static paintPage(
    page: PDFPage,
    layoutPage: LayoutPage,
    pageSetup: PageSetup,
    fonts: EmbeddedFonts,
    ctx: PaintContext,
  ): void {
    const pageHeightPt = page.getHeight();
    const regionFloats = PdfPainter.headerFooterFloats(layoutPage, pageSetup, ctx);
    const bodyFloats = floatsOnPage(layoutPage, ctx.layoutBlocks ?? []);
    const paintFloats = (floats: PlacedFloat[], behind: boolean) => {
      for (const float of floats) {
        if (float.behind === behind) PdfPainter.paintImage(page, float.run.inline.style.image!, float, pageHeightPt, ctx);
      }
    };
    // In the order of the canvas: a picture of the header is under the body's text.
    paintFloats(regionFloats, true);
    paintFloats(bodyFloats, true);

    // Header/footer regions. Page-local Y is computed directly here
    // because the canvas-side helpers (`getHeaderYStart` /
    // `getFooterYStart`) return canvas-absolute coordinates that include
    // `Theme.pageGap` between pages — that has no analog in the PDF
    // file, where each page is its own coordinate space. The canvas
    // formula collapses to:
    //   header page-local Y = marginFromEdge
    //   footer page-local Y = `footerTop`
    PdfPainter.paintHeaderFooter(
      page, layoutPage, pageSetup, pageHeightPt, fonts, ctx,
    );
    paintFloats(regionFloats, false);

    // Cut a picture or a line's last spaces where the canvas does.
    if (ctx.hangul) {
      const { left, right } = layoutPage.margins ?? pageSetup.margins;
      const shown = layoutPage.lines.flatMap((pl) => ctx.layoutBlocks?.[pl.blockIndex] ?? []);
      PdfPainter.clipRight(page, visibleRight(left, layoutPage.width - left - right, new Set(shown)));
    }
    PdfPainter.paintRepeatedRows(page, layoutPage, pageSetup, pageHeightPt, fonts, ctx);

    // Table backgrounds first, for the whole page: a later pass of a table
    // repaints the background of a cell merged into it, which would cover a
    // line an earlier pass drew across the row boundary.
    layoutPage.lines.forEach((pl, li) => {
      const lb = ctx.layoutBlocks?.[pl.blockIndex];
      if (lb?.block.type === 'table' && shouldStartTableRender(layoutPage, li)) {
        paintTablePageRange(page, layoutPage, pl, li, lb, pageHeightPt, 'backgrounds');
      }
    });

    // Body lines. Table blocks can span multiple PageLines. A plain run
    // of rows is painted from the first PageLine only, but split-row
    // fragments each need their own pass because their clip rectangles
    // differ. This mirrors the Canvas table renderer's start predicate.
    let i = 0;
    while (i < layoutPage.lines.length) {
      const pl = layoutPage.lines[i];
      const lb = ctx.layoutBlocks?.[pl.blockIndex];
      if (lb && lb.block.type === 'table' && lb.layoutTable) {
        if (shouldStartTableRender(layoutPage, i)) {
          const range = computeTableRangeForPageLine(layoutPage, lb, pl, i);
          const pages = ctx.pages ?? [layoutPage];
          // No content clip here: an unsplit pass shows down to the paper's edge.
          const earlier = tableBandsBefore(
            pages, pages.indexOf(layoutPage), i, lb.layoutTable.rowYOffsets,
            range.renderStartRow, 0,
          );
          const own = pl.rowSplitOffset !== undefined && pl.rowSplitHeight !== undefined
            ? { ...ctx, band: { top: pl.y, bottom: pl.y + pl.rowSplitHeight } } : ctx;
          paintTablePageRange(
            page, layoutPage, pl, i, lb, pageHeightPt,
            (cell, layoutCell, layoutTable, r, _c, rect, pageStartRow, endRowIndex, clipBottomPx) => {
              PdfPainter.paintCellContent(
                page, cell, layoutCell, layoutTable, r, rect,
                pageStartRow, endRowIndex, pageHeightPt, fonts, cutAt(own, clipBottomPx), earlier,
                (layoutPage.margins ?? pageSetup.margins).top,
              );
            },
          );
        }
        i++;
        continue;
      }

      PdfPainter.paintListMarker(page, pl, pageHeightPt, fonts, ctx);
      PdfPainter.paintLine(page, pl, pageHeightPt, fonts, ctx);
      i++;
    }

    if (ctx.hangul) page.pushOperators(popGraphicsState());
    PdfPainter.paintNotes(page, layoutPage, (layoutPage.margins ?? pageSetup.margins).left, pageHeightPt, fonts, ctx);

    paintFloats(bodyFloats, false);
  }

  /** The footnotes at the bottom of the page, below a line. */
  private static paintNotes(
    page: PDFPage, layoutPage: LayoutPage, xPx: number, pageHeightPt: number, fonts: EmbeddedFonts, ctx: PaintContext,
  ): void {
    if (!layoutPage.notes) return;
    const { lineY, notes } = layoutPage.notes;
    const y = pageHeightPt - px2pt(lineY);
    page.drawLine({
      start: { x: px2pt(xPx), y }, end: { x: px2pt(xPx + SEPARATOR_WIDTH), y }, thickness: 0.5, color: rgb(0, 0, 0),
    });
    for (const { layout, label, y: top, from, to } of notes) {
      // Of one that is parted between pages, what this page has of it.
      const [topPx, bottomPx] = [top + from, top + to];
      const cut = from > 0 || to < layout.totalHeight - 0.01;
      if (cut) PdfPainter.clipBand(page, topPx, bottomPx, pageHeightPt);
      const lines = cut
        ? { ...ctx, clipTopPx: topPx, clipBottomPx: bottomPx, band: { top: topPx, bottom: bottomPx } } : ctx;
      PdfPainter.paintHFRegion(page, layout, xPx, top, pageHeightPt, fonts, lines, layoutPage.pageIndex + 1);
      const blocks = layout.blocks.map(({ block }) => block);
      if (blocks.some((block) => block.type === 'list-item')) {
        const marked = { ...lines, doc: { ...ctx.doc, blocks }, listCounters: computeListCounters(blocks) };
        layout.blocks.forEach(({ lines: [line], y: blockY }, blockIndex) => {
          if (!line || !isInBand(lines.band, top + blockY + line.y, line.height)) return;
          PdfPainter.paintListMarker(page, {
            blockIndex, lineIndex: 0, line, x: xPx, y: top + blockY + line.y, pageIndex: layoutPage.pageIndex + 1,
          }, pageHeightPt, fonts, marked);
        });
      }
      const first = layout.blocks[0]?.lines[0];
      if (from === 0 && first) {
        PdfPainter.paintLine(page, {
          blockIndex: 0, lineIndex: 0, line: { ...first, runs: [label] }, x: xPx, y: top + layout.blocks[0].y + first.y,
          pageIndex: layoutPage.pageIndex + 1,
        }, pageHeightPt, fonts, lines);
      }
      if (cut) page.pushOperators(popGraphicsState());
    }
  }

  private static headerFooterFloats(layoutPage: LayoutPage, pageSetup: PageSetup, ctx: PaintContext): PlacedFloat[] {
    const { header, footer } = ctx;
    const margins = layoutPage.margins ?? pageSetup.margins;
    return [
      ...(header ? floatsInRegion(header.layout.blocks, margins.left, header.marginFromEdge, 0) : []),
      ...(footer
        ? floatsInRegion(footer.layout.blocks, margins.left, footerTop(layoutPage, footer, margins), 0)
        : []),
    ];
  }

  /** The header rows of tables that go on from the page before (`table-paging.ts`). */
  private static paintRepeatedRows(
    page: PDFPage,
    layoutPage: LayoutPage,
    pageSetup: PageSetup,
    pageHeightPt: number,
    fonts: EmbeddedFonts,
    ctx: PaintContext,
  ): void {
    for (const { blockIndex, count, y, height } of layoutPage.repeatedRows ?? []) {
      const lb = ctx.layoutBlocks?.[blockIndex];
      if (!lb?.layoutTable || !lb.block.tableData) continue;
      paintTableRows(
        page, lb.block.tableData, lb.layoutTable, (layoutPage.margins ?? pageSetup.margins).left, y, pageHeightPt,
        { renderStartRow: 0, pageStartRow: 0, endRowIndex: count, extent: { top: 0, bottom: height } },
        (cell, layoutCell, table, row, _col, rect, _start, _end, clipBottomPx) => PdfPainter.paintCellContent(
          page, cell, layoutCell, table, row, rect, 0, count, pageHeightPt, fonts, cutAt(ctx, clipBottomPx),
        ),
      );
    }
  }

  /**
   * Lay out the (already-measured) header and footer block lists on this
   * page. Each line is rewrapped as a synthetic `PageLine` so it flows
   * through the same `paintLine` → `paintRun` pipeline as body content.
   * That means page-number substitution, font-shim italic, hyperlinks,
   * etc. all work in headers/footers without duplicating draw code.
   */
  private static paintHeaderFooter(
    page: PDFPage,
    layoutPage: LayoutPage,
    pageSetup: PageSetup,
    pageHeightPt: number,
    fonts: EmbeddedFonts,
    ctx: PaintContext,
  ): void {
    const margins = layoutPage.margins ?? pageSetup.margins;
    const pageHeightPx = layoutPage.height;

    const { header, footer } = ctx;
    if (header) {
      const regionTopPx = header.marginFromEdge;
      // The margins make room for it (`pushPageMargins`) unless it is too
      // tall for the page; then it is cut where the body starts.
      const cut = !runsOver(header.layout) && regionTopPx + header.layout.totalHeight > margins.top + 0.01;
      if (cut) PdfPainter.clipBand(page, 0, margins.top, pageHeightPt);
      PdfPainter.paintHFRegion(
        page, header.layout, margins.left, regionTopPx,
        pageHeightPt, fonts, cut ? { ...ctx, clipBottomPx: margins.top } : ctx, layoutPage.pageIndex + 1,
      );
      if (cut) page.pushOperators(popGraphicsState());
    }

    if (footer) {
      const regionTopPx = footerTop(layoutPage, footer, margins);
      const bodyBottomPx = pageHeightPx - margins.bottom;
      const cut = regionTopPx < bodyBottomPx - 0.01;
      if (cut) PdfPainter.clipBand(page, bodyBottomPx, pageHeightPx, pageHeightPt);
      PdfPainter.paintHFRegion(
        page, footer.layout, margins.left, regionTopPx,
        pageHeightPt, fonts, cut ? { ...ctx, clipTopPx: bodyBottomPx } : ctx, layoutPage.pageIndex + 1,
      );
      if (cut) page.pushOperators(popGraphicsState());
    }
  }

  /**
   * Walk a header/footer `DocumentLayout` and paint every line at the
   * given region origin. `regionTopPx` is the page-local Y of the
   * region's first block; line Y values are then `regionTopPx + lb.y +
   * line.y`, mirroring how `doc-canvas` composes header/footer Ys.
   */
  private static paintHFRegion(
    page: PDFPage,
    layout: DocumentLayout,
    xPx: number,
    regionTopPx: number,
    pageHeightPt: number,
    fonts: EmbeddedFonts,
    ctx: PaintContext,
    pageIndex: number,
  ): void {
    for (const lb of layout.blocks) {
      // Regions do not split over pages, so a table is one pass over its rows.
      const { layoutTable } = lb;
      if (layoutTable && lb.block.tableData) {
        const rows = layoutTable.rowHeights.length;
        paintTableRows(
          page, lb.block.tableData, layoutTable, xPx, regionTopPx + lb.y, pageHeightPt,
          { renderStartRow: 0, pageStartRow: 0, endRowIndex: rows },
          (cell, layoutCell, table, row, _col, rect, _start, _end, clipBottomPx) => PdfPainter.paintCellContent(
            page, cell, layoutCell, table, row, rect, 0, rows, pageHeightPt, fonts, cutAt(ctx, clipBottomPx),
          ),
        );
        continue;
      }
      for (let li = 0; li < lb.lines.length; li++) {
        const line = lb.lines[li];
        if (!isInBand(ctx.band, regionTopPx + lb.y + line.y, line.height)) continue;
        const pseudoPl: PageLine = {
          blockIndex: 0,
          lineIndex: li,
          line,
          x: xPx,
          y: regionTopPx + lb.y + line.y,
          pageIndex,
        };
        PdfPainter.paintLine(page, pseudoPl, pageHeightPt, fonts, ctx);
      }
    }
  }

  /**
   * Draw the bullet/number marker for a body list-item line, when this
   * is the line that opens the block (`lineIndex === 0`). Wrapped lines
   * inside the same block are skipped — Word/Docs convention is to
   * render the marker once per item, in the gutter to the left of the
   * text. Unordered markers come from `UNORDERED_MARKERS` cycled by
   * `listLevel`; ordered markers come from `ctx.listCounters` (computed
   * once in `PdfExporter`). The marker uses `sans-regular` regardless
   * of the body run's style — this matches the typical Word/Docs
   * convention and keeps the gutter visually neutral; only a document from
   * Hangul numbers in the Korean face of its text (`markerFont`).
   *
   * Header/footer pseudo-PageLines pass `blockIndex: 0` and a region
   * relative `x`/`y`, but their lines don't index into `ctx.doc.blocks`
   * — `paintHFRegion` is the only caller that produces those, and it
   * doesn't go through `paintPage`, so this method is naturally limited
   * to body lines.
   */
  private static paintListMarker(
    page: PDFPage,
    pl: PageLine,
    pageHeightPt: number,
    fonts: EmbeddedFonts,
    ctx: PaintContext,
  ): void {
    if (pl.lineIndex !== 0) return;
    const block = ctx.doc.blocks[pl.blockIndex];
    if (!block || block.type !== 'list-item' || isMarkerCollapsed(block)) return;

    // Same position as canvas. In PDF land each page is its own coord space
    // (no `pageX`), and `pl.x === margins.left` for body lines.
    const markerXpx = pl.x + listMarkerX(block, pl.line.runs[0]?.x);

    const firstRun = pl.line.runs[0];
    const sizePt = block.marker?.fontSize ?? (firstRun?.inline.style.fontSize ?? Theme.defaultFontSize) * markerShare(block);
    const fontSizePx = ptToPx(sizePt);
    // Same baseline as `paintRun` so the marker sits on the body's baseline.
    const baselineYpx = lineBaselineY(
      pl.y,
      pl.line.height,
      pl.line.maxFontSizePx ?? fontSizePx,
      pl.line.baseline,
    );

    const c = styleColor(block.marker?.color ?? firstRun?.inline.style.color);
    // Unordered markers (●, ○, ■) are in the U+25xx range and aren't
    // available in pdf-lib's WinAnsi-encoded StandardFonts. Route them
    // through the embedded Korean font, which carries those glyphs.
    // Ordered markers ("1.", "a.", "iv.") are ASCII so Helvetica works.
    // CONTRACT: `scanFontsUsed` in `pdf-fonts.ts:visitBlock` sets
    // `needsKR=true` whenever an unordered list-item appears, so
    // `kr-sans-regular` is guaranteed to be embedded by the time we
    // get here. Both sites must change together.
    const font = markerFont(block, fonts, ctx);
    const marker = drawableMarker(block, font, ctx.listCounters?.get(block.id));
    drawMarkerText(page, marker, fonts, font, {
      x: px2pt(markerXpx),
      y: pageHeightPt - px2pt(baselineYpx),
      size: sizePt,
      color: rgb(c.r, c.g, c.b),
    });
  }

  /**
   * Paint every run on a single page line, on the line-common baseline the
   * canvas renderer uses (`lineBaselineY`): `LayoutLine.baseline` when the
   * line was sized from font metrics, else centred on the tallest run.
   */
  private static paintLine(
    page: PDFPage,
    pl: PageLine,
    pageHeightPt: number,
    fonts: EmbeddedFonts,
    ctx: PaintContext,
  ): void {
    const line: LayoutLine = pl.line;
    if (line.runs.length === 0) return;

    const lineYpx = pl.y;
    const lineHeightPx = line.height;
    const lineXpx = pl.x;
    const lastInked = line.letterSpread ? line.runs.filter((run) => run.text.trim() !== '').pop() : undefined;

    for (const run of line.runs) {
      PdfPainter.paintRun(
        page,
        run,
        lineXpx,
        lineYpx,
        lineHeightPx,
        line.maxFontSizePx,
        pageHeightPt,
        fonts,
        ctx,
        line.baseline,
        line.textHeight,
        run === lastInked ? line.letterSpread : 0,
      );
    }
  }

  /**
   * Paint a single table cell's content onto the page. Mirrors the
   * canvas-side `renderTableContent` text path: vertical alignment
   * (`top`/`middle`/`bottom`), merged-cell line redistribution for
   * `top`-aligned `rowSpan > 1` cells, and per-block list markers.
   *
   * `layoutCell.lines` is already laid out (wrapping, alignment,
   * sup/sub) by `computeTableLayout` against `cellWidth - padding * 2`,
   * so this method just walks lines and reuses `paintLine` to draw
   * runs at `cellContentX + run.x, cellContentY + line.y`.
   */
  static paintCellContent(
    page: PDFPage,
    cell: TableCell,
    layoutCell: LayoutTableCell,
    layoutTable: LayoutTable,
    row: number,
    rect: CellRect,
    pageStartRow: number,
    endRowIndex: number,
    pageHeightPt: number,
    fonts: EmbeddedFonts,
    ctx: PaintContext,
    /** The table's earlier passes, from `tableBandsBefore`. */
    earlier: TableBand[] = [],
    /** Page-local px; a line carried over from an earlier pass starts here. */
    contentTopPx = 0,
  ): void {
    const padding = cell.style?.padding ?? 4;
    const cellX = rect.x;
    const cellY = rect.y;

    // Line placement shared with the Canvas painter and the editor's
    // caret / selection / hit-testing (vertical alignment, and the
    // row-by-row flow of a top-aligned merged cell).
    const lineLayouts = computeCellLineLayouts(
      layoutCell.lines,
      cell,
      row,
      layoutTable.rowYOffsets,
      layoutTable.rowHeights,
    );

    // tableY = page-local Y of the table's top edge (rect.y is in
    // page-local coordinates, and rect.y - rowYOffsets[row] === tableY).
    const tableY = cellY - layoutTable.rowYOffsets[row];

    // Split fragments hide their overhang by a clip too, so this holds for
    // every line. A nested cell keeps the bound of the line it is in.
    const fills = [cell.style?.backgroundColor, ...(ctx.fills ?? [])];
    const lineCtx = { ...ctx, fills, ...(contentTopPx > 0 && { clipTopPx: contentTopPx }) };

    // 1. Lines.
    for (let li = 0; li < layoutCell.lines.length; li++) {
      const line = layoutCell.lines[li];
      const lineLayout = lineLayouts[li];
      if (!isLineInBand(
        lineLayout, line.height, cell, layoutTable.rowYOffsets,
        pageStartRow, endRowIndex, earlier,
      )) {
        continue;
      }
      const lineYpx = tableY + lineLayout.runLineY;
      if (!isInBand(ctx.band, lineYpx, line.height)) continue;
      const carried = lineLayout.ownerRow < pageStartRow;
      if (carried) PdfPainter.clipAbove(page, contentTopPx, pageHeightPt);
      if (line.nestedTable) {
        const nestedTable = line.nestedTable;
        const blockIndex = getBlockIndexForLine(layoutCell.blockBoundaries, li);
        const nestedBlock = cell.blocks?.[blockIndex];
        if (nestedBlock?.tableData) {
          paintTableRows(
            page,
            nestedBlock.tableData,
            nestedTable,
            cellX + padding,
            lineYpx,
            pageHeightPt,
            {
              renderStartRow: 0,
              pageStartRow: 0,
              endRowIndex: nestedTable.rowHeights.length,
            },
            (
              nestedCell,
              nestedLayoutCell,
              nestedLayoutTable,
              nestedRow,
              _nestedCol,
              nestedRect,
              _start,
              _end,
              clipBottomPx,
            ) => {
              PdfPainter.paintCellContent(
                page,
                nestedCell,
                nestedLayoutCell,
                nestedLayoutTable,
                nestedRow,
                nestedRect,
                0,
                nestedTable.rowHeights.length,
                pageHeightPt,
                fonts,
                cutAt(lineCtx, clipBottomPx),
              );
            },
          );
        }
        if (carried) page.pushOperators(popGraphicsState());
        continue;
      }

      const pseudoPl: PageLine = {
        blockIndex: 0,
        lineIndex: li,
        line,
        x: cellX + padding,
        y: lineYpx,
        // Cell-local pseudo lines aren't read for page math; use NaN so
        // a future reader can't silently treat this as a real page index.
        pageIndex: NaN,
      };
      PdfPainter.paintLine(page, pseudoPl, pageHeightPt, fonts, lineCtx);
      if (carried) page.pushOperators(popGraphicsState());
    }

    // 2. List markers for list-item blocks inside the cell. Tracks an
    // ordered counter per level (resets on non-list-item blocks and
    // when the kind changes), mirroring the canvas pass.
    const { blockBoundaries } = layoutCell;
    if (cell.blocks && blockBoundaries.length > 0) {
      const listCounters = new Map<number, number>();
      for (let bi = 0; bi < cell.blocks.length; bi++) {
        const cellBlock = cell.blocks[bi];
        if (cellBlock.type !== 'list-item') {
          listCounters.clear();
          continue;
        }
        const level = normalizeListLevel(cellBlock.listLevel);
        for (const [k] of listCounters) {
          if (k > level) listCounters.delete(k);
        }
        if (cellBlock.listKind === 'unordered') {
          listCounters.delete(level);
        }
        const count = cellBlock.listKind === 'ordered'
          ? (listCounters.get(level) ?? 0) + 1
          : 0;
        if (cellBlock.listKind === 'ordered') {
          listCounters.set(level, count);
        }

        if (isMarkerCollapsed(cellBlock)) continue;
        const firstLineIdx = blockBoundaries[bi];
        if (firstLineIdx === undefined || firstLineIdx >= layoutCell.lines.length) continue;
        const firstLine = layoutCell.lines[firstLineIdx];

        const markerLayout = lineLayouts[firstLineIdx];
        if (!isLineInBand(
          markerLayout, firstLine.height, cell, layoutTable.rowYOffsets,
          pageStartRow, endRowIndex, earlier,
        )) {
          continue;
        }
        const markerLineY = tableY + markerLayout.runLineY;
        if (!isInBand(ctx.band, markerLineY, firstLine.height)) continue;

        const markerXpx = cellX + padding + listMarkerX(cellBlock, firstLine.runs[0]?.x);

        const sizePt = cellBlock.marker?.fontSize
          ?? (cellBlock.inlines[0]?.style.fontSize ?? Theme.defaultFontSize) * markerShare(cellBlock);
        const fontSizePx = ptToPx(sizePt);
        const baselineYpx = lineBaselineY(
          markerLineY,
          firstLine.height,
          firstLine.maxFontSizePx ?? fontSizePx,
          firstLine.baseline,
        );
        const c = inkColor(cellBlock.marker?.color ?? cellBlock.inlines[0]?.style.color, ...fills);
        // Mirror the body painter at line ~330: unordered markers (●○■) live
        // in U+25xx and aren't in Helvetica's WinAnsi coverage, so route them
        // through the embedded Korean font.
        const font = markerFont(cellBlock, fonts, ctx);
        const marker = drawableMarker(cellBlock, font, `${count}.`);
        const carried = markerLayout.ownerRow < pageStartRow;
        if (carried) PdfPainter.clipAbove(page, contentTopPx, pageHeightPt);
        drawMarkerText(page, marker, fonts, font, {
          x: px2pt(markerXpx),
          y: pageHeightPt - px2pt(baselineYpx),
          size: sizePt,
          color: rgb(c.r, c.g, c.b),
        });
        if (carried) page.pushOperators(popGraphicsState());
      }
    }
  }

  /**
   * Open a graphics state that hides everything above `topPx`, so the part of
   * a carried line the page before already showed stays out of the margin.
   */
  private static clipAbove(page: PDFPage, topPx: number, pageHeightPt: number): void {
    PdfPainter.clipBand(page, topPx, pageHeightPt * PX_PER_PT, pageHeightPt);
  }

  /** Open a graphics state that shows only the page left of `rightPx`. */
  private static clipRight(page: PDFPage, rightPx: number): void {
    page.pushOperators(pushGraphicsState(), rectangle(0, 0, px2pt(rightPx), page.getHeight()), clip(), endPath());
  }

  /** Open a graphics state that shows only the page between two heights. */
  private static clipBand(page: PDFPage, topPx: number, bottomPx: number, pageHeightPt: number): void {
    page.pushOperators(
      pushGraphicsState(),
      rectangle(0, pageHeightPt - px2pt(bottomPx), page.getWidth(), px2pt(bottomPx - topPx)),
      clip(),
      endPath(),
    );
  }

  /** Draw what shows of a picture into `box`, in page-local px. */
  private static paintImage(
    page: PDFPage,
    image: ImageData,
    box: { x: number; y: number; width: number; height: number },
    pageHeightPt: number,
    ctx: PaintContext,
  ): void {
    const entry = ctx.imageMap.get(image.src);
    if (!entry) return;
    const rotation = normalizeRotation(image.rotation);
    if (rotation !== undefined) {
      const shown = visiblePart(image) ?? { width: 1, height: 1 };
      const own = turnedSize(image, box.width, box.height, (entry.width * shown.width) / (entry.height * shown.height));
      // Around the middle of the box; an angle goes the other way with y up.
      const [sin, cos] = [Math.sin((-rotation * Math.PI) / 180), Math.cos((-rotation * Math.PI) / 180)];
      page.pushOperators(pushGraphicsState(), concatTransformationMatrix(
        cos, sin, -sin, cos, px2pt(box.x + box.width / 2), pageHeightPt - px2pt(box.y + box.height / 2),
      ));
      PdfPainter.paintImage(
        page, { ...image, rotation: undefined }, { x: -own.width / 2, y: -own.height / 2, ...own }, 0, ctx,
      );
      page.pushOperators(popGraphicsState());
      return;
    }
    const x = px2pt(box.x);
    const y = pageHeightPt - px2pt(box.y + box.height);
    const width = px2pt(box.width);
    const height = px2pt(box.height);
    const part = visiblePart(image);
    if (!part) {
      page.drawImage(entry.embedded, { x, y, width, height });
      return;
    }
    // The whole picture at the size that makes the part fit, clipped to it.
    const full = { width: width / part.width, height: height / part.height };
    page.pushOperators(pushGraphicsState(), rectangle(x, y, width, height), clip(), endPath());
    page.drawImage(entry.embedded, {
      x: x - part.x * full.width,
      y: y - (1 - part.y - part.height) * full.height,
      ...full,
    });
    page.pushOperators(popGraphicsState());
  }

  /**
   * Draw a single text run. Splits the run text on CJK boundaries so
   * Latin glyphs use Helvetica-family fonts and CJK glyphs use Noto KR.
   * Skips image runs — image painting will be added in a later task.
   */
  private static paintRun(
    page: PDFPage,
    run: LayoutRun,
    lineXpx: number,
    lineYpx: number,
    lineHeightPx: number,
    lineMaxFontSizePx: number | undefined,
    pageHeightPt: number,
    fonts: EmbeddedFonts,
    ctx: PaintContext,
    lineBaseline?: number,
    lineTextHeight?: number,
    spreadAfter = 0,
  ): void {
    const style = run.inline.style;

    // Image runs draw the embedded PDFImage in place of the U+FFFC
    // placeholder text. We mirror the canvas renderer's bottom-aligned
    // placement (`y = lineY + lineHeight - drawHeight`) so the image
    // sits flush with the line's text baseline row. `run.width` /
    // `run.imageHeight` already account for any layout-time scale-to-
    // fit, so we just translate them into PDF (bottom-left, points)
    // coordinates and call drawImage.
    if (style.image) {
      if (run.floating) return;
      const height = run.imageHeight ?? lineHeightPx;
      const bottom = lineYpx + lineContentBottom({ height: lineHeightPx, textHeight: lineTextHeight });
      PdfPainter.paintImage(
        page, style.image, { x: lineXpx + run.x, y: bottom - height, width: run.width, height }, pageHeightPt, ctx,
      );
      return;
    }

    const sizePt = style.fontSize ?? Theme.defaultFontSize;
    const fontSizePx = ptToPx(sizePt);

    // Shared line-common baseline (see `lineBaselineY`). We deliberately
    // omit the Math.round() the canvas does — PDF coordinates are continuous
    // and rounding causes vertical drift between pages.
    const baselineYpx = lineBaselineY(
      lineYpx,
      lineHeightPx,
      lineMaxFontSizePx ?? fontSizePx,
      lineBaseline,
    );

    const c = inkColor(style.color, style.backgroundColor, ...(ctx.fills ?? []));
    const fontOf = (needsCustomFont: boolean) =>
      fonts[resolveFontKey(style, needsCustomFont, ctx.embeddableFamilies)];

    // Page-number substitution: the layout was computed once over the
    // header/footer block list with the inline's literal text (e.g.
    // `"X"`); on each per-page paint we swap in the actual page number.
    // `layoutForPage` has already given the run that number's width.
    const runText = style.pageNumber && ctx.pageNumber !== undefined
      ? String(ctx.pageNumber)
      : run.label ?? run.text;
    // Capitals change the drawn text, and small ones its size (`drawnPieces`).
    // The faces of the PDF are its own; this one only names the dot to draw.
    const dotFace = style.eaFontFamily === HANGUL_DOT_FACE ? HANGUL_DOT_FACE : undefined;
    // A tab has no glyph, but what is drawn along it spans all of its width.
    const inKorean = drawnInKorean(style, fonts, ctx, runText);
    const pieces: DrawnSegment[] = run.tab
      ? [{ text: ' ', needsCustomFont: false, scale: 1, start: 0, font: fontOf(inKorean) }]
      : (drawnPieces(runText, { caps: style.caps, eaFontFamily: dotFace }) ?? [{ text: runText, scale: 1, start: 0, boxed: undefined, circled: undefined }]).flatMap((piece) => {
        let { start } = piece;
        const parts = splitMixedScript(piece.boxed ?? piece.text, ctx.hangul);
        const whole = parts.map((part) => part.text).join('');
        return (inKorean && whole ? [{ text: whole, needsCustomFont: true }] : parts).flatMap(({ text, needsCustomFont }) =>
          splitByGlyphs(text, fontOf(needsCustomFont), ctx.hangul ? fonts : undefined).map((part) => {
            const segment = { ...part, needsCustomFont, start, scale: piece.scale, boxed: piece.boxed, circled: piece.circled };
            start += part.text.length;
            return segment;
          }));
      });
    // The layout's own places, unless what is drawn differs from what is stored.
    const placed = ctx.hangul === true && !run.tab && !run.rtl && run.charOffsets.length === runText.length
      && pieces.every((seg, i) => seg.boxed || seg.start + seg.text.length === (pieces[i + 1]?.start ?? runText.length));
    const segments = placed ? sizeArrowheads(pieces, runText, fontOf(true), style) : pieces;
    const offsetAt = (index: number) => (index > 0 ? run.charOffsets[index - 1] : 0);
    // The last character of a spread line has no spacing after it, and is not
    // to lose it from its own room.
    const lastInk = spreadAfter ? runText.trimEnd().length - 1 : runText.length;
    let xpx = lineXpx + run.x;

    // Superscript/subscript scale text to ~70% of the run's font size and
    // shift the baseline relative to the original. The shift is expressed
    // in px so it composes with the layout's px-based baselineYpx; pdf-lib
    // y grows upward, so a negative `yOffsetPx` (toward page top) becomes
    // `-yOffsetPx` after the `pageHeightPt - px2pt(...)` flip, which means
    // we add yOffsetPx to baselineYpx in layout space and the final y on
    // the page moves accordingly.
    const ascentPxForOffset = fontSizePx * 0.8;
    let drawSizePt = sizePt;
    let yOffsetPx = 0;
    if (style.superscript) {
      drawSizePt = sizePt * 0.7;
      yOffsetPx = -ascentPxForOffset * 0.4;
    } else if (style.subscript) {
      drawSizePt = sizePt * 0.7;
      yOffsetPx = ascentPxForOffset * 0.2;
    }
    const drawSizePx = ptToPx(drawSizePt);
    // Same scale layout measured sup/sub spacing with (`resolveInlineFont`).
    const spacingScale = style.superscript || style.subscript ? 0.6 : 1;
    const letterPt = (style.letterSpacing ?? 0) * spacingScale;
    const wordPt = (style.wordSpacing ?? 0) * spacingScale;
    const charScale = style.charScale ?? 1;
    const drawBaselineYpx = baselineYpx + yOffsetPx;

    // Approximate font metrics derived from the *effective* draw size so
    // sup/sub backgrounds, underlines, and strikethroughs hug the smaller
    // glyphs at their shifted baseline.
    const drawAscentPx = drawSizePx * 0.8;
    const drawDescentPx = drawSizePx * 0.2;

    const textLetterPt = letterPt;
    const syllablePt = placed || run.tab || hangulWidth(style.fontFamily) !== 'em' ? 0 : missingPerSyllable(
      px2pt(run.width),
      segments.map((seg) => ({ ...seg, size: drawSizePt * seg.scale })),
      { letterSpacing: letterPt, wordSpacing: wordPt, charScale },
    );

    const strokes = ctx.hangul && style.underline ? underlineStrokesOf(style, drawSizePx) : undefined;

    for (const [i, seg] of segments.entries()) {
      const { font } = seg;
      const segStart = offsetAt(seg.start);
      const segEnd = offsetAt(segments[i + 1]?.start ?? runText.length);
      if (placed) xpx = lineXpx + run.x + segStart;
      const segSizePt = drawSizePt * seg.scale;
      const letterPt = textLetterPt + (HANGUL_RE.test(seg.text) ? syllablePt : 0);
      // Compute the segment width once; reused for background, advance,
      // underline, and strikethrough draws below. Width must be measured
      // at the effective draw size so sup/sub advance matches the glyphs.
      const segWidthPt = run.tab ? px2pt(run.width)
        : placed ? px2pt(segEnd - segStart)
        : segmentAdvance(seg, font, segSizePt, { letterSpacing: letterPt, wordSpacing: wordPt, charScale });

      const drawGlyphs = (x: number, y: number) => {
        const opts = { x, y: y + (seg.raise ?? 0) * drawSizePt, size: segSizePt, font, color: rgb(c.r, c.g, c.b) };
        if (placed) {
          const offsets = run.charOffsets.slice(seg.start, seg.start + seg.text.length)
            .map((at, i) => px2pt(at - segStart + (seg.start + i >= lastInk ? spreadAfter : 0)));
          // Spacing that takes room from an arrowhead makes up for the glyph
          // the layout measured, which is wider: it goes in the middle of the rest.
          drawPlacedText(page, seg.text, opts, offsets, charScale, seg.raise === undefined ? textLetterPt : Math.max(0, textLetterPt));
        } else drawSpacedText(page, seg.text, opts, letterPt, wordPt, charScale);
      };

      // Background must be drawn first so the text and decorations
      // appear on top of it. PDF rectangles are anchored at the bottom
      // edge in page-up coordinates; the bottom sits `descent` below
      // the baseline.
      if (style.backgroundColor) {
        // The glyphs of a Korean face are higher than that: as high as its line
        // in a document from Hangul, as on the canvas.
        const [top, height] = ctx.hangul ? [lineYpx, lineHeightPx] : [drawBaselineYpx - drawAscentPx, drawAscentPx + drawDescentPx];
        page.drawRectangle({
          x: px2pt(xpx),
          y: pageHeightPt - px2pt(top + height),
          width: segWidthPt,
          height: px2pt(height),
          ...fillOptions(style.backgroundColor),
        });
      }

      // Korean italic shim: Noto Sans/Serif KR have no italic variant,
      // so we synthesize one with a CTM skew. We translate to the run's
      // baseline, apply the skew about y=0 there, draw at (0, 0), then
      // pop the graphics state so background/underline/strike stay
      // upright. Background and decoration draws sit *outside* this
      // block intentionally.
      if (run.tab) {
        const leader = tabLeaderText(run, (char) => font.widthOfTextAtSize(char, segSizePt) * PX_PER_PT);
        if (leader) {
          page.drawText(leader.text, {
            x: px2pt(lineXpx + leader.x), y: pageHeightPt - px2pt(drawBaselineYpx), size: segSizePt, font, color: rgb(c.r, c.g, c.b),
          });
        }
      } else if (seg.boxed) {
        const box = boxedNumber(seg.boxed, seg.circled);
        const x = px2pt(xpx);
        const y = pageHeightPt - px2pt(drawBaselineYpx);
        const size = segSizePt * box.scale;
        const color = rgb(c.r, c.g, c.b);
        const emX = segSizePt * charScale;
        const [left, bottom, width, height] = [x + emX * box.left, y + segSizePt * box.bottom, emX * box.side, segSizePt * box.side];
        const line = { borderColor: color, borderWidth: segSizePt * box.line };
        if (seg.circled) {
          page.drawEllipse({ x: left + width / 2, y: bottom + height / 2, xScale: width / 2, yScale: height / 2, ...line });
        } else page.drawRectangle({ x: left, y: bottom, width, height, ...line });
        const digitsX = x + (emX - font.widthOfTextAtSize(seg.text, size) * charScale) / 2;
        drawSpacedText(page, seg.text, { x: digitsX, y: y + segSizePt * box.rise, size, font, color }, 0, 0, charScale);
      } else if (isItalicShim(style, seg.needsCustomFont, ctx.embeddableFamilies)) {
        const tx = px2pt(xpx);
        const ty = pageHeightPt - px2pt(drawBaselineYpx);
        page.pushOperators(pushGraphicsState());
        page.pushOperators(
          concatTransformationMatrix(1, 0, ITALIC_SHIM_SKEW, 1, tx, ty),
        );
        drawGlyphs(0, 0);
        page.pushOperators(popGraphicsState());
      } else {
        drawGlyphs(px2pt(xpx), pageHeightPt - px2pt(drawBaselineYpx));
      }

      // Underline sits ~1px below the baseline (matching the canvas
      // renderer's `baselineY + 2` approximation, scaled down to keep
      // the line tight against the glyphs in PDF output).
      if (style.underline && !strokes) {
        // A colour that was taken off may still be stored, empty.
        const u = defaultColorResolver(style.underlineColor) ? styleColor(style.underlineColor) : c;
        const underlineYpx = drawBaselineYpx + 1;
        page.drawLine({
          start: { x: px2pt(xpx), y: pageHeightPt - px2pt(underlineYpx) },
          end: { x: px2pt(xpx) + segWidthPt, y: pageHeightPt - px2pt(underlineYpx) },
          thickness: Math.max(0.5, drawSizePt / 16),
          color: rgb(u.r, u.g, u.b),
        });
      }

      // Strikethrough crosses the glyphs at roughly the x-height,
      // approximated as half the ascent above the baseline.
      if (style.strikethrough) {
        const strikeYpx = drawBaselineYpx - drawAscentPx / 2;
        // A double one straddles the place of the single one, as on canvas.
        const double = ctx.hangul && style.strikeStyle === 'double';
        for (const dy of double ? [-1, 1] : [0]) {
          page.drawLine({
            start: { x: px2pt(xpx), y: pageHeightPt - px2pt(strikeYpx + dy) },
            end: { x: px2pt(xpx) + segWidthPt, y: pageHeightPt - px2pt(strikeYpx + dy) },
            thickness: double ? px2pt(1) : Math.max(0.5, drawSizePt / 16),
            color: rgb(c.r, c.g, c.b),
          });
        }
      }

      // Hyperlink annotation: pdf-lib has no high-level Link API, so we
      // construct the dictionary ourselves and append a PDFRef to the
      // page's Annots array. Rect uses the same baseline/ascent/descent
      // box as the background rectangle so click targets line up with
      // the visible glyph cell.
      //
      // Filter against `isSafeUrl` (the same gate the editor uses on
      // user input) so an imported document or paste-time mishap can't
      // smuggle a `javascript:` / `data:` URI into a downloaded PDF.
      //
      // `isSafeUrl` answers `false` for a *relative* reference too, so this
      // deliberately drops one class of link the Markdown serializer keeps
      // (see `isEmittableUrl` in `serialize/markdown.ts`). The two media
      // differ, not the rule: a `.md` file is read in place — next to the
      // repository or site it came from — so `/uploads/x.pdf` resolves
      // against a base the reader actually has. A downloaded PDF has none:
      // resolving a
      // relative `/URI` action needs a base URI in the catalog (PDF 32000-1
      // §12.6.4.7), which this exporter never writes, so viewers either
      // ignore the annotation or resolve it against the local file path.
      // Emitting a dead-or-unpredictable annotation is worse than emitting
      // styled text with no annotation, which is what happens here.
      //
      // `isEmittableAnnotationUri` rather than `isSafeUrl` alone: the gate
      // has to judge the same bytes the annotation receives (issue #988).
      // Read once. The whole point of the gate is that the string judged
      // and the string written are the same string, and two reads of
      // `style.href` are two chances for them not to be.
      const href = style.href;
      if (href && isEmittableAnnotationUri(href)) {
        const x1Pt = px2pt(xpx);
        const bottomPx = Math.min(drawBaselineYpx + drawDescentPx, ctx.clipBottomPx ?? Infinity);
        const y1Pt = pageHeightPt - px2pt(bottomPx);
        const x2Pt = px2pt(xpx) + segWidthPt;
        // An annotation ignores the graphics clip, so cut it by hand.
        const topPx = Math.max(drawBaselineYpx - drawAscentPx, ctx.clipTopPx ?? -Infinity);
        const y2Pt = pageHeightPt - px2pt(topPx);
        if (y2Pt > y1Pt) addLinkAnnotation(page, [x1Pt, y1Pt, x2Pt, y2Pt], href);
      }

      // Advance by the glyph width in the embedded font, converted
      // back to px so we stay in layout-space for the next segment.
      xpx += segWidthPt * PX_PER_PT;
    }

    // After every background of the run, which would cover them.
    if (strokes) {
      const u = defaultColorResolver(style.underlineColor) ? styleColor(style.underlineColor) : c;
      paintUnderlineStrokes(page, run, strokes, lineXpx + run.x, drawBaselineYpx, pageHeightPt, rgb(u.r, u.g, u.b));
    }
  }
}

/**
 * The strokes of an underline that is not the plain one: those of its exact
 * kind, or what the canvas draws for its style (`renderRun`).
 */
function underlineStrokesOf(style: InlineStyle, fontPx: number): UnderlineStroke[] | undefined {
  const kind = exactUnderline(style);
  if (kind) return underlineStrokes(kind, fontPx, style.underlineWidth && ptToPx(style.underlineWidth));
  switch (style.underlineStyle) {
    case 'double': return [{ y: 2, width: 1 }, { y: 4, width: 1 }];
    case 'heavy': return [{ y: 2, width: 2 }];
    case 'dotted': return [{ y: 2, width: 1, dash: [1, 2] }];
    case 'dashed': return [{ y: 2, width: 1, dash: [3, 2] }];
    case 'wavy': return [{ y: 2, width: 1, wave: { amplitude: 1.2, period: 4 } }];
    default: return undefined;
  }
}

function paintUnderlineStrokes(
  page: PDFPage, run: LayoutRun, strokes: UnderlineStroke[], xPx: number, baselineYpx: number,
  pageHeightPt: number, color: ReturnType<typeof rgb>,
): void {
  const kind = exactUnderline(run.inline.style) ?? 'sng';
  const spans = underlineSpans(kind, run.text, run.width, run.rtl ? undefined : run.charOffsets);
  const point = (x: number, y: number) => ({ x: px2pt(x), y: pageHeightPt - px2pt(y) });
  for (const { y, width, dash, wave } of strokes) {
    for (const [from, to] of spans) {
      const [left, right, top] = [xPx + from, xPx + to, baselineYpx + y];
      const points = wave ? wavePoints(left, right, top, wave) : [{ x: left, y: top }, { x: right, y: top }];
      points.slice(1).forEach((end, i) => page.drawLine({
        start: point(points[i].x, points[i].y),
        end: point(end.x, end.y),
        thickness: px2pt(width),
        color,
        // Words are runs of their own: dashes keep step from one to the next.
        ...(dash && { dashArray: dash.map(px2pt), dashPhase: px2pt(left) }),
      }));
    }
  }
}

/** Where on its page a footer starts, as on the canvas. */
function footerTop(page: LayoutPage, { layout, marginFromEdge }: NonNullable<ReturnType<typeof regionOnPage>>, margins: PageSetup['margins']): number {
  const { bottom } = page.margins ?? margins;
  return page.height - footerFromEdge(layout, marginFromEdge, bottom) - layout.totalHeight;
}

/**
 * Whether a line shows in `band`. One cut by its edge shows on both pages; under
 * half a pixel is no visible cut, as in `isLineInBand`. The page with the middle
 * of a line always has it, however low the line is.
 */
function isInBand(band: PaintContext['band'], y: number, height: number): boolean {
  if (!band) return true;
  const middle = y + height / 2;
  return Math.min(y + height, band.bottom) - Math.max(y, band.top) > 0.5
    || (middle > band.top - 0.01 && middle < band.bottom + 0.01);
}

/** `ctx` for content that is cut off at `bottomPx`, if it is. */
function cutAt(ctx: PaintContext, bottomPx: number | undefined): PaintContext {
  return bottomPx === undefined ? ctx : { ...ctx, clipBottomPx: Math.min(bottomPx, ctx.clipBottomPx ?? Infinity) };
}

function shouldStartTableRender(page: LayoutPage, plIndex: number): boolean {
  if (plIndex === 0) return true;
  const pl = page.lines[plIndex];
  const prev = page.lines[plIndex - 1];
  if (prev.blockIndex !== pl.blockIndex) return true;
  if (pl.rowSplitOffset !== undefined) return true;
  if (prev.rowSplitOffset !== undefined) return true;
  return false;
}

/**
 * Is `href` safe to link to *and* written the way the annotation will
 * carry it?
 *
 * `isSafeUrl` judges `new URL(href).protocol`, and the WHATWG parser deletes
 * tab/CR/LF and trims C0-or-space before it reads the scheme. Gating on that
 * and then writing `href` verbatim means the string that cleared the
 * allowlist and the string in the PDF are not the same string — so an href
 * spelling its scheme around a tab clears the gate and the viewer resolves
 * what it wanted. `hasUrlAlteringChars` refuses that whole class, which is
 * the same rule (and the same shared predicate) the Markdown serializer
 * applies in `isLiteralDestination`, for the same reason.
 *
 * Only the whitespace/control clause of that serializer's gate is wanted
 * here. The rest of it models a *CommonMark* consumer — entity references,
 * the `<…>` destination form — and a PDF viewer decodes none of that.
 *
 * This refuses rather than rewrites, but it is only half of what keeps the
 * judged string and the written string the same string: `toPdfUriLiteral`
 * emits what this check parsed, so the rewrites a URL parser performs
 * beyond deleting whitespace — folding `\\` to `/` in a special-scheme
 * authority, punycoding a non-ASCII host — cannot open a gap either.
 */
function isEmittableAnnotationUri(href: string): boolean {
  return !hasUrlAlteringChars(href) && isSafeUrl(href);
}

/**
 * Encode a URI for a PDF literal string: percent-encode anything non-ASCII,
 * then escape the three delimiters per PDF 32000-1 §7.3.4.2.
 *
 * `PDFString.of` writes its argument verbatim — it escapes nothing. An
 * unbalanced `)` therefore closes the literal early, the following `>>`
 * closes the annotation's `/A` action dictionary, and the rest of the href
 * is parsed as PDF syntax: `https://x/)>>/JS(app.alert(1))` lands a `/JS`
 * key on the annotation itself. The same break also produces a file that
 * fails to parse at all, so this corrupts PDFs as readily as it injects
 * into them. `href` is attacker-influenceable through HTML paste, DOCX
 * import and a collaborator's CRDT write, and the export is run by whoever
 * downloads the PDF (issue #990).
 *
 * Emitting `new URL(href).href` rather than `href` is what makes the gate
 * total. `isSafeUrl` judges the *parsed* URL, and the parser rewrites more
 * than the whitespace `hasUrlAlteringChars` refuses: it folds `\\` to `/`
 * inside a special-scheme authority, so `https://good.com\\@evil.com/`
 * clears a check that saw host `good.com` while the raw string resolves to
 * `evil.com` under an RFC 3986 parser — and a PDF viewer hands `/URI` to
 * whichever resolver the OS supplies. Writing the serialization closes
 * that by construction rather than by enumerating rewrites, and it costs
 * nothing a reader sees: unlike a Markdown destination, a PDF annotation
 * URI is a click target, never displayed. It also punycodes a non-ASCII
 * host, which percent-encoding would have turned into a dead link.
 *
 * The percent-encoding pass is deliberate belt-and-braces, and it is worth
 * being precise about what it does and does not do. A URI action value is
 * an ASCII string (§7.11.5), and pdf-lib enforces nothing: it writes a
 * literal one **byte** per UTF-16 code unit (`charCodeAt(i)` truncated), so
 * a non-ASCII character whose low byte is `0x28` / `0x29` / `0x5C` would
 * emit a raw `(` / `)` / `\` that an escaper working on code points never
 * saw — `https://x/\u0429>>/JS(…)` injecting into the `/A` dictionary, and
 * `\u0428` corrupting the file outright. That was live against the raw
 * `href` this function used to receive.
 *
 * It is not live against the serialization, which is ASCII already for
 * every href that clears the gate: the URL serializer percent-encodes
 * non-ASCII in a path, query and fragment, punycodes it in a host, and the
 * opaque-path encode set an unusual scheme falls back to still covers
 * everything above 0x7E. So this pass is unreachable in practice. It stays
 * because what makes it unreachable is a property of `new URL()`, not of
 * anything checked here, and the failure it guards is silent corruption of
 * a downloaded file — the wrong thing to leave resting on a second
 * library's encode sets. The escape pass below, by contrast, IS live: `(`
 * and `)` are ordinary URI characters that the serializer keeps.
 *
 * Only non-ASCII runs go through `encodeURIComponent`, so an href that
 * already carries percent-escapes is left alone rather than double-encoded.
 * A lone surrogate, which has no UTF-8 encoding, never reaches it: the URL
 * serializer has already replaced it with U+FFFD.
 *
 * Escaping rather than switching to `PDFHexString.fromText`: that helper
 * emits UTF-16BE with a BOM, which is a *text* string, out of spec for
 * this key. The output here is byte-identical to the old one for every
 * ASCII href without `(`, `)` or `\`, which is nearly all of them.
 */
function toPdfUriLiteral(href: string): string {
  // Safe to parse unconditionally: the only caller has already cleared
  // `isSafeUrl`, which is `new URL(href)`.
  return new URL(href).href
    .replace(/[^\x00-\x7F]+/g, (run) => encodeURIComponent(run))
    .replace(/[\\()]/g, (ch) => '\\' + ch);
}

/**
 * Append a Link annotation with a URI action to a page's `Annots`
 * array. Creates the array if it doesn't already exist. Used for
 * inline runs whose `style.href` is set; the rect should match the
 * drawn glyph box so click targets align with the rendered text.
 */
function addLinkAnnotation(
  page: PDFPage,
  rect: [number, number, number, number],
  uri: string,
): void {
  const ctx = page.doc.context;
  const annot = ctx.obj({
    Type: 'Annot',
    Subtype: 'Link',
    Rect: rect,
    Border: [0, 0, 0],
    A: ctx.obj({
      Type: 'Action',
      S: 'URI',
      URI: PDFString.of(toPdfUriLiteral(uri)),
    }),
  });
  const annotRef = ctx.register(annot);
  const existing = page.node.get(PDFName.of('Annots'));
  if (existing instanceof PDFArray) {
    existing.push(annotRef);
  } else {
    page.node.set(PDFName.of('Annots'), ctx.obj([annotRef]));
  }
}
