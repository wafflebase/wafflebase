import {
  applyColorTransforms,
  fromLinear,
  hslHex,
  isColorTransform,
  type ColorRole,
  type ColorTransform,
  type ThemeColor,
} from '../../model/theme';
import { presetColorHex } from './preset-colors';
import { attr } from './xml';

/**
 * OOXML `<p:clrMap>` translation table: logical scheme name (e.g.
 * `bg1`, `tx2`) → actual scheme slot name (e.g. `lt1`, `dk2`). The
 * benchmark deck swaps `bg2` and `tx2` from their identity defaults,
 * so a slide that references `bg2` should resolve to `dk2`, not `lt2`.
 *
 * An empty/missing map is the identity mapping (every key maps to
 * itself).
 */
export type ClrMap = Map<string, string>;

/**
 * Map OOXML `<a:schemeClr val>` tokens to our `ColorRole` keys.
 *
 * OOXML exposes both the original PowerPoint role names (dk1/lt1) and
 * the WordprocessingML-style aliases (tx1/bg1). The clrMap on a master
 * may swap these, but in practice the identity mapping is overwhelmingly
 * what we see; the PR2 scope treats them as synonyms.
 */
export const SCHEME_TO_ROLE: Record<string, ColorRole> = {
  dk1: 'text',
  tx1: 'text',
  lt1: 'background',
  bg1: 'background',
  dk2: 'textSecondary',
  tx2: 'textSecondary',
  lt2: 'backgroundAlt',
  bg2: 'backgroundAlt',
  accent1: 'accent1',
  accent2: 'accent2',
  accent3: 'accent3',
  accent4: 'accent4',
  accent5: 'accent5',
  accent6: 'accent6',
  hlink: 'hyperlink',
  folHlink: 'visitedHyperlink',
};

/**
 * Parse a color child container (e.g. `<a:solidFill>`, `<a:lnRef>`,
 * `<a:fgClr>`) — DrawingML wraps the actual color in `<a:srgbClr>` /
 * `<a:schemeClr>` / `<a:sysClr>` / `<a:prstClr>` / `<a:hslClr>` /
 * `<a:scrgbClr>`, optionally with transforms such as `<a:tint>`.
 *
 * `clrMap`, when provided, translates logical scheme names through
 * the master's `<p:clrMap>` before looking them up in `SCHEME_TO_ROLE`.
 *
 * Returns `undefined` when no recognised color child is present.
 */
export function parseColorFromContainer(
  container: Element,
  clrMap?: ClrMap,
): ThemeColor | undefined {
  for (let i = 0; i < container.childNodes.length; i++) {
    const n = container.childNodes[i];
    if (n.nodeType !== 1) continue;
    const el = n as Element;
    const color = parseColorElement(el, clrMap);
    if (color) return color;
  }
  return undefined;
}

/** Parse a single color element, with its transforms applied. */
export function parseColorElement(
  el: Element,
  clrMap?: ClrMap,
): ThemeColor | undefined {
  switch (el.localName) {
    case 'srgbClr': {
      const val = attr(el, 'val');
      if (!val) return undefined;
      return applyModifiers({ kind: 'srgb', value: normalizeHex(val) }, el);
    }
    case 'schemeClr': {
      const val = attr(el, 'val');
      if (!val) return undefined;
      const mapped = clrMap?.get(val) ?? val;
      const role = SCHEME_TO_ROLE[mapped];
      if (!role) return undefined; // unknown scheme token (e.g. phClr in placeholders)
      return applyModifiers({ kind: 'role', role }, el);
    }
    case 'sysClr': {
      // PowerPoint stores the last-resolved sRGB in `lastClr`; that's
      // the only reliable value at parse time (the system color itself
      // is by definition variable).
      const lastClr =
        attr(el, 'lastClr') ?? { windowText: '000000', window: 'FFFFFF' }[attr(el, 'val') ?? ''];
      if (!lastClr) return undefined;
      return applyModifiers({ kind: 'srgb', value: normalizeHex(lastClr) }, el);
    }
    case 'prstClr': {
      const val = attr(el, 'val');
      if (!val) return undefined;
      return applyModifiers({ kind: 'srgb', value: normalizeHex(presetColorHex(val)) }, el);
    }
    case 'hslClr': {
      const [hue, sat, lum] = ['hue', 'sat', 'lum'].map((n) => transformValue(el, n) ?? 0);
      const value = hslHex(hue / 21_600_000, sat / 100_000, lum / 100_000);
      return applyModifiers({ kind: 'srgb', value }, el);
    }
    case 'scrgbClr': {
      const value = ['r', 'g', 'b']
        .map((n) => Math.round(fromLinear((transformValue(el, n) ?? 0) / 100_000)))
        .map((v) => v.toString(16).padStart(2, '0'))
        .join('');
      return applyModifiers({ kind: 'srgb', value: normalizeHex(value) }, el);
    }
    default:
      return undefined;
  }
}

/**
 * Resolve the literal color child of a container element to a plain hex
 * string. Used by `theme.ts` to populate the 12 ColorScheme slots, each of
 * which is just a hex string in our model.
 */
export function parseHexInContainer(container: Element): string | undefined {
  const color = parseColorFromContainer(container);
  return color?.kind === 'srgb' ? color.value : undefined;
}

/**
 * `ST_Percentage` in 1000ths of a percent, also written as `"20%"`, or an
 * angle. `undefined` when missing or malformed.
 */
function transformValue(el: Element, name = 'val'): number | undefined {
  const raw = attr(el, name)?.trim();
  if (!raw) return undefined;
  const n = raw.endsWith('%') ? Number(raw.slice(0, -1)) * 1000 : Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

/**
 * Apply the transforms inside a color element, in document order. A literal
 * color comes out changed. A theme color keeps its role and carries them, as
 * `lumMod` / `lumOff` when that is all there is and as `mods` otherwise.
 */
function applyModifiers(base: ThemeColor, el: Element): ThemeColor {
  let alpha: number | undefined;
  const transforms: ColorTransform[] = [];
  for (let i = 0; i < el.childNodes.length; i++) {
    const node = el.childNodes[i];
    if (node.nodeType !== 1) continue;
    const name = (node as Element).localName;
    const val = transformValue(node as Element);
    if (name === 'alpha' || name === 'alphaMod' || name === 'alphaOff') {
      if (val === undefined) continue;
      const v = val / 100_000;
      const now = alpha ?? 1;
      const next = name === 'alpha' ? v : name === 'alphaMod' ? now * v : now + v;
      alpha = Math.max(0, Math.min(1, next));
    } else if (isColorTransform(name)) {
      // `comp`, `inv` and `gray` take no value; the others need theirs.
      if (val !== undefined) transforms.push({ name, val });
      else if (name === 'comp' || name === 'inv' || name === 'gray') transforms.push({ name, val: 0 });
    }
  }
  // Only the modifiers that were present: an `alpha: undefined` key would
  // break `toEqual` checks and serialize as `null` through some JSON pipelines.
  const withAlpha = alpha != null ? { alpha } : {};
  if (base.kind !== 'role') {
    return { ...base, value: applyColorTransforms(base.value, transforms), ...withAlpha };
  }
  return { ...base, ...roleModifiers(transforms), ...withAlpha };
}

function roleModifiers(
  transforms: readonly ColorTransform[],
): { lumMod?: number; lumOff?: number; mods?: string } {
  if (transforms.length === 0) return {};
  const names = transforms.map((t) => t.name).join(' ');
  if (names === 'lumMod' || names === 'lumOff' || names === 'lumMod lumOff') {
    return Object.fromEntries(transforms.map((t) => [t.name, t.val / 100_000]));
  }
  return { mods: transforms.map((t) => (t.val === 0 ? t.name : `${t.name} ${t.val}`)).join(';') };
}

function normalizeHex(hex: string): string {
  const h = hex.startsWith('#') ? hex.slice(1) : hex;
  return '#' + h.toUpperCase();
}
