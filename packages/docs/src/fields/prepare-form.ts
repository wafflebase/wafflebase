import type { Block, BlockStyle, Document, Inline, InlineStyle, TableCell } from '../model/types.js';
import { getBlockText } from '../model/types.js';
import { MAX_TAB_STOPS, type TabStop } from '../model/tab-stops.js';
import { normalizeInlines } from '../store/block-helpers.js';
import type { FillLine, FillMeasure } from './fill-measure.js';
import { BlockIndex, isBlank } from './line-reader.js';

/** An imported form with its blanks made ready for answers, and what that changed. */
export interface PreparedForm {
  document: Document;
  /** Sentences for `modifications` of provenance.json; empty when nothing changed. */
  modifications: string[];
}

type Kind = 'tabs' | 'letters' | 'lines' | 'behind' | 'below';

/** What can change the height of a row, the likeliest first. */
const BY_RISK: Kind[][] = [['below'], ['lines', 'behind'], ['tabs', 'letters']];

/** What a paragraph becomes, and the empty one that is added under it. */
interface Edit {
  kinds: Kind[];
  block: Block;
  added?: Block;
}

/** Px by which a printed word may move; 1 mm is 3.8 px. */
const TOLERANCE_PX = 1;
/** Px by which two measures of one row may differ. */
const ROW_TOLERANCE_PX = 0.5;
/** Hangul's 120 % line spacing, which leaves room for a second line, and its 100 % for a low row. */
const ORDINARY_LINE_HEIGHT = 1.0436;
const CLOSE_LINE_HEIGHT = 0.8696;
/** Px for an answer beside its label; with less it goes under the label, or with still less where the row is low. */
const ROOM_BESIDE_PX = 160;
const LOW_ROOM_BESIDE_PX = 80;
/** A longer text at the top of a cell is a sentence, not a label. */
const LABEL_LENGTH = 40;
/** Px that the last tab stop of a line is kept from its end, where rounding would shorten the tab. */
const SPARE_PX = 3;
/** Width of a name of 22 Latin letters, in ems. */
const LONG_NAME = 12.1;
/** Height of a line of `lineHeight` 1, in ems. */
const PITCH = 1.15;
const PX_PER_PT = 4 / 3;

const SPACES = ' \\u00A0\\u2007\\u3000';
const RUN = new RegExp(`[${SPACES}]{3,}`, 'g');
const SEAL = /^\(?\s*(?:서명|날인|인\s*\)|자필)|^[㊞印]/;
/** What is printed behind the blank of a date, an amount or a number. */
const UNIT = new RegExp(
  '^(?:(?:년|월|일)(?:간|부터|까지|장|자|생)*|시간?|분|초|연도|년도|기분?|조|항|개월|원정?|명|호|개|건|대|동|층|회|매|부|권|척|톤|필지|세|급|[가-힣]*세무서장|은행|(?:\\(본\\))?지점|귀하|귀중'
  + '|[㎡㎥㎜㎝㎞㎏㎘ℓ%％℃]|m[23²³]?|km|kg|ha|kW|HP|ppm)(?![가-힣A-Za-zㆍ·])|^[./-](?![가-힣A-Za-z])',
);
/** A date or a time may begin with the unit of the blank before it. */
const UNIT_PAIR = /^(?:년 월|월 일|시 분)$/;
/** A date whose year goes before the line, which then has to grow to the left. */
const STARTS_WITH_YEAR = new RegExp(`^[${SPACES}]{0,2}(?:년(?![가-힣])|\\.[${SPACES}])`);
/** Behind an address, which begins at the left. */
const CONTACT = /^[(（]\s*(?:전화|연락|휴대|팩스|우편|☎|Tel|Fax|Phone)/i;
/** What stands between two blanks, or before the second. */
const BETWEEN = /^[~∼～☎☏]/;
/** One syllable that stands before a blank, where others are a label set wide, as in "성      명". */
const BEFORE_BLANK = /^(?:[년월일시분금제총약만외각第]|[^가-힣])$/;
/** A place in printed words where an answer or a tick changes their width. */
const OPEN = new RegExp(`[[(［（][${SPACES}]*[\\])］）]|[□☐]|_{2,}|[:：~∼～☎☏][${SPACES}]*$`);
const SENTENCE = /[.。]\s*$|다\s*$|^\s*[※*「(]|[[［□☐]/;

/**
 * Make the blanks of an imported form ready for answers, without moving its
 * printed words: what stands behind a blank gets a tab stop in place of the run
 * of spaces that put it there, a blank gets ordinary letters and lines, and a
 * label that fills its cell a line under it where the row has the height.
 *
 * It changes only what it is sure of, and measures the result: a paragraph
 * whose words moved, or whose row grew, stays as it was. A second run changes
 * nothing. For writing a form (docs/design/docs/docs-fillable-forms.md), not
 * for every import: a document keeps the text its author gave it.
 */
export function prepareForm(
  doc: Document,
  measure: (doc: Document, blocks?: ReadonlySet<string>) => FillMeasure,
): PreparedForm {
  const index = new BlockIndex(doc);
  const places = paragraphs(doc.blocks).filter(({ block }) => index.get(block.id) && !block.inlines.some(({ style }) => holdsObject(style)));
  const ids = new Set(places.map(({ block }) => block.id));
  if (ids.size === 0) return { document: doc, modifications: [] };
  const before = measure(doc, ids);
  const widths = innerWidths(doc, ids, measure);

  const edits = new Map<string, Edit>();
  const added = new Set<string>();
  for (const place of places) {
    const { block } = place;
    const { rows, exactHeight } = index.get(block.id)!;
    const height = rows && before.rowHeights.slice(rows[0], rows[1] + 1).reduce((sum, h) => sum + h, 0);
    const edit = prepare(place, before.lines.get(block.id) ?? [], {
      width: widths.get(block.id) ?? 0,
      height: exactHeight ? 0 : height ?? 0,
      newId: unusedId(index, added, `${block.id}a`),
    });
    if (edit) edits.set(block.id, edit);
    if (edit?.added) added.add(edit.added.id);
  }

  while (edits.size > 0) {
    const document = applyEdits(doc, edits);
    const after = measure(document, ids);
    const resized = (id: string): boolean => {
      const [from, to] = index.get(id)!.rows ?? [0, -1];
      return after.rowHeights.slice(from, to + 1).some((height, i) => Math.abs(height - before.rowHeights[from + i]) > ROW_TOLERANCE_PX);
    };
    const moved = ([id, { block }]: [string, Edit]): boolean => {
      const was = inkEdges(getBlockText(index.get(id)!.block), before.lines.get(id) ?? []);
      const is = inkEdges(getBlockText(block), after.lines.get(id) ?? []);
      return !is || !was || is.length !== was.length || is.some((x, i) => Math.abs(x - was[i]) > TOLERANCE_PX);
    };
    let wrong = [...edits].filter(moved);
    // Of a row that changed, the likely causes first, so that the other edits stay.
    for (const kinds of BY_RISK) {
      if (wrong.length === 0) wrong = [...edits].filter(([id, edit]) => edit.kinds.some((kind) => kinds.includes(kind)) && resized(id));
    }
    if (wrong.length === 0) {
      if (after.pages !== before.pages) break;
      return { document, modifications: describe(edits) };
    }
    for (const [id] of wrong) edits.delete(id);
  }
  return { document: doc, modifications: [] };
}

interface Place {
  block: Block;
  cell?: TableCell;
  shaded: boolean;
}

/** Every paragraph of text, those in table cells included. */
function paragraphs(blocks: Block[], cell?: TableCell): Place[] {
  return blocks.flatMap((block): Place[] => {
    if (block.tableData) {
      return block.tableData.rows.flatMap((row) => row.cells.flatMap((inner) => (inner.colSpan === 0 ? [] : paragraphs(inner.blocks, inner))));
    }
    if (block.type !== 'paragraph') return [];
    // The office fills the shaded cells.
    return [{ block, cell, shaded: !/^(#fff(fff)?)?$/i.test(cell?.style.backgroundColor ?? '') }];
  });
}

const holdsObject = ({ image, pageNumber, footnote }: InlineStyle): boolean => !!image || !!pageNumber || footnote !== undefined;

function unusedId(index: BlockIndex, added: ReadonlySet<string>, id: string): string {
  while (index.has(id) || added.has(id)) id += 'a';
  return id;
}

/** The width between the indents of each paragraph: where one letter set to the right ends. */
function innerWidths(doc: Document, ids: ReadonlySet<string>, measure: (doc: Document, blocks?: ReadonlySet<string>) => FillMeasure): Map<string, number> {
  const probe = mapParagraphs(doc, (block) => (ids.has(block.id)
    ? [{ ...block, inlines: [{ text: '.', style: { fontSize: 1 } }], style: { ...block.style, alignment: 'right', textIndent: 0 } }]
    : [block]));
  return new Map([...measure(probe, ids).lines].map(([id, lines]) => [id, lines[0]?.edges.at(-1) ?? 0]));
}

function applyEdits(doc: Document, edits: ReadonlyMap<string, Edit>): Document {
  return mapParagraphs(doc, (block) => {
    const edit = edits.get(block.id);
    if (!edit) return [block];
    return edit.added ? [edit.block, edit.added] : [edit.block];
  });
}

function mapParagraphs(doc: Document, map: (block: Block) => Block[]): Document {
  const walk = (blocks: Block[]): Block[] => blocks.flatMap((block) => {
    if (!block.tableData) return map(block);
    const rows = block.tableData.rows.map((row) => ({ ...row, cells: row.cells.map((cell) => ({ ...cell, blocks: walk(cell.blocks) })) }));
    return [{ ...block, tableData: { ...block.tableData, rows } }];
  });
  return { ...doc, blocks: walk(doc.blocks) };
}

/** Left edges of the printed characters of a paragraph of one line, or nothing when it has more. */
function inkEdges(text: string, lines: FillLine[]): number[] | undefined {
  if (isBlank(text)) return [];
  if (lines.length !== 1) return undefined;
  const { start, edges } = lines[0];
  return [...text].length === text.length ? [...text].flatMap((char, i) => (isBlank(char) ? [] : [edges[i - start]])) : undefined;
}

interface Room {
  /** Of the cell, or of the page in the body, in px. */
  width: number;
  /** Of the rows its cell spans, in px; 0 outside tables and where the height is fixed. */
  height: number;
  newId: string;
}

function prepare(place: Place, lines: FillLine[], room: Room): Edit | undefined {
  const { block, cell, shaded } = place;
  const text = getBlockText(block);
  if (shaded || /[\t\n]/.test(text)) return undefined;
  if (isBlank(text)) return cell && prepareBlank(block, cell, room);
  if (lines.length !== 1 || lines[0].edges.length !== text.length + 1) return undefined;
  const tabs = withTabs(block, text, lines[0].edges, room.width);
  if (tabs) return { kinds: ['tabs'], block: tabs };
  return prepareLabel(place, text, lines[0].edges, room) ?? loosenEnd(block, text);
}

/** `style` with the letters an answer is to have; a label's may be set tight to fit its cell. */
function ordinary({ letterSpacing: _letter, wordSpacing: _word, charScale: _scale, ...style }: InlineStyle): InlineStyle {
  return style;
}

const isOrdinary = ({ letterSpacing, wordSpacing, charScale }: InlineStyle): boolean => !letterSpacing && !wordSpacing && (charScale ?? 1) === 1;

const fontPx = ({ inlines }: Block): number => (inlines[0]?.style.fontSize ?? 10) * PX_PER_PT;

/** An empty paragraph: ordinary letters, and lines that leave room for a second one where the row has it. */
function prepareBlank(block: Block, cell: TableCell, { width, height }: Room): Edit | undefined {
  const kinds: Kind[] = [];
  let next = block;
  const size = fontPx(block);
  const { lineHeight, lineHeightPt = 0 } = block.style;
  const pitch = lineHeightPt > 0 ? lineHeightPt * PX_PER_PT : lineHeight * size * PITCH;
  const twoFit = (line: number): boolean => 2 * line + 2 * (cell.style.paddingY ?? cell.style.padding ?? 0) <= height;
  // Of several paragraphs the others would move.
  const closer = cell.blocks.length > 1 || twoFit(pitch) ? undefined
    : [ORDINARY_LINE_HEIGHT, CLOSE_LINE_HEIGHT].find((line) => line * size * PITCH < pitch - 0.1 && twoFit(line * size * PITCH));
  // A long name in a small cell may need its tight letters: an answer that does not fit is refused.
  const smallest = Math.max(6 * PX_PER_PT, 0.6 * size);
  if (block.inlines.some(({ style }) => !isOrdinary(style)) && (width >= LONG_NAME * smallest || twoFit(pitch) || closer)) {
    kinds.push('letters');
    next = { ...next, inlines: block.inlines.map(({ text, style }) => ({ text, style: ordinary(style) })) };
  }
  if (closer) {
    kinds.push('lines');
    next = { ...next, style: ordinaryLines(block.style, closer) };
  }
  return kinds.length > 0 ? { kinds, block: next } : undefined;
}

function ordinaryLines({ lineHeightPt: _pt, ...style }: BlockStyle, lineHeight = ORDINARY_LINE_HEIGHT): BlockStyle {
  return { ...style, lineHeight };
}

/** A label at the top of a cell that is higher than it: the answer goes behind it, or under it. */
function prepareLabel({ block, cell }: Place, text: string, edges: number[], { width, height, newId }: Room): Edit | undefined {
  const { alignment, lineHeight, lineHeightPt = 0 } = block.style;
  const size = fontPx(block);
  if (!cell || cell.blocks.length !== 1 || (cell.style.verticalAlign ?? 'top') !== 'top') return undefined;
  if ((alignment !== 'left' && alignment !== 'justify') || height < 2.2 * size) return undefined;
  if (text.trim().length > LABEL_LENGTH || SENTENCE.test(text) || lineHeightPt > 0) return undefined;
  const last = block.inlines[block.inlines.length - 1].style;
  const end = edges[text.trimEnd().length];
  const closer = lineHeight > ORDINARY_LINE_HEIGHT ? ordinaryLines(block.style) : block.style;
  const padding = cell.style.paddingY ?? cell.style.padding ?? 0;
  const bothFit = (line: number): boolean => (Math.min(lineHeight, line) + line) * size * PITCH + 2 * padding <= height;
  const pitch = width - end < ROOM_BESIDE_PX && bothFit(ORDINARY_LINE_HEIGHT) ? ORDINARY_LINE_HEIGHT
    : width - end < LOW_ROOM_BESIDE_PX && bothFit(CLOSE_LINE_HEIGHT) ? CLOSE_LINE_HEIGHT : undefined;
  if (pitch) {
    const { tabStops: _stops, oneLine: _one, ...own } = ordinaryLines(block.style, pitch);
    return {
      kinds: ['below'],
      block: { ...block, inlines: looseEnd(block, text) ?? block.inlines, style: lineHeight > pitch ? ordinaryLines(block.style, pitch) : block.style },
      added: {
        ...block,
        id: newId,
        inlines: [{ text: '', style: ordinary(last) }],
        // Under the first letter of the label.
        style: { ...own, marginTop: 0, textIndent: 0, marginLeft: Math.max(0, Math.round(edges[text.length - text.trimStart().length] * 100) / 100) },
      },
    };
  }
  if (width - end < LOW_ROOM_BESIDE_PX) return undefined;
  const spaced = /\s$/.test(text) ? looseEnd(block, text) : [...block.inlines, { text: '  ', style: ordinary(last) }];
  if (!spaced && closer === block.style) return undefined;
  return { kinds: ['behind'], block: { ...block, style: closer, inlines: spaced ?? block.inlines } };
}

/** The spaces a label ends with in ordinary letters, as the answer takes their style. */
function loosenEnd(block: Block, text: string): Edit | undefined {
  const inlines = looseEnd(block, text);
  return inlines && { kinds: ['letters'], block: { ...block, inlines } };
}

function looseEnd(block: Block, text: string): Inline[] | undefined {
  const end = text.trimEnd().length;
  const chars = charsOf(block);
  if (chars.slice(end).every(({ style }) => isOrdinary(style))) return undefined;
  return joined(chars.map((char, i) => (i < end ? char : { ...char, style: ordinary(char.style) })));
}

const charsOf = ({ inlines }: Block): Inline[] => inlines.flatMap(({ text, style }) => text.split('').map((char) => ({ text: char, style })));

const joined = (chars: Inline[]): Inline[] => normalizeInlines(chars.map(({ text, style }) => ({ text, style: { ...style } })));

/**
 * The least width of a blank, in letters, for a tab stop behind it to be of use:
 * of an answer and the spaces beside it. A line from the right grows to the
 * left, so there a long name has to fit before "(서명 또는 인)".
 */
function leastRoom(before: string, after: string, fromLeft: boolean): number {
  if (/^년/.test(after)) return /\d\s*$/.test(before) ? 1.2 : 2.5;
  if (UNIT.test(after)) return 1.2;
  if (/번호\s*[:：]?\s*$/.test(before)) return 8.7;
  if (/(?:전자우편|이메일|e-?mail)\s*[:：]?\s*$/i.test(before)) return 12;
  if (/(?:전화|팩스|[:：])\s*$/.test(before)) return 7.7;
  if (/^[)）]/.test(after)) return 5;
  return !fromLeft && SEAL.test(after) ? 8.5 : 3;
}

interface Run {
  start: number;
  end: number;
  /**
   * Where the answer goes: `unit`, right before the printed word behind the
   * blank, which a tab stop ends; `name`, behind the word before it; `amount`,
   * before a bracket, against a tab stop of its own.
   */
  blank?: 'unit' | 'name' | 'amount';
}

/** The paragraph with tab stops in place of the runs of spaces that are blanks; nothing when it has none for sure. */
function withTabs(block: Block, text: string, edges: number[], width: number): Block | undefined {
  const { alignment, marginLeft, marginRight = 0, textIndent } = block.style;
  const fromLeft = alignment === 'left' || alignment === 'justify';
  const runs = runsOf(text).filter(({ end }) => end < text.length);
  if (!fromLeft && STARTS_WITH_YEAR.test(text)) runs.unshift({ start: 0, end: text.length - text.trimStart().length, blank: 'unit' });
  if (!runs.some(({ blank }) => blank)) return undefined;
  const chars = charsOf(block);
  const size = fontPx(block);
  // A line under the blank is printed.
  if (runs.some(({ start, end, blank }) => blank && chars.slice(start, end).some(({ style }) => style.underline || style.strikethrough || style.backgroundColor))) return undefined;

  // A tab that the answer runs past moves the words more than spaces do.
  if (runs.some(({ start, end, blank }) => blank && start > 0 && edges[end] - edges[start] < leastRoom(text.slice(0, start), text.slice(end), fromLeft) * size)) return undefined;
  // The same where the answer follows the last word.
  if (!fromLeft && /[:：~∼～☎☏]\s*$/.test(text) && width - edges[text.trimEnd().length] < 7.7 * size) return undefined;
  // Two spaces in a line that is not set from the left may be a blank as well, which moves all the others.
  if (!fromLeft && new RegExp(`[^${SPACES}][${SPACES}]{2}[^${SPACES}]`).test(text)) return undefined;
  // Other words of the line have to keep their places too, unless an answer would run past them.
  for (const run of runs) {
    if (run.start > 0 && edges[run.end] - edges[run.start] >= 3 * size && !isWide(text.slice(0, run.start), text.slice(run.end))) run.blank ??= 'name';
  }
  // Something may have to go before the printed words too.
  const first = text.length - text.trimStart().length;
  if (!(runs[0]?.start === 0 && runs[0].blank) && (first > 2 || (!fromLeft && edges[first] > marginLeft + 2 * size))) {
    if (runs[0]?.start === 0) runs.shift();
    runs.unshift({ start: 0, end: first, blank: !fromLeft && /^[(（]/.test(text.slice(first)) && !CONTACT.test(text.slice(first)) ? 'amount' : 'name' });
  }

  const blanks = runs.filter(({ blank }) => blank);
  // An answer may follow the last word where there is room, but not a unit, a seal or a bracket.
  const printed = text.trimEnd().length;
  const endsOpen = blanks[blanks.length - 1].blank !== 'unit' && (text.length - printed > 2 || width - edges[printed] > 4 * size) && !/[)）]$/.test(text.slice(0, printed));
  const ink = blanks.map(({ end }, i) => text.slice(end, blanks[i + 1]?.start).trimEnd());
  // From the last one back: a name in front of the next stop must not be counted to the words of this one.
  for (let i = blanks.length - 1; i >= 0; i--) {
    if (blanks[i].blank === 'unit' && !endsAtStop(i)) blanks[i].blank = 'name';
  }
  function endsAtStop(i: number): boolean {
    const rest = text.slice(blanks[i].end, blanks[i + 1]?.start);
    return blanks[i + 1]?.blank !== 'name' && !OPEN.test(rest) && (i < blanks.length - 1 || !endsOpen);
  }

  const stops: TabStop[] = [];
  const out: Inline[] = [];
  let at = 0;
  // A line from the right that begins near the left edge.
  const indent = fromLeft ? textIndent : blanks[0].start === 0 ? 0 : edges[0] - marginLeft;
  blanks.forEach(({ start, end, blank }, i) => {
    out.push(...chars.slice(at, start));
    const style = ordinary((chars[start] ?? chars[0]).style);
    const gap = start === 0 ? Infinity : edges[end] - edges[start];
    // Two digits and no more go before the dot of "  .  ."; a short blank is all for the answer.
    const count = gap > (blank === 'name' ? 12 : 2) * size ? 2 : gap < 1.8 * size && text[end] === '.' ? 0 : 1;
    const spaces = { text: ' '.repeat(count), style };
    const tab = { text: '\t', style };
    if (blank === 'amount') {
      // Between the two tabs, with no space: it would reach over the second stop.
      out.push(tab, tab);
      stops.push({ pos: Math.round((edges[end] - size / 2) * 100) / 100, align: 'right' });
    } else {
      out.push(...(blank === 'unit' ? [tab, spaces] : [spaces, tab]));
    }
    const right = endsAtStop(i);
    stops.push({ pos: Math.round((right ? edges[end + ink[i].length] : edges[end]) * 100) / 100, align: right ? 'right' : 'left' });
    at = end;
  });
  // Spaces at the end of a line would go on to the next one.
  out.push(...chars.slice(at, Math.min(text.length, printed + 2)));
  if (stops.length > MAX_TAB_STOPS) return undefined;
  // Spaces larger than what is left gave the line its height.
  const tallest = (inlines: Inline[]): number => Math.max(...inlines.map((inline) => inline.style.fontSize ?? 10));
  if (tallest(chars) > tallest(out)) return undefined;
  const spare = Math.max(0, stops[stops.length - 1].pos + SPARE_PX - width);
  return {
    ...block,
    inlines: joined(out),
    style: {
      ...block.style, alignment: 'left', textIndent: indent, tabStops: stops,
      ...(spare > 0 && { marginRight: Math.round((marginRight - spare) * 100) / 100 }),
    },
  };
}

/** The runs of spaces of a line, and which of them are blanks. */
function runsOf(text: string): Run[] {
  return [...text.matchAll(RUN)].map(({ 0: spaces, index: start }) => {
    const end = start + spaces.length;
    return { start, end, blank: blankKind(text.slice(0, start), text.slice(end)) };
  });
}

/** Whether the spaces are between the syllables of one word. */
function isWide(before: string, after: string): boolean {
  const [word, ...others] = before.trim().split(/\s+/).reverse();
  return /^[가-힣]$/.test(word) && !BEFORE_BLANK.test(word) && (others.length === 0 || others[0].length === 1) && /^[가-힣](?![가-힣])/.test(after);
}

function blankKind(before: string, after: string): Run['blank'] {
  const word = before.split(/\s+/).pop()!;
  const next = /^\S*/.exec(after)![0];
  if (UNIT.test(after) && !(word === '' && after[0] === '-')) {
    // "일    시" and the like are a label, unless more of a date stands there.
    const alone = word !== '' && before.trim() === word && after.trim() === next && /^[년월일시분]$/.test(word) && !UNIT_PAIR.test(`${word} ${next}`);
    return isWide(before, after) || alone ? undefined : 'unit';
  }
  if (SEAL.test(after)) return word === '' ? undefined : 'name';
  if (/[:：]$/.test(word) || BETWEEN.test(after)) return 'name';
  // The blank of "(전화번호      )".
  const open = Math.max(before.lastIndexOf('('), before.lastIndexOf('（'));
  return /^[)）]/.test(after) && open > Math.max(before.lastIndexOf(')'), before.lastIndexOf('）')) ? 'name' : undefined;
}

const SAID: Record<Kind, string> = {
  tabs: 'Put tab stops in place of the runs of spaces, so the printed words stay where the official page has them when the blanks are filled in',
  letters: 'Gave these blanks ordinary letter spacing, so the letters of an answer do not overlap',
  lines: 'Set ordinary line spacing in these empty blanks, so a long answer wraps inside its cell',
  behind: 'Put ordinary spaces and line spacing behind these labels, so an answer does not touch its label and a long one wraps in the cell',
  below: 'Added an empty line for the answer under the printed words, which leave no room beside them, and took their spare line height away, so the row keeps its height',
};

function describe(edits: ReadonlyMap<string, Edit>): string[] {
  return (Object.keys(SAID) as Kind[]).flatMap((kind) => {
    const ids = [...edits].filter(([, { kinds }]) => kinds.includes(kind)).map(([id]) => id);
    return ids.length > 0 ? [`${SAID[kind]}: ${ids.join(', ')}.`] : [];
  });
}
