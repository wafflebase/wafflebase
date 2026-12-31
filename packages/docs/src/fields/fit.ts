import type { InlineStyle } from '../model/types.js';
import type { FillMeasure } from './fill-measure.js';
import { cutAt } from './answer-words.js';
import type { AnswerWord, Cut } from './answer-words.js';
import type { SlotPlace } from './field-states.js';
import { isBlank } from './line-reader.js';

/** One way to write a value: the whole text of its gap, and its size. */
export interface Variant {
  text: string;
  fontSize: number;
  /** Set where the letters are narrower than the form has them. */
  charScale?: number;
}

/** A value in one gap, with the ways to write it, best first. */
export interface FitUnit {
  field: string;
  part?: string;
  slot: SlotPlace;
  value: string;
  /** The parts of the value that are to stay on one line. */
  words: AnswerWord[];
  variants: Variant[];
  /** Further ways, only for a value whose words are cut at every size. */
  narrow: Variant[];
  /** How much wider the value is than its gap, in points; an estimate. */
  excess: number;
  /** Index of the variant in use; -1 leaves the gap blank. */
  at: number;
  /** Numbers and Latin words of its paragraph are kept whole. */
  keepWords?: boolean;
}

export interface Overflow {
  unit: FitUnit;
  /** Height in px over its row; absent when it runs onto another page. */
  height?: number;
  /** It fits, but a number or word of it would be cut in two. */
  cut?: boolean;
}

const BLANK = -1;
const SMALLEST_PT = 6;
const SMALLEST_PERCENT = 60;
const STEP_PERCENT = 5;
const NARROWEST_PERCENT = 70;
/** Two fonts of one size can differ this much in line height, px. */
const TOLERANCE = 0.5;

/** The ways to write `value` into a gap: as is, with less space, then smaller. */
export function writeVariants(slot: SlotPlace, value: string, isMark: boolean): { variants: Variant[]; excess: number } {
  const { line, gap, place, blank } = slot;
  const style = styleOf(slot);
  const gapSize = style.fontSize ?? line.fontSize;
  const space = Math.max(1, widthOf(' ', gapSize, style));
  const room = widthOf(blank, gapSize, style);
  const width = widthOf(value, line.fontSize, style);
  const before = gap.start > 0;
  const after = gap.end < place.text.length;
  const least = isMark ? '' : ' ';
  const tight = { lead: before && /^\s/.test(blank) ? least : '', trail: after && /\s$/.test(blank) ? least : '' };

  let full = tight;
  if (blank.includes('\t')) {
    // What follows stands at a tab stop, so the last tab stays behind the value.
    const cut = after ? blank.lastIndexOf('\t') : blank.length;
    full = { lead: (before || after) && cut > 0 ? blank.slice(0, cut) : tight.lead, trail: blank.slice(cut) };
    tight.lead = full.lead;
    tight.trail = full.trail;
  } else if (!isBlank(blank)) {
    full = {
      lead: before || after ? blank.slice(0, blank.length - blank.trimStart().length) : '',
      trail: after ? blank.slice(blank.trimEnd().length) : '',
    };
  } else if (after && blank !== '') {
    // Take the value's width out of the gap, so the text after it stays put.
    const count = Math.max(tight.lead.length + tight.trail.length, Math.floor((room - width) / space));
    const lead = before ? Math.floor(count / 2) : count - tight.trail.length;
    full = { lead: ' '.repeat(lead), trail: ' '.repeat(count - lead) };
  }

  const variants: Variant[] = [];
  const add = ({ lead, trail }: { lead: string; trail: string }, fontSize: number): void => {
    const text = lead + value + trail;
    const last = variants[variants.length - 1];
    if (last?.text !== text || last.fontSize !== fontSize) variants.push({ text, fontSize });
  };
  add(full, line.fontSize);
  add(tight, line.fontSize);
  for (const size of smallerSizes(line.fontSize)) add(tight, size);
  return { variants, excess: width - room };
}

function smallerSizes(fontSize: number): number[] {
  const sizes: number[] = [];
  for (let percent = 100 - STEP_PERCENT; percent >= SMALLEST_PERCENT; percent -= STEP_PERCENT) {
    // Rounded up to 0.1 pt, so it is never under the limit.
    const size = Math.ceil((fontSize * percent) / 10 - 1e-6) / 10;
    if (size < SMALLEST_PT) break;
    sizes.push(size);
  }
  return sizes;
}

/** The smallest way to write a value with its letters narrower still. */
export function narrowVariants(slot: SlotPlace, variants: Variant[]): Variant[] {
  const smallest = variants[variants.length - 1];
  const scale = ownScale(slot) ?? styleOf(slot).charScale ?? 1;
  const narrow: Variant[] = [];
  for (let percent = 100 - STEP_PERCENT; percent >= NARROWEST_PERCENT; percent -= STEP_PERCENT) {
    narrow.push({ ...smallest, charScale: Math.round(scale * percent) / 100 });
  }
  return narrow;
}

/**
 * The width of letters to go back to where an earlier value may have been
 * narrowed: that of the paragraph's other text. Nothing when it was not.
 */
export function ownScale(slot: SlotPlace): number | undefined {
  const { line, gap, place } = slot;
  const { fontSize, charScale } = styleOf(slot);
  if (isBlank(gap.text) || charScale === undefined || charScale >= 1) return undefined;
  if (fontSize === undefined || fontSize > Math.min(line.fontSize, ...smallerSizes(line.fontSize))) return undefined;
  let pos = 0;
  for (const { text, style } of place.block.inlines) {
    const outside = pos + text.length <= gap.start || pos >= gap.end;
    pos += text.length;
    if (outside && text !== '') return style.charScale ?? 1;
  }
  return 1;
}

function styleOf({ place, gap }: SlotPlace): InlineStyle {
  let pos = 0;
  for (const { text, style } of place.block.inlines) {
    pos += text.length;
    if (pos > gap.start) return style;
  }
  return place.block.inlines[place.block.inlines.length - 1]?.style ?? {};
}

/** Hangul's fixed-pitch faces (바탕체, DotumChe) and the web's. */
const FIXED_PITCH = /체$|Che$|Mono|Coding|Courier/;

/**
 * Rough width in points. It only decides how much of the gap's space to use;
 * whether a value fits is measured.
 */
function widthOf(text: string, fontSize: number, style: InlineStyle): number {
  const fixed = FIXED_PITCH.test(style.fontFamily ?? '');
  let width = 0;
  for (const char of text) {
    const isSpace = char === ' ' || char === '\u00A0';
    let em = 1;
    if (isSpace || /[!-~]/.test(char)) {
      if (fixed) em = 0.5;
      else if (isSpace) em = 0.25;
      else em = /[!'(),./:;|-]/.test(char) ? 0.3 : 0.55;
    }
    width += em * fontSize * (style.charScale ?? 1) + (style.letterSpacing ?? 0) + (isSpace ? (style.wordSpacing ?? 0) : 0);
  }
  return width;
}

/** What is in the gap of a unit now. */
export function textOf({ slot, variants, at }: FitUnit): string {
  return variants[at]?.text ?? slot.blank;
}

/** How many characters the text in the gap has before the value. */
export function leadOf(unit: FitUnit): number {
  const text = textOf(unit);
  return text.length - text.trimStart().length;
}

/** Lays out the document with every unit at its `at`. */
type Measure = () => FillMeasure;

/**
 * Pick a variant for every unit so that no table row and no page is added,
 * and leave it in `at`. What cannot fit comes back; its gap stays blank, or
 * takes the value at full size when that is allowed.
 *
 * A layout takes tens of milliseconds. Two settle the usual case, where
 * everything fits. Rows of one table do not affect each other's height, so the
 * rows that grew are searched side by side. A row holds the tables in its
 * cells, so the innermost tables are settled first.
 */
export function fitUnits(
  units: FitUnit[],
  allowOverflow: boolean,
  layout: Measure,
  startOf: (unit: FitUnit) => number,
): { overflows: Overflow[]; pages: number } {
  if (units.length === 0) return { overflows: [], pages: layout().pages };
  // The value that is longest for its gap comes last, and so takes the blame.
  units = [...units].sort((a, b) => a.excess - b.excess);
  const measure = remember(units, layout);
  const put = (at: number): void => units.forEach((unit) => (unit.at = at));
  put(BLANK);
  const blank = measure();
  put(0);
  const full = measure();
  const overflows: Overflow[] = [];

  const depths = [...new Set(units.filter(({ slot }) => slot.place.rows).map(({ slot }) => slot.place.depth))].sort((a, b) => b - a);
  depths.forEach((depth, i) => {
    const level = units.filter(({ slot }) => slot.place.depth === depth);
    let [low, high] = [blank, full];
    if (i > 0) {
      // What an inner table was allowed to grow by is not this level's doing.
      level.forEach((unit) => (unit.at = BLANK));
      low = measure();
      level.forEach((unit) => (unit.at = 0));
      high = measure();
    }
    const searches = rowGroups(level)
      .map(({ units: members, from, to }) => {
        const over = (now: FillMeasure, base: FillMeasure): number => {
          let most = 0;
          for (let row = from; row <= to; row++) most = Math.max(most, now.rowHeights[row] - base.rowHeights[row]);
          return most > TOLERANCE ? most : 0;
        };
        return over(high, low) > 0
          ? search(members, low, over, allowOverflow, (unit, height) => overflows.push({ unit, height }))
          : undefined;
      })
      .filter((group) => group !== undefined);
    run(searches, measure);
  });

  // Outside tables a value may take more lines, but no more pages. Rows that
  // each grew by less than the tolerance can add a page too.
  const inOrder = [...units.filter(({ slot }) => slot.place.rows), ...units.filter(({ slot }) => !slot.place.rows)];
  const morePages = (now: FillMeasure, base: FillMeasure): number => Math.max(0, now.pages - base.pages);
  if (!(allowOverflow && overflows.length > 0) && morePages(measure(), blank) > 0) {
    run([search(inOrder, blank, morePages, allowOverflow, (unit) => overflows.push({ unit }))], measure);
  }
  for (const unit of keepWhole(units, measure, startOf)) {
    overflows.push({ unit, cut: true });
    unit.at = allowOverflow ? unit.at : BLANK;
  }
  return { overflows, pages: measure().pages };
}

function remember(units: FitUnit[], layout: Measure): Measure {
  const seen = new Map<string, FillMeasure>();
  return () => {
    const key = units.map((unit) => `${unit.at}${unit.keepWords ? 'w' : ''}`).join();
    let result = seen.get(key);
    if (!result) seen.set(key, (result = layout()));
    return result;
  };
}

/** A line end that only looks bad is worth this much of the size of an answer. */
const LEAST_FOR_LOOKS = 0.8;

/**
 * Keep the numbers and Latin words of the values on one line each. First a line
 * may end only between words, which moves a word to the next line where there is
 * one; where that needs a line more than there was, or the word is wider than
 * the line, the value is set smaller, and at last narrower. Returns the units that no size helps;
 * they are left as they were.
 */
function keepWhole(units: FitUnit[], measure: Measure, startOf: (unit: FitUnit) => number): FitUnit[] {
  const cutOf = (unit: FitUnit, { lines }: FillMeasure): Cut | undefined => {
    if (unit.at === BLANK || unit.words.length === 0) return undefined;
    const from = startOf(unit);
    const cuts = (lines.get(unit.slot.line.block) ?? []).slice(1).map(({ start }) => cutAt(unit.value, unit.words, start - from));
    return cuts.find((cut) => cut === 'inside') ?? cuts.find((cut) => cut !== undefined);
  };

  const fitted = measure();
  const grew = ({ slot: { place } }: FitUnit, { rowHeights, pages }: FillMeasure): boolean => {
    if (pages > fitted.pages) return true;
    if (!place.rows) return false;
    for (let row = place.rows[0]; row <= place.rows[1]; row++) if (rowHeights[row] - fitted.rowHeights[row] > TOLERANCE) return true;
    return false;
  };
  /** Of each unit in work: where it began, and the first size at which only spaces are cut. */
  const open = new Map<FitUnit, { from: number; second?: number; cut: Cut }>();
  const failed: FitUnit[] = [];
  const done = new Set<FitUnit>();
  for (;;) {
    const now = measure();
    let moved = false;
    for (const unit of units) {
      if (done.has(unit)) continue;
      const cut = cutOf(unit, now);
      let state = open.get(unit);
      const over = state !== undefined && grew(unit, now);
      if (!cut && !over) continue;
      moved = true;
      if (!state) {
        open.set(unit, (state = { from: unit.at, cut: cut! }));
        if (cut === 'inside') {
          unit.variants = [...unit.variants, ...unit.narrow];
          unit.keepWords = true;
          continue;
        }
      }
      if (cut === 'at a space' && !over) state.second ??= unit.at;
      const next = unit.variants[unit.at + 1];
      const tooSmall = (): boolean => next.fontSize < unit.slot.line.fontSize * LEAST_FOR_LOOKS;
      // Only a word cut in two is worth any size.
      if (next && !(state.second !== undefined && tooSmall())) {
        unit.at++;
        continue;
      }
      done.add(unit);
      if (state.second !== undefined) {
        unit.at = state.second;
      } else {
        unit.at = state.from;
        unit.keepWords = false;
        if (state.cut === 'inside') failed.push(unit);
      }
    }
    if (!moved) return failed;
  }
}

/** Units whose rows overlap, as those of a merged cell and of the rows it spans. */
function rowGroups(units: FitUnit[]): { units: FitUnit[]; from: number; to: number }[] {
  const groups: { units: FitUnit[]; from: number; to: number }[] = [];
  const inTables = units.flatMap((unit) => (unit.slot.place.rows ? [{ unit, rows: unit.slot.place.rows }] : []));
  inTables.sort((a, b) => a.rows[0] - b.rows[0]);
  for (const { unit, rows } of inTables) {
    const last = groups[groups.length - 1];
    if (last && rows[0] <= last.to) {
      last.units.push(unit);
      last.to = Math.max(last.to, rows[1]);
    } else {
      groups.push({ units: [unit], from: rows[0], to: rows[1] });
    }
  }
  for (const group of groups) group.units.sort((a, b) => a.excess - b.excess);
  return groups;
}

type Search = Generator<void, void, FillMeasure>;

/** Each search sets its own units, then all of them share one layout. */
function run(searches: Search[], measure: Measure): void {
  let open = searches.filter((step) => !step.next().done);
  while (open.length > 0) {
    const result = measure();
    open = open.filter((step) => !step.next(result).done);
  }
}

/**
 * Settle units that are known to run over together. Finds the first one that
 * runs over with those before it, shrinks it until it fits, and goes on.
 */
function* search(
  units: FitUnit[],
  base: FillMeasure,
  over: (now: FillMeasure, base: FillMeasure) => number,
  allowOverflow: boolean,
  report: (unit: FitUnit, by: number) => void,
): Search {
  const settled = units.map((unit) => unit.at);
  const show = (count: number): void => units.forEach((unit, i) => (unit.at = i < count ? settled[i] : BLANK));

  /**
   * Short answers on one line may each fit alone and not together: set all of
   * them smaller, up to `last`. Tells whether that was enough.
   */
  function* shrinkLine(last: number, count: number): Generator<void, boolean, FillMeasure> {
    const { block } = units[last].slot.line;
    const line = units.flatMap((unit, i) => (i <= last && settled[i] !== BLANK && unit.slot.line.block === block ? [i] : []));
    if (line.length < 2) return false;
    const at = (i: number, size: number): number => Math.max(settled[i], Math.min(size, units[i].variants.length - 1));
    let large = -1;
    let small = Math.max(...line.map((i) => units[i].variants.length));
    const smallest = small - 1;
    while (small - large > 1) {
      const middle = (large + small) >> 1;
      show(count);
      for (const i of line) units[i].at = at(i, middle);
      if (over(yield, base) > 0) large = middle;
      else small = middle;
    }
    if (small <= smallest) for (const i of line) settled[i] = at(i, small);
    show(count);
    if (small > smallest) units[last].at = units[last].variants.length - 1;
    return small <= smallest;
  }

  let done = 0;
  while (done < units.length) {
    let fits = done;
    let tooMany = units.length;
    while (tooMany - fits > 1) {
      const middle = (fits + tooMany) >> 1;
      show(middle);
      if (over(yield, base) > 0) tooMany = middle;
      else fits = middle;
    }

    const unit = units[fits];
    show(tooMany);
    let tooBig = settled[fits];
    let small = unit.variants.length;
    let by = 0;
    while (small - tooBig > 1) {
      const middle = (tooBig + small) >> 1;
      unit.at = middle;
      const more = over(yield, base);
      if (more > 0) {
        tooBig = middle;
        by = more;
      } else {
        small = middle;
      }
    }
    if (small < unit.variants.length) {
      settled[fits] = small;
    } else if (!(yield* shrinkLine(fits, tooMany))) {
      if (by === 0) by = over(yield, base);
      settled[fits] = allowOverflow ? 0 : BLANK;
      report(unit, by);
      if (allowOverflow) {
        // The row is this high now; only what adds to it counts from here on.
        show(tooMany);
        base = yield;
      }
    }

    done = tooMany;
    show(units.length);
    if (done < units.length && over(yield, base) === 0) return;
  }
}
