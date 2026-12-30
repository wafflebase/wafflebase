/**
 * The tables of `Contents/header.xml` that the body refers to by id: fonts,
 * character and paragraph shapes, border fills, tab stops, numberings, bullets
 * and styles. Equal entries share an id.
 *
 * Fonts, shapes, tab stops and styles count from 0; border fills, numberings
 * and bullets from 1, as in the binary format OWPML grew out of.
 *
 * Element and attribute order is that of Hancom's OWPML model
 * (`hancom-io/hwpx-owpml-model`, Apache-2.0).
 */
import { countedList, el, LEVEL_CASE_NS, perScript, UNIT_CASE_NS } from './xml.js';

/** OWPML's "refers to nothing". */
export const NO_REFERENCE = 4294967295;
/** Border fills every document has: no lines; and the same with an empty brush. */
export const NO_BORDER_ID = 1;
export const TEXT_BORDER_ID = 2;
/** The numbering of the outline: headings here have no numbers. */
export const OUTLINE_NUMBERING_ID = 1;
/** Levels a numbering defines. */
export const LIST_LEVELS = 10;

const FONT_SCRIPTS = ['HANGUL', 'LATIN', 'HANJA', 'JAPANESE', 'OTHER', 'SYMBOL', 'USER'];

/** Entries by content, in the order they were first asked for. */
class Interned {
  readonly items: string[] = [];
  private readonly ids = new Map<string, number>();

  constructor(private readonly base: 0 | 1) {}

  /** The id of the entry `render` writes, which must depend on nothing else. */
  id(render: (id: number) => string): number {
    const key = render(-1);
    const known = this.ids.get(key);
    if (known !== undefined) return known;
    const id = this.items.length + this.base;
    this.ids.set(key, id);
    this.items.push(render(id));
    return id;
  }
}

export interface CharShape {
  font: string;
  /** Face of Korean, Chinese and Japanese characters, when it is another. */
  eastAsianFont?: string;
  /** Face of symbols, when it is not `font`. */
  symbolFont?: string;
  /** `eastAsianFont` is one of Hangul's own outline fonts (HFT). */
  hft?: boolean;
  /** 1/100 pt. */
  height: number;
  color: string;
  /** Highlight, or `none`. */
  shade: string;
  /** Percent. */
  ratio: number;
  /** Percent of each character's own width. */
  spacing: number;
  /** Spaces as wide as the font has them, instead of half an em. */
  fontSpaces: boolean;
  bold: boolean;
  italic: boolean;
  underline?: { shape: string; color: string };
  /** Line shape of the strikeout. */
  strikeout?: string;
  script?: 'supscript' | 'subscript';
}

export interface ParaShape {
  align: string;
  heading: { type: 'NONE' | 'OUTLINE' | 'NUMBER' | 'BULLET'; idRef: number; level: number };
  /** Lines may break between any two Korean syllables. */
  breakSyllables: boolean;
  breakLatin: boolean; oneLine: boolean;
  /** Percent of its spaces a line may give up to hold more text. */
  condense: number;
  widowOrphan: boolean;
  keepWithNext: boolean;
  keepLines: boolean;
  /** HWPUNIT. */
  indent: number;
  left: number;
  right: number;
  before: number;
  after: number;
  /** `value` is a percentage for `PERCENT`, else HWPUNIT. */
  lineSpacing: { type: 'PERCENT' | 'FIXED' | 'AT_LEAST'; value: number };
  tabPrId: number;
  borderFillId: number;
}

export interface Edge {
  type: string;
  /** e.g. `0.12 mm`. */
  width: string;
  color: string;
}

export const NO_EDGE: Edge = { type: 'NONE', width: '0.1 mm', color: '#000000' };

export interface BorderFill {
  left: Edge;
  right: Edge;
  top: Edge;
  bottom: Edge;
  /** One line for both; `slash` is `/`. */
  diagonal?: { line: Edge; slash: boolean; backSlash: boolean };
  fill?: string;
}

export interface NumberLevel {
  /** `^1.`: the number of a level with what surrounds it. */
  text: string;
  format: string;
  start: number;
  charPrId?: number;
}

/** One list. Its levels are filled in as its items turn up. */
export interface Numbering {
  id: number;
  levels: (NumberLevel | undefined)[];
}

export interface TabStopEntry {
  pos: number;
  type: string;
  leader: string;
}

export interface StyleEntry {
  name: string;
  engName: string;
  paraPrId: number;
  charPrId: number;
}

/** Faces whose name says they have serifs; the rest count as sans. */
const SERIF_NAME = /명조|바탕|궁서|batang|myeongjo|gungsuh|serif|times|georgia|garamond|cambria|palatino|merriweather|playfair/i;

export class HeaderTables {
  private readonly fonts = new Interned(0);
  private readonly charPrs = new Interned(0);
  private readonly paraPrs = new Interned(0);
  private readonly borderFills = new Interned(1);
  private readonly tabPrs = new Interned(0);
  private readonly bullets = new Interned(1);
  private readonly numberings: Numbering[] = [];
  private readonly styles: StyleEntry[] = [];

  constructor() {
    this.borderFill({ left: NO_EDGE, right: NO_EDGE, top: NO_EDGE, bottom: NO_EDGE });
    this.borderFill({ left: NO_EDGE, right: NO_EDGE, top: NO_EDGE, bottom: NO_EDGE, fill: 'none' });
    this.tabPr([]);
    this.numbering();
  }

  private font(face: string, type = 'TTF'): number {
    const serif = SERIF_NAME.test(face) && !/sans/i.test(face);
    // 한양 faces are in the format of Hangul's own.
    return this.fonts.id((id) => el('hh:font', { id, face, type: face.startsWith('한양') ? 'HFT' : type, isEmbedded: 0 },
      // What stands in on a machine without the face: Hangul's own pair.
      el('hh:substFont', { face: serif ? '함초롬바탕' : '함초롬돋움', type: 'TTF', isEmbedded: 0, binaryItemIDRef: '' })
      + el('hh:typeInfo', {
        familyType: serif ? 'FCAT_MYUNGJO' : 'FCAT_GOTHIC',
        weight: 6, proportion: 4, contrast: 0, strokeVariation: 1, armStyle: 1, letterform: 1, midline: 1, xHeight: 1,
      })));
  }

  charPr(shape: CharShape): number {
    const font = this.font(shape.font);
    const eastAsian = shape.eastAsianFont ? this.font(shape.eastAsianFont, shape.hft ? 'HFT' : 'TTF') : font;
    const symbol = shape.symbolFont ? this.font(shape.symbolFont) : font;
    return this.charPrs.id((id) => el('hh:charPr', {
      id,
      height: shape.height,
      textColor: shape.color,
      shadeColor: shape.shade,
      useFontSpace: shape.fontSpaces ? 1 : 0,
      useKerning: 0,
      symMark: 'NONE',
      borderFillIDRef: TEXT_BORDER_ID,
    }, el('hh:fontRef', { ...perScript(font), hangul: eastAsian, hanja: eastAsian, japanese: eastAsian, symbol })
      + el('hh:ratio', perScript(shape.ratio))
      + el('hh:spacing', perScript(shape.spacing))
      + el('hh:relSz', perScript(100))
      + el('hh:offset', perScript(0))
      + (shape.italic ? el('hh:italic') : '')
      + (shape.bold ? el('hh:bold') : '')
      + el('hh:underline', shape.underline
        ? { type: 'BOTTOM', shape: shape.underline.shape, color: shape.underline.color }
        : { type: 'NONE', shape: 'SOLID', color: '#000000' })
      + el('hh:strikeout', { shape: shape.strikeout ?? 'NONE', color: shape.strikeout ? shape.color : '#000000' })
      + el('hh:outline', { type: 'NONE' })
      + el('hh:shadow', { type: 'NONE', color: '#B2B2B2', offsetX: 10, offsetY: 10 })
      + (shape.script ? el(`hh:${shape.script}`) : '')));
  }

  paraPr(shape: ParaShape): number {
    return this.paraPrs.id((id) => el('hh:paraPr', {
      id, tabPrIDRef: shape.tabPrId, condense: shape.condense, fontLineHeight: 0, snapToGrid: 1, suppressLineNumbers: 0, checked: 0,
    }, el('hh:align', { horizontal: shape.align, vertical: 'BASELINE' })
      + headingXml(shape.heading)
      + el('hh:breakSetting', {
        breakLatinWord: shape.breakLatin ? 'BREAK_WORD' : 'KEEP_WORD',
        // Named the wrong way round; see the import (`hwpx/header.ts`).
        breakNonLatinWord: shape.breakSyllables ? 'KEEP_WORD' : 'BREAK_WORD',
        widowOrphan: shape.widowOrphan ? 1 : 0,
        keepWithNext: shape.keepWithNext ? 1 : 0,
        keepLines: shape.keepLines ? 1 : 0,
        pageBreakBefore: 0,
        lineWrap: shape.oneLine ? 'SQUEEZE' : 'BREAK',
      })
      + el('hh:autoSpacing', { eAsianEng: 0, eAsianNum: 0 })
      + switched(UNIT_CASE_NS, spacingXml(shape, 1), spacingXml(shape, 2))
      + el('hh:border', {
        borderFillIDRef: shape.borderFillId,
        offsetLeft: 0, offsetRight: 0, offsetTop: 0, offsetBottom: 0, connect: 0, ignoreMargin: 0,
      })));
  }

  borderFill(shape: BorderFill): number {
    const { diagonal } = shape;
    const slash = (drawn?: boolean) => ({ type: drawn ? 'CENTER' : 'NONE', Crooked: 0, isCounter: 0 });
    const edge = (name: string, { type, width, color }: Edge) => el(`hh:${name}`, { type, width, color });
    return this.borderFills.id((id) => el('hh:borderFill', {
      id, threeD: 0, shadow: 0, centerLine: 'NONE', breakCellSeparateLine: 0,
    }, el('hh:slash', slash(diagonal?.slash))
      + el('hh:backSlash', slash(diagonal?.backSlash))
      + edge('leftBorder', shape.left)
      + edge('rightBorder', shape.right)
      + edge('topBorder', shape.top)
      + edge('bottomBorder', shape.bottom)
      + edge('diagonal', diagonal?.line ?? { type: 'SOLID', width: '0.1 mm', color: '#000000' })
      + (shape.fill
        ? el('hc:fillBrush', {}, el('hc:winBrush', { faceColor: shape.fill, hatchColor: '#999999', alpha: 0 }))
        : '')));
  }

  tabPr(stops: readonly TabStopEntry[]): number {
    const items = stops.map(({ pos, type, leader }) => switched(
      UNIT_CASE_NS,
      el('hh:tabItem', { pos, type, leader, unit: 'HWPUNIT' }),
      el('hh:tabItem', { pos: pos * 2, type, leader }),
    )).join('');
    return this.tabPrs.id((id) => el('hh:tabPr', { id, autoTabLeft: 0, autoTabRight: 0 }, items));
  }

  bullet(char: string, charPrId = NO_REFERENCE): number {
    return this.bullets.id((id) => el('hh:bullet', { id, char, useImage: 0 }, el('hh:paraHead', {
      level: 0, align: 'LEFT', useInstWidth: 0, autoIndent: 1, widthAdjust: 0,
      textOffsetType: 'PERCENT', textOffset: 50, numFormat: 'DIGIT', charPrIDRef: charPrId, checkable: 0,
    })));
  }

  /**
   * A list of its own. Hangul keeps counting through a document for every
   * paragraph with the same numbering, so a list that starts over needs one.
   */
  numbering(): Numbering {
    const numbering: Numbering = { id: this.numberings.length + 1, levels: [] };
    this.numberings.push(numbering);
    return numbering;
  }

  style(entry: StyleEntry): number {
    this.styles.push(entry);
    return this.styles.length - 1;
  }

  /** `hh:refList`, once the whole document has been written. */
  refListXml(): string {
    const fontfaces = FONT_SCRIPTS.map((lang) =>
      el('hh:fontface', { lang, fontCnt: this.fonts.items.length }, this.fonts.items.join('')));
    return el('hh:refList', {}, countedList('hh:fontfaces', fontfaces)
      + countedList('hh:borderFills', this.borderFills.items)
      + countedList('hh:charProperties', this.charPrs.items)
      + countedList('hh:tabProperties', this.tabPrs.items)
      + countedList('hh:numberings', this.numberings.map(numberingXml))
      + countedList('hh:bullets', this.bullets.items)
      + countedList('hh:paraProperties', this.paraPrs.items)
      + countedList('hh:styles', this.styles.map((style, id) => el('hh:style', {
        id,
        type: 'PARA',
        name: style.name,
        engName: style.engName,
        paraPrIDRef: style.paraPrId,
        charPrIDRef: style.charPrId,
        nextStyleIDRef: 0,
        langID: 1042,
        lockForm: 0,
      }))));
  }
}

function switched(namespace: string, inCase: string, otherwise: string): string {
  return el('hp:switch', {}, el('hp:case', { 'hp:required-namespace': namespace }, inCase)
    + el('hp:default', {}, otherwise));
}

/** Levels past 7 came with Hangul 2016's schema; an older reader sees plain text. */
function headingXml({ type, idRef, level }: ParaShape['heading']): string {
  const heading = el('hh:heading', { type, idRef, level });
  return level < 7 ? heading : switched(LEVEL_CASE_NS, heading, el('hh:heading', { type: 'NONE', idRef: 0, level: 0 }));
}

/**
 * Margins and line spacing at `scale`: readers that do not know the physical
 * unit take every length, but not a percentage, at half its value.
 */
function spacingXml(shape: ParaShape, scale: 1 | 2): string {
  const length = (name: string, value: number) => el(`hc:${name}`, { value: value * scale, unit: 'HWPUNIT' });
  const { type, value } = shape.lineSpacing;
  return el('hh:margin', {}, length('intent', shape.indent)
    + length('left', shape.left)
    + length('right', shape.right)
    + length('prev', shape.before)
    + length('next', shape.after))
    + el('hh:lineSpacing', { type, value: type === 'PERCENT' ? value : value * scale, unit: 'HWPUNIT' });
}

function numberingXml({ id, levels }: Numbering): string {
  // Without items there is nothing to number: the outline of the headings.
  const silent = levels.length === 0;
  const heads = Array.from({ length: LIST_LEVELS }, (_, i) => {
    const level = levels[i];
    return el('hh:paraHead', {
      start: level?.start ?? 1,
      level: i + 1,
      align: 'LEFT',
      useInstWidth: silent ? 0 : 1,
      autoIndent: silent ? 0 : 1,
      widthAdjust: 0,
      textOffsetType: 'PERCENT',
      textOffset: silent ? 0 : 50,
      numFormat: level?.format ?? 'DIGIT',
      charPrIDRef: level?.charPrId ?? NO_REFERENCE,
      checkable: 0,
    }, level ? level.text : silent ? '' : `^${i + 1}.`);
  });
  return el('hh:numbering', { id, start: 0 }, heads.join(''));
}
