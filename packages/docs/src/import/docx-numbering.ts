/**
 * Lists for the DOCX import.
 *
 * Word numbers paragraphs from counters in `numbering.xml` that run through
 * the whole document; the editor counts a list from its neighbours. So Word's
 * count is run here, and a paragraph becomes a native list item only when the
 * editor would show the same label. Otherwise (`1.1`, `제1조`, `가.`, numbered
 * headings) the label is kept as text: a reader must see the right number.
 */
import { MAX_LIST_LEVEL, normalizeListLevel } from '../model/list-level.js';
import { listMarkerText } from '../model/list-geometry.js';
import { MAX_LIST_START, toRoman } from '../model/list-numbering.js';
import type { Block, BlockMarker, InlineStyle } from '../model/types.js';
import { mapRunProperties } from './docx-style-map.js';
import type { NumberingRef } from './docx-styles.js';
import { childElements, childNamed, childVal, intOr, isOn, wAttr } from './docx-xml.js';

/** Longest label kept; a level text is a few characters, not a paragraph. */
const MAX_LABEL_LENGTH = 100;

export interface ListLabel {
  level: number;
  /** The label as Word shows it. */
  text: string;
  /** What Word puts between label and text. */
  suffix: string;
  /** Bullet character, for unordered items. */
  bullet?: string;
  /** Native numbering scheme and value, when one fits the level's text. */
  scheme?: string;
  value: number;
  /** Formatting of the label itself. */
  style: InlineStyle;
}

const GANADA = [...'가나다라마바사아자차카타파하'];
const CHOSUNG = [...'ㄱㄴㄷㄹㅁㅂㅅㅇㅈㅊㅋㅌㅍㅎ'];

/** Word repeats the letter past the alphabet: z, aa, bb. */
function repeated(n: number, alphabet: readonly string[]): string {
  const times = Math.ceil(n / alphabet.length);
  return times > MAX_LABEL_LENGTH ? String(n) : alphabet[(n - 1) % alphabet.length].repeat(times);
}

export function formatNumber(n: number, format: string): string {
  if (format === 'none') return '';
  // Past what a list can hold, a file is only asking for a very long numeral.
  if (n < 1 || n > MAX_LIST_START) return String(n);
  switch (format) {
    case 'lowerLetter': return repeated(n, [...'abcdefghijklmnopqrstuvwxyz']);
    case 'upperLetter': return repeated(n, [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ']);
    case 'lowerRoman': return toRoman(n);
    case 'upperRoman': return toRoman(n).toUpperCase();
    case 'decimalZero': return String(n).padStart(2, '0');
    case 'ganada': return repeated(n, GANADA);
    case 'chosung': return repeated(n, CHOSUNG);
    case 'decimalEnclosedCircle': return n <= 20 ? String.fromCodePoint(0x245f + n) : String(n);
    default: return String(n);
  }
}

const SCHEME_FORMATS: Record<string, string> = {
  decimal: 'arabic', lowerLetter: 'alphaLc', upperLetter: 'alphaUc', lowerRoman: 'romanLc', upperRoman: 'romanUc',
};

/** The editor's name for a level that shows its own number only. */
function schemeFor(format: string, text: string, level: number, n: number): string | undefined {
  if (n < 1 || n > MAX_LIST_START) return undefined;
  const own = `%${level + 1}`;
  if (format === 'decimalEnclosedCircle') return text === own && n <= 10 ? 'circleNumDbPlain' : undefined;
  const base = SCHEME_FORMATS[format];
  // Past z the two count differently: aa, bb against aa, ab.
  if (!base || (base.startsWith('alpha') && n > 26)) return undefined;
  if (text === `${own}.`) return `${base}Period`;
  if (text === `${own})`) return `${base}ParenR`;
  if (text === `(${own})`) return `${base}ParenBoth`;
  return text === own && format === 'decimal' ? 'arabicPlain' : undefined;
}

export class DocxNumbering {
  private readonly nums = new Map<string, Element>();
  private readonly abstracts = new Map<string, Element>();
  /** Running count per abstract list: `w:num`s that share one continue it. */
  private readonly counters = new Map<string, (number | undefined)[]>();
  private readonly started = new Set<string>();

  constructor(xml: string | undefined) {
    if (!xml) return;
    const linked = new Map<string, Element>();
    const root = new DOMParser().parseFromString(xml, 'text/xml').documentElement;
    for (const el of childElements(root)) {
      if (el.localName === 'num') this.nums.set(wAttr(el, 'numId') ?? '', el);
      if (el.localName !== 'abstractNum') continue;
      this.abstracts.set(wAttr(el, 'abstractNumId') ?? '', el);
      const link = childVal(el, 'styleLink');
      if (link) linked.set(link, el);
    }
    // A list that only points at a numbering style uses that style's levels.
    for (const [id, el] of this.abstracts) {
      const target = linked.get(childVal(el, 'numStyleLink') ?? '');
      if (target) this.abstracts.set(id, target);
    }
  }

  private levels(numId: string): Element[] {
    const num = this.nums.get(numId);
    return childElements(this.abstracts.get(childVal(num, 'abstractNumId') ?? ''))
      .filter((el) => el.localName === 'lvl');
  }

  private override(numId: string, level: number): Element | undefined {
    return childElements(this.nums.get(numId))
      .find((el) => el.localName === 'lvlOverride' && intOr(wAttr(el, 'ilvl'), -1) === level);
  }

  private level(numId: string, level: number): Element | null {
    return childNamed(this.override(numId, level), 'lvl')
      ?? this.levels(numId).find((el) => intOr(wAttr(el, 'ilvl'), -1) === level)
      ?? null;
  }

  private levelOf(ref: NumberingRef): number {
    const byStyle = () => intOr(
      wAttr(this.levels(ref.numId).find((el) => ref.styleId && childVal(el, 'pStyle') === ref.styleId), 'ilvl'), 0);
    return normalizeListLevel(ref.level ?? byStyle());
  }

  /** `w:pPr` of the referenced level, for its indent. */
  levelProperties(ref: NumberingRef): Element | null {
    return childNamed(this.level(ref.numId, this.levelOf(ref)), 'pPr');
  }

  private start(numId: string, level: number): number {
    const at = childVal(this.override(numId, level), 'startOverride') ?? childVal(this.level(numId, level), 'start');
    return intOr(at, 1);
  }

  /** Count one paragraph. `undefined` when the reference leads to no list. */
  next(ref: NumberingRef): ListLabel | undefined {
    const level = this.levelOf(ref);
    const lvl = this.level(ref.numId, level);
    if (!lvl) return undefined;

    const key = childVal(this.nums.get(ref.numId), 'abstractNumId') ?? '';
    const counts = this.counters.get(key) ?? [];
    this.counters.set(key, counts);
    if (!this.started.has(ref.numId)) {
      this.started.add(ref.numId);
      for (let i = 0; i <= MAX_LIST_LEVEL; i++) {
        const at = childVal(this.override(ref.numId, i), 'startOverride');
        if (at !== null) counts[i] = intOr(at, 1) - 1;
      }
    }
    const value = (counts[level] ?? this.start(ref.numId, level) - 1) + 1;
    counts[level] = value;
    for (let i = level + 1; i < counts.length; i++) {
      // One-based: the deepest level that restarts this one; 0 is none, and
      // without it any level above does.
      if (level < intOr(childVal(this.level(ref.numId, i), 'lvlRestart'), i)) counts[i] = undefined;
    }

    const format = childVal(lvl, 'numFmt') ?? 'decimal';
    const template = (childVal(lvl, 'lvlText') ?? '').slice(0, MAX_LABEL_LENGTH);
    const suff = childVal(lvl, 'suff') ?? 'tab';
    const rPr = childNamed(lvl, 'rPr');
    const common = {
      level,
      value,
      suffix: suff === 'nothing' ? '' : suff === 'space' ? ' ' : '\t',
      style: rPr ? mapRunProperties(rPr) : {},
    };
    if (format === 'bullet') return { ...common, text: template, bullet: template };

    const legal = isOn(childNamed(lvl, 'isLgl'));
    const text = template.replace(/%([1-9])/g, (_, d: string) => {
      const at = Number(d) - 1;
      const fmt = legal ? 'decimal' : childVal(this.level(ref.numId, at), 'numFmt') ?? 'decimal';
      return formatNumber(counts[at] ?? this.start(ref.numId, at), fmt);
    }).slice(0, MAX_LABEL_LENGTH);
    return { ...common, text, scheme: legal ? undefined : schemeFor(format, template, level, value) };
  }
}

const PRIVATE_USE = /[\ue000-\uf8ff]/;

/** What a marker of either kind takes from its level. */
function markerBase({ level, style: { fontFamily, fontSize, color } }: ListLabel): BlockMarker {
  return {
    marginLevel: level,
    ...(fontFamily && { fontFamily }),
    ...(fontSize && { fontSize }),
    ...(color && { color }),
  };
}

function bulletMarker(label: ListLabel): BlockMarker {
  const marker: BlockMarker = { ...markerBase(label), char: label.bullet };
  // A symbol-font code point with no known look-alike would paint as a box.
  const shown = listMarkerText({ type: 'list-item', listKind: 'unordered', listLevel: label.level, marker } as Block);
  if (PRIVATE_USE.test(shown)) {
    delete marker.char;
    delete marker.fontFamily;
  }
  return marker;
}

/** Put the label in front of the text, as text. */
function writeLabel(block: Block, label: ListLabel): void {
  const text = label.bullet === undefined
    ? label.text
    : listMarkerText({ type: 'list-item', listKind: 'unordered', listLevel: label.level, marker: bulletMarker(label) } as Block);
  if (!text) return;
  const { image: _image, pageNumber: _pageNumber, href: _href, underline: _underline, ...base } = block.inlines[0]?.style ?? {};
  const own = { ...label.style };
  if (label.bullet !== undefined) delete own.fontFamily;
  // A tab needs the hanging indent it jumps to; without one it is just a gap.
  const suffix = label.suffix === '\t' && !(block.style.textIndent < 0) ? ' ' : label.suffix;
  block.inlines = [{ text: text + suffix, style: { ...base, ...own } }, ...block.inlines.filter((i) => i.text !== '')];
}

/**
 * Turn the labelled paragraphs of one container (body, cell, header) into
 * list items, or write their labels out. Mirrors how the editor will count:
 * `computeListCounters`, or in a table cell the cell painter, which knows
 * only `1.` counted from the cell's own start.
 */
export function applyListLabels(blocks: Block[], labels: ReadonlyMap<Block, ListLabel>, inCell: boolean): void {
  const running: ({ scheme: string; startAt: number; n: number } | undefined)[] = [];
  /** Leave `block` a plain paragraph, which ends the count at every level. */
  const asText = (block: Block, label: ListLabel) => {
    running.length = 0;
    writeLabel(block, label);
  };
  for (const block of blocks) {
    const label = labels.get(block);
    // No label, or a level with no visible marker, which only indents.
    if (!label || label.text.trim() === '') {
      running.length = 0;
      continue;
    }
    if (block.type !== 'paragraph') {
      asText(block, label);
      continue;
    }

    const { level, scheme, value } = label;
    // An item ends the deeper levels only.
    running.length = Math.min(running.length, level + 1);
    const before = running[level];
    running[level] = undefined;
    if (label.bullet !== undefined) {
      block.type = 'list-item';
      block.listKind = 'unordered';
      block.listLevel = level;
      block.marker = bulletMarker(label);
      continue;
    }

    const continues = before && before.scheme === scheme && before.n + 1 === value;
    const native = scheme !== undefined && (inCell
      ? scheme === 'arabicPeriod' && (continues || (!before && value === 1))
      // The editor continues an equal scheme and start, so a list that begins
      // again right after its twin cannot be told apart from it.
      : continues || !(before?.scheme === scheme && before.startAt === value));
    if (!native) {
      asText(block, label);
      continue;
    }
    const startAt = continues ? before.startAt : value;
    running[level] = { scheme, startAt, n: value };
    block.type = 'list-item';
    block.listKind = 'ordered';
    block.listLevel = level;
    block.marker = { ...markerBase(label), numbering: scheme, ...(startAt !== 1 && { startAt }) };
  }
}
