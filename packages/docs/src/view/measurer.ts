import type { InlineStyle } from '../model/types.js';
import type { VerticalGlyphs } from './drawn-text.js';

/**
 * Resolved font for measurement. The four fields collectively determine
 * the metrics returned by a `TextMeasurer.measureWidth` call.
 *
 * Sizes are in CSS pixels (px), already converted from the inline's
 * stored point size via `ptToPx`. Keeping `weight` and `style` as
 * narrow string unions matches the shape the Canvas 2D `font` shorthand
 * needs and avoids surprising callers with arbitrary CSS keywords that
 * other backends (`fontkit`, etc.) would not understand.
 */
export interface ResolvedFont {
  family: string;
  size: number;
  weight: 'normal' | 'bold';
  style: 'normal' | 'italic';
  /**
   * Extra per-character spacing in CSS pixels (from `InlineStyle.letterSpacing`,
   * converted pt→px). Applied additively — `measureWidth` adds
   * `letterSpacing * text.length` — so measured widths stay slice-additive
   * and are an upper bound on the painted width (never overflow). Absent /
   * `0` = normal spacing.
   */
  letterSpacing?: number;
  /**
   * Extra width per space (U+0020, U+00A0) in CSS pixels, on top of
   * `letterSpacing` (from `InlineStyle.wordSpacing`). Additive like
   * `letterSpacing`; absent / `0` = normal.
   */
  wordSpacing?: number;
  /** Horizontal glyph scale (`InlineStyle.charScale`); absent = 1. */
  charScale?: number;
  /** Pairs kerned or not, both without ligatures (`kerningOf`); absent = the font's own way. */
  kerning?: 'pairs' | 'none';
  /**
   * `InlineStyle.caps`, and which glyphs stand upright in vertical text. A
   * `TextMeasurer` never sees them: `measureDrawnText` resolves both to the
   * text actually drawn first.
   */
  caps?: InlineStyle['caps'];
  /** Likewise: the faces of East-Asian and complex-script characters. */
  eaFontFamily?: string;
  csFontFamily?: string;
  vertical?: VerticalGlyphs;
}

/** Any letter spacing switches ligatures off, which a canvas has no property for. */
const NO_LIGATURES = '0.001px';

/**
 * Set the kerning and ligatures of `ctx`. Every canvas measurer and painter
 * goes through here, or widths and glyphs disagree. Leaves a letter spacing
 * behind that the caller resets, or overwrites with the run's own.
 */
export function setKerning(ctx: CanvasRenderingContext2D, kerning: ResolvedFont['kerning']): void {
  // Not `normal`: Chrome then kerns across spaces too, and PowerPoint does not.
  ctx.fontKerning = kerning === 'none' ? 'none' : 'auto';
  (ctx as { letterSpacing?: string }).letterSpacing = kerning === undefined ? '0px' : NO_LIGATURES;
}

/**
 * The width `letterSpacing` and `wordSpacing` add to `text`, in px. Every
 * `TextMeasurer` adds this (through `advanceWidth`) to the face's own advance so measured widths
 * stay slice-additive and match what Canvas paints with `ctx.letterSpacing`
 * and `ctx.wordSpacing`.
 */
export function spacingWidth(
  text: string,
  font: Pick<ResolvedFont, 'letterSpacing' | 'wordSpacing'>,
): number {
  let extra = font.letterSpacing ? font.letterSpacing * text.length : 0;
  if (font.wordSpacing) {
    let spaces = 0;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (c === 0x20 || c === 0xa0) spaces++;
    }
    extra += font.wordSpacing * spaces;
  }
  return extra;
}

/**
 * Width of `text` given the face's own advance for it: glyphs scaled by
 * `charScale`, then the absolute spacings. Every `TextMeasurer` returns
 * this, so all of them agree with the painters.
 */
export function advanceWidth(
  glyphWidth: number,
  text: string,
  font: Pick<ResolvedFont, 'letterSpacing' | 'wordSpacing' | 'charScale'>,
): number {
  return glyphWidth * (font.charScale ?? 1) + spacingWidth(text, font);
}

/**
 * Backend-agnostic text width measurement. A browser editor passes a
 * `CanvasTextMeasurer`; the CLI ships a `fontkit`-backed implementation
 * so pagination can run in Node without a native canvas binding.
 *
 * Implementations must return widths in CSS pixels for the supplied
 * `font` so that callers (layout, hit-testing) interoperate with the
 * same coordinate space the renderer paints in.
 */
export interface TextMeasurer {
  measureWidth(text: string, font: ResolvedFont): number;
  /**
   * The font's descent as a fraction of its ascent + descent. Only exact line
   * spacing and `LayoutOptions.fontBaseline` need it; without it a line falls
   * back to an ordinary font's.
   */
  descentShare?(font: ResolvedFont): number | undefined;
}
