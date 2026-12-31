import fontkit, { type Font } from '@pdf-lib/fontkit';
import { StandardFontEmbedder } from 'pdf-lib';
import { hasHangul } from '../view/fonts.js';
import { advanceWidth, type ResolvedFont, type TextMeasurer } from '../view/measurer.js';
import type { PdfFontKey } from './pdf-fonts.js';
import { LATIN_STANDARD_FONTS } from './pdf-painter.js';
import { resolveFontKey, splitMixedScript } from './pdf-style-map.js';

const parsedFonts = new WeakMap<object, Font>();

/** The font in `data`, parsed once for as long as someone holds the buffer. */
export function parseFont(data: Uint8Array | ArrayBuffer): Font {
  let font = parsedFonts.get(data);
  if (!font) {
    font = fontkit.create(ArrayBuffer.isView(data) ? data : new Uint8Array(data));
    parsedFonts.set(data, font);
  }
  return font;
}

/**
 * Variant key for the in-memory font cache. Lowercased family name plus
 * weight/style ensures `'Helvetica'` and `'helvetica'` resolve to the same
 * registered buffer — Canvas measurement is case-insensitive on family
 * lookups, so we mirror that here so Node matches browser pagination.
 */
function variantKey(
  family: string,
  weight: ResolvedFont['weight'],
  style: ResolvedFont['style'],
): string {
  return `${family.toLowerCase()}|${weight}|${style}`;
}

export interface FontkitMeasurerOptions {
  /**
   * Width per character in em-units used when no font is registered for
   * the requested variant. Multiplied by `font.size` to produce a px value.
   * Defaults to `0.5` — a coarse proportional-font approximation that
   * keeps pagination from collapsing to zero when a font is missing.
   *
   * Callers that pre-load every font referenced by a document never hit
   * this path; the fallback exists so a single missing variant does not
   * crash an export mid-pagination.
   */
  fallbackEmWidth?: number;
}

/**
 * `TextMeasurer` backed by `fontkit` for use in Node, where no
 * Canvas 2D API is available. Width is computed as
 * `glyphRun.advanceWidth ÷ unitsPerEm × size` for each registered font.
 *
 * Measurement is synchronous; callers must `register()` every font
 * variant they need *before* invoking `paginateLayout` / `measureWidth`.
 * Loading is async (file/network IO) but the layout pipeline is not, so
 * we split the two phases.
 */
export class FontkitMeasurer implements TextMeasurer {
  private readonly fonts = new Map<string, Font>();
  private readonly fallbackEmWidth: number;

  constructor(opts: FontkitMeasurerOptions = {}) {
    this.fallbackEmWidth = opts.fallbackEmWidth ?? 0.5;
  }

  /**
   * Register a font buffer for a specific variant. Subsequent
   * `measureWidth` calls whose `(family, weight, style)` matches will use
   * this font's metrics. A `FontCollection` (.ttc) input is rejected
   * here — the caller must pick the desired face out of the collection
   * first to keep the cache key unambiguous.
   */
  register(
    family: string,
    weight: ResolvedFont['weight'],
    style: ResolvedFont['style'],
    buffer: Uint8Array | ArrayBuffer,
  ): void {
    const parsed = parseFont(buffer);
    if ('fonts' in parsed) {
      throw new Error(
        `FontkitMeasurer.register("${family}"): TrueType collections (.ttc) ` +
          `must be split into individual faces before registration.`,
      );
    }
    this.fonts.set(variantKey(family, weight, style), parsed);
  }

  /** True when the variant has a registered font (no fallback path). */
  has(
    family: string,
    weight: ResolvedFont['weight'],
    style: ResolvedFont['style'],
  ): boolean {
    return this.fonts.has(variantKey(family, weight, style));
  }

  measureWidth(text: string, font: ResolvedFont): number {
    if (text.length === 0) return 0;
    const f = this.fonts.get(variantKey(font.family, font.weight, font.style));
    if (!f) return advanceWidth(text.length * this.fallbackEmWidth * font.size, text, font);
    const run = f.layout(text);
    return advanceWidth((run.advanceWidth / f.unitsPerEm) * font.size, text, font);
  }
}

/** pdf-lib types the same names twice. */
type StandardFontName = Parameters<typeof StandardFontEmbedder.for>[0];

/** One Hangul syllable, ideograph or space, which is as wide anywhere, or a stretch of anything else. */
const UNSHAPED = /[ \uAC00-\uD7A3\u3131-\u318E\u4E00-\u9FFF]|[^ \uAC00-\uD7A3\u3131-\u318E\u4E00-\u9FFF]+/g;

/** What the painter would throw on or leave out: one em is the widest it can be. */
const UNKNOWN_EM = 1;

/**
 * Measures text with the faces `PdfPainter` draws it in: Noto KR for Korean, and
 * for Latin in a run of a Korean face of a Hangul document, else the built-in
 * Helvetica and Times. `korean` holds the files that were loaded.
 */
export class PdfFaceMeasurer implements TextMeasurer {
  private readonly files = new FontkitMeasurer();
  private readonly ems = new Map<PdfFontKey, Map<string, number>>();
  private readonly builtIn = new Map<PdfFontKey, StandardFontEmbedder>();

  constructor(korean: ReadonlyMap<PdfFontKey, ArrayBuffer>, private readonly hangul: boolean) {
    for (const [key, data] of korean) this.files.register(key, 'normal', 'normal', data);
  }

  measureWidth(text: string, font: ResolvedFont): number {
    const parts = splitMixedScript(text, this.hangul);
    const inKorean = this.hangul && hasHangul(font.family);
    let width = 0;
    if (inKorean) width = this.advance(parts.map((part) => part.text).join(''), font, true);
    else for (const part of parts) width += this.advance(part.text, font, part.needsCustomFont);
    return advanceWidth(width, text, font);
  }

  private advance(text: string, font: ResolvedFont, korean: boolean): number {
    const style = { fontFamily: font.family, bold: font.weight === 'bold', italic: font.style === 'italic' };
    if (korean) {
      // The painter falls back the same way for a face the document did not load.
      const own = resolveFontKey(style, true);
      const key = [own, resolveFontKey({ ...style, bold: false }, true), 'kr-sans-regular' as const]
        .find((k) => this.files.has(k, 'normal', 'normal'));
      if (key) return this.koreanEms(text, key) * font.size;
    }
    const face = this.standardFace(resolveFontKey(style, false));
    let known = '';
    let unknown = 0;
    for (const char of text) {
      if (face.encoding.canEncodeUnicodeCodePoint(char.codePointAt(0)!)) known += char;
      else unknown++;
    }
    return face.widthOfTextAtSize(known, font.size) + unknown * UNKNOWN_EM * font.size;
  }

  /**
   * Layout measures every prefix of a run, and shaping each anew is most of the
   * time of an export. The parts `UNSHAPED` finds do not change each other's width.
   */
  private koreanEms(text: string, key: PdfFontKey): number {
    let known = this.ems.get(key);
    if (!known) this.ems.set(key, known = new Map());
    let sum = 0;
    for (const [part] of text.matchAll(UNSHAPED)) {
      let ems = known.get(part);
      if (ems === undefined) {
        ems = this.files.measureWidth(part, { family: key, size: 1, weight: 'normal', style: 'normal' });
        known.set(part, ems);
      }
      sum += ems;
    }
    return sum;
  }

  private standardFace(key: PdfFontKey): StandardFontEmbedder {
    let face = this.builtIn.get(key);
    if (!face) {
      face = StandardFontEmbedder.for(LATIN_STANDARD_FONTS[key] as unknown as StandardFontName);
      this.builtIn.set(key, face);
    }
    return face;
  }
}
