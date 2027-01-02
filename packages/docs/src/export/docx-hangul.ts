/**
 * A document that came from Hangul, put into what Word knows.
 *
 * Its layout rests on rules of Hangul that DOCX has no words for
 * (`BlockStyle.hangulWidths`, `cellLayout: 'hwp'`): the line pitch goes by the
 * size of the text whatever the font, a cell ends at the text of its last line,
 * and tables have margins. Written as they are, every row of a form is too high
 * for the page it was drawn for. Paragraphs typed later without those marks, and
 * all other documents, stay as they are.
 */
import type { Block, BlockStyle, Document, Inline, PageSetup, TableCell, TableData } from '../model/types.js';
import { DEFAULT_CELL_STYLE, DEFAULT_INLINE_STYLE, getEffectiveDimensions, resolvePageSetup } from '../model/types.js';
import { normalizeCellPadding, normalizeFontSize, normalizeLineHeightPt } from '../model/numeric-attrs.js';
import { normalizeRowHeight } from '../model/row-height.js';
import { DEFAULT_TAB_PX, MAX_TAB_STOPS, readDefaultTab, readTabStops } from '../model/tab-stops.js';
import { pointsToHalfPoints, pxToTwips } from '../import/units.js';
import { inLineImage, textEms } from '../import/docx-estimate.js';
import { cellPaddingY } from '../view/table-geometry.js';
import { fitIndents } from '../view/table-layout.js';
import { rowBorderRoom } from '../view/word-rows.js';
import { docsSingleLineMetrics } from '../view/font-metrics.js';
import { contentWidths, nextSetup, textWidth } from '../view/section-setup.js';
import { eastAsianFamily } from './docx-style-map.js';
import { REGION_KEYS, regionSide, type RegionKey } from '../model/page-regions.js';

const PX_PER_PT = 96 / 72;

/** What lengths in whole twips may come to over the lines of a cell. */
const ROW_SLACK_PX = 0.2;

/** Room below a table as high as its page, for what its rows are off by in Word. */
const PAGE_SLACK_PX = 8;

/** Hangul's space of a fixed width, as the import has it. */
const FIXED_SPACE = /\u2007/g;

/** The lowest line that still shows its text whole, as a share of the size: Hangul fills 0.92 of an em. */
const LEAST_LINE = 0.95;

const sizeOf = ({ style }: Inline): number => normalizeFontSize(style.fontSize) ?? DEFAULT_INLINE_STYLE.fontSize!;

/** The text whose size the lines of `block` go by. */
function tallest(block: Block): Inline {
  const text = block.inlines.filter((inline) => !inline.style.image && inline.text !== '');
  const [first, ...others] = text.length > 0 ? text : block.inlines;
  return others.reduce((a, b) => (sizeOf(b) > sizeOf(a) ? b : a), first ?? { text: '', style: {} });
}

/** The line pitch of a paragraph of Hangul's, in pt, as its layout has it. */
function pitchOf(block: Block): number {
  const exact = normalizeLineHeightPt(block.style.lineHeightPt);
  if (exact !== undefined) return exact;
  const text = tallest(block);
  const { above, below } = docsSingleLineMetrics(text.style.fontFamily, block.style.namedFontLines);
  return Math.max(normalizeLineHeightPt(block.style.minLineHeightPt) ?? 0, Math.max(1, (above + below) * block.style.lineHeight) * sizeOf(text));
}

/** Korean faces every Word has, and the Latin ones of our documents; any other may be replaced. */
const WORD_FACES = /^(?:(?:굴림|돋움|바탕|궁서)체?|(?:gulim|dotum|batang|gungsuh)(?:che)?|맑은 고딕|malgun gothic|arial|times new roman)$/i;

/** The face with the highest line Word puts in place of one that is missing. */
const HIGHEST_STAND_IN = '맑은 고딕';

/** What is in KS X 1001, and so in every Korean face. Word takes the rest from a face of its choice. */
let koreanSet: Set<string> | undefined;
function inKoreanFaces(char: string): boolean {
  if (!koreanSet) {
    const bytes: number[] = [];
    for (let row = 0xa1; row < 0xff; row++) for (let cell = 0xa1; cell < 0xff; cell++) bytes.push(row, cell);
    koreanSet = new Set(new TextDecoder('euc-kr').decode(new Uint8Array(bytes)));
    koreanSet.delete('\uFFFD');
  }
  return /[\s!-~가-힣]/.test(char) || koreanSet.has(char);
}

const wordLine = (family: string | undefined): number => {
  const { above, below } = docsSingleLineMetrics(family, true);
  const line = above + below;
  return family === undefined || WORD_FACES.test(family) ? line : Math.max(line, wordLine(HIGHEST_STAND_IN));
};

/** The highest line, in pt, the faces of `block` ask for in Word; `undefined` where that is not known. */
function ownLine({ inlines, style: { markFontSize } }: Block): number | undefined {
  let most = 0;
  // The paragraph mark, written in the face of the text, counts as well.
  const mark = normalizeFontSize(markFontSize) ?? 0;
  for (const inline of inlines) {
    const { fontFamily } = inline.style;
    if (![...inline.text].every(inKoreanFaces)) return undefined;
    const line = Math.max(wordLine(fontFamily), /[^\s!-~]/.test(inline.text) ? wordLine(eastAsianFamily(fontFamily)) : 0);
    // As the file has it; what rounds to no size at all gets that of the style.
    const size = pointsToHalfPoints(Math.max(sizeOf(inline), mark)) / 2;
    if (size === 0) return undefined;
    most = Math.max(most, line * size);
  }
  return most;
}

const twips = (pt: number) => Math.round(pt * 20);

/**
 * Give the paragraphs of Hangul's among `blocks` a least pitch for an exact one
 * where Word's own line is no higher: as high, and it grows with larger text
 * where an exact one cuts that off.
 */
function letLinesGrow(blocks: readonly Block[]): void {
  for (const block of blocks) {
    const { style } = block;
    // The marker of a list may come from any face.
    if (style?.hangulWidths === undefined || style.lineHeightPt === undefined || block.type === 'list-item') continue;
    const own = ownLine(block);
    if (own === undefined || twips(own) > twips(style.lineHeightPt)) continue;
    style.minLineHeightPt = style.lineHeightPt;
    delete style.lineHeightPt;
  }
}

/** Roughly how many lines `block` takes in a column of `width` px. */
function countLines(block: Block, width: number): number {
  const { marginLeft = 0, marginRight = 0, textIndent = 0, breakCjk } = block.style;
  const room = Math.max(8, width - marginLeft - marginRight);
  let lines = 1;
  let at = textIndent;
  for (const { text, style } of block.inlines) {
    if (style.image) continue;
    const size = sizeOf({ text, style }) * PX_PER_PT * (style.charScale ?? 1);
    const widthOf = (part: string) => textEms(part) * size + [...part].length * (style.letterSpacing ?? 0) * PX_PER_PT;
    // Lines break at spaces, or anywhere between syllables.
    for (const piece of text.match(breakCjk ? /\n|\s|[^\s]/gu : /\n|[^\S\n]+|\S+/g) ?? []) {
      const wide = widthOf(piece);
      if (piece === '\n') {
        lines++;
        at = 0;
      } else if (at + wide > room + 1 && at > 0) {
        if (piece.trim() === '') continue;
        lines += Math.ceil(wide / room) || 1;
        at = wide % room;
      } else {
        // A word alone on its line; a hanging indent leaves the first one more room.
        at += wide;
        if (at > room + 1) {
          lines += Math.ceil(at / room) - 1;
          at %= room;
        }
      }
    }
  }
  return lines;
}

const isParagraph = (block: Block | undefined): block is Block =>
  !!block && !['table', 'page-break', 'horizontal-rule'].includes(block.type);

const isHangul = (block: Block) => block.style?.hangulWidths === true || block.tableData?.cellLayout === 'hwp';

const isEmpty = (block: Block) => block.inlines.every(({ text, style }) => text === '' && !style.image);

/** Set `value` as what the paragraph asks for itself. */
function setSpacing(style: BlockStyle, side: 'Top' | 'Bottom', value: number): void {
  style[`margin${side}`] = Math.max(0, value);
  style[`authoredMargin${side}`] = true;
}

const hangsWithTab = ({ inlines, style }: Block): boolean =>
  !!style && style.textIndent < 0 && inlines.some(({ text }) => text.includes('\t'));

/** Whether the tabs of `block` pass its hanging indent by, as in Hangul (`tabRuler`). */
export const passesHangingIndent = (block: Block): boolean => hangsWithTab(block) && block.style.hangulWidths === true;

/** Whether they stop there, as in Word, with no stop of its own in that place. */
export const needsHangingStop = (block: Block): boolean => hangsWithTab(block) && !block.style.hangulWidths
  && !readTabStops(block.style.tabStops)?.some(({ pos }) => pxToTwips(pos) === pxToTwips(block.style.marginLeft));

/**
 * The stops of `block` with those Hangul has every so far before the hanging
 * indent: Word passes them by for the one it has there, unless they are written.
 */
function stopsBeforeIndent({ style }: Block): BlockStyle['tabStops'] {
  const stops = readTabStops(style.tabStops) ?? [];
  const step = readDefaultTab(style.defaultTab) ?? DEFAULT_TAB_PX;
  const last = stops[stops.length - 1]?.pos ?? 0;
  for (let pos = (Math.floor(last / step) + 1) * step; pos < style.marginLeft && stops.length < MAX_TAB_STOPS; pos += step) {
    stops.push({ pos, align: 'left' });
  }
  return stops;
}

/** `block` with lines of its own pitch whatever font Word has for it. */
function wordParagraph(block: Block): Block {
  const style = { ...block.style };
  if (passesHangingIndent(block)) style.tabStops = stopsBeforeIndent(block);
  const pitch = pitchOf(block);
  // An exact pitch would cut a picture off.
  if (block.inlines.some(inLineImage)) {
    delete style.lineHeightPt;
    style.minLineHeightPt = pitch;
  } else style.lineHeightPt = pitch;
  // No font of Word's has a space a quarter em wide that keeps words together.
  const inlines = block.inlines.map((inline) => ({ ...inline, text: inline.text.replace(FIXED_SPACE, '\u00A0') }));
  return { ...block, inlines, style };
}

/** The most Hangul takes off the letters of a text to keep it on one line, as a share of it. */
const MAX_SQUEEZE = 0.5;

/** `block` with its letters as close as Hangul sets them where it keeps a text on one line. */
function squeezed(block: Block, width: number): Block {
  const { oneLine, marginLeft = 0, marginRight = 0, textIndent = 0 } = block.style;
  if (!oneLine) return block;
  const room = (width - marginLeft - marginRight - Math.max(0, textIndent)) / PX_PER_PT;
  let wide = 0;
  let letters = 0;
  for (const inline of block.inlines) {
    if (inline.style.image || inline.text.includes('\n')) return block;
    letters += [...inline.text].length;
    wide += textEms(inline.text, true) * sizeOf(inline) * (inline.style.charScale ?? 1) + [...inline.text].length * (inline.style.letterSpacing ?? 0);
  }
  if (wide <= room || wide * MAX_SQUEEZE > room) return block;
  const less = (wide - room) / letters;
  return { ...block, inlines: block.inlines.map((inline) => ({ ...inline, style: { ...inline.style, letterSpacing: (inline.style.letterSpacing ?? 0) - less } })) };
}

/**
 * `blocks`, which stand in a column `width` px wide, for Word. The margins of a
 * table go to the paragraph beside it: Word's tables have none.
 */
export function hangulBlocksForWord(
  blocks: readonly Block[], width: number | ((index: number) => number), inCell = false,
): Block[] {
  const out = blocks.map((block, i): Block => {
    if (block.type === 'table' && block.tableData?.cellLayout === 'hwp') {
      return { ...block, style: { ...block.style }, tableData: wordTable(block.tableData, typeof width === 'number' ? width : width(i)) };
    }
    // Text put into a cell since has its lines from the table.
    const own = (inCell || block.style?.hangulWidths) && isParagraph(block);
    // Word takes an indent as it is, wider than the cell too.
    if (own && inCell && typeof width === 'number') return squeezed(wordParagraph(fitIndents(block, width)), width);
    return own ? wordParagraph(block) : { ...block, style: { ...block.style } };
  });
  let end = out.length;
  out.forEach((block, i) => {
    if (block.tableData?.cellLayout !== 'hwp') return;
    const [above, below] = [out[i - 1], out[i + 1]];
    if (block.style.authoredMarginTop && isParagraph(above)) {
      setSpacing(above.style, 'Bottom', (above.style.marginBottom || 0) + block.style.marginTop);
      setSpacing(block.style, 'Top', 0);
    }
    // A form fills its page with a table. What is empty below it would open another one.
    if (!inCell && isParagraph(below) && isEmpty(below) && below.type === 'paragraph' && (!out[i + 2] || out[i + 2].type === 'page-break')) {
      Object.assign(below.style, { lineHeightPt: 1, minLineHeightPt: undefined, marginTop: 0, authoredMarginTop: true, marginBottom: 0, authoredMarginBottom: true });
      below.inlines = [{ text: '', style: { ...below.inlines[0]?.style, fontSize: 1 } }];
      // The export ends a body on such a line by itself, which the import knows as its own.
      if (!out[i + 2] && below.style.pageTop === undefined && !below.style.pageOrientation) end = i + 1;
    } else if (block.style.authoredMarginBottom && isParagraph(below)) {
      setSpacing(below.style, 'Top', (below.style.marginTop || 0) + block.style.marginBottom);
      setSpacing(block.style, 'Bottom', 0);
    }
  });
  return out.slice(0, end);
}

function wordTable(data: TableData, width: number): TableData {
  const heightOf = (r: number) => normalizeRowHeight(data.rowHeights?.[r]) ?? 0;
  const heights = data.rows.map((_, r) => heightOf(r));
  const rows = data.rows.map((row, r) => ({
    ...row,
    cells: row.cells.map((cell, c): TableCell => {
      if (cell.colSpan === 0) return cell;
      const share = data.columnWidths.slice(c, c + Math.max(1, cell.colSpan ?? 1)).reduce((sum, w) => sum + (w || 0), 0);
      const inner = Math.max(1, share * width - 2 * (normalizeCellPadding(cell.style.padding) ?? DEFAULT_CELL_STYLE.padding!));
      let height = 0;
      for (let at = r; at < Math.min(data.rows.length, r + Math.max(1, cell.rowSpan ?? 1)); at++) height += heightOf(at);
      const blocks = hangulBlocksForWord(cell.blocks, inner, true);
      const paddingY = cellPaddingY(cell);
      // Word takes the line above a row from the height of the row.
      const { missing, needed } = fitCell(blocks, inner, height, 2 * paddingY, rowBorderRoom(data, r));
      if ((cell.rowSpan ?? 1) <= 1) heights[r] = Math.max(heights[r], needed);
      letLinesGrow(blocks);
      return { ...cell, blocks, ...(missing > 0 && { style: { ...cell.style, paddingY: Math.max(0, paddingY - missing / 2) } }) };
    }),
  }));
  const out = { ...data, rows };
  tableHeights.set(out, heights.reduce((sum, height) => sum + height, 0));
  return out;
}

/** Roughly how high `blocks` made here are in Word, in a column of `width` px. */
function blocksHeight(blocks: readonly Block[], width: number): number {
  let height = 0;
  for (const block of blocks) {
    height += (block.style.marginTop || 0) + (block.style.marginBottom || 0);
    if (block.tableData) height += tableHeight(block.tableData);
    else {
      const pictures = block.inlines.reduce((max, inline) => Math.max(max, inLineImage(inline)?.height ?? 0), 0);
      height += Math.max(pictures, countLines(block, width) * (block.style.lineHeightPt ?? block.style.minLineHeightPt ?? 0) * PX_PER_PT);
    }
  }
  return height;
}

/**
 * Hangul leaves out the space under the last line of a cell, Word counts it.
 * Where a cell `height` px high has no room for it between its `padding`, the
 * lines of the last paragraph give it up, each an equal part, so that the row
 * is as high as in Hangul. `line` is what the line above the row takes from it.
 * Returns what is still `missing` then, and the height `needed` in Hangul.
 */
function fitCell(blocks: Block[], width: number, height: number, padding: number, line: number): { missing: number; needed: number } {
  const last = blocks[blocks.length - 1];
  if (!isParagraph(last) || last.style.lineHeightPt === undefined) return { missing: 0, needed: 0 };
  const others = padding + blocksHeight(blocks.slice(0, -1), width) + (last.style.marginTop || 0);
  const lines = countLines(last, width);
  const pitch = last.style.lineHeightPt * PX_PER_PT;
  const size = sizeOf(tallest(last)) * PX_PER_PT;
  // The row grows in Hangul too where its text is higher than what is stored.
  const needed = others + (lines - 1) * pitch + size;
  const room = Math.max(height, needed) - line - ROW_SLACK_PX;
  if (others + lines * pitch + (last.style.marginBottom || 0) <= room) return { missing: 0, needed };
  setSpacing(last.style, 'Bottom', 0);
  // Where there is nothing to read nothing can be cut off.
  const least = isEmpty(last) ? PX_PER_PT : Math.min(size * LEAST_LINE, pitch);
  const fitted = Math.min(pitch, Math.max(least, (room - others) / lines));
  last.style.lineHeightPt = fitted / PX_PER_PT;
  return { missing: others + lines * fitted - room, needed };
}

/** How high the tables made here are in Hangul, with the rows that grow for their text. */
const tableHeights = new WeakMap<TableData, number>();
const tableHeight = (data: TableData) => tableHeights.get(data) ?? 0;

/**
 * How far the last line of a page goes over its end in Hangul, in px, which
 * wants no more room there than for the text: the space between the lines most
 * of the text outside tables has.
 */
function gapUnderPage(blocks: readonly Block[]): number {
  const shares = new Map<number, number>();
  for (const block of blocks) {
    const { style } = block;
    if (!isParagraph(block) || !style.hangulWidths || !style.spacingOverflow || style.lineHeightPt === undefined) continue;
    const gap = Math.max(0, style.lineHeightPt - sizeOf(tallest(block)));
    const length = block.inlines.reduce((sum, { text }) => sum + text.length, 0);
    shares.set(gap, (shares.get(gap) ?? 0) + length);
  }
  let most = 0;
  let gapOfMost = 0;
  for (const [gap, length] of shares) if (length > most) [most, gapOfMost] = [length, gap];
  // One line does not fill a page.
  return most > 200 ? gapOfMost * PX_PER_PT : 0;
}

/**
 * Hangul lets a table that is one character of its line run into the bottom
 * margin; Word breaks it, or moves it whole and leaves a page empty. A section
 * with a table as high as its page gets that much less of a margin, and any
 * other `gapUnderPage`: written to the block that starts the section, or
 * returned for the document's own.
 */
function makeRoomUnderPages(blocks: Block[], setup: PageSetup): number {
  let current = setup;
  let start: Block | undefined;
  const gap = gapUnderPage(blocks);
  let ofDocument = Math.min(gap, Math.max(0, setup.margins.bottom));
  for (const block of blocks) {
    const next = block.style ? nextSetup(block, setup, current) : current;
    if (next !== current) {
      [current, start] = [next, block];
      if (gap > 0) Object.assign(block.style, { pageTop: next.margins.top, pageBottom: Math.max(0, next.margins.bottom - gap) });
    }
    if (block.tableData?.cellLayout !== 'hwp' || !block.tableData.keepTogether) continue;
    const { top, bottom } = current.margins;
    const lack = tableHeight(block.tableData) + PAGE_SLACK_PX - (getEffectiveDimensions(current).height - top - bottom);
    // One that is much higher goes over several pages in Hangul too.
    if (!(lack > 0) || lack > bottom + PAGE_SLACK_PX) continue;
    const left = Math.max(0, bottom - lack);
    if (start) Object.assign(start.style, { pageTop: top, pageBottom: Math.min(start.style.pageBottom ?? bottom, left) });
    else ofDocument = Math.max(ofDocument, bottom - left);
  }
  return ofDocument;
}

/** `doc` for Word where it came from Hangul; the same blocks where it did not. */
export function hangulForWord(doc: Document): Document {
  const setup = resolvePageSetup(doc.pageSetup);
  const width = textWidth(setup);
  const widths = contentWidths(doc.blocks, setup);
  const blocks = hangulBlocksForWord(doc.blocks, (i) => (typeof widths === 'number' ? widths : widths[i]));
  const lack = makeRoomUnderPages(blocks, setup);
  letLinesGrow(blocks);
  const region = (key: RegionKey) => {
    const own = doc[key];
    if (!own) return undefined;
    const inside = hangulBlocksForWord(own.blocks, width);
    // One higher than its margin pushes the text in Word and not in Hangul. It
    // starts nearer to the edge of the page, as the editor has it.
    const { top, bottom } = setup.margins;
    const margin = regionSide(key) === 'footer' ? bottom - Math.max(0, lack) : top;
    const last = inside[inside.length - 1];
    let from = own.marginFromEdge;
    if (own.blocks.some(isHangul) && from + blocksHeight(inside, width) > margin) {
      // There is nothing for the space under the last paragraph to keep away.
      if (isParagraph(last)) setSpacing(last.style, 'Bottom', 0);
      from = Math.max(0, Math.min(from, margin - blocksHeight(inside, width)));
    }
    letLinesGrow(inside);
    return { [key]: { ...own, blocks: inside, marginFromEdge: from } };
  };
  return {
    ...doc,
    blocks,
    ...(lack > 0 && { pageSetup: { ...setup, margins: { ...setup.margins, bottom: setup.margins.bottom - lack } } }),
    ...Object.assign({}, ...REGION_KEYS.map(region)),
    ...(doc.footnotes && {
      footnotes: {
        ...doc.footnotes,
        notes: doc.footnotes.notes.map((note) => {
          const inside = hangulBlocksForWord(note.blocks, width);
          letLinesGrow(inside);
          return { ...note, blocks: inside };
        }),
      },
    }),
  };
}
