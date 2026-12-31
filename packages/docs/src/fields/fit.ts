import type { InlineStyle } from '../model/types.js';
import type { FillMeasure } from './fill-measure.js';
import type { SlotPlace } from './field-states.js';
import { isBlank } from './line-reader.js';

/** One way to write a value: the whole text of its gap, and its size. */
export interface Variant {
  text: string;
  fontSize: number;
}

/** A value in one gap, with the ways to write it, best first. */
export interface FitUnit {
  field: string;
  part?: string;
  slot: SlotPlace;
  variants: Variant[];
  /** How much wider the value is than its gap, in points; an estimate. */
  excess: number;
  /** Index of the variant in use; -1 leaves the gap blank. */
  at: number;
}

export interface Overflow {
  unit: FitUnit;
  /** Height in px over its row; absent when it runs onto another page. */
  height?: number;
}

const BLANK = -1;
const SMALLEST_PT = 6;
const SMALLEST_PERCENT = 60;
const STEP_PERCENT = 5;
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
  for (let percent = 100 - STEP_PERCENT; percent >= SMALLEST_PERCENT; percent -= STEP_PERCENT) {
    // Rounded up to 0.1 pt, so it is never under the limit.
    const size = Math.ceil((line.fontSize * percent) / 10 - 1e-6) / 10;
    if (size < SMALLEST_PT) break;
    add(tight, size);
  }
  return { variants, excess: width - room };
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
  if (allowOverflow && overflows.length > 0) return { overflows, pages: measure().pages };
  const inOrder = [...units.filter(({ slot }) => slot.place.rows), ...units.filter(({ slot }) => !slot.place.rows)];
  const morePages = (now: FillMeasure, base: FillMeasure): number => Math.max(0, now.pages - base.pages);
  if (morePages(measure(), blank) > 0) {
    run([search(inOrder, blank, morePages, allowOverflow, (unit) => overflows.push({ unit }))], measure);
  }
  return { overflows, pages: measure().pages };
}

function remember(units: FitUnit[], layout: Measure): Measure {
  const seen = new Map<string, FillMeasure>();
  return () => {
    const key = units.map((unit) => unit.at).join();
    let result = seen.get(key);
    if (!result) seen.set(key, (result = layout()));
    return result;
  };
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
    } else {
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
