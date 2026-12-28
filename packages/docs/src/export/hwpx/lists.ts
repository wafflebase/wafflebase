/** Which numbering each ordered list item belongs to, and what it looks like. */
import type { Block } from '../../model/types.js';
import { normalizeListLevel } from '../../model/list-level.js';
import { isListNumbering, normalizeListStart } from '../../model/list-numbering.js';
import type { HeaderTables, NumberLevel, Numbering } from './tables.js';

/** `ORDERED_FORMATS` in Hangul's names. */
const BUILT_IN = ['DIGIT', 'LATIN_SMALL', 'ROMAN_SMALL'];

const FORMATS: Record<string, string> = {
  alphaLc: 'LATIN_SMALL',
  alphaUc: 'LATIN_CAPITAL',
  arabic: 'DIGIT',
  romanLc: 'ROMAN_SMALL',
  romanUc: 'ROMAN_CAPITAL',
  circleNumDb: 'CIRCLED_DIGIT',
  circleNumWdWhite: 'CIRCLED_DIGIT',
  ea1Chs: 'IDEOGRAPH',
  ea1Cht: 'IDEOGRAPH',
  ea1JpnKor: 'IDEOGRAPH',
};
const AFFIXES: Record<string, (n: string) => string> = {
  ParenBoth: (n) => `(${n})`,
  ParenR: (n) => `${n})`,
  Period: (n) => `${n}.`,
  Plain: (n) => n,
};

/** A numbering scheme (`BlockMarker.numbering`) at a level; `exact` when Hangul has it. */
function schemeLevel(scheme: string, level: number): { text: string; format: string; exact: boolean } {
  const [, name, affix] = /^(.*?)(ParenBoth|ParenR|Period|Plain|Minus)$/.exec(scheme) ?? [];
  const format = FORMATS[name];
  const wrap = AFFIXES[affix];
  return {
    text: (wrap ?? AFFIXES.Period)(`^${level + 1}`),
    format: format ?? 'DIGIT',
    exact: format !== undefined && wrap !== undefined,
  };
}

/**
 * Walks the blocks of one container and hands out numberings so that Hangul
 * counts as `computeListCounters` does: that function starts a list over
 * wherever anything but an ordered item stands between, Hangul only where the
 * numbering changes.
 */
export class OrderedLists {
  private current: Numbering | undefined;
  private schemes: ({ scheme: string; startAt: number; numbering: Numbering } | undefined)[] = [];

  constructor(
    private readonly tables: HeaderTables,
    private readonly onInexact: () => void,
  ) {}

  /** Call for every block in order; the numbering of an ordered item. */
  next(block: Block, markerCharPr: () => number | undefined): Numbering | undefined {
    const level = normalizeListLevel(block.listLevel);
    this.schemes.length = Math.min(this.schemes.length, level + 1);
    const ordered = block.type === 'list-item' && block.listKind === 'ordered';
    const scheme = block.marker?.numbering;
    if (ordered && isListNumbering(scheme)) {
      this.current = undefined;
      const startAt = normalizeListStart(block.marker?.startAt);
      const running = this.schemes[level];
      const { exact, ...look } = schemeLevel(scheme, level);
      if (!exact) this.onInexact();
      if (running?.scheme === scheme && running.startAt === startAt) return running.numbering;
      const numbering = this.tables.numbering();
      this.define(numbering, level, { ...look, start: startAt }, markerCharPr);
      this.schemes[level] = { scheme, startAt, numbering };
      return numbering;
    }
    this.schemes[level] = undefined;
    if (!ordered) {
      this.current = undefined;
      return undefined;
    }
    this.current ??= this.tables.numbering();
    this.define(this.current, level, { text: `^${level + 1}.`, format: BUILT_IN[level % BUILT_IN.length], start: 1 }, markerCharPr);
    return this.current;
  }

  /** A level looks as its first item says; Hangul has one look per level. */
  private define(numbering: Numbering, level: number, look: NumberLevel, markerCharPr: () => number | undefined): void {
    numbering.levels[level] ??= { ...look, charPrId: markerCharPr() };
  }
}
