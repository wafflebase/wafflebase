import { semantic } from '@wafflebase/core/tokens';
import { CHART_FIXED_PALETTES } from '../model/workbook/chart-options';

/**
 * The automatic colors of a chart, as `#rrggbb`. The editor leaves both steps
 * to the browser: theme colors are CSS, and those past the end of a palette a
 * `color-mix(in oklab, …)`. A file is printed and shared, so it takes the light
 * theme.
 */

const { chart1, chart2, chart3, chart4, chart5 } = semantic.light;
const DefaultPalette = [chart1, chart2, chart3, chart4, chart5];
/** How often a palette is gone through before colors repeat. */
const Rounds = 11;

type Lab = [l: number, a: number, b: number];

const toLinear = (c: number) =>
  c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
const fromLinear = (c: number) =>
  c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;

export const channels = (hex: string): number[] =>
  [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));

const toHex = (parts: readonly number[]): string =>
  `#${parts
    .map((c) =>
      Math.min(255, Math.max(0, Math.round(c))).toString(16).padStart(2, '0'),
    )
    .join('')}`;

function toLab(color: string): Lab | undefined {
  const oklch = /^oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)$/.exec(color);
  if (oklch) {
    const [l, chroma, hue] = oklch.slice(1).map(Number);
    const angle = (hue * Math.PI) / 180;
    return [l, chroma * Math.cos(angle), chroma * Math.sin(angle)];
  }
  if (!/^#[0-9a-f]{6}$/i.test(color)) return undefined;
  const [r, g, b] = channels(color).map((c) => toLinear(c / 255));
  const long = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const medium = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const short = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * long + 0.793617785 * medium - 0.0040720468 * short,
    1.9779984951 * long - 2.428592205 * medium + 0.4505937099 * short,
    0.0259040371 * long + 0.7827717662 * medium - 0.808675766 * short,
  ];
}

function fromLab([l, a, b]: Lab): string {
  const long = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const medium = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const short = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return toHex(
    [
      4.0767416621 * long - 3.3077115913 * medium + 0.2309699292 * short,
      -1.2684380046 * long + 2.6097574011 * medium - 0.3413193965 * short,
      -0.0041960863 * long - 0.7034186147 * medium + 1.707614701 * short,
    ].map((c) => fromLinear(c) * 255),
  );
}

/**
 * The color at `index` of a palette, by the rule of the editor's
 * `getSeriesColor`, which draws a name it does not know as the default one.
 */
export function paletteColor(index: number, name?: string): string | undefined {
  const colors =
    name === 'warm' || name === 'cool'
      ? CHART_FIXED_PALETTES[name]
      : DefaultPalette;
  const lab = toLab(colors[index % colors.length]);
  if (!lab) return undefined;
  const round = Math.floor(index / colors.length) % Rounds;
  if (round === 0) return fromLab(lab);
  const share = (82 - 12 * Math.ceil(round / 2)) / 100;
  const white = round % 2 === 1 ? 1 - share : 0;
  return fromLab([lab[0] * share + white, lab[1] * share, lab[2] * share]);
}

/** Black or white, whichever is easier to read on `hex`. */
export function readableOn(hex: string): string {
  const [r, g, b] = channels(hex).map((c) => toLinear(c / 255));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? '#000000' : '#ffffff';
}

/** `share` of `over`, the rest `under`. */
export function mixColors(under: string, over: string, share: number): string {
  const [a, b] = [channels(under), channels(over)];
  return toHex(a.map((c, i) => c + (b[i] - c) * share));
}
