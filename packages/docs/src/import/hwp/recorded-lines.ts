/**
 * Lines that end a hair away from where Hangul ended them.
 *
 * Hangul takes a syllable that is up to 0.3 px too wide for one line and leaves
 * out the same for another, by a rounding its files do not tell. They do record
 * where each line starts. Where the layout has other lines and moving the right
 * edge by a hair gives those of the record, the paragraph gets that edge.
 */
import type { Block } from '../../model/types.js';
import { withTextIndents } from '../../model/list-geometry.js';
import { layoutBlock } from '../../view/layout.js';
import { advanceWidth, type TextMeasurer } from '../../view/measurer.js';

/** How far (px) the right edge may move, and by what steps. */
const MAX_NUDGE = 0.5;
const STEPS = 10;
/** A longer paragraph is left alone: it may be laid out some 20 times. */
const MAX_LENGTH = 5000;
/** Characters laid out for one document, a second or two; the paragraphs after that keep their edge. */
const MAX_LAID_OUT = 300_000;
/** What a paragraph costs besides its text, in characters. */
const PARAGRAPH_COST = 20;

/**
 * Two faces no glyph of which is as wide in the other: lines that are the same
 * in both follow from the widths the document has itself.
 */
const recordMeasurers = (): readonly TextMeasurer[] => [0.55, 0.6].map((em) => ({
  measureWidth: (text, font) => {
    let glyphs = 0;
    for (const char of text) glyphs += char === ' ' ? 0.25 : char >= '\u1100' ? em + 0.35 : em;
    return advanceWidth(glyphs * font.size, text, font);
  },
}));

/** What the paragraphs of one document share. */
export interface RecordFit {
  measurers: readonly TextMeasurer[];
  /** What may still be laid out. */
  left: number;
}

export const recordFit = (left = MAX_LAID_OUT): RecordFit => ({ measurers: recordMeasurers(), left });

/** What a file records of the lines of a paragraph: where they start in its text, or only how many they are. */
export type RecordedLines = readonly number[] | number;

/** The same of `block` laid out with `measurer`. */
function linesOf(block: Block, width: number, measurer: TextMeasurer, count: boolean): string {
  const before: number[] = [];
  const length = block.inlines.reduce((at, { text }) => {
    before.push(at);
    return at + text.length;
  }, 0);
  const lines = layoutBlock(withTextIndents(block), measurer, width);
  // The only line without a run is the one after a line break at the end.
  return count ? String(lines.length) : lines.map(({ runs: [run] }) => (run ? before[run.inlineIndex] + run.charStart : length)).join();
}

/** Move the right edge of `block`, laid out `width` px wide, where that gives it the lines of the record. */
export function fitToRecord(block: Block, record: RecordedLines, width: number, fit: RecordFit): void {
  const { style } = block;
  const [one, other] = fit.measurers;
  if (!style.hangulWidths || style.oneLine) return;
  const length = block.inlines.reduce((sum, { text }) => sum + text.length, 0);
  if (length > MAX_LENGTH || fit.left <= 0) return;
  const count = typeof record === 'number';
  // Not a record of this text.
  if (!count && record.some((start, i) => (i === 0 ? start !== 0 : start <= record[i - 1]) || start > length)) return;
  const recorded = String(record);
  const own = style.marginRight ?? 0;
  const lines = (nudge: number, measurer: TextMeasurer) => {
    fit.left -= length + PARAGRAPH_COST;
    return linesOf({ ...block, style: { ...style, marginRight: own + nudge } }, width, measurer, count);
  };
  const now = lines(0, one);
  if (now === recorded) return;
  const step = MAX_NUDGE / STEPS;
  // Most differ for another reason, which moving the edge all the way tells at once.
  const sides = [-1, 1].filter((sign) => lines(sign * MAX_NUDGE, one) !== now);
  const matches = (nudge: number) => lines(nudge, one) === recorded && lines(nudge, other) === recorded;
  for (let k = 1; k <= STEPS; k++) {
    for (const sign of sides) {
      if (!matches(sign * k * step)) continue;
      // A step further where that holds too, not to stand on the edge.
      const steps = k < STEPS && matches(sign * (k + 1) * step) ? k + 1 : k;
      style.marginRight = Math.round((own + sign * steps * step) * 100) / 100;
      return;
    }
  }
}
