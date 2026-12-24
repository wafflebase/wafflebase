import type { Block } from '@wafflebase/docs';

/** How an animation cuts a paragraph up. */
export type TextUnit = 'word' | 'letter';

/** A longer paragraph moves as one. */
const MAX_UNITS = 2000;

let segmenter: Intl.Segmenter | undefined;

export function paragraphText(block: Pick<Block, 'inlines'>): string {
  return (block.inlines ?? []).map((i) => i.text ?? '').join('');
}

/**
 * The words or letters of a paragraph as `[start, end)` offsets into its text.
 * White space belongs to none. One range for a text with too many.
 */
export function textUnits(text: string, by: TextUnit): Array<readonly [start: number, end: number]> {
  const out: Array<readonly [number, number]> = [];
  if (by === 'word') {
    for (const m of text.matchAll(/\S+/g)) out.push([m.index, m.index + m[0].length]);
  } else if (text.length <= MAX_UNITS * 4) {
    segmenter ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    for (const { segment, index } of segmenter.segment(text)) {
      if (segment.trim()) out.push([index, index + segment.length]);
    }
  } else {
    return [[0, text.length]];
  }
  return out.length > MAX_UNITS ? [[0, text.length]] : out;
}
