/** Which Word numbering each list item belongs to, and `word/numbering.xml`. */
import { listMarkerText } from '../model/list-geometry.js';
import { MAX_LIST_LEVEL, normalizeListLevel } from '../model/list-level.js';
import { isListNumbering, normalizeListStart } from '../model/list-numbering.js';
import { LIST_INDENT_PX, UNORDERED_MARKERS, type Block, type BlockMarker } from '../model/types.js';
import { pxToTwips } from '../import/units.js';
import { buildRunPropertiesXml, escapeXmlAttr } from './docx-style-map.js';

export interface ListReference {
  numId: number;
  level: number;
}

/** `ORDERED_FORMATS` in Word's names. */
const BUILT_IN = ['decimal', 'lowerLetter', 'lowerRoman'];

/** The number part of a scheme (`ST_TextAutonumberScheme`) as `ST_NumberFormat`. */
const FORMATS = new Map([
  ['alphaLc', 'lowerLetter'], ['alphaUc', 'upperLetter'], ['arabic', 'decimal'], ['romanLc', 'lowerRoman'], ['romanUc', 'upperRoman'],
  ['circleNumDb', 'decimalEnclosedCircle'], ['circleNumWdBlack', 'decimalEnclosedCircle'], ['circleNumWdWhite', 'decimalEnclosedCircle'],
  ['arabicDb', 'decimalFullWidth'], ['ea1Chs', 'chineseCountingThousand'], ['ea1Cht', 'taiwaneseCountingThousand'],
  ['ea1JpnKor', 'japaneseCounting'], ['ea1JpnChsDb', 'japaneseCounting'], ['arabic1', 'arabicAlpha'], ['arabic2', 'arabicAbjad'],
  ['hebrew2', 'hebrew2'], ['thaiAlpha', 'thaiLetters'], ['thaiNum', 'thaiNumbers'],
  ['hindiAlpha', 'hindiConsonants'], ['hindiAlpha1', 'hindiVowels'], ['hindiNum', 'hindiNumbers'],
]);
const AFFIXES = new Map<string, (n: string) => string>([
  ['ParenBoth', (n) => `(${n})`], ['ParenR', (n) => `${n})`], ['Period', (n) => `${n}.`], ['Minus', (n) => `${n}-`], ['Plain', (n) => n],
]);

interface Look {
  format: string;
  text: string;
}

function schemeLook(scheme: string, level: number): Look {
  const [, name = '', affix = ''] = /^(.*?)(ParenBoth|ParenR|Period|Plain|Minus)$/.exec(scheme) ?? [];
  const wrap = AFFIXES.get(affix) ?? AFFIXES.get('Period')!;
  return { format: FORMATS.get(name) ?? 'decimal', text: wrap(`%${level + 1}`) };
}

const builtInLook = (level: number): Look => ({ format: BUILT_IN[level % BUILT_IN.length], text: `%${level + 1}.` });
const bulletLook = (level: number): Look => ({ format: 'bullet', text: UNORDERED_MARKERS[level % UNORDERED_MARKERS.length] });

/** What the marker has of its own; the rest Word takes from the paragraph mark. */
function markerProperties({ fontFamily, fontSize, color }: BlockMarker = {}): string {
  if (!fontFamily && !fontSize && !color) return '';
  const xml = buildRunPropertiesXml({ fontFamily, fontSize, color });
  return fontFamily ? xml : xml.replace(/<w:rFonts[^>]*>/, '');
}

// eslint-disable-next-line no-control-regex
const NOT_XML = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

function levelXml(level: number, { format, text }: Look, rPr: string): string {
  // Where the editor puts a marker without a place of its own (`listMarkerX`).
  const hanging = pxToTwips(LIST_INDENT_PX / 2 + 4);
  return `<w:lvl w:ilvl="${level}"><w:start w:val="1"/><w:numFmt w:val="${format}"/>`
    + `<w:lvlText w:val="${escapeXmlAttr(text.replace(NOT_XML, ''))}"/><w:lvlJc w:val="left"/>`
    + `<w:pPr><w:ind w:left="${pxToTwips(LIST_INDENT_PX * (level + 1))}" w:hanging="${hanging}"/></w:pPr>${rPr}</w:lvl>`;
}

/**
 * Hands out numberings so that Word counts as the editor does
 * (`computeListCounters`): the editor starts a list over by what stands
 * between two items, Word only where the `w:num` changes. Every run of numbers
 * is therefore a `w:num` with its own start; those that look the same share an
 * `w:abstractNum`.
 */
export class DocxLists {
  private readonly references = new Map<Block, ListReference>();
  /** `w:lvl`s of an abstract list → its id. */
  private readonly abstracts = new Map<string, number>();
  private readonly nums: string[] = [];
  private readonly bullets = new Map<number, number>();

  referenceOf(block: Block): ListReference | undefined {
    return this.references.get(block);
  }

  /** Number the items of one container: the body, a header, a table cell. */
  add(blocks: readonly Block[], inCell = false): void {
    let builtIn: number | undefined;
    const running: ({ scheme: string; startAt: number; numId: number } | undefined)[] = [];
    for (const block of blocks) {
      const level = normalizeListLevel(block.listLevel);
      running.length = Math.min(running.length, level + 1);
      const before = running[level];
      running[level] = undefined;
      const ordered = block.type === 'list-item' && block.listKind === 'ordered';
      // The cell painter numbers `1.` at every level, whatever the item says.
      const scheme = inCell ? 'arabicPeriod' : block.marker?.numbering;
      if (ordered && isListNumbering(scheme)) {
        builtIn = undefined;
        const startAt = inCell ? 1 : normalizeListStart(block.marker?.startAt);
        const numId = before?.scheme === scheme && before.startAt === startAt
          ? before.numId
          : this.num(this.abstract(builtInLook, block, level, schemeLook(scheme, level)), [[level, startAt]]);
        running[level] = { scheme, startAt, numId };
        this.references.set(block, { numId, level });
      } else if (ordered) {
        builtIn ??= this.num(
          this.abstract(builtInLook, block), Array.from({ length: MAX_LIST_LEVEL + 1 }, (_, at) => [at, 1]),
        );
        this.references.set(block, { numId: builtIn, level });
      } else {
        builtIn = undefined;
        if (block.type === 'list-item') this.references.set(block, { numId: this.bullet(block, level), level });
      }
    }
  }

  /** Without `own`, the marker's formatting goes to every level. */
  private abstract(look: (level: number) => Look, block: Block, level?: number, own?: Look): number {
    const rPr = markerProperties(block.marker);
    const levels = Array.from({ length: MAX_LIST_LEVEL + 1 }, (_, at) =>
      levelXml(at, at === level && own ? own : look(at), level === undefined || at === level ? rPr : '')).join('');
    const known = this.abstracts.get(levels);
    if (known !== undefined) return known;
    this.abstracts.set(levels, this.abstracts.size);
    return this.abstracts.size - 1;
  }

  private bullet(block: Block, level: number): number {
    const char = block.marker?.char;
    // The character as stored: its font is written with it. A picture bullet has none.
    const text = typeof char === 'string' && char !== '' ? char : listMarkerText(block);
    const abstract = this.abstract(bulletLook, block, level, { format: 'bullet', text });
    const numId = this.bullets.get(abstract) ?? this.num(abstract, []);
    this.bullets.set(abstract, numId);
    return numId;
  }

  private num(abstract: number, starts: [level: number, startAt: number][]): number {
    const overrides = starts.map(([level, startAt]) =>
      `<w:lvlOverride w:ilvl="${level}"><w:startOverride w:val="${startAt}"/></w:lvlOverride>`).join('');
    const numId = this.nums.length + 1;
    this.nums.push(`<w:num w:numId="${numId}"><w:abstractNumId w:val="${abstract}"/>${overrides}</w:num>`);
    return numId;
  }

  /** `word/numbering.xml`; empty when the document has no list. */
  xml(): string {
    if (this.nums.length === 0) return '';
    const abstracts = [...this.abstracts].map(([levels, id]) =>
      `<w:abstractNum w:abstractNumId="${id}"><w:multiLevelType w:val="hybridMultilevel"/>${levels}</w:abstractNum>`);
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${abstracts.join('')}${this.nums.join('')}</w:numbering>`;
  }
}
