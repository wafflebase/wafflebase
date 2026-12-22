import type { Fill, Theme, ThemeColor } from '@wafflebase/slides';

/**
 * Theme colour resolution for the preview renderer. Mirrors
 * `resolveColor` in `packages/slides/src/model/theme.ts`, which the slides
 * node entry does not export (it lives beside Canvas helpers in the browser
 * bundle). Kept small: role lookup, lumMod/lumOff in HSL, tint/shade, alpha.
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

function rgbToHsl([r, g, b]: Rgb): Rgb {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h / 6, s, l];
}

function hslToRgb([h, s, l]: Rgb): Rgb {
  if (s === 0) return [l * 255, l * 255, l * 255];
  const hue = (p: number, q: number, t: number) => {
    let x = t;
    if (x < 0) x += 1;
    if (x > 1) x -= 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    hue(p, q, h + 1 / 3) * 255,
    hue(p, q, h) * 255,
    hue(p, q, h - 1 / 3) * 255,
  ];
}

/** A resolved colour: `#rrggbb` plus an opacity (1 = opaque). */
export interface Paint {
  color: string;
  opacity: number;
}

/**
 * Resolve a stored colour: a `ThemeColor` object, a CSS hex string, or a
 * docs `StoredColor` (same `{ kind: 'role' | 'srgb' }` shape).
 */
export function resolvePaint(value: unknown, theme: Theme): Paint | undefined {
  if (value == null) return undefined;
  if (typeof value === 'string') {
    if (value === 'transparent' || value === 'none') return undefined;
    const rgb = parseHex(value);
    return rgb ? { color: toHex(rgb), opacity: 1 } : undefined;
  }
  if (typeof value !== 'object') return undefined;
  const c = value as ThemeColor & {
    lumMod?: number;
    lumOff?: number;
    tint?: number;
    shade?: number;
    alpha?: number;
  };
  let rgb: Rgb | undefined;
  if (c.kind === 'srgb') {
    rgb = parseHex(c.value);
  } else if (c.kind === 'role') {
    rgb = parseHex(
      (theme.colors as Record<string, string>)[c.role] ?? '#000000',
    );
    if (rgb && (c.lumMod != null || c.lumOff != null)) {
      const [h, s, l] = rgbToHsl(rgb);
      const nl = Math.max(
        0,
        Math.min(1, l * (c.lumMod ?? 1) + (c.lumOff ?? 0)),
      );
      rgb = hslToRgb([h, s, nl]);
    }
    if (rgb && c.tint != null) {
      const t = c.tint;
      rgb = rgb.map((v) => v + (255 - v) * t) as Rgb;
    } else if (rgb && c.shade != null) {
      const t = c.shade;
      rgb = rgb.map((v) => v * (1 - t)) as Rgb;
    }
  }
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
