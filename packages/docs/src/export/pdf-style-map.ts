import { rgb, type RGB } from 'pdf-lib';
import type { InlineStyle } from '../model/types.js';
import type { StoredColor } from '../model/color.js';
import { automaticColor, colorOpacity, defaultColorResolver, resolveStoredColor, toRgbHexColor } from '../model/color.js';
import { customFontKey, type PdfFontKey } from './pdf-fonts.js';
import { isSerifFamily } from '../view/fonts.js';

export { splitMixedScript, type ScriptSegment } from './pdf-script.js';

/**
 * Map an InlineStyle + script flag to an embedded PDF font key.
 *
 * For Latin text in a curated Google Font (`embeddable` carries the
 * families that were actually embedded), returns a per-family `custom:`
 * key. Otherwise falls back to one of the 12 standard/Korean keys.
 *
 * Korean and custom italics fall back to the regular cut (no italic face
 * is embedded). Use `isItalicShim` to know when to apply a manual oblique
 * transform.
 */
export function resolveFontKey(
  style: InlineStyle,
  needsCustomFont: boolean,
  embeddable?: ReadonlySet<string>,
): PdfFontKey {
  const family = style.fontFamily ?? 'Arial';
  const isSerif = isSerifFamily(family);
  const isBold = !!style.bold;
  const isItalic = !!style.italic;
  // Latin segments of a curated, successfully-embedded Google Font use the
  // real face. CJK segments (`needsCustomFont`) still route to Noto below.
  if (!needsCustomFont && embeddable?.has(family)) {
    return customFontKey(family, isBold);
  }
  if (needsCustomFont) {
    if (isSerif) return isBold ? 'kr-serif-bold' : 'kr-serif-regular';
    return isBold ? 'kr-sans-bold' : 'kr-sans-regular';
  }
  if (isSerif) {
    if (isBold && isItalic) return 'serif-boldItalic';
    if (isBold) return 'serif-bold';
    if (isItalic) return 'serif-italic';
    return 'serif-regular';
  }
  if (isBold && isItalic) return 'sans-boldItalic';
  if (isBold) return 'sans-bold';
  if (isItalic) return 'sans-italic';
  return 'sans-regular';
}

/**
 * True when the painter must apply an oblique transform because the
 * resolved font has no italic variant — the Korean Noto faces and the
 * custom Google Font embeds (which only ship regular + bold).
 */
export function isItalicShim(
  style: InlineStyle,
  needsCustomFont: boolean,
  embeddable?: ReadonlySet<string>,
): boolean {
  if (!style.italic) return false;
  if (needsCustomFont) return true;
  return !!embeddable?.has(style.fontFamily ?? 'Arial');
}

/**
 * Parse a color into pdf-lib `rgb()` components in [0, 1].
 * Returns black for invalid or missing values. Accepts a `StoredColor`
 * for callers that read from `InlineStyle.color`/`backgroundColor`; the
 * legacy `string | undefined` shape stays valid because `string ⊂ StoredColor`.
 *
 * Routed through the same `toRgbHexColor` the DOCX and PPTX sinks use, so
 * the CSS shapes the model actually holds — `rgb(255, 0, 0)` from the
 * HTML-paste path, `#abc` shorthand, `#RRGGBBAA` — export in their real
 * color instead of silently collapsing to black (issue #728). Only values
 * that carry no color at all (unset, the legacy `''` reset, a fully
 * transparent `rgba(…, 0)`) still fall back to black, which is what an
 * uncolored run paints on screen.
 */
export function styleColor(hex: StoredColor | undefined): { r: number; g: number; b: number } {
  const normalized = toRgbHexColor(defaultColorResolver(hex));
  if (!normalized) return { r: 0, g: 0, b: 0 };
  const n = parseInt(normalized, 16);
  return {
    r: ((n >> 16) & 0xff) / 255,
    g: ((n >> 8) & 0xff) / 255,
    b: (n & 0xff) / 255,
  };
}

/** `drawRectangle` options for a fill; see-through ones let what is under them show. */
export function fillOptions(fill: StoredColor | undefined): { color: RGB; opacity?: number } {
  const { r, g, b } = styleColor(fill);
  const opacity = colorOpacity(defaultColorResolver(fill));
  return { color: rgb(r, g, b), ...(opacity < 1 && { opacity }) };
}

/** The color of text over `fills`, nearest first; without its own, black or what `automaticColor` makes of it. */
export function inkColor(
  color: StoredColor | undefined,
  ...fills: ReadonlyArray<StoredColor | undefined>
): { r: number; g: number; b: number } {
  return styleColor(
    resolveStoredColor(defaultColorResolver, color) ?? automaticColor('#000000', ...fills),
  );
}
