// docs ships with no theme system of its own. To support themed slides
// (which embed docs Tree blocks), Inline.style.color accepts either a
// concrete hex string or a ThemeColor-shaped object. The renderer
// receives an optional `colorResolver` callback that maps that value to
// a hex string.

export type StoredColor =
  | string
  | {
      kind: 'role';
      role: string;
      tint?: number;
      shade?: number;
      lumMod?: number;
      lumOff?: number;
      /** Slides' other OOXML color transforms; see its `ThemeColor`. */
      mods?: string;
      alpha?: number;
    }
  | { kind: 'srgb'; value: string; alpha?: number };

export type ColorResolver = (c: StoredColor | undefined) => string | undefined;

export function defaultColorResolver(c: StoredColor | undefined): string | undefined {
  if (c == null) return undefined;
  if (typeof c === 'string') return c;
  if (c.kind === 'srgb') return c.value;
  // Role colors require a theme-aware resolver. Return undefined so the
  // caller can supply its own fallback, e.g. `resolve(c) ?? '#000000'`.
  // Do NOT paint `undefined` literally.
  return undefined;
}

/**
 * Resolve a `StoredColor` to a paintable color string, treating the
 * legacy "reset color" empty string as *unset* (issue #728). Returns
 * `undefined` when there is nothing paintable, so every caller supplies
 * its own fallback: `resolveStoredColor(resolve, c) ?? theme.defaultColor`.
 *
 * The empty string is normalized on BOTH sides of the resolver, and both
 * halves matter:
 *
 * - **Before** — an empty color is collapsed to `undefined` so a
 *   theme-aware resolver (slides' `makeColorResolver`) takes its "no color
 *   set" branch and returns the deck theme's text color, exactly as it does
 *   for a run that was never colored. Normalizing only afterwards would
 *   send a cleared run to the docs default color, painting near-black
 *   text on a dark deck. Both spellings of "empty" count: the bare `''`
 *   and the wrapped `{ kind: 'srgb', value: '' }` a theme-color migration
 *   or PPTX import can produce.
 * - **After** — a resolver can still hand back an empty string (a custom
 *   resolver, or an `{ kind: 'srgb', value: '' }` shape), and
 *   `ctx.fillStyle = ''` is an invalid assignment the canvas IGNORES,
 *   leaving the run painted in whatever the previous pass set (typically
 *   the selection fill). That was the visible bug in #728.
 */
export function resolveStoredColor(
  resolve: ColorResolver,
  c: StoredColor | undefined,
): string | undefined {
  return resolve(isEmptyStoredColor(c) ? undefined : c) || undefined;
}

/**
 * Whether a `StoredColor` carries no color at all — the legacy `''` reset
 * of issue #728 in either of its two shapes (bare string, or wrapped as an
 * `srgb` theme color by the color migration / PPTX import path).
 *
 * `StoredColor` is a *persisted* shape: it arrives from the content PUT API,
 * PPTX/DOCX import and older schema versions, so the static type is a claim
 * rather than a guarantee. Anything that is not a string and not an object
 * with a string `value` is treated as "no color" instead of being
 * dereferenced — a `null` or `{ kind: 'srgb', value: 42 }` would otherwise
 * throw inside the paint loop and take down the renderer for every viewer of
 * the document.
 */
function isEmptyStoredColor(c: StoredColor | undefined): boolean {
  if (c == null) return true;
  if (typeof c === 'string') return c.trim() === '';
  if (typeof c !== 'object') return true;
  const value = (c as { kind?: unknown; value?: unknown }).value;
  if ((c as { kind?: unknown }).kind !== 'srgb') return false;
  return typeof value !== 'string' || value.trim() === '';
}

/**
 * Whether a CSS alpha component (`rgba()`'s fourth argument) means fully
 * transparent. Accepts the number and percentage forms; anything
 * unparseable is treated as opaque, so a color the user can see is never
 * dropped because its alpha was written in a syntax we don't read.
 */
function isTransparentAlpha(raw: string): boolean {
  const a = raw.trim();
  const n = a.endsWith('%') ? Number(a.slice(0, -1)) / 100 : Number(a);
  return Number.isFinite(n) && n <= 0;
}

/**
 * Normalize a concrete color string into an RGB hex value — six upper-case
 * hex digits, no leading `#` — or `undefined` when it cannot be expressed
 * as one.
 *
 * Every export sink that writes a color into an OOXML attribute needs this:
 * DOCX `w:color/@w:val` and `w:shd/@w:fill` are typed `ST_HexColor`, PPTX
 * `<a:srgbClr val>` is `ST_HexColorRGB`, but `StoredColor` holds whatever
 * string reached the model. The HTML-paste path (`view/clipboard.ts`)
 * copies browser-normalized CSS verbatim, so `rgb(255, 0, 0)` is routine;
 * the legacy `''` reset of issue #728 and DOCX/PPTX import add more
 * shapes. Emitting those verbatim yields a schema-invalid file that Word /
 * PowerPoint refuse to open, so the recognized CSS forms are converted and
 * everything else returns `undefined` — the caller drops the attribute and
 * the run inherits the document/theme default.
 *
 * A **fully transparent** color also returns `undefined`: none of these
 * attributes carry alpha, so keeping the triplet would paint an opaque
 * block (a black highlight behind `rgba(0,0,0,0)` text) where the screen
 * shows nothing. Partial alpha keeps the triplet and renders opaque, which
 * is closer to what the user sees than dropping the color entirely.
 *
 * Returning only `[0-9A-F]{6}` also makes these attributes injection-proof
 * by construction — the validation subsumes any XML attribute escaping.
 */
export function toRgbHexColor(color: string | undefined): string | undefined {
  // `string` is a claim, not a guarantee: the value reaches here from
  // `defaultColorResolver`, which passes a persisted `{ kind: 'srgb', value }`
  // through untouched even when `value` is not a string (content PUT API,
  // hand-edited CRDT). Fail closed rather than throwing inside an export.
  if (!color || typeof color !== 'string') return undefined;
  const v = color.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(v)) return v.toUpperCase();
  // #RGB shorthand — expand each nibble (CSS rule: #abc === #aabbcc).
  if (/^[0-9a-fA-F]{3}$/.test(v)) {
    return v.split('').map((ch) => ch + ch).join('').toUpperCase();
  }
  // #RRGGBBAA — keep the RGB and drop the alpha, except when the color is
  // fully transparent, which has no opaque equivalent at all.
  if (/^[0-9a-fA-F]{8}$/.test(v)) {
    if (v.slice(6).toUpperCase() === '00') return undefined;
    return v.slice(0, 6).toUpperCase();
  }
  // Channels accept a sign so an out-of-gamut `rgb(300, -5, 0)` clamps
  // below instead of falling through to "not a color" and dropping a
  // background the user can see.
  const rgb = /^rgba?\(\s*([-+\d.]+)\s*,\s*([-+\d.]+)\s*,\s*([-+\d.]+)\s*(?:,([^)]*))?\)$/i.exec(v);
  if (rgb) {
    if (rgb[4] !== undefined && isTransparentAlpha(rgb[4])) return undefined;
    const channels = [rgb[1], rgb[2], rgb[3]].map((n) =>
      Math.max(0, Math.min(255, Math.round(Number(n)))),
    );
    if (channels.some((n) => Number.isNaN(n))) return undefined;
    return channels.map((n) => n.toString(16).padStart(2, '0')).join('').toUpperCase();
  }
  return undefined;
}

/** Up to this luma (0-255) a fill is dark and turns dark automatic text white. */
const DARK_FILL_LUMA = 62;

/** How much of what is under a color string it hides, 0 to 1. */
export function colorOpacity(color: string | undefined): number {
  if (!color || typeof color !== 'string') return 1;
  const hex = /^\s*#?[0-9a-f]{6}([0-9a-f]{2})\s*$/i.exec(color);
  if (hex) return parseInt(hex[1], 16) / 255;
  const alpha = /^\s*rgba?\([^,)]*,[^,)]*,[^,)]*,\s*([\d.]+)(%?)\s*\)\s*$/i.exec(color);
  const value = alpha ? Number(alpha[1]) / (alpha[2] ? 100 : 1) : 1;
  return Number.isFinite(value) ? Math.min(1, value) : 1;
}

/** Luma of an opaque color; `undefined` when what is under it shows through. */
function opaqueLuma(c: StoredColor | undefined): number | undefined {
  const color = defaultColorResolver(c);
  const hex = toRgbHexColor(color);
  if (!hex || colorOpacity(color) < 1) return undefined;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

/**
 * The color of text that has none of its own, over `fills` (nearest first):
 * `ink`, unless that cannot be read there. Like Word's automatic color it is
 * worked out when painting and never stored, so it follows the fill and the
 * theme, and a file exported again keeps it automatic.
 */
export function automaticColor(
  ink: string,
  ...fills: ReadonlyArray<StoredColor | undefined>
): string {
  let fill: number | undefined;
  for (const f of fills) {
    fill = opaqueLuma(f);
    if (fill !== undefined) break;
  }
  if (fill === undefined) return ink;
  if ((opaqueLuma(ink) ?? 0) < 128) return fill <= DARK_FILL_LUMA ? '#ffffff' : ink;
  // The dark theme's light ink, over a fill made for a white page.
  return fill >= 128 ? '#000000' : ink;
}

const COLOR_KEYS = [
  'kind', 'value', 'role', 'tint', 'shade', 'lumMod', 'lumOff', 'mods', 'alpha',
] as const;

/**
 * Value-based equality for `StoredColor` so callers like
 * `inlineStylesEqual` don't suffer reference-equality false negatives
 * after color migration / Yorkie deserialization produces fresh object
 * instances with identical contents.
 */
export function storedColorsEqual(
  a: StoredColor | undefined,
  b: StoredColor | undefined,
): boolean {
  if (a === b) return true;
  if (a == null || b == null) return false;
  if (typeof a === 'string' || typeof b === 'string') return a === b;
  const [x, y] = [a as Record<string, unknown>, b as Record<string, unknown>];
  if (!COLOR_KEYS.every((key) => x[key] === y[key])) return false;
  // A slides color can stand for a gradient or pattern, an object of its own.
  return x.paint === y.paint || JSON.stringify(x.paint) === JSON.stringify(y.paint);
}

export function wrapLegacyColor(c: string | StoredColor): StoredColor {
  return c;
}

/**
 * Resolve the visible text color at a character offset inside a single
 * block. Finds the inline whose span covers `offset` (with the standard
 * "cursor at the seam between two inlines belongs to the leading
 * inline" rule used by `getStyleAtCursor` / `getSelectionStyle`), runs
 * its `style.color` through `resolveStoredColor` (so a legacy "reset
 * color" empty string is treated as unset — see issue #728), and falls
 * back when the inline has no color or nothing paintable resolves.
 *
 * The caret painter consumes this so the cursor tracks the text color
 * it would assume on the next keystroke — important in slides on dark
 * themes, where the docs `Theme.cursorColor` (light/dark mode of the
 * docs package) does not know about deck-theme backgrounds and would
 * otherwise paint a dark caret on a dark slide.
 */
export function resolveColorAtPosition(
  block: { inlines: ReadonlyArray<{ text: string; style: { color?: StoredColor; backgroundColor?: StoredColor } }> } | undefined,
  offset: number,
  colorResolver: ColorResolver,
  fallback: string,
  /** Fills under the block, nearest first, for a caller that paints `automaticColor`. */
  fills?: ReadonlyArray<StoredColor | undefined>,
): string {
  const colorOf = (style: { color?: StoredColor; backgroundColor?: StoredColor }) =>
    resolveStoredColor(colorResolver, style.color)
    ?? (fills ? automaticColor(fallback, style.backgroundColor, ...fills) : fallback);
  if (!block || block.inlines.length === 0) return colorOf({});
  let pos = 0;
  for (const inline of block.inlines) {
    const inlineEnd = pos + inline.text.length;
    if (offset <= inlineEnd) {
      return colorOf(inline.style);
    }
    pos = inlineEnd;
  }
  const last = block.inlines[block.inlines.length - 1];
  return colorOf(last.style);
}
