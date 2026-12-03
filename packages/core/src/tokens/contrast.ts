type RGB = { r: number; g: number; b: number };

function hexToRgb(hex: string): RGB {
  const h = hex.replace('#', '');
  // Reject short-form (#fff), alpha-bearing (#RRGGBBAA), or non-hex inputs.
  // Without this, parseInt of `NaN` propagates and contrastRatio quietly
  // returns garbage instead of surfacing the malformed input.
  if (!/^[0-9A-Fa-f]{6}$/.test(h)) {
    throw new Error(`contrast helper: unsupported hex format "${hex}"`);
  }
  return {
    r: parseInt(h.slice(0, 2), 16) / 255,
    g: parseInt(h.slice(2, 4), 16) / 255,
    b: parseInt(h.slice(4, 6), 16) / 255,
  };
}

// Parse `oklch(L C H)` or `oklch(L C H / a)` to sRGB. The alpha, if any, is
// read by `parseRgba`; this returns the opaque color.
// L is in [0,1], C is chroma (~0–0.4), H is degrees.
function oklchToRgb(input: string): RGB {
  const inside = input.replace(/^oklch\(/, '').replace(/\)$/, '');
  const [lchPart] = inside.split('/');
  const [lRaw, cRaw, hRaw] = lchPart.trim().split(/\s+/);
  const L = parseFloat(lRaw);
  const C = parseFloat(cRaw);
  const H = (parseFloat(hRaw) * Math.PI) / 180;
  // OKLab -> linear sRGB. Reference: https://bottosson.github.io/posts/oklab/
  const a = C * Math.cos(H);
  const b = C * Math.sin(H);
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
  const lc = l_ ** 3;
  const mc = m_ ** 3;
  const sc = s_ ** 3;
  const rLinear = +4.0767416621 * lc - 3.3077115913 * mc + 0.2309699292 * sc;
  const gLinear = -1.2684380046 * lc + 2.6097574011 * mc - 0.3413193965 * sc;
  const bLinear = -0.0041960863 * lc - 0.7034186147 * mc + 1.7076147010 * sc;
  const compand = (v: number) =>
    v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
  return {
    r: Math.max(0, Math.min(1, compand(rLinear))),
    g: Math.max(0, Math.min(1, compand(gLinear))),
    b: Math.max(0, Math.min(1, compand(bLinear))),
  };
}

/** `0.3`, `30%` -> 0.3. Throws on anything outside [0, 1]. */
function parseAlpha(raw: string, input: string): number {
  const t = raw.trim();
  const a = t.endsWith('%') ? parseFloat(t) / 100 : parseFloat(t);
  if (!Number.isFinite(a) || a < 0 || a > 1) {
    throw new Error(`contrast helper: unsupported alpha in "${input}"`);
  }
  return a;
}

// Parse `rgb(r, g, b)` / `rgba(r, g, b, a)` (comma form, channels 0–255) and
// the space form `rgb(r g b / a)`.
function rgbFunctionToRgba(input: string): RGB & { a: number } {
  const m = /^rgba?\((.*)\)$/.exec(input);
  if (!m) throw new Error(`contrast helper: unsupported color format "${input}"`);
  const body = m[1];
  let parts: string[];
  let alpha = '1';
  if (body.includes(',')) {
    parts = body.split(',').map((p) => p.trim());
    if (parts.length === 4) alpha = parts.pop() as string;
  } else {
    const [chan, a] = body.split('/');
    parts = chan.trim().split(/\s+/);
    if (a !== undefined) alpha = a;
  }
  const channels = parts.map(Number);
  if (
    channels.length !== 3 ||
    channels.some((c) => !Number.isFinite(c) || c < 0 || c > 255)
  ) {
    throw new Error(`contrast helper: unsupported color format "${input}"`);
  }
  return {
    r: channels[0] / 255,
    g: channels[1] / 255,
    b: channels[2] / 255,
    a: parseAlpha(alpha, input),
  };
}

/**
 * Parse a color with its alpha: `#RRGGBB`, `oklch(L C H [/ a])` and
 * `rgb()`/`rgba()`. Alpha is 1 for an opaque color.
 */
function parseRgba(input: string): RGB & { a: number } {
  const trimmed = input.trim();
  if (trimmed.startsWith('#')) return { ...hexToRgb(trimmed), a: 1 };
  if (trimmed.startsWith('oklch(')) {
    const slash = trimmed.indexOf('/');
    const a =
      slash === -1 ? 1 : parseAlpha(trimmed.slice(slash + 1, -1), trimmed);
    return { ...oklchToRgb(trimmed), a };
  }
  if (/^rgba?\(/.test(trimmed)) return rgbFunctionToRgba(trimmed);
  throw new Error(`contrast helper: unsupported color format "${input}"`);
}

/** The opaque color, ignoring any alpha (for {@link readableTextColor}). */
function parseColor(input: string): RGB {
  const { r, g, b } = parseRgba(input);
  return { r, g, b };
}

/**
 * Source-over composite of a possibly translucent `color` onto an opaque
 * `background`, in sRGB space as browsers blend. Returns the visible result.
 */
function compositeRgb(color: string, background: string): RGB {
  const bg = parseRgba(background);
  if (bg.a < 1) {
    throw new Error(
      `contrast helper: cannot composite onto translucent background "${background}"`,
    );
  }
  const fg = parseRgba(color);
  const mix = (f: number, b: number) => f * fg.a + b * (1 - fg.a);
  return { r: mix(fg.r, bg.r), g: mix(fg.g, bg.g), b: mix(fg.b, bg.b) };
}

const toHex = (v: number) =>
  Math.round(Math.max(0, Math.min(1, v)) * 255)
    .toString(16)
    .padStart(2, '0')
    .toUpperCase();

/**
 * `color` (which may carry alpha — `rgba(...)`, `oklch(... / 10%)`) laid
 * over an opaque `background`, as the `#RRGGBB` a viewer actually sees.
 * Use it to measure a translucent wash, then measure text on the result:
 * `contrastRatio(text, compositeOver(wash, surface))`. Throws if
 * `background` is itself translucent — the result would depend on what is
 * under it.
 */
export function compositeOver(color: string, background: string): string {
  const { r, g, b } = compositeRgb(color, background);
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function relativeLuminance({ r, g, b }: RGB): number {
  const lin = (v: number) =>
    v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/**
 * WCAG contrast of `foreground` on `background`. A translucent foreground is
 * composited over the background first; the background must be opaque
 * (composite it onto its own surface with {@link compositeOver}).
 */
export function contrastRatio(foreground: string, background: string): number {
  const lf = relativeLuminance(compositeRgb(foreground, background));
  const lb = relativeLuminance(parseColor(background));
  const [lighter, darker] = lf > lb ? [lf, lb] : [lb, lf];
  return (lighter + 0.05) / (darker + 0.05);
}

/** White label text — the light half of {@link readableTextColor}. */
export const LABEL_TEXT_LIGHT = '#FFFFFF';
/**
 * Near-black label text — the dark half of {@link readableTextColor}. Not
 * pure black, which reads harsher than the rest of the chrome. The price
 * is a slightly lower contrast floor than pure black would give; see
 * {@link readableTextColor}.
 */
export const LABEL_TEXT_DARK = '#1A1A1A';

/**
 * Pick the text color — near-black or white — with the higher WCAG
 * contrast against `background`. For text set on a color chosen at
 * runtime, such as a collaborator's name tag on their peer color: the
 * peer palettes are mostly light pastels, where white text measures
 * 1.4–2.8:1.
 *
 * What this guarantees is the better of the two, not WCAG AA: the result
 * measures at least ~4.17:1 on any background, and at least 4.5:1 except
 * for mid-tones with relative luminance in ~0.18–0.22 (e.g. `#777777`,
 * 4.48:1), where neither near-black nor white reaches AA. A caller that
 * needs AA must keep its backgrounds out of that band — the peer palettes
 * do, which their own tests assert.
 *
 * Accepts opaque `#RRGGBB`, `oklch(...)` and `rgb()`/`rgba()`. A translucent
 * color has no single luminance without the surface under it, so it — like
 * any other format — returns white, the color the call sites used before,
 * rather than throwing mid-paint.
 */
export function readableTextColor(background: string): string {
  let bg: RGB;
  try {
    const { a, ...rgb } = parseRgba(background);
    if (a < 1) return LABEL_TEXT_LIGHT;
    bg = rgb;
  } catch {
    return LABEL_TEXT_LIGHT;
  }
  const lb = relativeLuminance(bg);
  const ld = relativeLuminance(hexToRgb(LABEL_TEXT_DARK));
  // Both are true WCAG ratios (lighter over darker). White's luminance is
  // 1, so it is always the lighter side; near-black is the darker side
  // except on a background darker than itself, where white wins anyway.
  const whiteContrast = 1.05 / (lb + 0.05);
  const darkContrast = (Math.max(lb, ld) + 0.05) / (Math.min(lb, ld) + 0.05);
  return darkContrast > whiteContrast ? LABEL_TEXT_DARK : LABEL_TEXT_LIGHT;
}
