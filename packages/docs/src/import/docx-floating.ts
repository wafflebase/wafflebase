/**
 * Where the floating tables, pictures and text boxes of a DOCX body go.
 *
 * A picture behind or in front of the text stays with its paragraph and keeps
 * its place (`ImageData.float`). The model has no other floating objects, so
 * the rest becomes ordinary content at the place in the text it was drawn at.
 * That place comes from the offsets in the file and an estimate of how tall
 * the paragraphs around it are; where either says too little, the object stays
 * at its anchor.
 */
import { isTurned } from './section-margins.js';
import { layoutRow, nesting, nestTables } from './docx-nested-tables.js';
import {
  DEFAULT_BLOCK_STYLE, createBlock, getEffectiveDimensions, resolvePageSetup,
  type Block, type BlockStyle, type ImageData, type ImageFloat, type Inline, type PageSetup,
} from '../model/types.js';
import { normalizeFloat } from '../model/image-float.js';
import { MAX_TABLE_NESTING_DEPTH } from '../model/table-nesting.js';
import { LINE_EM, emPx, estimateBlocks, estimateHeight, inLineImage, lineSpans } from './docx-estimate.js';
import { sectionEndedBy } from './docx-page-breaks.js';
import { childElements, childNamed, intOr, own, wAttr, W } from './docx-xml.js';
import { emusToPx, twipsToPx } from './units.js';

/** Objects placed per document, and paragraphs looked at around each: the file is untrusted. */
const MAX_PLACED = 2000;
const MAX_REACH = 300;
/** Text boxes of a paragraph its pictures are compared with. */
const MAX_BESIDE = 50;
/** Word sets text beside an object only where an inch is left for it. */
const MIN_BESIDE = 96;
/** Most of a line, by which the text beside a table may start above it. */
const MAX_GAP = 24;
/** An empty line stands in less: a file shows it in 0.54 inch. */
const MIN_BLANK_BESIDE = 48;

/** The column a stretch of the body is laid out in, in px. */
interface Area {
  width: number;
  /** Column and page edges, from the left and top edge of the page. */
  left: number;
  top: number;
  height: number;
  pageWidth: number;
  marginWidth: number;
  /** The section keeps its own left margin. */
  turned?: boolean;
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
  /** A drawing made here that is to lie in front of the text. */
  floats?: boolean;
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

const isBlankInline = (inline: Inline) => !inLineImage(inline) && (!!inline.style.image || inline.text.trim() === '');
const isBlank = (block: Block) => isParagraph(block) && block.inlines.every(isBlankInline);
/** Whether pictures without room of their own hang on a paragraph; it has to stay. */
const holdsFloats = (block: Block) => block.inlines.some((i) => i.style.image?.float);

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

/**
 * Where a `wp:anchor` puts its drawing, unless it is relative to something
 * unknown here. `alignsDown` also takes one aligned within the page's height.
 */
function placeOf(anchor: Element, area: Area, alignsDown = false): Place | undefined {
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
  const span = own(spans, h?.getAttribute('relativeFrom'));
  if (!width || !height || width < 0 || height < 0 || !span) return undefined;
  const align = childNamed(h, 'align')?.textContent?.trim();
  const offset = px(childNamed(h, 'posOffset')?.textContent);
  const x = align === 'left' ? 0 : align === 'center' ? (span[1] - width) / 2 : align === 'right' ? span[1] - width : offset;
  const from = v?.getAttribute('relativeFrom') ?? '';
  // The bottom margin is not known apart from the top one, which it mostly equals.
  const tall = alignsDown ? own({ page: area.height + 2 * area.top, margin: area.height }, from) : undefined;
  const down = tall === undefined ? undefined
    : own({ top: 0, center: (tall - height) / 2, bottom: tall - height }, childNamed(v, 'align')?.textContent?.trim());
  const y = down ?? px(childNamed(v, 'posOffset')?.textContent);
  const base = own({ paragraph: 0, line: 0, page: 0, margin: area.top }, from);
  if (x === undefined || y === undefined || base === undefined) return undefined;
  const wraps = childElements(anchor).find((el) => el.localName.startsWith('wrap'))?.localName;
  const wrap = wraps === 'wrapTopAndBottom' ? 'none'
    : wraps && wraps !== 'wrapNone' ? 'beside' : 'over';
  return { x: span[0] + x, y: base + y, onPage: from === 'page' || from === 'margin', width, height, wrap };
}

/** The one column of a header or footer. */
function pageArea(setup: PageSetup): Area {
  const { width: pageWidth, height: pageHeight } = getEffectiveDimensions(setup);
  const { left, right, top, bottom } = setup.margins;
  const width = pageWidth - left - right;
  return { left, top, width, marginWidth: width, pageWidth, height: pageHeight - top - bottom };
}

/**
 * The placement of a picture that `anchor` puts behind or in front of the
 * text. Without an `area` only a place counted from the text is one.
 * `textLeft` is the left margin of the document, which has one for all its
 * sections.
 */
function floatOf(anchor: Element, area: Area | undefined, textLeft: number | undefined): ImageFloat | undefined {
  const wraps = childElements(anchor).find((el) => el.localName.startsWith('wrap'))?.localName;
  if (wraps && wraps !== 'wrapNone') return undefined;
  const h = childNamed(anchor, 'positionH');
  const v = childNamed(anchor, 'positionV');
  const inText = !!childNamed(h, 'posOffset') && h?.getAttribute('relativeFrom') === 'column'
    && ['paragraph', 'line'].includes(v?.getAttribute('relativeFrom') ?? '');
  if (!area && !inText) return undefined;
  const place = placeOf(anchor, area ?? NO_AREA, true);
  if (!place) return undefined;
  const fromColumn = h?.getAttribute('relativeFrom') === 'column';
  return normalizeFloat({
    x: place.x + (fromColumn || !area ? 0 : area.left - (textLeft ?? area.left)),
    y: place.y,
    fromPage: place.onPage,
    behind: ['1', 'true'].includes(anchor.getAttribute('behindDoc') ?? ''),
  });
}

const NO_AREA: Area = { width: 0, left: 0, top: 0, height: 0, pageWidth: 0, marginWidth: 0 };

/** `columns` side by side. Tables in them were sized for text `textWidth` px wide. */
function sideBySide(columns: { width: number; blocks: Block[] }[], textWidth: number): Block {
  for (const { blocks, width } of columns) nestTables(blocks, textWidth, width);
  return layoutRow(columns);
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
  /** Those that float at a distance from the page or its margin. */
  private readonly fromPageEdge = new Set<ImageData>();
  private readonly boxes = new Map<Block, { anchor: Element | undefined; blocks: Block[] }[]>();
  private readonly tables = new Map<Block, Element>();
  private atPageTop = true;
  /** Where on the page the blocks start, if not at the top margin. */
  private start: number | undefined;

  /** `body` lists the block elements of the body, `w:sectPr` last. */
  constructor(
    body: Iterable<Element>,
    setupOf: (sectPr: Element) => PageSetup,
    /** The document's, which every section has that is not turned round. */
    private readonly document?: PageSetup,
  ) {
    let section: Element[] = [];
    for (const el of body) {
      const sectPr = el.localName === 'sectPr' ? el : sectionEndedBy(el);
      section.push(el);
      if (!sectPr) continue;
      const setup = resolvePageSetup(setupOf(sectPr));
      const area = { ...columnsOf(sectPr, setup), turned: isTurned(setup, document) };
      for (const member of section) {
        if (area.width < area.marginWidth && hasColumnBreak(member)) break;
        this.areas.set(member, area);
      }
      section = [];
    }
  }

  /** The same for the block elements of a header or footer. */
  static inRegion(elements: Iterable<Element>, setup: PageSetup): DocxFloats {
    const floats = new DocxFloats([], () => setup);
    const area = pageArea(setup);
    for (const el of elements) floats.areas.set(el, area);
    return floats;
  }

  /** Place what floats in a header, or a footer, `distance` px from the edge of the page. */
  placeInRegion(blocks: Block[], kind: 'header' | 'footer', distance: number, pageHeight: number): void {
    this.start = distance;
    if (kind === 'footer') {
      // Without the boxes, which are not part of the text it holds.
      const boxed = new Set([...this.boxes.values()].flatMap((own) => own.flatMap((box) => box.blocks)));
      const area = this.areaOf.get(blocks[0]);
      this.start = pageHeight - distance - estimateBlocks(blocks.filter((b) => !boxed.has(b)), area?.width ?? 0);
    }
    this.place(blocks);
  }

  /** Remember the block of a body element, with what floats from it. */
  add(el: Element, block: Block, boxes: { content: Element; blocks: Block[] }[] = []): void {
    const area = this.areas.get(el);
    const shown = boxes.filter((box) => box.blocks.length > 0)
      .map(({ content, blocks }) => ({ anchor: anchorAround(content), blocks }));
    this.float(block, area, shown.map(({ anchor }) => anchor));
    if (!area) return;
    this.areaOf.set(block, area);
    const tblpPr = block.type === 'table' && childNamed(childNamed(el, 'tblPr'), 'tblpPr');
    if (tblpPr) this.tables.set(block, tblpPr);
    if (shown.length > 0) this.boxes.set(block, shown);
  }

  /**
   * Let the pictures of `block` that lie behind or in front of the text do so.
   * One beside a text box of the paragraph stays: the box is put into the
   * text, and needs a column of its own to be clear of the picture.
   */
  private float(block: Block, area: Area | undefined, boxes: (Element | undefined)[]): void {
    const besides = area ? boxes.slice(0, MAX_BESIDE).flatMap((box) => (box && placeOf(box, area)) ?? []) : [];
    for (const { style: { image } } of block.inlines) {
      const anchor = image && this.pictures.get(image);
      if (!image || !anchor) continue;
      const float = 'wrap' in anchor
        ? anchor.floats ? normalizeFloat({ x: anchor.x, y: anchor.y, fromPage: anchor.onPage }) : undefined
        : floatOf(anchor, area, area?.turned ? undefined : this.document?.margins.left);
      const place = 'wrap' in anchor ? anchor : area && placeOf(anchor, area);
      if (!float || (place && besides.some((box) => areBeside(place, box)))) continue;
      image.float = float;
      this.pictures.delete(image);
      if (!('wrap' in anchor) && childNamed(anchor, 'positionH')?.getAttribute('relativeFrom') !== 'column') this.fromPageEdge.add(image);
    }
  }

  /** The column `blocks` went into starts `left` px into the text, which a place on the page does not. */
  intoColumn(blocks: Block[], left: number): void {
    for (const { inlines } of blocks) {
      for (const { style: { image } } of inlines) {
        if (image?.float && this.fromPageEdge.has(image)) image.float = { ...image.float, x: image.float.x - left };
      }
    }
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

  /** Text boxes that lie across the columns of a section, side by side where they were drawn so. */
  acrossColumns(boxes: Block[]): Block[] {
    if (boxes.length === 0) return boxes;
    const across = new Set(boxes);
    const placed = new Map<Block, Block[]>();
    const moved = new Set<Block>();
    for (const [anchor, own] of this.boxes) {
      const area = this.areaOf.get(anchor);
      if (own.length < 2 || !area || !own.every((box) => box.blocks.every((block) => across.has(block)))) continue;
      const places = own.map((box) => box.anchor && placeOf(box.anchor, area));
      if (places.includes(undefined)) continue;
      placed.set(own[0].blocks[0], rowsOf(own.map((box, i) => ({ ...places[i]!, picture: false, blocks: box.blocks }))).flatMap((row) =>
        (row.length > 1 ? [sideBySide(columnsFor(row, row[0].y, area.marginWidth), area.marginWidth)] : row[0].blocks)));
      for (const box of own) for (const block of box.blocks) moved.add(block);
    }
    return boxes.flatMap((block) => placed.get(block) ?? (moved.has(block) ? [] : [block]));
  }

  /** Leave a floating table where its paragraph is. */
  keepInPlace(table: Block): void {
    this.tables.delete(table);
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
    let top = this.start ?? area.top;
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
      if (start === undefined) continue;
      const above = offset + (from === 'margin' ? area.top : 0) - start;
      let end = i + 1;
      let height = 0;
      while (offset > 0 && end - i <= MAX_REACH && isParagraph(blocks[end]) && this.areaOf.get(blocks[end]) === area) {
        const next = height + estimateHeight(blocks[end], area.width);
        if (next > above + 1) break;
        height = next;
        end++;
      }
      const moves = end > i + 1;
      if (moves) {
        const [table] = blocks.splice(i, 1);
        blocks.splice(end - 1, 0, table);
        i = end - 1;
      }
      this.fillBeside(blocks, i, above - height, tblpPr);
      // The caret needs a place after the last table.
      if (moves && i === blocks.length - 1) blocks.push(createBlock());
    }
  }

  /**
   * Give the paragraphs after the table at `index` their place next to it,
   * where Word leaves room for them. `gap` is how far below the top of the
   * first one the table was put.
   */
  private fillBeside(blocks: Block[], index: number, gap: number, tblpPr: Element): void {
    const table = blocks[index];
    const area = this.areaOf.get(table)!;
    // One that starts further up lies beside text before it, and lower down in the middle of a paragraph.
    if (gap < -4 || gap > MAX_GAP) return;
    const x = table.style.marginLeft;
    const width = table.tableData!.columnWidths.reduce((a, b) => a + b, 0) * area.width;
    const clearance = (side: string) => Math.max(0, twipsToPx(intOr(wAttr(tblpPr, side), 0)));
    const left = x - clearance('leftFromText');
    const right = Math.max(x, 0) + width + clearance('rightFromText');
    const onLeft = area.width - right >= left;
    const room = onLeft ? area.width - right : left;
    if (!(room >= MIN_BLANK_BESIDE)) return;

    const bottom = gap + estimateHeight(table, area.width);
    const lines: { block: Block; style: BlockStyle }[] = [];
    let texts = 0;
    let top = 0;
    for (let i = index + 1; i - index <= MAX_REACH; i++) {
      const block = blocks[i];
      if (!isParagraph(block) || this.areaOf.get(block) !== area || this.floatsFrom(block) || holdsFloats(block)) break;
      const blank = isBlank(block);
      if (!blank && room < MIN_BESIDE) break;
      const style = onLeft ? outdented(block.style, right)
        : { ...block.style, marginRight: Math.max(0, (block.style.marginRight ?? 0) - (area.width - left)) };
      const height = estimateHeight({ ...block, style }, room);
      if (top + (blank ? height / 2 : 2) >= bottom) break;
      if (!blank) texts = lines.length + 1;
      lines.push({ block, style });
      top += height;
    }

    if (texts === 0) {
      // Empty lines next to the table show nothing; one keeps it apart from another table.
      const next = blocks[index + 1 + lines.length];
      const drop = next && next.type !== 'table' ? lines.length : lines.length - 1;
      if (drop > 0) blocks.splice(index + 1, drop);
      return;
    }
    // Word would let long text run on under the table; a cell cannot. The row may go into a column.
    if (top > bottom * 1.5 + 40 || bottom > area.height || x + width > area.width + 1 || nesting([table]) + 2 >= MAX_TABLE_NESTING_DEPTH) return;
    for (const { block, style } of lines) block.style = style;
    const text = { width: room, blocks: lines.map(({ block }) => block) };
    if (!onLeft) table.style.marginLeft = x - left;
    const beside = { width: area.width - room, blocks: [table] };
    blocks.splice(index, 1 + lines.length, sideBySide(onLeft ? [beside, text] : [text, beside], area.width));
    if (!blocks[index + 1] || blocks[index + 1].type === 'table') blocks.splice(index + 1, 0, createBlock());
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
    const blank = block.inlines.every((i) => floating(i) || isBlankInline(i));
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
      // An empty line keeps the size of its text.
      const { image: _, ...style } = block.inlines[0].style;
      block.inlines = kept.length > 0 ? kept : [{ text: '', style }];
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
      // Empty lines go on beside the object. It takes no height of its own in
      // Word, but does here, so it replaces as many of them as it is tall.
      const wrapped = row.every((item) => item.wrap === 'beside') && covered.every((l) => l.blank)
        && widestGap(row, area.width) >= MIN_BLANK_BESIDE;
      let room = Math.max(...row.map((item) => estimateBlocks(item.blocks, area.width)));
      covered.forEach((l, i) => {
        if (!l.blank) return;
        if (wrapped) {
          if (room < l.height / 2) return;
          room -= l.height;
        } else if (over ? middle(l) <= top : first + i !== at || boxes) return;
        gone.add(first + i);
      });
      // A picture always took the place of its empty paragraph.
      if (!boxes && lines[at].blank) gone.add(at);
      lines.forEach((l, i) => { if (holdsFloats(l.block)) gone.delete(i); });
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

/** Whether two objects are next to each other, for most of the lower one. */
function areBeside(a: Place, b: Place): boolean {
  const shared = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  const apart = a.x >= b.x + b.width - 4 || b.x >= a.x + a.width - 4;
  return a.onPage === b.onPage && a.wrap !== 'none' && b.wrap !== 'none' && apart && shared > Math.min(a.height, b.height) / 2;
}

/** Items next to each other make a row; the rows come from the top down. */
function rowsOf(items: Item[]): Item[][] {
  const rows: Item[][] = [];
  for (const item of [...items].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const row = rows[rows.length - 1];
    const fits = row && row.length < 8 && row.every((other) => areBeside(item, other));
    if (fits) row.push(item);
    else rows.push([item]);
  }
  return rows.map((row) => row.sort((a, b) => a.x - b.x));
}

/** The widest room that `row`, from left to right, leaves in a column of `width`. */
function widestGap(row: Item[], width: number): number {
  let edge = 0;
  let widest = 0;
  for (const item of row) {
    widest = Math.max(widest, item.x - edge);
    edge = Math.max(edge, item.x + item.width);
  }
  return Math.max(widest, width - edge);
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
    // A right indent counts from the edge of the column, not from the object. A
    // line that does not wrap around that one breaks at its own edge as well:
    // spaces and tabs at the end run on under the object.
    style: onLeft
      ? outdented(block.style, right)
      : { ...block.style, marginRight: Math.max(wraps ? 0 : -Infinity, (block.style.marginRight ?? 0) - (area.width - left)) },
  }));
  // Lines that wrap beside the object are more, and leave less text next to it.
  const bottom = Math.max(...row.map((item) => item.y + item.height));
  let at = clear[0]?.top ?? 0;
  let count = 0;
  for (; count < clear.length && at + 2 < bottom; count++) at += estimateHeight(narrowed[count], wraps || onLeft ? room : area.width);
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
