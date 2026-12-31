// PDF export without a browser, for the CLI and the backend. The Node entry
// only: `src/index.ts` must not load it, as it parses fonts itself.
import type { Block, Document } from '../model/types.js';
import { blockListsOf } from '../model/footnotes.js';
import { drawnPieces, HANGUL_DOT_FACE } from '../view/drawn-text.js';
import { fillMeasure, type FillMeasure } from '../fields/fill-measure.js';
import { hasHangul, isSerifFamily } from '../view/fonts.js';
import { disposeMeasureCache, resolveBlockInlines } from '../view/layout.js';
import type { TextMeasurer } from '../view/measurer.js';
import { parseFont, PdfFaceMeasurer } from './fontkit-measurer.js';
import { layoutForPdf, PdfExporter, type PdfExportOptions } from './pdf-exporter.js';
import {
  FALLBACK_KEYS, mayHaveGlyph, PdfFonts, scanFontsUsed, type FontUsage, type PdfFontKey, type PdfFontsOptions,
} from './pdf-fonts.js';
import { resolveFontKey, splitMixedScript } from './pdf-style-map.js';

export interface NodePdfOptions
  extends PdfFontsOptions, Pick<PdfExportOptions, 'imageFetcher' | 'onImageError' | 'metadata' | 'onProgress'> {
  /** Fonts to keep between exports, instead of `sources`, `fetchImpl` and `sourcesOnly`. */
  fonts?: PdfFonts;
}

/**
 * `doc` as the bytes of a PDF, laid out with the faces it is drawn in. With
 * `sourcesOnly`, or a source for every font key, nothing is downloaded.
 */
export async function exportPdf(doc: Document, opts: NodePdfOptions = {}): Promise<Uint8Array> {
  const { sources, fetchImpl, sourcesOnly, fonts = new PdfFonts({ sources, fetchImpl, sourcesOnly }), ...rest } = opts;
  const measurer = await measurerOf(fonts, scanFontsUsed(doc));
  try {
    const blob = await PdfExporter.export(doc, { ...rest, measurer, fonts });
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    disposeMeasureCache(measurer);
  }
}

/**
 * The measurer `exportPdf` lays `doc` out with. It also has the faces of empty
 * text, so it can measure `doc` with its blanks filled in. The layout keeps
 * the widths it measured: pass it to `disposeMeasureCache` when done.
 */
export async function prepareMeasurer(doc: Document, fonts: PdfFonts): Promise<TextMeasurer> {
  const usage = scanFontsUsed(doc);
  if (usage.hangul) usage.needsKR = true;
  if (usage.needsKR) {
    visitBlocks(doc, (block) => {
      for (const { style } of resolveBlockInlines(block, doc.styles)) {
        if (isSerifFamily(style.fontFamily ?? '')) usage.needsKRSerif = true;
        if (style.bold) usage.needsBold = true;
      }
    });
  }
  return measurerOf(fonts, usage);
}

/** What `planFill` needs to know of the layout of `doc`, with the lines of the paragraphs in `blocks`. */
export function measureDocument(doc: Document, measurer: TextMeasurer, blocks?: ReadonlySet<string>): FillMeasure {
  const { layout, pagination } = layoutForPdf(doc, measurer);
  return fillMeasure(layout, pagination.pages.length, blocks);
}

/**
 * The characters of `doc` that its PDF shows as a box or leaves out, because
 * none of the fonts it may take them from has them. Loads those fonts.
 */
export async function missingGlyphs(doc: Document, fonts: PdfFonts): Promise<string[]> {
  const usage = scanFontsUsed(doc);
  const hangul = usage.hangul === true;
  const korean = koreanKeys(usage);
  const seen = new Set<string>();
  const wanted: Array<{ char: string; key: PdfFontKey }> = [];
  visitBlocks(doc, (block) => {
    for (const { text, style } of resolveBlockInlines(block, doc.styles)) {
      if (style.image) continue;
      const inKorean = hangul && korean.length > 0 && (!style.fontFamily || hasHangul(style.fontFamily));
      const dot = style.eaFontFamily === HANGUL_DOT_FACE ? HANGUL_DOT_FACE : undefined;
      const pieces = drawnPieces(text, { caps: style.caps, eaFontFamily: dot }) ?? [{ text, boxed: undefined }];
      for (const piece of pieces) {
        for (const part of splitMixedScript(piece.boxed ?? piece.text, hangul)) {
          // The built-in fonts have all of the text that goes to them.
          if (!part.needsCustomFont && !inKorean) continue;
          const own = resolveFontKey(style, true);
          const key = korean.includes(own) ? own : resolveFontKey({ ...style, bold: false }, true);
          for (const char of part.text) {
            if (seen.has(key + char) || INVISIBLE.test(char)) continue;
            seen.add(key + char);
            wanted.push({ char, key });
          }
        }
      }
    }
  });

  const has = async (key: PdfFontKey, char: string) =>
    parseFont(await fonts.load(key)).hasGlyphForCodePoint(char.codePointAt(0)!);
  const missing = new Set<string>();
  for (const { char, key } of wanted) {
    // Only a Hangul document looks further than the font of the run.
    const keys = new Set(hangul ? [key, ...korean.filter((k) => k.endsWith('-regular'))] : [key]);
    let found = false;
    for (const k of keys) found ||= korean.includes(k) && await has(k, char);
    for (const k of hangul ? FALLBACK_KEYS : []) {
      // A fallback that can not be loaded costs its characters, not the export.
      found ||= mayHaveGlyph(k, char) && await has(k, char).catch(() => false);
    }
    if (!found) missing.add(char);
  }
  return [...missing];
}

const INVISIBLE = /[\s\p{Cc}\p{Cf}\uFE00-\uFE0F]/u;

/** The Korean files a document with this `usage` is drawn with, as `embedAllFonts` has them. */
function koreanKeys({ needsKR, needsKRSerif, needsBold }: FontUsage): PdfFontKey[] {
  const keys: PdfFontKey[] = [];
  if (needsKR) keys.push('kr-sans-regular', ...(needsBold ? ['kr-sans-bold' as const] : []));
  if (needsKRSerif) keys.push('kr-serif-regular', ...(needsBold ? ['kr-serif-bold' as const] : []));
  return keys;
}

async function measurerOf(fonts: PdfFonts, usage: FontUsage): Promise<TextMeasurer> {
  const files = new Map<PdfFontKey, ArrayBuffer>();
  for (const key of koreanKeys(usage)) files.set(key, await fonts.load(key));
  return new PdfFaceMeasurer(files, usage.hangul === true);
}

function visitBlocks(doc: Document, visit: (block: Block) => void): void {
  const walk = (blocks: Block[]) => {
    for (const block of blocks) {
      visit(block);
      for (const row of block.tableData?.rows ?? []) for (const cell of row.cells) walk(cell.blocks ?? []);
    }
  };
  for (const blocks of blockListsOf(doc)) walk(blocks);
}
