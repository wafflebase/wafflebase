/** Color rules of charts that the editor and the file writers share. */

/** How often a palette is gone through before colors repeat. */
const Rounds = 11;

/**
 * Which color of a palette of `size` the item at `index` takes, and how much of
 * it is left once mixed (in OKLab) with white or black. Past the end of a
 * palette the same hues come again, lighter and darker by turns, so that a sixth
 * series can be told from the first.
 */
export function chartPaletteStep(
  index: number,
  size: number,
): { slot: number; share: number; mix?: 'white' | 'black' } {
  const slot = index % size;
  const round = Math.floor(index / size) % Rounds;
  if (round === 0) return { slot, share: 1 };
  return {
    slot,
    share: (82 - 12 * Math.ceil(round / 2)) / 100,
    mix: round % 2 === 1 ? 'white' : 'black',
  };
}

/** The red, green and blue of a `#rrggbb`, from 0 to 255. */
export const hexChannels = (hex: string): number[] =>
  [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));

/** An sRGB channel from 0 to 1 as linear light. */
export const channelToLinear = (c: number): number =>
  c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;

/** `#rrggbb` of channels from 0 to 255, clamped. */
export const channelsToHex = (parts: readonly number[]): string =>
  `#${parts
    .map((c) =>
      Math.min(255, Math.max(0, Math.round(c))).toString(16).padStart(2, '0'),
    )
    .join('')}`;

/** Black or white, whichever is easier to read on `hex`. */
export function readableOn(hex: string): string {
  const [r, g, b] = hexChannels(hex).map((c) => channelToLinear(c / 255));
  // Where the contrast with black and with white is the same.
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? '#000000' : '#ffffff';
}

/** `share` of `over`, the rest `under`. */
export function mixColors(under: string, over: string, share: number): string {
  const [a, b] = [hexChannels(under), hexChannels(over)];
  return channelsToHex(a.map((c, i) => c + (b[i] - c) * share));
}
