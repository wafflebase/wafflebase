/**
 * Where the floating tables, pictures and text boxes of a DOCX body go.
 *
 * The document model has no floating objects, so each becomes ordinary content
 * at the place in the text it was drawn at. That place comes from the offsets
 * in the file and an estimate of how tall the paragraphs around it are; where
 * either says too little, the object stays at its anchor.
 */
import { nestTables } from './docx-nested-tables.js';
import {
  DEFAULT_BLOCK_STYLE, createBlock, generateBlockId, getEffectiveDimensions, resolvePageSetup,
  type Block, type BlockStyle, type BorderStyle, type ImageData, type Inline, type PageSetup,
} from '../model/types.js';
import { EAST_ASIAN } from '../view/drawn-text.js';
import { sectionEndedBy } from './docx-page-breaks.js';
import { childElements, childNamed, intOr, wAttr, W } from './docx-xml.js';
import { emusToPx, twipsToPx } from './units.js';

/** Objects placed per document, and paragraphs looked at around each: the file is untrusted. */
const MAX_PLACED = 2000;
const MAX_REACH = 300;
/** Word sets text beside an object only where an inch is left for it. */
const MIN_BESIDE = 96;
/** Line height of a font, in ems, for want of its metrics. */
const LINE_EM = 1.25;

/** The column a stretch of the body is laid out in, in px. */
interface Area {
  width: number;
  /** Column and page edges, from the left and top edge of the page. */
  left: number;
  top: number;
  height: number;
  pageWidth: number;
  marginWidth: number;
}

export interface Place {
  /** From the left edge of the column. */
  x: number;
  /** From the top of the anchor paragraph, or of the page with `onPage`. */
  y: number;
  onPage: boolean;
  width: number;
  height: number;
  /** Text runs over or under it, beside it, or only above and below. */
  wrap: 'over' | 'beside' | 'none';
}

interface Item extends Place {
  blocks: Block[];
  picture: boolean;
}

/** A paragraph near an anchor; `top` counts from the top of the anchor. */
interface Line {
  block: Block;
  top: number;
  height: number;
  blank: boolean;
}

const PARAGRAPHS = new Set(['paragraph', 'heading', 'title', 'subtitle']);
const isParagraph = (block: Block | undefined): block is Block => !!block && PARAGRAPHS.has(block.type);

/** Rough width of `text` in ems: enough to tell a short line from a full one. */
export function textEms(text: string): number {
  let ems = 0;
  for (const ch of text) {
    ems += EAST_ASIAN.test(ch) ? 1 : /[\sijltfr.,:;'"|!()[\]]/.test(ch) ? 0.28 : /[A-Z@%&mwMW]/.test(ch) ? 0.7 : 0.48;
  }
  return ems;
}

const emPx = (inline: Inline) => ((inline.style.fontSize ?? 11) * 96) / 72;

/** Where each line of a paragraph starts and ends, as broken by its line breaks only. */
function lineSpans(block: Block): [number, number][] {
  const { marginLeft, textIndent } = block.style;
  const starts = [marginLeft + textIndent];
  const widths = [0];
  for (const inline of block.inlines) {
    if (inline.style.image) {
      widths[widths.length - 1] += inline.style.image.width;
      continue;
    }
    inline.text.split('\n').forEach((part, i) => {
      if (i > 0) {
        starts.push(marginLeft);
        widths.push(0);
      }
      part.split('\t').forEach((piece, tab) => {
        const at = widths.length - 1;
        // Half-inch stops, the default.
        if (tab > 0) widths[at] = (Math.floor((starts[at] + widths[at]) / 48) + 1) * 48 - starts[at];
        widths[at] += textEms(piece) * emPx(inline);
      });
    });
  }
  return widths.map((width, i) => [starts[i], starts[i] + width]);
}

function estimateHeight(block: Block, columnWidth: number): number {
  const { style } = block;
  const room = Math.max(columnWidth - style.marginLeft, 24);
  let line = Math.max(...block.inlines.map(emPx)) * LINE_EM * (style.lineHeightPt ? 1 : style.lineHeight);
  if (style.lineHeightPt) line = (style.lineHeightPt * 96) / 72;
  else if (style.minLineHeightPt) line = Math.max(line, (style.minLineHeightPt * 96) / 72);
  const lines = lineSpans(block).reduce((n, [, end]) => n + Math.max(1, Math.ceil((end - style.marginLeft) / room - 0.05)), 0);
  const pictures = style.lineHeightPt ? 0 : Math.max(0, ...block.inlines.map((i) => i.style.image?.height ?? 0));
  return Math.max(lines * line, pictures) + style.marginTop + style.marginBottom;
}

/** Left and right edge of the text of a paragraph in its column. */
function textExtent(block: Block, columnWidth: number): [number, number] {
  const { alignment, marginLeft } = block.style;
  const spans = lineSpans(block);
  const full = spans.some(([, end]) => end > columnWidth);
  if (alignment === 'left' || alignment === 'justify') {
    const start = Math.min(...spans.map(([from]) => from), ...(full ? [marginLeft] : []));
    return [start, full ? columnWidth : Math.max(...spans.map(([, end]) => end))];
  }
  const width = Math.min(columnWidth - marginLeft, Math.max(...spans.map(([start, end]) => end - start)));
  if (alignment === 'right') return [columnWidth - width, columnWidth];
  const middle = (marginLeft + columnWidth) / 2;
  return [middle - width / 2, middle + width / 2];
}

/** `block`'s style with its text `by` px further left, as far as its indents allow. */
function outdented(style: BlockStyle, by: number): BlockStyle {
  const margin = Math.min(by, Math.max(0, style.marginLeft));
  const indent = Math.min(by - margin, Math.max(0, style.textIndent));
  return { ...style, marginLeft: style.marginLeft - margin, textIndent: style.textIndent - indent };
}

const isBlank = (block: Block) =>
  isParagraph(block) && block.inlines.every((i) => !i.style.image && i.text.trim() === '');

/** The first column of a section. */
function columnsOf(sectPr: Element, setup: PageSetup): Area {
  const { width: pageWidth, height: pageHeight } = getEffectiveDimensions(setup);
  const { left, right, top, bottom } = setup.margins;
  const marginWidth = pageWidth - left - right;
  const page = { left, top, height: pageHeight - top - bottom, pageWidth, marginWidth };
  const cols = childNamed(sectPr, 'cols');
  const count = intOr(wAttr(cols, 'num'), 1);
  if (count <= 1) return { ...page, width: marginWidth };
  const own = intOr(wAttr(childNamed(cols, 'col'), 'w'), 0);
  const even = (marginWidth - twipsToPx(intOr(wAttr(cols, 'space'), 720)) * (count - 1)) / count;
  // Which later column text is in is Word's to say; only the first is known.
  return { ...page, width: Math.min(marginWidth, own > 0 ? twipsToPx(own) : Math.max(even, 24)) };
}

function hasColumnBreak(el: Element): boolean {
  const breaks = el.getElementsByTagNameNS(W, 'br');
  for (let i = 0; i < breaks.length; i++) if (wAttr(breaks[i], 'type') === 'column') return true;
  return false;
}

/** `wp:anchor` around the content of a text box that is a drawing of its own. */
function anchorAround(content: Element): Element | undefined {
  let node = content.parentElement;
  while (node && node.localName !== 'anchor') {
    // The place of a group is not that of a shape in it.
    if (node.namespaceURI === W || node.localName === 'wgp' || node.localName === 'wpc') return undefined;
    node = node.parentElement;
  }
  return node ?? undefined;
}

/** Where a `wp:anchor` puts its drawing, unless it is relative to something unknown here. */
function placeOf(anchor: Element, area: Area): Place | undefined {
  const extent = childNamed(anchor, 'extent');
  const px = (raw: string | null | undefined) => {
    const n = parseFloat(raw ?? '');
    // Past a hundred inches it is no place on any page.
    return Number.isFinite(n) && Math.abs(emusToPx(n)) < 9600 ? emusToPx(n) : undefined;
  };
  const width = px(extent?.getAttribute('cx'));
  const height = px(extent?.getAttribute('cy'));
  const h = childNamed(anchor, 'positionH');
  const v = childNamed(anchor, 'positionV');
  const spans: Record<string, [number, number]> = {
    column: [0, area.width],
    margin: [0, area.marginWidth],
    page: [-area.left, area.pageWidth],
  };
  const span = spans[h?.getAttribute('relativeFrom') ?? ''];
  if (!width || !height || width < 0 || height < 0 || !span) return undefined;
  const align = childNamed(h, 'align')?.textContent?.trim();
  const offset = px(childNamed(h, 'posOffset')?.textContent);
  const x = align === 'left' ? 0 : align === 'center' ? (span[1] - width) / 2 : align === 'right' ? span[1] - width : offset;
  const y = px(childNamed(v, 'posOffset')?.textContent);
  const from = v?.getAttribute('relativeFrom') ?? '';
  const base = { paragraph: 0, line: 0, page: 0, margin: area.top }[from];
  if (x === undefined || y === undefined || base === undefined) return undefined;
  const wraps = childElements(anchor).find((el) => el.localName.startsWith('wrap'))?.localName;
  const wrap = wraps === 'wrapTopAndBottom' ? 'none'
    : wraps && wraps !== 'wrapNone' ? 'beside' : 'over';
  return { x: span[0] + x, y: base + y, onPage: from === 'page' || from === 'margin', width, height, wrap };
}

const NO_BORDER: BorderStyle = { width: 0, color: '#000000', style: 'none' };

/** `columns` side by side, as a table without lines or padding. Tables in them were sized for text `textWidth` px wide. */
function sideBySide(columns: { width: number; blocks: Block[] }[], textWidth: number): Block {
  for (const { blocks, width } of columns) nestTables(blocks, textWidth, width);
  const total = columns.reduce((sum, column) => sum + column.width, 0);
  return {
    id: generateBlockId(),
    type: 'table',
    inlines: [],
    style: { ...DEFAULT_BLOCK_STYLE },
    tableData: {
      columnWidths: columns.map((column) => column.width / total),
      rows: [{
        cells: columns.map(({ blocks }) => ({
          blocks: blocks.length > 0 ? blocks : [createBlock()],
          style: {
            padding: 0,
            paddingY: 0,
            borderTop: NO_BORDER,
            borderBottom: NO_BORDER,
            borderLeft: NO_BORDER,
            borderRight: NO_BORDER,
          },
        })),
      }],
    },
  };
}

/** A paragraph of only `picture`, `x` into a column of `width`; `aligned` if centred or right where it can be. */
function pictureBlock(picture: Inline, x: number, width: number, aligned = true): Block {
  const block = createBlock();
  block.inlines = [picture];
  const room = width - picture.style.image!.width;
  const isAt = (edge: number) => aligned && room > 6 && Math.abs(x - edge) < 3;
  const alignment = isAt(room / 2) ? 'center' : isAt(room) ? 'right' : 'left';
  block.style = {
    ...DEFAULT_BLOCK_STYLE,
    alignment,
    marginLeft: alignment === 'left' ? Math.max(0, Math.min(x, room)) : 0,
    lineHeight: 1,
    authoredLineHeight: true,
    marginTop: 0,
    authoredMarginTop: true,
    marginBottom: 0,
    authoredMarginBottom: true,
  };
  return block;
}

export class DocxFloats {
  private readonly areas = new Map<Element, Area>();
  /** The area of each body block that is in a known one. */
  private readonly areaOf = new Map<Block, Area>();
  private readonly pictures = new Map<ImageData, Element | Place>();
  private readonly boxes = new Map<Block, { anchor: Element | undefined; blocks: Block[] }[]>();
  private readonly tables = new Map<Block, Element>();
  private atPageTop = true;

  /** `body` lists the block elements of the body, `w:sectPr` last. */
  constructor(body: Iterable<Element>, setupOf: (sectPr: Element) => PageSetup) {
    let section: Element[] = [];
    for (const el of body) {
      const sectPr = el.localName === 'sectPr' ? el : sectionEndedBy(el);
      section.push(el);
      if (!sectPr) continue;
      const area = columnsOf(sectPr, resolvePageSetup(setupOf(sectPr)));
      for (const member of section) {
        if (area.width < area.marginWidth && hasColumnBreak(member)) break;
        this.areas.set(member, area);
      }
      section = [];
    }
  }

  /** Remember the block of a body element, with what floats from it. */
  add(el: Element, block: Block, boxes: { content: Element; blocks: Block[] }[] = []): void {
    const area = this.areas.get(el);
    if (!area) return;
    this.areaOf.set(block, area);
    const tblpPr = block.type === 'table' && childNamed(childNamed(el, 'tblPr'), 'tblpPr');
    if (tblpPr) this.tables.set(block, tblpPr);
    const shown = boxes.filter((box) => box.blocks.length > 0);
    if (shown.length > 0) this.boxes.set(block, shown.map(({ content, blocks }) => ({ anchor: anchorAround(content), blocks })));
  }

  /** Where the `wp:anchor` of a drawing in a body paragraph puts it. */
  placeFor(el: Element, anchor: Element): Place | undefined {
    const area = this.areas.get(el);
    return area && placeOf(anchor, area);
  }

  /** The scale at which a picture fits the page around `el`. */
  fit(el: Element, width: number, height: number): number {
    const area = this.areas.get(el);
    return area ? Math.min(1, area.width / width, area.height / height) : 1;
  }

  /** Remember the `wp:anchor`, or the place, of a picture that is not in the line. */
  addPicture(image: ImageData, anchor: Element | Place | undefined): void {
    if (anchor) this.pictures.set(image, anchor);
  }

  /** Move everything that floats to its place in `blocks`, which start a page if `atPageTop`. */
  place(blocks: Block[], atPageTop = true): void {
    this.atPageTop = atPageTop;
    this.placeTables(blocks);
    this.placeDrawings(blocks);
  }

  /**
   * How far down the page a block starts; `undefined` when that hangs on
   * something that was not measured, such as a table above it.
   */
  private topOnPage(blocks: Block[], index: number): number | undefined {
    const area = this.areaOf.get(blocks[index]);
    if (!area) return undefined;
    let top = area.top;
    for (let i = index - 1; i >= 0; i--) {
      if (blocks[i].type === 'page-break') return top;
      if (index - i > MAX_REACH || !isParagraph(blocks[i]) || this.areaOf.get(blocks[i]) !== area) return undefined;
      top += estimateHeight(blocks[i], area.width);
    }
    return this.atPageTop ? top : undefined;
  }

  private placeTables(blocks: Block[]): void {
    let budget = MAX_PLACED;
    for (let i = 0; i < blocks.length; i++) {
      const tblpPr = this.tables.get(blocks[i]);
      if (!tblpPr || wAttr(tblpPr, 'tblpYSpec')) continue;
      if (budget-- <= 0) return;
      const area = this.areaOf.get(blocks[i])!;
      const offset = twipsToPx(intOr(wAttr(tblpPr, 'tblpY'), 0));
      const from = wAttr(tblpPr, 'vertAnchor') ?? 'margin';
      const start = from === 'text' ? 0 : this.topOnPage(blocks, i);
      if (!(offset > 0) || start === undefined) continue;
      const above = offset + (from === 'margin' ? area.top : 0) - start;
      let end = i + 1;
      let height = 0;
      while (end - i <= MAX_REACH && isParagraph(blocks[end]) && this.areaOf.get(blocks[end]) === area) {
        height += estimateHeight(blocks[end], area.width);
        if (height > above + 1) break;
        end++;
      }
      if (end === i + 1) continue;
      const [table] = blocks.splice(i, 1);
      blocks.splice(end - 1, 0, table);
      // The caret needs a place after the last table.
      if (end === blocks.length) blocks.push(createBlock());
      i = end - 1;
    }
  }

  private placeDrawings(blocks: Block[]): void {
    let budget = MAX_PLACED;
    for (let i = 0; i < blocks.length; i++) {
      if (!this.floatsFrom(blocks[i])) continue;
      if (budget-- <= 0) return;
      i = this.placeFrom(blocks, i);
    }
  }

  private floatsFrom(block: Block): boolean {
    return this.areaOf.has(block) && isParagraph(block)
      && (this.boxes.has(block) || block.inlines.some((i) => i.style.image && this.pictures.has(i.style.image)));
  }

  /** What floats from `block`, taken out of it. */
  private take(blocks: Block[], index: number, shift: number): Item[] {
    const block = blocks[index];
    const area = this.areaOf.get(block)!;
    let pageTop: number | undefined | null = null;
    const locate = (anchor: Element | Place | undefined): Place | undefined => {
      const place = anchor && ('wrap' in anchor ? anchor : placeOf(anchor, area));
      if (!place?.onPage) return place && { ...place, y: place.y + shift };
      if (pageTop === null) pageTop = this.topOnPage(blocks, index);
      return pageTop === undefined ? undefined : { ...place, y: place.y - pageTop + shift, onPage: false };
    };

    const items: Item[] = [];
    const floating = (inline: Inline) => inline.style.image && this.pictures.get(inline.style.image);
    const blank = block.inlines.every((i) => floating(i) || (!i.style.image && i.text.trim() === ''));
    const line = Math.max(...block.inlines.map(emPx)) * LINE_EM;
    const kept = block.inlines.filter((inline) => {
      const anchor = floating(inline);
      const place = anchor && locate(anchor);
      // One no taller than the text is part of it: a tick, an initial.
      if (!place || (!blank && inline.style.image!.height < line * 1.5)) return true;
      items.push({ ...place, width: inline.style.image!.width, picture: true, blocks: [pictureBlock(inline, place.x, area.width)] });
      return false;
    });
    if (kept.length < block.inlines.length) {
      block.inlines = kept.length > 0 ? kept : [{ text: '', style: {} }];
    }
    let own = this.boxes.get(block) ?? [];
    // Something came between the paragraph and its boxes, or one cannot be placed.
    const all = own.flatMap((box) => box.blocks);
    const places = own.map((box) => locate(box.anchor));
    if (all.some((b, k) => blocks[index + 1 + k] !== b) || places.includes(undefined)) own = [];
    if (own.length > 0) blocks.splice(index + 1, all.length);
    own.forEach((box, k) => items.push({ ...places[k]!, picture: false, blocks: box.blocks }));
    this.boxes.delete(block);
    return items;
  }

  /** Place what floats from `blocks[index]`; the index to go on after. */
  private placeFrom(blocks: Block[], index: number): number {
    const anchor = blocks[index];
    const area = this.areaOf.get(anchor)!;
    const items = this.take(blocks, index, 0);
    if (items.length === 0) return index;
    const line = (block: Block, top: number): Line => ({
      block, top, height: estimateHeight(block, area.width), blank: isBlank(block),
    });
    const near = (block: Block | undefined): block is Block => isParagraph(block) && this.areaOf.get(block) === area;

    // The paragraphs around the anchor that what floats from it reaches.
    const lines = [line(anchor, 0)];
    let end = index + 1;
    for (; end - index < MAX_REACH && near(blocks[end]); end++) {
      const last = lines[lines.length - 1];
      const top = last.top + last.height;
      if (this.floatsFrom(blocks[end])) {
        // Objects anchored to neighbouring empty lines make one arrangement.
        if (!lines.every((l) => l.blank)) break;
        const more = this.take(blocks, end, top);
        if (!isBlank(blocks[end]) || more.length === 0) {
          items.push(...more);
          break;
        }
        items.push(...more);
      } else if (top >= Math.max(...items.map((item) => item.y + item.height))) break;
      lines.push(line(blocks[end], top));
    }
    let start = index;
    const highest = Math.min(...items.map((item) => item.y));
    while (index - start < MAX_REACH && near(blocks[start - 1]) && isBlank(blocks[start - 1]) && !this.floatsFrom(blocks[start - 1])) {
      const { height } = line(blocks[start - 1], 0);
      if (lines[0].top - height / 2 <= highest) break;
      start--;
      lines.unshift(line(blocks[start], lines[0].top - height));
    }

    const placed = this.arrange(items, lines, lines.findIndex((l) => l.block === anchor), area);
    const rest = blocks.splice(start, end - start, ...placed);
    // A table must not end up last, nor the document empty.
    if (rest.length > 0 && start + placed.length === blocks.length && blocks[blocks.length - 1].type === 'table') blocks.push(createBlock());
    return start + placed.length - 1;
  }

  /** `items` and `lines` as one run of blocks. `at` is the anchor among the lines. */
  private arrange(items: Item[], lines: Line[], at: number, area: Area): Block[] {
    const before = new Map<number, Block[]>();
    const gone = new Set<number>();
    const taken = new Set<number>();
    const insert = (index: number, blocks: Block[]) => before.set(index, [...(before.get(index) ?? []), ...blocks]);
    const middle = (l: Line) => l.top + l.height / 2;

    for (const row of rowsOf(items)) {
      const top = Math.min(...row.map((item) => item.y));
      const bottom = Math.max(...row.map((item) => item.y + item.height));
      let first = lines.findIndex((l) => l.top + l.height > top + 2);
      if (first < 0) first = lines.length;
      let past = first;
      while (past < lines.length && (lines[past].blank ? middle(lines[past]) : lines[past].top + 2) < bottom) past++;
      const covered = lines.slice(first, past);

      if (covered.some((l) => !l.blank)) {
        const table = covered.some((_, i) => taken.has(first + i)) ? undefined : beside(row, covered, top, area);
        if (table) {
          for (let i = first; i < first + table.lines; i++) taken.add(i);
          insert(first, [table.block]);
          continue;
        }
      }

      const boxes = row.every((item) => !item.picture);
      let index = lines.findIndex((l) => middle(l) > top);
      if (index < 0) index = lines.length;
      // What a box over text belongs to is the paragraph it is anchored in.
      if (boxes && top + (bottom - top) / 2 >= 0 && index <= at && !lines[at].blank) index = at + 1;
      const over = row.every((item) => item.wrap === 'over');
      covered.forEach((l, i) => {
        if (l.blank && (over ? middle(l) > top : first + i === at && !boxes)) gone.add(first + i);
      });
      // A picture always took the place of its empty paragraph.
      if (!boxes && lines[at].blank) gone.add(at);
      insert(index, row.length > 1 ? [sideBySide(columnsFor(row, top, area.width), area.marginWidth)] : row[0].blocks);
    }

    const out: Block[] = [];
    for (let i = 0; i <= lines.length; i++) {
      out.push(...(before.get(i) ?? []));
      if (i < lines.length && !gone.has(i) && !taken.has(i)) out.push(lines[i].block);
    }
    return out;
  }
}

/** Items next to each other make a row; the rows come from the top down. */
function rowsOf(items: Item[]): Item[][] {
  const rows: Item[][] = [];
  for (const item of [...items].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const row = rows[rows.length - 1];
    const fits = row && row.length < 8 && row.every((other) => {
      const shared = Math.min(item.y + item.height, other.y + other.height) - Math.max(item.y, other.y);
      const apart = item.x >= other.x + other.width - 4 || other.x >= item.x + item.width - 4;
      return item.wrap !== 'none' && other.wrap !== 'none' && apart && shared > Math.min(item.height, other.height) / 2;
    });
    if (fits) row.push(item);
    else rows.push([item]);
  }
  return rows.map((row) => row.sort((a, b) => a.x - b.x));
}

/** Push the content of a column down or to the right, as it was drawn. */
function offset(blocks: Block[], down: number, right: number): void {
  if (blocks.length > 0 && down > 0 && isParagraph(blocks[0])) {
    blocks[0].style.marginTop += down;
    blocks[0].style.authoredMarginTop = true;
  }
  for (const block of blocks) if (block.style.alignment === 'left' && isParagraph(block)) block.style.marginLeft += Math.max(0, right);
}

/** One column per item, meeting halfway between them. */
function columnsFor(row: Item[], top: number, width: number, left = 0): { width: number; blocks: Block[] }[] {
  let from = left;
  return row.map((item, i) => {
    const next = row[i + 1];
    const edge = item.x + item.width;
    const to = next ? Math.max(from + 1, Math.min((edge + next.x) / 2, width - 1)) : Math.max(width, from + 1);
    if (item.picture) item.blocks = [pictureBlock(item.blocks[0].inlines[0], Math.max(0, item.x - from), to - from, false)];
    offset(item.blocks, item.y - top, item.picture ? 0 : item.x - from);
    const column = { width: to - from, blocks: item.blocks };
    from = to;
    return column;
  });
}

/**
 * `row` next to the first of the `covered` lines whose text clears it, or
 * which it makes room for; `undefined` when they were drawn over each other.
 */
function beside(row: Item[], covered: Line[], top: number, area: Area): { block: Block; lines: number } | undefined {
  if (row.some((item) => item.wrap === 'none')) return undefined;
  const left = Math.max(0, row[0].x);
  const right = Math.max(...row.map((item) => item.x + item.width));
  // Any other column holds text the width of which was not asked for.
  if (right > area.width + MIN_BESIDE / 2) return undefined;
  const onLeft = area.width - right > left;
  const room = onLeft ? area.width - right : left;
  if (room < MIN_BESIDE) return undefined;
  const wraps = row.every((item) => item.wrap === 'beside');
  const clears = ({ block, blank }: Line) => {
    if (blank || wraps) return true;
    const [from, to] = textExtent(block, area.width);
    // The estimate may be a tenth off.
    return onLeft ? from >= right - Math.max(4, (to - from) / 10) : to <= left + Math.max(4, (to - from) / 10);
  };
  const stop = covered.findIndex((l) => !clears(l));
  const clear = stop < 0 ? covered : covered.slice(0, stop);
  const narrowed = clear.map(({ block }) => ({
    ...block,
    style: onLeft ? outdented(block.style, right) : block.style,
  }));
  // Lines that wrap beside the object are more, and leave less text next to it.
  const bottom = Math.max(...row.map((item) => item.y + item.height));
  let at = clear[0]?.top ?? 0;
  let count = 0;
  for (; count < clear.length && at + 2 < bottom; count++) at += estimateHeight(narrowed[count], room);
  const lines = clear.slice(0, count);
  if (lines.every((l) => l.blank)) return undefined;
  // Word would let long text run on under the object; a cell cannot.
  if (wraps && at - lines[0].top > (bottom - top) * 1.5 + 40) return undefined;

  const text = lines.map((l) => l.block);
  text.forEach((block, i) => { block.style = narrowed[i].style; });
  // What sticks out above them was drawn over the page margin or over a gap.
  const base = lines[0].top;
  const cells = onLeft
    ? [...columnsFor(row, base, right), { width: room, blocks: text }]
    : [{ width: room, blocks: text }, ...columnsFor(row, base, area.width, left)];
  return { block: sideBySide(cells, area.marginWidth), lines: lines.length };
}
