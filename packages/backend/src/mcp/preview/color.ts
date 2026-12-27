import { colorOpacity, toRgbHexColor } from '@wafflebase/docs';
import { resolveColor } from '@wafflebase/slides';
import type { Fill, Theme, ThemeColor } from '@wafflebase/slides';

/**
 * Colour resolution for the preview renderer. Theme roles, lumMod/lumOff
 * and tint/shade go through the slides model's own `resolveColor`, so the
 * preview paints exactly what the editor paints. What the renderer adds:
 * splitting the result into `#rrggbb` plus a separate opacity (SVG
 * `fill`/`fill-opacity` rather than `rgba()`), accepting raw hex strings,
 * `transparent` and docs `StoredColor` values, tolerating a role the theme
 * lacks (black, not a throw), and a gradient's first stop.
 */

type Rgb = [number, number, number];

function parseHex(hex: string): Rgb | undefined {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return undefined;
  const h =
    m[1].length === 3
      ? m[1]
          .split('')
          .map((c) => c + c)
          .join('')
      : m[1];
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
  ];
}

function toHex([r, g, b]: Rgb): string {
  const c = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v)))
      .toString(16)
      .padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

/** A resolved colour: `#rrggbb` plus an opacity (1 = opaque). */
export interface Paint {
  color: string;
  opacity: number;
}

/** `fill-opacity` of a stored text or cell background; `undefined` when opaque. */
export function fillOpacity(value: unknown): number | undefined {
  const opacity = typeof value === 'string' ? colorOpacity(value) : 1;
  return opacity < 1 ? opacity : undefined;
}

/**
 * Resolve a stored colour: a `ThemeColor` object, a CSS hex string, or a
 * docs `StoredColor` (same `{ kind: 'role' | 'srgb' }` shape).
 */
export function resolvePaint(value: unknown, theme: Theme): Paint | undefined {
  if (value == null) return undefined;
  if (typeof value === 'string') {
    if (value === 'transparent' || value === 'none') return undefined;
    // Pasted HTML keeps the browser's `rgb(…)`.
    const rgb = parseHex(value) ?? parseHex(toRgbHexColor(value) ?? '');
    return rgb
      ? { color: toHex(rgb), opacity: colorOpacity(value) }
      : undefined;
  }
  if (typeof value !== 'object') return undefined;
  const c = value as ThemeColor;
  if (c.kind !== 'srgb' && c.kind !== 'role') return undefined;
  if (c.kind === 'srgb' && !parseHex(String(c.value))) return undefined;
  const known =
    c.kind === 'srgb' ||
    typeof (theme.colors as Record<string, unknown>)[c.role] === 'string';
  // Alpha is split off for SVG; a role the theme lacks paints black.
  const solid: ThemeColor = known
    ? { ...c, alpha: undefined }
    : { kind: 'srgb', value: '#000000' };
  const rgb = parseHex(resolveColor(solid, theme));
  if (!rgb) return undefined;
  const alpha = typeof c.alpha === 'number' ? c.alpha : 1;
  return { color: toHex(rgb), opacity: Math.max(0, Math.min(1, alpha)) };
}

/** A shape fill as a paint: a solid colour, or a gradient's first stop. */
export function resolveFill(
  fill: Fill | string | undefined,
  theme: Theme,
): Paint | undefined {
  if (!fill) return undefined;
  if (typeof fill === 'object' && 'kind' in fill && fill.kind === 'gradient') {
    const stop = fill.stops?.[0];
    return stop ? resolvePaint(stop.color, theme) : undefined;
  }
  return resolvePaint(fill, theme);
}

/** Relative luminance (0 dark … 1 light), for picking a readable label colour. */
export function luminance(hex: string): number {
  const rgb = parseHex(hex) ?? [0, 0, 0];
  const [r, g, b] = rgb.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
