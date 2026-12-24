/**
 * Bidirectional text: which way each character reads, and where that puts the
 * runs of a line. Only right-to-left paragraphs (`BlockStyle.rtl`) and hosts
 * that ask for it (`LayoutOptions.bidi`) use it; Docs does neither.
 *
 * A line is laid out left to right first — wrapping, tabs, indents and
 * alignment are symmetrical — and then its runs are put in visual order.
 *
 * This is the Unicode Bidirectional Algorithm (UAX #9) for one paragraph
 * without its explicit embeddings, overrides and isolates (rules X1–X8),
 * whose control characters are treated as neutral.
 */
import type { LayoutLine, LayoutRun } from './layout.js';

const AL = /[\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}]/u;
const R = /[\p{Script=Hebrew}\p{Script=Nko}\p{Script=Samaritan}\p{Script=Mandaic}\p{Script=Adlam}\p{Script=Hanifi_Rohingya}]/u;
const LETTER = /[\p{L}\p{Mc}\p{Nl}\p{Nd}]/u;
const MARK = /[\p{Mn}\p{Me}]/u;
/** `Bidi_Class=AN`, and `EN` with its superscripts and wide forms. */
const ARABIC_NUMBER = /[\u0600-\u0605\u0660-\u0669\u066B\u066C\u06DD\u08E2]/;
const NUMBER = /[0-9\u00B2\u00B3\u00B9\u06F0-\u06F9\u2070\u2074-\u2079\u2080-\u2089\uFF10-\uFF19]/;
const TERMINATOR = /[#%\u00B0\u00B1\u066A\u2030-\u2034\u2212\u2213\p{Sc}]/u;
/** Something that reads right to left, so that a line may need reordering. */
const HAS_RTL = new RegExp(`${AL.source}|${R.source}|[\\u0660-\\u0669\\u200F\\u061C]`, 'u');

const BRACKETS = new Map(
  ['()', '[]', '{}', '〈〉', '《》', '「」', '『』', '【】', '〔〕', '（）', '［］', '｛｝']
    .map(([open, close]) => [open, close]),
);
const CLOSING = new Set(BRACKETS.values());

type Strong = 'L' | 'R';
type BidiClass = Strong | 'AL' | 'EN' | 'AN' | 'ES' | 'ET' | 'CS' | 'NSM' | 'WS' | 'S' | 'ON';

/** Whether `text` holds a right-to-left letter or mark. */
export function hasRtlText(text: string): boolean {
  return HAS_RTL.test(text);
}

function classOf(char: string): BidiClass {
  if (NUMBER.test(char)) return 'EN';
  if (ARABIC_NUMBER.test(char)) return 'AN';
  if (char === '\t') return 'S';
  if (/\s/.test(char)) return char === '\u00A0' || char === '\u202F' ? 'CS' : 'WS';
  if (char === '+' || char === '-') return 'ES';
  if (/[,./:\u060C]/.test(char)) return 'CS';
  if (char === '\u200E') return 'L';
  if (char === '\u200F') return 'R';
  if (char === '\u061C') return 'AL';
  if (MARK.test(char)) return 'NSM';
  if (TERMINATOR.test(char)) return 'ET';
  if (!LETTER.test(char)) return 'ON';
  return AL.test(char) ? 'AL' : R.test(char) ? 'R' : 'L';
}

/** What a resolved class counts as next to a neutral: numbers read as `R`. */
function strongOf(type: BidiClass): Strong | undefined {
  if (type === 'L') return 'L';
  return type === 'R' || type === 'EN' || type === 'AN' ? 'R' : undefined;
}

/**
 * The embedding level of every UTF-16 unit of a paragraph: even reads left to
 * right, odd right to left. `undefined` when all of it is level 0.
 */
export function bidiLevels(text: string, rtl: boolean): Uint8Array | undefined {
  if (!rtl && !hasRtlText(text)) return undefined;
  const base: Strong = rtl ? 'R' : 'L';
  const n = text.length;
  const types: BidiClass[] = [];
  for (const char of text) {
    const type = classOf(char);
    for (let i = 0; i < char.length; i++) types.push(type);
  }

  // W1–W3: marks follow their letter, European numbers after Arabic letters
  // are Arabic ones.
  let strong: BidiClass = base;
  for (let i = 0; i < n; i++) {
    if (types[i] === 'NSM') types[i] = i > 0 ? types[i - 1] : base;
    if (types[i] === 'L' || types[i] === 'R' || types[i] === 'AL') strong = types[i];
    else if (types[i] === 'EN' && strong === 'AL') types[i] = 'AN';
  }
  for (let i = 0; i < n; i++) if (types[i] === 'AL') types[i] = 'R';

  // W4–W6: separators and signs that belong to a number.
  for (let i = 1; i < n - 1; i++) {
    const [before, after] = [types[i - 1], types[i + 1]];
    if (before !== after) continue;
    if (before === 'EN' && (types[i] === 'ES' || types[i] === 'CS')) types[i] = 'EN';
    else if (before === 'AN' && types[i] === 'CS') types[i] = 'AN';
  }
  for (let i = 0; i < n; i++) {
    if (types[i] !== 'ET') continue;
    let end = i;
    while (end < n && types[end] === 'ET') end++;
    const type = types[i - 1] === 'EN' || types[end] === 'EN' ? 'EN' : 'ON';
    types.fill(type, i, end);
    i = end - 1;
  }
  // W7: a number after a left-to-right letter is part of its phrase.
  strong = base;
  for (let i = 0; i < n; i++) {
    if (types[i] === 'ES' || types[i] === 'CS') types[i] = 'ON';
    if (types[i] === 'L' || types[i] === 'R') strong = types[i];
    else if (types[i] === 'EN' && strong === 'L') types[i] = 'L';
  }

  resolveBrackets(text, types, base);

  // N1, N2: neutrals between two of a kind join them, others take the base.
  for (let i = 0; i < n; i++) {
    if (strongOf(types[i])) continue;
    let end = i;
    while (end < n && !strongOf(types[end])) end++;
    const before = i > 0 ? strongOf(types[i - 1]) : base;
    const after = end < n ? strongOf(types[end]) : base;
    for (let j = i; j < end; j++) if (types[j] !== 'S') types[j] = before === after ? before! : base;
    i = end - 1;
  }

  // I1, I2.
  const levels = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const type = types[i];
    if (type === 'S') levels[i] = rtl ? 1 : 0;
    else if (rtl) levels[i] = type === 'R' ? 1 : 2;
    else levels[i] = type === 'L' ? 0 : type === 'R' ? 1 : 2;
  }
  return levels;
}

/** N0: both brackets of a pair read the way of what they hold. */
function resolveBrackets(text: string, types: BidiClass[], base: Strong): void {
  const open: Array<{ at: number; close: string }> = [];
  const pairs: Array<[number, number]> = [];
  for (let i = 0; i < text.length; i++) {
    if (types[i] !== 'ON') continue;
    const close = BRACKETS.get(text[i]);
    if (close) {
      // UAX #9 stops at 63 open brackets.
      if (open.length === 63) break;
      open.push({ at: i, close });
    } else if (CLOSING.has(text[i])) {
      const from = open.map((b) => b.close).lastIndexOf(text[i]);
      if (from < 0) continue;
      pairs.push([open[from].at, i]);
      open.length = from;
    }
  }
  if (pairs.length === 0) return;
  pairs.sort((a, b) => a[0] - b[0]);

  // Prefix counts, so that nested pairs do not each rescan their content.
  const count = { L: new Uint32Array(text.length + 1), R: new Uint32Array(text.length + 1) };
  types.forEach((type, i) => {
    const strong = strongOf(type);
    count.L[i + 1] = count.L[i] + (strong === 'L' ? 1 : 0);
    count.R[i + 1] = count.R[i] + (strong === 'R' ? 1 : 0);
  });
  const opposite: Strong = base === 'L' ? 'R' : 'L';
  let scanned = 0;
  let context: Strong = base;
  for (const [from, to] of pairs) {
    for (; scanned < from; scanned++) context = strongOf(types[scanned]) ?? context;
    const holds = (strong: Strong) => count[strong][to] > count[strong][from + 1];
    if (holds(base)) types[from] = types[to] = base;
    else if (holds(opposite)) types[from] = types[to] = context === opposite ? opposite : base;
  }
}

/** The levels of each of `lines`, which together hold a whole paragraph. */
export function lineLevels(lines: readonly LayoutLine[], rtl: boolean): Uint8Array[] | undefined {
  const texts = lines.map((line) => line.runs.map((run) => run.text).join(''));
  const levels = bidiLevels(texts.join(''), rtl);
  if (!levels) return undefined;
  let at = 0;
  return texts.map((text) => {
    const own = levels.subarray(at, at + text.length);
    at += text.length;
    // L1: space at the end of the line or before a tab stays on that side.
    let trailing = true;
    for (let i = text.length - 1; i >= 0; i--) {
      if (text[i] === '\t') trailing = true;
      else if (!/\s/.test(text[i])) trailing = false;
      if (trailing) own[i] = rtl ? 1 : 0;
    }
    return own;
  });
}

interface Piece {
  run: LayoutRun;
  level: number;
  /** The run's width plus the gap justification left after it. */
  advance: number;
}

/** `run` between characters `from` and `to`. */
function slice(run: LayoutRun, from: number, to: number): LayoutRun {
  if (from === 0 && to === run.text.length) return { ...run };
  const left = from > 0 ? run.charOffsets[from - 1] : 0;
  return {
    ...run,
    text: run.text.slice(from, to),
    x: run.x + left,
    width: (to === run.text.length ? run.width : run.charOffsets[to - 1]) - left,
    charStart: run.charStart + from,
    charEnd: run.charStart + to,
    charOffsets: run.charOffsets.slice(from, to).map((offset) => offset - left),
  };
}

/** `runs` cut where the direction changes, in reading order. */
function piecesOf(runs: readonly LayoutRun[], levels: Uint8Array): Piece[] {
  const pieces: Piece[] = [];
  let at = 0;
  runs.forEach((run, i) => {
    const { length } = run.text;
    const cuts = run.imageHeight === undefined && run.charOffsets.length === length;
    let from = 0;
    for (let to = 1; to <= length; to++) {
      if (to < length && (!cuts || levels[at + to] === levels[at + from])) continue;
      const piece = slice(run, from, to);
      pieces.push({ run: piece, level: levels[at + from], advance: piece.width });
      from = to;
    }
    const last = pieces[pieces.length - 1];
    if (last && i + 1 < runs.length) last.advance += runs[i + 1].x - (run.x + run.width);
    at += length;
  });
  return pieces;
}

/** L2: `pieces` from left to right. */
function visualOrder(pieces: readonly Piece[]): Piece[] {
  const order = [...pieces];
  const highest = pieces.reduce((max, piece) => Math.max(max, piece.level), 0);
  for (let level = highest; level > 0; level--) {
    for (let i = 0; i < order.length; i++) {
      if (order[i].level < level) continue;
      let end = i;
      while (end < order.length && order[end].level >= level) end++;
      order.splice(i, end - i, ...order.slice(i, end).reverse());
      i = end;
    }
  }
  return order;
}

/**
 * Put the runs of `line`, laid out left to right, where they are read. They
 * keep their logical order, so their `x` no longer ascends. A right-to-left
 * paragraph is mirrored in its box, `width` wide.
 */
export function orderLine(line: LayoutLine, levels: Uint8Array, rtl: boolean, width: number): void {
  const { runs } = line;
  if (runs.length === 0 || (!rtl && !levels.some((level) => level > 0))) return;
  const pieces = piecesOf(runs, levels);
  const last = runs[runs.length - 1];
  let x = rtl ? width - (last.x + last.width) : runs[0].x;
  for (const { run, level, advance } of visualOrder(pieces)) {
    const reversed = level % 2 === 1;
    run.x = reversed ? x + advance - run.width : x;
    if (reversed && run.imageHeight === undefined) run.rtl = true;
    x += advance;
  }
  line.runs = pieces.map((piece) => piece.run);
  line.bidi = true;
}

/**
 * How far into the text after the tab `runs[tab]` its decimal point is, from
 * the side the paragraph starts on; `undefined` without a point.
 */
export function decimalLead(
  runs: readonly LayoutRun[],
  tab: number,
  levels: Uint8Array,
  rtl: boolean,
): number | undefined {
  let end = tab + 1;
  while (end < runs.length && !runs[end].tab && runs[end].text !== '\n') end++;
  const text = runs.slice(tab + 1, end);
  const start = runs.slice(0, tab + 1).reduce((sum, run) => sum + run.text.length, 0);
  const pieces = piecesOf(text, levels.subarray(start));
  let left = 0;
  let total = 0;
  let found: number | undefined;
  const target = pieces.find((piece) => piece.run.text.includes('.'));
  if (!target) return undefined;
  for (const piece of visualOrder(pieces)) {
    if (piece === target) {
      const at = piece.run.text.indexOf('.');
      const before = at > 0 ? piece.run.charOffsets[at - 1] : 0;
      const after = piece.run.charOffsets[at] ?? piece.run.width;
      const reversed = piece.level % 2 === 1;
      const [from, to] = reversed
        ? [piece.run.width - after, piece.run.width - before]
        : [before, after];
      // The point's own leading edge sits at the stop.
      found = left + (rtl ? to : from);
    }
    left += piece.run.width;
    total = left;
  }
  return found === undefined ? undefined : rtl ? total - found : found;
}

/** Where the text of `line` starts on the left, or `undefined` without any. */
export function lineTextX(line: LayoutLine): number | undefined {
  if (!line.bidi) return line.runs[0]?.x;
  return line.runs.reduce((min, run) => Math.min(min, run.x), Infinity);
}
