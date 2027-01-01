import type { InlineStyle } from '../model/types.js';
import type { FillLine, FillMeasure } from './fill-measure.js';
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
    full = padding(slot, Math.max(tight.lead.length + tight.trail.length, Math.floor((room - width) / space)), tight.trail.length);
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

/** `count` spaces around a value: on both sides of it behind a label, else before it. */
function padding({ gap }: SlotPlace, count: number, trail: number): { lead: string; trail: string } {
  const lead = gap.start > 0 ? Math.floor(count / 2) : count - trail;
  return { lead: ' '.repeat(lead), trail: ' '.repeat(count - lead) };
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
  // Of the value: the spaces before it keep the form's own style.
  const { fontSize, charScale } = styleOf(slot, gap.start + gap.text.length - gap.text.trimStart().length);
  if (isBlank(gap.text) || charScale === undefined || charScale >= 1) return undefined;
  if (fontSize === undefined || fontSize > Math.min(line.fontSize, ...smallerSizes(line.fontSize))) return undefined;
  let pos = 0;
  let widest: number | undefined;
  for (const { text, style } of place.block.inlines) {
    // A run may go on into the gap: the spaces beside a value have the style of the text there.
    const outside = pos < gap.start || pos + text.length > gap.end;
    pos += text.length;
    // Text as small and narrow as this may be another narrowed value.
    const narrowed = style.charScale !== undefined && style.charScale < 1 && (style.fontSize ?? line.fontSize) <= fontSize;
    if (!outside || text === '') continue;
    if (!narrowed) return style.charScale ?? 1;
    widest = Math.max(widest ?? 0, style.charScale!);
  }
  // Or a small label that the form itself has narrow, which an answer is not wider than.
  return widest ?? 1;
}

function styleOf({ place, gap }: SlotPlace, at = gap.start): InlineStyle {
  let pos = 0;
  for (const { text, style } of place.block.inlines) {
    pos += text.length;
    if (pos > at) return style;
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
function leadOf(unit: FitUnit): number {
  const text = textOf(unit);
  return text.length - text.trimStart().length;
}

/** Where the lines of its paragraph cut a word of the value of a unit, and how. */
function cutsOf(unit: FitUnit, { lines }: FillMeasure, startOf: (unit: FitUnit) => number): (Cut | undefined)[] {
  if (unit.at === BLANK) return [];
  const from = startOf(unit) + leadOf(unit);
  return (lines.get(unit.slot.line.block) ?? []).slice(1).map(({ start }) => cutAt(unit.value, unit.words, start - from));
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
  const blankStarts = new Map(units.map((unit) => [unit, startOf(unit)]));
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
  for (const unit of keepWhole(units, blank, measure, startOf)) {
    overflows.push({ unit, cut: true });
    unit.at = allowOverflow ? unit.at : BLANK;
  }
  keepPlaces(units, blank, blankStarts, measure, startOf);
  return { overflows, pages: measure().pages };
}

/** What a person signs or seals beside; it goes with the name. */
const SEAL = /서명|날인|\(\s*인\s*\)|[㊞印]/;
/** Any other line end that only looks bad is worth this much of the size of an answer. */
const LEAST_FOR_LOOKS = 0.85;
/** A long number is parted at a hyphen before it is set smaller than this, in pt. */
const LEAST_FOR_HYPHEN_PT = 7.5;
/** Px by which the form's words may be off their place before their spaces are changed. */
const VISIBLE_SHIFT = 4;

/** The form's own words behind the gap of a unit, on the same paragraph. */
function wordsBehind({ slot: { gap, place } }: FitUnit): string {
  return place.text.slice(gap.end).trim();
}

/**
 * Take from the spaces beside each value what it measures, so that the form's
 * words behind the gap stand where they did. The widths that `writeVariants`
 * goes by are estimates, and a value wider than its gap can be made up for in
 * the next gap of the line, unless there the line grows to the left. A paragraph
 * where no word moved visibly, or where this does not help, is left as it is.
 */
function keepPlaces(
  units: FitUnit[],
  blank: FillMeasure,
  blankStarts: Map<FitUnit, number>,
  measure: Measure,
  startOf: (unit: FitUnit) => number,
): void {
  const before = measure();
  const starts = new Map(units.map((unit) => [unit, startOf(unit)]));
  const cutCount = (unit: FitUnit, now: FillMeasure): number => cutsOf(unit, now, startOf).filter((cut) => cut !== undefined).length;
  const cutsBefore = new Map(units.map((unit) => [unit, cutCount(unit, before)]));
  /** How far the words of the form right before and behind the gaps of `members` are from their places. */
  const shifts = (members: FitUnit[], now: FillMeasure): number[] =>
    members.flatMap((unit) => {
      const { slot } = unit;
      const { block } = slot.line;
      const [from, start] = [blankStarts.get(unit)!, startOf(unit)];
      const [was, is] = [blank.lines.get(block) ?? [], now.lines.get(block) ?? []];
      const moved = (old: number, own: number): number => Math.abs(xOf(is, own) - xOf(was, old));
      return [
        ...(slot.gap.start > 0 ? [moved(from, start)] : []),
        ...(wordsBehind(unit) === '' ? [] : [moved(from + slot.blank.length, start + textOf(unit).length)]),
      ];
    });
  const sum = (values: number[]): number => values.reduce((total, value) => total + value, 0);
  const shiftBefore = new Map<string, number>();
  const changed = new Map<FitUnit, Variant[]>();
  const blocks = new Map<string, FitUnit[]>();
  for (const unit of units) {
    const { block } = unit.slot.line;
    blocks.set(block, [...(blocks.get(block) ?? []), unit]);
  }
  for (const [block, members] of blocks) {
    members.sort((a, b) => a.slot.gap.start - b.slot.gap.start);
    const was = blank.lines.get(block) ?? [];
    const now = before.lines.get(block) ?? [];
    const { alignment = 'left' } = members[0].slot.place.block.style;
    // Of a line whose start moved too, or one spread to its width, no place is known.
    if (was.length === 0 || was.length !== now.length || (alignment === 'justify' && was.length > 1)) continue;
    if (Math.max(...shifts(members, before)) <= VISIBLE_SHIFT) continue;
    shiftBefore.set(block, sum(shifts(members, before)));
    const fromLeft = alignment === 'left' || alignment === 'justify';
    let added = 0;
    for (const unit of members) {
      const { slot } = unit;
      if (unit.at === BLANK || !/^ +$/.test(slot.blank) || wordsBehind(unit) === '') continue;
      const from = blankStarts.get(unit)!;
      const text = textOf(unit);
      const old = placeOf(was, from, from + slot.blank.length);
      const start = starts.get(unit)!;
      const own = placeOf(now, start, start + text.length);
      if (!old || !own || old.line !== own.line || (old.line > 0 && members[0] !== unit)) continue;
      const space = (old.end - old.start) / slot.blank.length;
      if (!(space > 0)) continue;
      const short = (fromLeft ? old.end - own.end - added : old.end - old.start - own.end + own.start) / space;
      const least = unit.variants[unit.variants.length - 1].text.length - unit.value.length;
      const count = text.length - unit.value.length;
      // Rounded down behind the last gap, or the line could get longer than it was.
      const wanted = Math.max(least, count + (unit === members[members.length - 1] ? Math.floor(short + 0.01) : Math.round(short)));
      if (wanted === count) continue;
      const { lead, trail } = padding(slot, wanted, /\s$/.test(text) ? Math.min(1, least) : 0);
      changed.set(unit, unit.variants);
      unit.variants = unit.variants.map((variant, i) => (i === unit.at ? { ...variant, text: lead + unit.value + trail } : variant));
      added += (wanted - count) * space;
    }
  }
  if (changed.size === 0) return;

  const after = measure();
  for (const members of blocks.values()) {
    if (!members.some((unit) => changed.has(unit))) continue;
    const { line: { block }, place: { rows } } = members[0].slot;
    const grew = rows && after.rowHeights.slice(rows[0], rows[1] + 1).some((height, i) => height - before.rowHeights[rows[0] + i] > TOLERANCE);
    const better = sum(shifts(members, after)) < shiftBefore.get(block)!;
    const cuts = members.some((unit) => cutCount(unit, after) > cutsBefore.get(unit)!);
    if (better && !grew && !cuts && after.pages <= before.pages && after.lines.get(block)?.length === before.lines.get(block)?.length) continue;
    for (const unit of members) unit.variants = changed.get(unit) ?? unit.variants;
  }
}

/** Left edge of the character at `at`, in px; another line is a page away. */
function xOf(lines: FillLine[], at: number): number {
  const line = Math.max(0, lines.filter(({ start }) => start <= at).length - 1);
  const { start = 0, edges = [] } = lines[line] ?? {};
  return line * 1000 + (edges[Math.min(at - start, edges.length - 1)] ?? 0);
}

/** Where `[from, to)` stands, in px from the start of its line; nothing when it goes on to another. */
function placeOf(lines: FillLine[], from: number, to: number): { line: number; start: number; end: number } | undefined {
  const line = lines.findIndex(({ start, edges }) => from >= start && to < start + edges.length - 1);
  if (line < 0) return undefined;
  const { start, edges } = lines[line];
  return { line, start: edges[from - start] - edges[0], end: edges[to - start] - edges[0] };
}

function remember(units: FitUnit[], layout: Measure): Measure {
  const seen = new Map<string, FillMeasure>();
  return () => {
    const key = units.map((unit) => `${unit.at}${unit.keepWords ? 'w' : ''}${textOf(unit).length}`).join();
    let result = seen.get(key);
    if (!result) seen.set(key, (result = layout()));
    return result;
  };
}

/**
 * Keep the numbers and Latin words of the values on one line each. First a line
 * may end only between words, which moves a word to the next line where there is
 * one; where that needs a line more than there was, or the word is wider than
 * the line, the value is set smaller, and at last narrower. A value is also set
 * smaller where it would put the form's words behind the gap on another line,
 * "(서명 또는 인)" above all. Returns the units that no size helps; they are left
 * as they were.
 */
function keepWhole(units: FitUnit[], blank: FillMeasure, measure: Measure, startOf: (unit: FitUnit) => number): FitUnit[] {
  const cutOf = (unit: FitUnit, now: FillMeasure): Cut | undefined => {
    if (unit.at === BLANK) return undefined;
    const { block } = unit.slot.line;
    const own = now.lines.get(block) ?? [];
    const cuts = cutsOf(unit, now, startOf);
    const cut = cuts.find((found) => found === 'inside') ?? cuts.find((found) => found !== undefined);
    if (cut || own.length < 2 || blank.lines.get(block)?.length !== 1) return cut;
    return wordsBehind(unit) !== '' && !unit.value.includes('\n') ? 'at a space' : undefined;
  };

  /**
   * Whether the next variant is not one that makes letters too narrow. The
   * layout draws some words narrower by itself (`withHangulWidth`), and only it
   * knows by how much.
   */
  const canNarrow = (unit: FitUnit, { lines }: FillMeasure): boolean => {
    const [now, next] = [unit.variants[unit.at], unit.variants[unit.at + 1]];
    if (next?.charScale === undefined) return true;
    const from = startOf(unit) + leadOf(unit);
    const drawn = (lines.get(unit.slot.line.block) ?? []).flatMap(({ start, scales }) =>
      scales.filter((_, i) => start + i >= from && start + i < from + unit.value.length));
    const own = ownScale(unit.slot) ?? styleOf(unit.slot).charScale ?? 1;
    // The author's own width of letters is no narrowing.
    const least = (Math.min(...drawn) / own) * (next.charScale / (now.charScale ?? own));
    return least >= NARROWEST_PERCENT / 100 - 0.005;
  };

  const fitted = measure();
  const grew = ({ slot: { place } }: FitUnit, { rowHeights, pages }: FillMeasure): boolean => {
    if (pages > fitted.pages) return true;
    if (!place.rows) return false;
    for (let row = place.rows[0]; row <= place.rows[1]; row++) if (rowHeights[row] - fitted.rowHeights[row] > TOLERANCE) return true;
    return false;
  };
  /** Of each unit in work: where it began, and the first size at which lines end between words, and where. */
  const open = new Map<FitUnit, { from: number; second?: { at: number; cut: Cut }; cut: Cut }>();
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
      if (!state) open.set(unit, (state = { from: unit.at, cut: cut! }));
      if (cut === 'inside' && !unit.keepWords) {
        unit.variants = [...unit.variants, ...unit.narrow];
        unit.keepWords = true;
        // Lines end elsewhere now: begin again.
        unit.at = state.from;
        state.second = undefined;
        continue;
      }
      // A number in one piece is better than one parted at a hyphen.
      if (cut && cut !== 'inside' && !over && (!state.second || (state.second.cut === 'at a hyphen' && cut !== 'at a hyphen'))) {
        state.second = { at: unit.at, cut };
      }
      const next = canNarrow(unit, now) ? unit.variants[unit.at + 1] : undefined;
      const tooSmall = (): boolean => state.second!.cut === 'at a hyphen' ? next!.fontSize < LEAST_FOR_HYPHEN_PT
        : !SEAL.test(wordsBehind(unit)) && next!.fontSize < unit.slot.line.fontSize * LEAST_FOR_LOOKS;
      // Only a word cut in two is worth any size.
      if (next && !(state.second !== undefined && tooSmall())) {
        unit.at++;
        continue;
      }
      done.add(unit);
      if (state.second !== undefined) {
        unit.at = state.second.at;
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
