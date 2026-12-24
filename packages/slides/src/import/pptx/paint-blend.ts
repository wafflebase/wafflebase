import { patternBitmap, patternCoverage } from '../../model/paint';
import {
  resolveColor,
  type ColorScheme,
  type GradientFill,
  type PaintedColor,
  type ThemeColor,
} from '../../model/theme';
import { parseColorFromContainer, type ClrMap } from './color';
import { attr, child } from './xml';

/**
 * `<a:pattFill>` as a {@link PaintedColor}: the pattern, on the solid color it
 * reads as from a distance (both colors blended by how much of the pattern
 * each covers). Without `themeColors` a scheme color cannot be blended, so the
 * dominant one wins. A preset we have no bitmap for keeps only the color.
 */
export function parsePatternFill(
  patt: Element,
  clrMap: ClrMap,
  themeColors: ColorScheme | undefined,
): PaintedColor {
  const fg = colorOf(child(patt, 'fgClr'), clrMap) ?? { kind: 'srgb', value: '#000000' };
  const bg = colorOf(child(patt, 'bgClr'), clrMap) ?? { kind: 'srgb', value: '#FFFFFF' };
  const preset = attr(patt, 'prst') ?? '';
  const t = patternCoverage(preset);
  const solid = blend([[fg, t], [bg, 1 - t]], themeColors) ?? (t >= 0.5 ? fg : bg);
  return patternBitmap(preset) ? { ...solid, paint: { kind: 'pattern', preset, fg, bg } } : solid;
}

/** A gradient as its average color, for readers that can only paint a solid. */
export function averageColor(fill: GradientFill, themeColors: ColorScheme | undefined): ThemeColor {
  const stops = [...fill.stops].sort((a, b) => a.pos - b.pos);
  // Each stop reaches halfway to its neighbors, the outer ones to the ends.
  // A path gradient's bands are rings, so what counts is the squared radius.
  const share = (pos: number) => (fill.type === 'linear' ? pos : pos * pos);
  const mid = (i: number) =>
    share(i < 0 ? 0 : i >= stops.length - 1 ? 1 : (stops[i].pos + stops[i + 1].pos) / 2);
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
