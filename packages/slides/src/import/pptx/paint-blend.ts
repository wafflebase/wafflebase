import { resolveColor, type ColorScheme, type GradientFill, type ThemeColor } from '../../model/theme';
import { parseColorFromContainer, type ClrMap } from './color';
import { attr, child } from './xml';

/**
 * Share of a non-`pctN` preset pattern covered by the foreground, from the
 * 8x8 bitmaps PowerPoint tiles. Anything unlisted counts as half.
 */
const COVERAGE = new Map<string, number>([
  ['ltHorz', 0.25], ['ltVert', 0.25], ['ltDnDiag', 0.25], ['ltUpDiag', 0.25],
  ['dkHorz', 0.75], ['dkVert', 0.75], ['dkDnDiag', 0.75], ['dkUpDiag', 0.75],
  ['horz', 0.125], ['vert', 0.125], ['dnDiag', 0.125], ['upDiag', 0.125],
  ['cross', 0.234], ['diagCross', 0.234],
  ['smGrid', 0.4375], ['lgGrid', 0.234], ['dotGrid', 0.11], ['dotDmnd', 0.11],
  ['dashHorz', 0.125], ['dashVert', 0.125], ['dashDnDiag', 0.125], ['dashUpDiag', 0.125],
  ['wdDnDiag', 0.375], ['wdUpDiag', 0.375],
  ['smConfetti', 0.125], ['lgConfetti', 0.375],
  ['openDmnd', 0.22], ['divot', 0.08], ['weave', 0.4], ['trellis', 0.75], ['sphere', 0.6],
  ['wave', 0.3], ['zigZag', 0.25], ['shingle', 0.25], ['horzBrick', 0.34], ['diagBrick', 0.25],
]);

/**
 * `<a:pattFill>` as the solid color it reads as from a distance: foreground
 * and background blended by how much of the pattern each covers. Without
 * `themeColors` a scheme color cannot be blended, so the dominant one wins.
 */
export function parsePatternFill(
  patt: Element,
  clrMap: ClrMap,
  themeColors: ColorScheme | undefined,
): ThemeColor {
  const fg = colorOf(child(patt, 'fgClr'), clrMap) ?? { kind: 'srgb', value: '#000000' };
  const bg = colorOf(child(patt, 'bgClr'), clrMap) ?? { kind: 'srgb', value: '#FFFFFF' };
  const prst = attr(patt, 'prst') ?? '';
  const pct = /^pct(\d+)$/.exec(prst);
  const t = pct ? Math.min(100, Number(pct[1])) / 100 : (COVERAGE.get(prst) ?? 0.5);

  return blend([[fg, t], [bg, 1 - t]], themeColors) ?? (t >= 0.5 ? fg : bg);
}

/** A gradient as its average color, for a paint that can only be solid. */
export function averageColor(fill: GradientFill, themeColors: ColorScheme | undefined): ThemeColor {
  const stops = [...fill.stops].sort((a, b) => a.pos - b.pos);
  // Each stop reaches halfway to its neighbors, the outer ones to the ends.
  const mid = (i: number) => (i < 0 ? 0 : i >= stops.length - 1 ? 1 : (stops[i].pos + stops[i + 1].pos) / 2);
  const parts = stops.map((s, i): [ThemeColor, number] => [s.color, mid(i) - mid(i - 1)]);
  return blend(parts, themeColors) ?? stops[0].color;
}

/**
 * Weighted mix (weights add up to 1), each color counting for as much as it
 * is opaque. `undefined` when a scheme color has no palette to resolve in.
 */
function blend(
  parts: ReadonlyArray<[ThemeColor, number]>,
  themeColors: ColorScheme | undefined,
): ThemeColor | undefined {
  const alpha = parts.reduce((sum, [c, w]) => sum + w * (c.alpha ?? 1), 0);
  const faded = alpha < 0.9995 ? { alpha } : {};
  const { alpha: _, ...first } = parts[0][0];
  const same = JSON.stringify(first);
  // One color at several opacities needs no resolving, so it stays bound.
  if (parts.every(([c]) => JSON.stringify({ ...c, alpha: undefined }) === same)) {
    return { ...first, ...faded };
  }
  const rgb = [0, 0, 0];
  for (const [color, weight] of parts) {
    const hex = opaqueHex(color, themeColors);
    if (!hex) return undefined;
    const share = alpha > 0 ? (weight * (color.alpha ?? 1)) / alpha : weight;
    for (let i = 0; i < 3; i++) rgb[i] += share * parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16);
  }
  const value = `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
  return { kind: 'srgb', value: value.toUpperCase(), ...faded };
}

function colorOf(el: Element | undefined, clrMap: ClrMap): ThemeColor | undefined {
  return el ? parseColorFromContainer(el, clrMap) : undefined;
}

function opaqueHex(color: ThemeColor, colors: ColorScheme | undefined): string | undefined {
  if (color.kind === 'srgb') return color.value;
  if (!colors) return undefined;
  const theme = { id: '', name: '', colors, fonts: { heading: '', body: '' } };
  return resolveColor({ ...color, alpha: undefined }, theme);
}
