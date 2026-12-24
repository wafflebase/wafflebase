import { palette, typography } from '@wafflebase/core/tokens';
import { firstFamily } from '../../themes/font-stack';

import type { ColorRole, ColorScheme, FontScheme, Theme } from '../../model/theme';
import { parseHexInContainer } from './color';
import { parsePrimaryTypeface, parseScriptFaces, type ThemeScriptFonts } from './font';
import type { ImageParseContext } from './image';
import { elementChildren, type FillStyles } from './style-matrix';
import { attr, attrInt, child, children, descendant, parseXml } from './xml';

/**
 * OOXML `<a:clrScheme>` slot name → our `ColorScheme` key. The 12 slots
 * are positional; we read them by element name to be order-agnostic.
 */
const SCHEME_SLOTS: Array<[string, ColorRole]> = [
  ['dk1', 'text'],
  ['lt1', 'background'],
  ['dk2', 'textSecondary'],
  ['lt2', 'backgroundAlt'],
  ['accent1', 'accent1'],
  ['accent2', 'accent2'],
  ['accent3', 'accent3'],
  ['accent4', 'accent4'],
  ['accent5', 'accent5'],
  ['accent6', 'accent6'],
  ['hlink', 'hyperlink'],
  ['folHlink', 'visitedHyperlink'],
];

/**
 * Fallback when a theme slot is missing — uses Butter & Maple factory defaults.
 * PPTX imports and user-edited per-presentation themes override this at runtime.
 */
const FALLBACK_COLORS: ColorScheme = {
  text: palette.neutrals.light.ink,
  background: palette.neutrals.light.paper,
  textSecondary: palette.neutrals.light.sub,
  backgroundAlt: palette.neutrals.light.bg,
  accent1: palette.syrup,
  accent2: palette.butter,
  accent3: palette.berry,
  accent4: palette.leaf,
  accent5: palette.syrupDeep,
  accent6: palette.berryBright,
  hyperlink: palette.syrup,
  visitedHyperlink: palette.berry,
};

const FALLBACK_FONTS: FontScheme = {
  heading: firstFamily(typography.display),
  body: firstFamily(typography.body),
};

/**
 * Parse a `ppt/theme/themeN.xml` into a `Theme`.
 *
 * Slot resolution is lossy but predictable: when a slot is missing or
 * uses an unresolved `<a:schemeClr>` reference, we fall back to the
 * matching `default-light` value rather than failing the import.
 */
export function parseTheme(xml: string, id: string): Theme {
  const doc = parseXml(xml);
  const themeEl = descendant(doc, 'theme');
  const elements = themeEl ? child(themeEl, 'themeElements') : undefined;
  const clrScheme = elements ? child(elements, 'clrScheme') : undefined;
  const fontScheme = elements ? child(elements, 'fontScheme') : undefined;

  return {
    id,
    name: (themeEl && attr(themeEl, 'name')) || id,
    colors: clrScheme ? parseColorScheme(clrScheme) : { ...FALLBACK_COLORS },
    fonts: fontScheme ? parseFontScheme(fontScheme) : { ...FALLBACK_FONTS },
  };
}

/**
 * Read the 12 `<a:clrScheme>` slots over `base`, which supplies any slot
 * the scheme omits or can't resolve to a literal hex.
 */
export function parseColorScheme(
  scheme: Element,
  base: ColorScheme = FALLBACK_COLORS,
): ColorScheme {
  const out: ColorScheme = { ...base };
  for (const [ooxmlSlot, role] of SCHEME_SLOTS) {
    const slot = child(scheme, ooxmlSlot);
    if (!slot) continue;
    const hex = parseHexInContainer(slot);
    if (hex) out[role] = hex;
  }
  return out;
}

/** A theme part: the model's `Theme` and what `<p:style>` / `<p:bgRef>` need. */
export interface ThemePart {
  theme: Theme;
  /** Sizes `<p:style><a:lnRef>` outlines. */
  lineStyleWidths: Array<number | undefined>;
  /** `<a:lnStyleLst>`, for the color, dash and corners of those outlines. */
  lineStyles?: Element[];
  /** `<a:effectStyleLst>`, for `<a:effectRef>`. */
  effectStyles?: Element[];
  fillStyles: FillStyles;
  /** The theme fonts' East-Asian and complex-script faces. */
  scriptFonts?: ThemeScriptFonts;
}

/** Parse the theme part `imageCtx` belongs to. */
export function parseThemePart(xml: string, imageCtx: ImageParseContext): ThemePart {
  const doc = parseXml(xml);
  const entries = (name: string): Element[] => {
    const list = descendant(doc, name);
    return list ? elementChildren(list) : [];
  };
  // Keyed on the source path, which keeps imported themes distinct from the
  // built-ins and from each other even when they share the name "Office".
  const theme = parseTheme(xml, `imported-${imageCtx.slidePartPath}`);
  return {
    theme,
    lineStyleWidths: parseLineStyleWidths(xml),
    scriptFonts: {
      major: parseScriptFaces(descendant(doc, 'majorFont')),
      minor: parseScriptFaces(descendant(doc, 'minorFont')),
    },
    lineStyles: entries('lnStyleLst'),
    effectStyles: entries('effectStyleLst'),
    fillStyles: {
      fills: entries('fillStyleLst'),
      backgrounds: entries('bgFillStyleLst'),
      imageCtx: { ...imageCtx, themeColors: theme.colors },
    },
  };
}

/**
 * Read the `<a:fmtScheme><a:lnStyleLst><a:ln w>` widths (EMU) of a theme
 * part. A `<p:style><a:lnRef idx="N">` points at entry `N - 1`; an entry
 * with no `w` reads as `undefined` so the caller's fallback applies.
 */
export function parseLineStyleWidths(xml: string): Array<number | undefined> {
  const lst = descendant(parseXml(xml), 'lnStyleLst');
  return lst ? children(lst, 'ln').map((ln) => attrInt(ln, 'w')) : [];
}

function parseFontScheme(scheme: Element): FontScheme {
  const major = child(scheme, 'majorFont');
  const minor = child(scheme, 'minorFont');
  return {
    heading: (major && parsePrimaryTypeface(major)) || FALLBACK_FONTS.heading,
    body: (minor && parsePrimaryTypeface(minor)) || FALLBACK_FONTS.body,
  };
}
