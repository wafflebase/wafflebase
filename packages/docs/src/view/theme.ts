import { palette } from '@wafflebase/core/tokens';
import { resolveFontFamily } from './fonts.js';

/**
 * Theme mode type.
 */
export type ThemeMode = 'light' | 'dark';

/**
 * All themeable visual constants for the document editor.
 */
export interface DocTheme {
  /** Default font */
  defaultFontSize: number;
  defaultFontFamily: string;
  defaultColor: string;

  /** Cursor */
  cursorColor: string;
  cursorWidth: number;
  cursorBlinkInterval: number;

  /** Selection */
  selectionColor: string;
  selectionColorInactive: string;
  /**
   * Object selection chrome — the image selection frame and handles, the
   * resize HUD pill and the table drag guideline. Syrup, the one accent that
   * carries selection (DESIGN.md), bright syrup on the dark canvas.
   */
  objectSelectionColor: string;
  /** Text on an `objectSelectionColor` fill (the resize HUD) — the same pair
   *  the app's primary button uses (`primaryForeground`). */
  objectSelectionForeground: string;

  /** Page */
  pageGap: number;
  pageShadowColor: string;
  pageShadowBlur: number;
  pageShadowOffsetX: number;
  pageShadowOffsetY: number;
  pageBackground: string;
  /** Multiplied over a finished page, so that its white does not glare. */
  pageTint?: string;
  canvasBackground: string;

  /** Ruler */
  rulerMarginBackground: string;
  rulerContentBackground: string;
  rulerTickColor: string;

  /** Header/Footer */
  headerFooterBorderColor: string;
  headerFooterDimAlpha: number;
}

const LightTheme: DocTheme = {
  defaultFontSize: 11,
  defaultFontFamily: 'Arial',
  defaultColor: palette.neutrals.light.ink,

  cursorColor: palette.neutrals.light.ink,
  cursorWidth: 2,
  cursorBlinkInterval: 530,

  selectionColor: `rgba(${palette.butterRgb}, 0.30)`,
  selectionColorInactive: 'rgba(0, 0, 0, 0.1)',
  objectSelectionColor: palette.syrup,
  objectSelectionForeground: '#FFFAF0',

  pageGap: 40,
  pageShadowColor: 'rgba(0, 0, 0, 0.15)',
  pageShadowBlur: 8,
  pageShadowOffsetX: 0,
  pageShadowOffsetY: 4,
  // Paper surface stays pure white in light mode — office tools feel
  // professional when the page itself isn't tinted. Brand still appears
  // on selection wash, caret, and text via palette refs above.
  pageBackground: '#ffffff',
  canvasBackground: '#f0f0f0',

  rulerMarginBackground: '#e8e8e8',
  rulerContentBackground: '#ffffff',
  rulerTickColor: '#666666',

  headerFooterBorderColor: '#cccccc',
  headerFooterDimAlpha: 0.4,
};

const DarkTheme: DocTheme = {
  defaultFontSize: 11,
  defaultFontFamily: 'Arial',
  defaultColor: palette.neutrals.dark.ink,

  cursorColor: palette.neutrals.dark.ink,
  cursorWidth: 2,
  cursorBlinkInterval: 530,

  selectionColor: `rgba(${palette.butterRgb}, 0.35)`,
  selectionColorInactive: 'rgba(255, 255, 255, 0.1)',
  objectSelectionColor: palette.syrupBright,
  objectSelectionForeground: palette.neutrals.dark.bg,

  pageGap: 40,
  pageShadowColor: 'rgba(0, 0, 0, 0.4)',
  pageShadowBlur: 10,
  pageShadowOffsetX: 0,
  pageShadowOffsetY: 4,
  // Dark mode paper uses a neutral dark instead of the warm brand
  // neutrals — keeps the editor chrome quiet across both modes.
  pageBackground: '#2b2b2b',
  canvasBackground: '#1e1e1e',

  rulerMarginBackground: '#333333',
  rulerContentBackground: '#2b2b2b',
  rulerTickColor: '#999999',

  headerFooterBorderColor: '#555555',
  headerFooterDimAlpha: 0.4,
};

/**
 * White paper in the dark editor: what is drawn on the page is as in the light
 * theme, and what is around it (canvas, shadow, rulers) stays dark.
 */
const DarkThemeWhitePaper: DocTheme = {
  ...LightTheme,
  pageTint: '#dddad4',
  pageShadowColor: DarkTheme.pageShadowColor,
  pageShadowBlur: DarkTheme.pageShadowBlur,
  canvasBackground: DarkTheme.canvasBackground,
  rulerMarginBackground: DarkTheme.rulerMarginBackground,
  rulerContentBackground: DarkTheme.rulerContentBackground,
  rulerTickColor: DarkTheme.rulerTickColor,
};

/**
 * Current active theme. Mutable so that setThemeMode() can switch it
 * without requiring every consumer to hold a reference.
 */
let activeTheme: DocTheme = LightTheme;

/**
 * The mode `activeTheme` was selected from. Tracked separately because
 * `DocTheme` carries no discriminant and identity-comparing it against
 * `DarkTheme` would silently break the day a third theme is added.
 */
let activeMode: ThemeMode = 'light';

/**
 * Get the current active theme.
 */
export function getTheme(): DocTheme {
  return activeTheme;
}

/**
 * The current theme mode.
 *
 * Deliberately narrow in reach: the *only* production caller is the editor's
 * `recomputeLayout`, which turns it into the `surface` argument threaded
 * through the layout chain (see `resolveStyleInline`). Nothing under
 * `src/export/` may call it — PDF export runs client-side in this same module
 * instance, where the editor has already switched the mode to `dark`, so an
 * exporter that consulted the global would bake dark-mode greys into a
 * white-paper PDF. That is also why this is not re-exported from `node.ts`.
 */
export function getThemeMode(): ThemeMode {
  return activeMode;
}

/**
 * Switch the active theme mode.
 */
export function setThemeMode(mode: ThemeMode): void {
  activeMode = mode === 'dark' ? 'dark' : 'light';
  activeTheme = activeMode === 'dark' ? DarkTheme : LightTheme;
}

/**
 * Run `paint` with the page white whatever the mode is, and put the theme back.
 * The theme is shared by every mounted editor (slides too), so the paper of one
 * document must not outlast its own frame. `paint` must be synchronous.
 */
export function withWhitePaper<T>(paint: () => T): T {
  const previous = activeTheme;
  if (activeMode === 'dark') activeTheme = DarkThemeWhitePaper;
  try {
    return paint();
  } finally {
    activeTheme = previous;
  }
}

/**
 * Convenience alias — reads from the active theme.
 * Kept as `Theme` for backward compatibility with existing call sites.
 */
export const Theme: DocTheme = new Proxy({} as DocTheme, {
  get(_target, prop: string) {
    return (activeTheme as unknown as Record<string, unknown>)[prop];
  },
});

/**
 * Convert a font size in points to pixels (1pt = 96/72 px).
 */
export function ptToPx(pt: number): number {
  return pt * (96 / 72);
}

/**
 * Y of the shared alphabetic baseline for a line, in the same units as
 * `lineY` / `lineHeight`. Derived from the line's tallest run
 * (`maxFontSizePx`, with ~0.8 taken as the ascent) so every run on the line
 * — and the list marker — shares one baseline instead of each centring on
 * its own font size (Google Docs behaviour).
 *
 * Returns an UNROUNDED value on purpose: canvas painters `Math.round` it to
 * land on the pixel grid, while the PDF painter must NOT round (PDF uses
 * continuous coordinates and rounding drifts the baseline between pages).
 *
 * Single source of truth for the formula that used to be copy-pasted across
 * `paint-layout`, `table-renderer`, and `pdf-painter`.
 */
export function lineBaselineY(
  lineY: number,
  lineHeight: number,
  maxFontSizePx: number,
  baseline?: number,
): number {
  // A line sized from font metrics knows where its baseline is
  // (`LayoutLine.baseline`); only CSS-leaded lines centre the glyphs.
  if (baseline !== undefined) return lineY + baseline;
  return lineY + (lineHeight + maxFontSizePx * 0.8) / 2;
}

/**
 * How far down a line its content reaches — the bottom an inline image sits
 * on and a caret or underline-style decoration stops at. A line sized from
 * font metrics keeps its extra spacing *below* the content
 * (`LayoutLine.textHeight`); a CSS-leaded line has no such split, so its
 * content bottom is the line box bottom.
 */
export function lineContentBottom(line: { height: number; textHeight?: number }): number {
  return line.textHeight ?? line.height;
}

/**
 * Build a CSS font string from inline style properties.
 * Font sizes are stored in pt; the CSS string uses px for Canvas compatibility.
 *
 * The family is routed through `resolveFontFamily` so Canvas paint
 * picks up the same Korean-fallback chain the DOM/CSS path uses. This
 * is what lets Hangul render correctly when the resolved face is a
 * Latin-only family like Arial or a brand font we don't have installed.
 */
export function buildFont(
  fontSize?: number,
  fontFamily?: string,
  bold?: boolean,
  italic?: boolean,
): string {
  const style = italic ? 'italic ' : '';
  const weight = bold ? 'bold ' : '';
  const size = ptToPx(fontSize ?? activeTheme.defaultFontSize);
  const family = resolveFontFamily(fontFamily ?? activeTheme.defaultFontFamily);
  return `${style}${weight}${size}px ${family}`;
}
