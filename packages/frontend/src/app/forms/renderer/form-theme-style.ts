import type { CSSProperties } from "react";
import {
  resolveFormTheme,
  type FormFontPairing,
  type FormTheme,
  type ResolvedFormTheme,
} from "@wafflebase/core/forms";

/**
 * Text color on every light form surface. The presets' surfaces are all
 * white, so one ink clears 4.5:1 everywhere; secondary text and rules are
 * mixed from it rather than taken from a gray, so they follow the surface.
 */
const INK = "#1C1B19";
/** Error text and the required mark: 6.5:1 on white. */
const ERROR = "#B42318";

/** Dark mode: zinc page and surface, near-white ink (17:1 on the surface). */
const DARK_BG = "#18181B";
const DARK_SURFACE = "#27272A";
const DARK_INK = "#FAFAFA";

const SANS =
  'ui-sans-serif, system-ui, -apple-system, "Segoe UI", "Apple SD Gothic Neo", "Noto Sans KR", sans-serif';
/**
 * Latin serifs first, then installed Korean serifs (myeongjo), so Hangul
 * keeps a serif voice instead of dropping to a sans fallback. System fonts
 * only: the respondent page never fetches a webfont.
 */
const SERIF =
  'ui-serif, Georgia, "Times New Roman", "Noto Serif KR", "Nanum Myeongjo", AppleMyungjo, Batang, serif';

/** The title and body font stacks a pairing uses. */
export function formFonts(pairing: FormFontPairing): { title: string; body: string } {
  switch (pairing) {
    case "serif":
      return { title: SERIF, body: SERIF };
    case "serif-title":
      return { title: SERIF, body: SANS };
    default:
      return { title: SANS, body: SANS };
  }
}

type Rgb = [number, number, number];

function parseHex(hex: string): Rgb {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex([r, g, b]: Rgb): string {
  return `#${[r, g, b].map((c) => Math.round(c).toString(16).padStart(2, "0")).join("")}`.toUpperCase();
}

/** `a` moved toward `b` by `t` (0..1), in sRGB like `color-mix(in srgb)`. */
function mix(a: string, b: string, t: number): string {
  const ca = parseHex(a);
  const cb = parseHex(b);
  return toHex([0, 1, 2].map((i) => ca[i] + (cb[i] - ca[i]) * t) as Rgb);
}

function luminance(hex: string): number {
  const [r, g, b] = parseHex(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2 contrast ratio between two `#RRGGBB` colors. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** The least `toward`-mix of `color` that clears `ratio` against `against`. */
function nudge(color: string, toward: string, against: string, ratio: number): string {
  for (let step = 0; step <= 50; step++) {
    const candidate = mix(color, toward, step / 50);
    if (contrastRatio(candidate, against) >= ratio) return candidate;
  }
  return toward;
}

function toHsl([r, g, b]: Rgb): [number, number, number] {
  const [rs, gs, bs] = [r / 255, g / 255, b / 255];
  const max = Math.max(rs, gs, bs);
  const min = Math.min(rs, gs, bs);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h =
    max === rs ? (gs - bs) / d + (gs < bs ? 6 : 0) : max === gs ? (bs - rs) / d + 2 : (rs - gs) / d + 4;
  return [h / 6, s, l];
}

function fromHsl([h, s, l]: [number, number, number]): Rgb {
  if (s === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t: number) => {
    const u = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
    if (u < 1 / 6) return p + (q - p) * 6 * u;
    if (u < 1 / 2) return q;
    if (u < 2 / 3) return p + (q - p) * (2 / 3 - u) * 6;
    return p;
  };
  return [channel(h + 1 / 3) * 255, channel(h) * 255, channel(h - 1 / 3) * 255];
}

/**
 * `color` with its HSL lightness raised just enough to clear `ratio` on the
 * dark `against`. Hue and saturation stay, so a lifted accent still reads
 * as the theme's color rather than a washed-out tint.
 */
function lift(color: string, against: string, ratio: number): string {
  const [h, s, l] = toHsl(parseHex(color));
  for (let step = 0; step <= 100; step++) {
    const candidate = toHex(fromHsl([h, s, l + ((1 - l) * step) / 100]));
    if (contrastRatio(candidate, against) >= ratio) return candidate;
  }
  return "#FFFFFF";
}

export type FormPalette = {
  header: string;
  onHeader: string;
  accent: string;
  onAccent: string;
  background: string;
  surface: string;
  ink: string;
  error: string;
};

/** The light palette: the resolved theme as authored. */
export function lightPalette(resolved: ResolvedFormTheme): FormPalette {
  return {
    header: resolved.header,
    onHeader: resolved.onHeader,
    accent: resolved.accent,
    onAccent: resolved.onAccent,
    background: resolved.background,
    surface: resolved.surface,
    ink: INK,
    error: ERROR,
  };
}

/**
 * The dark palette derived from a theme. The header band keeps its hue (a
 * light band, as in Plain, is darkened until near-white text clears 7:1);
 * the accent and the error color keep their hue and gain lightness until
 * they clear 4.5:1 on the dark surface, and the accent's label flips to
 * whichever of white or the page color reads better on the lifted fill.
 */
export function darkPalette(resolved: ResolvedFormTheme): FormPalette {
  const lightHeader = contrastRatio(resolved.header, DARK_INK) < 4.5;
  const header = lightHeader
    ? nudge(resolved.header, DARK_BG, DARK_INK, 7)
    : resolved.header;
  const accent = lift(resolved.accent, DARK_SURFACE, 4.5);
  const onAccent =
    contrastRatio(accent, "#FFFFFF") >= contrastRatio(accent, DARK_BG) ? "#FFFFFF" : DARK_BG;
  const tinted = resolved.background !== resolved.surface;
  return {
    header,
    onHeader: lightHeader ? DARK_INK : resolved.onHeader,
    accent,
    onAccent,
    background: tinted ? mix(DARK_BG, accent, 0.06) : DARK_BG,
    surface: DARK_SURFACE,
    ink: DARK_INK,
    error: lift(ERROR, DARK_SURFACE, 4.5),
  };
}

/** The `--form-*` values one palette produces. */
function tokens(p: FormPalette): Record<string, string> {
  return {
    header: p.header,
    "on-header": p.onHeader,
    accent: p.accent,
    "on-accent": p.onAccent,
    // Away from the label: darker under a white label, lighter under a dark one.
    "accent-hover": `color-mix(in srgb, ${p.accent}, ${p.onAccent === "#FFFFFF" ? "black" : "white"} 14%)`,
    bg: p.background,
    surface: p.surface,
    ink: p.ink,
    sub: `color-mix(in srgb, ${p.ink} 72%, ${p.surface})`,
    rule: `color-mix(in srgb, ${p.ink} 14%, ${p.surface})`,
    edge: `color-mix(in srgb, ${p.ink} 45%, ${p.surface})`,
    wash: `color-mix(in srgb, ${p.accent} 8%, ${p.surface})`,
    selection: `color-mix(in srgb, ${p.accent} 22%, transparent)`,
    error: p.error,
  };
}

/**
 * The CSS variables a form surface reads (`--form-*`), from the form's
 * theme. Form colors never leave the element carrying this style: editor
 * chrome around the builder preview keeps its own tokens.
 *
 * Each color is `light-dark(light, dark)`, and the frame inherits
 * `color-scheme` from the app root, which follows the app theme (`.dark`;
 * "system" by default, so an anonymous respondent gets their OS setting).
 * The respondent page and the builder preview both follow it, and native
 * controls (radios, date pickers) go dark with the form.
 */
export function formThemeStyle(theme: FormTheme | undefined): CSSProperties {
  const resolved = resolveFormTheme(theme);
  const pair = formFonts(resolved.fonts);
  const light = tokens(lightPalette(resolved));
  const dark = tokens(darkPalette(resolved));
  const style: Record<string, string> = {};
  for (const name of Object.keys(light)) {
    style[`--form-${name}`] = `light-dark(${light[name]}, ${dark[name]})`;
  }
  style["--form-title-font"] = pair.title;
  style["--form-body-font"] = pair.body;
  return style as CSSProperties;
}
