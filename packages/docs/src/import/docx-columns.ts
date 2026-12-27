/**
 * Multi-column sections for the DOCX import. The model lays text out in one
 * column, so a section becomes a borderless one-row table for each page it
 * takes, with a cell per column. Where a page ends is estimated. What cannot
 * be split so is flattened into one column.
 */
import type { Block } from '../model/types.js';
import { MAX_TABLE_NESTING_DEPTH } from '../model/table-nesting.js';
import { estimateHeight } from './docx-estimate.js';
import type { DocxFloats } from './docx-floating.js';
import { layoutRow, nestTables } from './docx-nested-tables.js';
import { isColumnBreak, pageBreakBlock } from './docx-page-breaks.js';
import { childElements, childNamed, childVal, intOr, isOn, W, wAttr } from './docx-xml.js';
import { emusToPx, twipsToPx } from './units.js';

/** Word's own limit; the count is from an untrusted file. */
const MAX_COLUMNS = 45;
/** Share of a page the estimate may fill where the importer picks the split. */
const SAFE_FILL = 0.9;
/** The same where the file itself says that the columns are on one page. */
const TRUSTED_FILL = 1.25;
/** Share of a page that columns longer than it need to start on it. */
const MIN_ROOM = 0.15;

interface Columns {
  /** Column widths in px, and the gap after each but the last. */
  widths: number[];
  gaps: number[];
}

export interface DocxSection {
  sectPr: Element;
  elements: Element[];
  /** Set when the section has several columns. */
  columns?: Columns;
  /** The columns are of equal height: a continuous break ends the section. */
  balanced: boolean;
  /** Word stored where its pages begin, and none begins inside the section. */
  knownOnePage: boolean;
  /** A page begins inside the section. */
  crossesPage: boolean;
  /** Elements a new column starts after: a `nextColumn` section goes on here. */
  columnEnds: Set<Element>;
}

const px = (el: Element | null, name: string) => Math.max(0, twipsToPx(intOr(wAttr(el, name), 0)));

/** Area for text on the section's page, in px. */
function contentBox(sectPr: Element): { width: number; height: number } {
  const size = childNamed(sectPr, 'pgSz');
  const margin = childNamed(sectPr, 'pgMar');
  return {
    width: (px(size, 'w') || 816) - px(margin, 'left') - px(margin, 'right'),
    height: (px(size, 'h') || 1056) - px(margin, 'top') - px(margin, 'bottom'),
  };
}

function readColumns(sectPr: Element): Columns | undefined {
  const cols = childNamed(sectPr, 'cols');
  const own = childElements(cols).filter((el) => el.localName === 'col');
  const equal = !['0', 'false', 'off'].includes(wAttr(cols, 'equalWidth') ?? '');
  // Columns of their own widths are counted; `w:num` is for equal ones.
  const count = !equal && own.length > 0 ? own.length : intOr(wAttr(cols, 'num'), own.length);
  if (count < 2 || count > MAX_COLUMNS) return undefined;
  if (!equal && own.length > 0 && own.every((col) => px(col, 'w') > 0)) {
    return { widths: own.map((col) => px(col, 'w')), gaps: own.slice(0, -1).map((col) => px(col, 'space')) };
  }
  const gap = twipsToPx(Math.max(0, intOr(wAttr(cols, 'space'), 720)));
  const width = (contentBox(sectPr).width - gap * (count - 1)) / count;
  return width > 0 ? { widths: Array(count).fill(width), gaps: Array(count - 1).fill(gap) } : undefined;
}

/** `w:sectPr` of the section `el` ends. A cell's last paragraph can hold it too. */
function endedSection(el: Element): Element | undefined {
  if (el.localName === 'sectPr') return el;
  return Array.from(el.getElementsByTagNameNS(W, 'sectPr'))
    .find((sectPr) => (sectPr.parentNode as Element).localName === 'pPr');
}

const has = (el: Element, name: string) => el.getElementsByTagNameNS(W, name).length > 0;
const hasBreak = (el: Element, type: string) =>
  Array.from(el.getElementsByTagNameNS(W, 'br')).some((br) => wAttr(br, 'type') === type);

const startsPage = (el: Element) =>
  has(el, 'lastRenderedPageBreak') || hasBreak(el, 'page')
  || isOn(childNamed(childNamed(el, 'pPr'), 'pageBreakBefore'));

/** The sections of a body, from its block elements in document order. */
export function readSections(elements: Element[]): DocxSection[] {
  const found: (Pick<DocxSection, 'sectPr' | 'elements' | 'columnEnds' | 'columns'> & { counted: number; breaks: number })[] = [];
  let open: Element[] = [];
  for (const el of elements) {
    open.push(el);
    const sectPr = endedSection(el);
    if (!sectPr) continue;
    const last = found[found.length - 1];
    const columns = readColumns(sectPr);
    if (last?.columns && columns && childVal(sectPr, 'type') === 'nextColumn' && columns.widths.length === last.columns.widths.length) {
      last.columnEnds.add(last.elements[last.elements.length - 1]);
      for (; last.counted < last.elements.length; last.counted++) if (hasBreak(last.elements[last.counted], 'column')) last.breaks++;
      // The columns from here on, and the gap in front of them, are of this section.
      const from = last.breaks + last.columnEnds.size;
      const joined = (first: number[], then: number[], at: number) => first.map((value, i) => (i < at ? value : then[i]));
      last.columns = {
        widths: joined(last.columns.widths, columns.widths, from),
        gaps: joined(last.columns.gaps, columns.gaps, from - 1),
      };
      for (const member of open) last.elements.push(member);
    } else found.push({ sectPr, elements: open, columnEnds: new Set(), columns, counted: 0, breaks: 0 });
    open = [];
  }
  const pagesKnown = elements.some((el) => has(el, 'lastRenderedPageBreak'));
  return found.map(({ counted: _, breaks: __, ...section }, i) => {
    const next = found[i + 1];
    // Word also marks a column break, and the first paragraph for its own page.
    const crossesPage = section.elements.slice(1).some((el) => startsPage(el) && !hasBreak(el, 'column'))
      || hasBreak(section.elements[0], 'page');
    return {
      ...section,
      balanced: !!next && childVal(next.sectPr, 'type') === 'continuous',
      knownOnePage: pagesKnown && !crossesPage,
      crossesPage,
    };
  });
}

/**
 * The section whose page the document takes: the last one, unless that is only
 * a few lines (a page number, say) under the section its page began with.
 */
export function pageSection(sections: DocxSection[]): DocxSection | undefined {
  let i = sections.length - 1;
  const isTail = ({ sectPr, elements }: DocxSection) =>
    childVal(sectPr, 'type') === 'continuous' && elements.length <= 40
    && elements.every((el) => el.localName !== 'tbl' && !startsPage(el))
    && elements.reduce((n, el) => n + (el.textContent ?? '').trim().length, 0) <= 100;
  while (i > 0 && isTail(sections[i])) i--;
  return sections[i];
}

/** Whether a text box of the paragraph is wider than the first column. */
export function hasSpanningBox(pEl: Element, { widths }: Columns): boolean {
  return Array.from(pEl.getElementsByTagNameNS(W, 'txbxContent')).some((box) => {
    let node = box.parentElement;
    while (node && node !== pEl && node.localName !== 'anchor') node = node.parentElement;
    const cx = node?.localName === 'anchor' ? childNamed(node, 'extent')?.getAttribute('cx') : null;
    return emusToPx(intOr(cx ?? null, 0)) > widths[0] * 1.1;
  });
}

const isBreak = (block: Block) => block.type === 'page-break';

/** Split where each column in turn is full at `height`; more than `count` if too low. */
function fill(blocks: Block[], heights: number[], height: number): Block[][] {
  const out: Block[][] = [[]];
  let used = 0;
  blocks.forEach((block, i) => {
    if (used > 0 && used + heights[i] > height) {
      out.push([]);
      used = 0;
    }
    out[out.length - 1].push(block);
    used += heights[i];
  });
  return out;
}

/** Height of a block in a column. The size of a table is still a share of the document's text. */
function heightIn(block: Block, width: number, contentWidth: number): number {
  const share = block.tableData?.columnWidths.reduce((a, b) => a + b, 0) ?? 0;
  return estimateHeight(block, share > 0 ? Math.min(contentWidth, width / share) : width);
}

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

/**
 * The content per column of each page the section takes, or nothing when a
 * block is too tall for a column. `room` is what the first page has left.
 */
function splitPages(
  blocks: Block[], section: DocxSection, { widths }: Columns, contentWidth: number, room: number,
): Block[][][] | undefined {
  const page = contentBox(section.sectPr).height;
  const height = new Map<Block, number>();
  for (const block of blocks) {
    const h = isBreak(block) ? 0 : heightIn(block, Math.min(...widths), contentWidth);
    if (h > page * TRUSTED_FILL) return undefined;
    height.set(block, h);
  }

  const limit = () => (pages.length === 1 ? Math.min(room, page * SAFE_FILL) : page * SAFE_FILL);
  let open: Block[][] = [[]];
  const pages = [open];
  let used = 0;
  // Whether nothing but the height of the columns split the page.
  let filled = true;
  const next = (newPage: boolean) => {
    used = 0;
    if (!newPage && open.length < widths.length) {
      open.push([]);
      return;
    }
    open = [[]];
    filled = true;
    pages.push(open);
  };
  for (const block of blocks) {
    if (isBreak(block)) {
      next(!isColumnBreak(block));
      if (isColumnBreak(block)) filled = false;
      continue;
    }
    const h = height.get(block)!;
    if (used > 0 && used + h > limit()) next(false);
    open[open.length - 1].push(block);
    used += h;
  }
  if (filled && section.balanced) {
    const last = open.flat();
    const even = evenedOut(last, last.map((block) => height.get(block)!), widths.length, limit());
    if (even.length <= widths.length) pages[pages.length - 1] = even;
  }
  const kept = pages.filter((parts) => parts.some((part) => part.length > 0));
  for (const parts of kept) while (parts.length < widths.length) parts.push([]);
  return kept;
}

/** The content in columns as low as hold everything, `high` at most. */
function evenedOut(blocks: Block[], heights: number[], count: number, high: number): Block[][] {
  let low = 0;
  while (high - low > 1) {
    const mid = (low + high) / 2;
    if (fill(blocks, heights, mid).length <= count) high = mid;
    else low = mid;
  }
  return fill(blocks, heights, high);
}

/** The content per column, or nothing when it may not fit one page. */
function splitColumns(blocks: Block[], section: DocxSection, columns: Columns, contentWidth: number): Block[][] | undefined {
  const { widths } = columns;
  const page = contentBox(section.sectPr).height;
  const parts: Block[][] = [[]];
  for (const block of blocks) {
    if (isColumnBreak(block)) parts.push([]);
    else parts[parts.length - 1].push(block);
  }
  if (parts.length > widths.length) return undefined;
  if (parts.length > 1) {
    while (parts.length < widths.length) parts.push([]);
    const fits = (part: Block[], i: number) =>
      sum(part.map((block) => heightIn(block, widths[i], contentWidth))) <= page * TRUSTED_FILL;
    return parts.every(fits) ? parts : undefined;
  }
  const heights = blocks.map((block) => heightIn(block, Math.min(...widths), contentWidth));
  const limit = page * (section.knownOnePage ? TRUSTED_FILL : SAFE_FILL);
  if (fill(blocks, heights, limit).length > widths.length || heights.some((h) => h > limit)) return undefined;
  const even = evenedOut(blocks, heights, widths.length, limit);
  if (section.balanced) return even;
  // Only a continuous break evens the columns out; else each is filled in turn.
  const inTurn = fill(blocks, heights, page * SAFE_FILL);
  return inTurn.length <= widths.length ? inTurn : even;
}

/** The blocks of a section left as one column, where a column break has no column to go to. */
export function flattened(blocks: Block[], section: DocxSection | undefined): Block[] {
  // With one column, the next one is on the next page.
  if (!section?.columns) return blocks.map((block) => (isColumnBreak(block) ? pageBreakBlock() : block));
  return blocks.filter((block) => !isColumnBreak(block));
}

function nesting(blocks: Block[]): number {
  // Not by spreading: a section has more blocks than a call takes arguments.
  let deepest = 0;
  for (const { tableData } of blocks) {
    for (const row of tableData?.rows ?? []) {
      for (const cell of row.cells) deepest = Math.max(deepest, 1 + nesting(cell.blocks));
    }
  }
  return deepest;
}

const isBlank = (block: Block) => !block.tableData && block.inlines.every((inline) => inline.text.trim() === '');

/**
 * A multi-column section as blocks that keep its columns, or nothing when it
 * has to be flattened. `spanning` holds the blocks of text boxes that lie
 * across the columns; `finish` settles the blocks of one cell in place.
 */
export function columnTable(
  blocks: Block[],
  section: DocxSection,
  /** Width the document's text has, in px. */
  contentWidth: number,
  spanning: ReadonlySet<Block>,
  isLabelled: (block: Block) => boolean,
  finish: (cell: Block[], atPageTop: boolean, left: number) => void,
  floats: DocxFloats | undefined,
  /** Estimated height of what is above the section on its page. */
  above: number,
): Block[] | undefined {
  const { columns } = section;
  if (!columns) return undefined;
  const flow = blocks.filter((block) => !spanning.has(block));
  if (nesting(flow) + 1 >= MAX_TABLE_NESTING_DEPTH) return undefined;
  if (flow.every((block) => isBreak(block) || (isBlank(block) && !isLabelled(block)))) return undefined;
  const onePage = section.crossesPage || flow.some((block) => isBreak(block) && !isColumnBreak(block))
    ? undefined : splitColumns(flow, section, columns, contentWidth);
  const room = contentBox(section.sectPr).height - above;
  // With too little left of the page, the columns start on the next one.
  const onNextPage = !onePage && room < contentBox(section.sectPr).height * MIN_ROOM;
  const pages = onePage ? [onePage]
    : splitPages(flow, section, columns, contentWidth, onNextPage ? Infinity : room);
  if (!pages) return undefined;

  const at = new Map(blocks.map((block, i) => [block, i]));
  const starts = pages.map((parts, i) => (i === 0 ? 0 : at.get(parts.flat()[0])!));
  const out: Block[] = [];
  const addBoxes = (boxes: Block[]) => {
    for (const block of floats?.acrossColumns(boxes) ?? boxes) out.push(block);
  };
  pages.forEach((parts, i) => {
    if (i > 0 || onNextPage) out.push(pageBreakBlock());
    const own = blocks.slice(starts[i], starts[i + 1]).filter((block) => !isBreak(block));
    // A box hangs on a paragraph: on the first one it is above the columns.
    const first = own.findIndex((block) => !spanning.has(block) && !(isBlank(block) && !isLabelled(block)));
    const boxes = own.filter((block) => spanning.has(block));
    const over = own.slice(0, Math.max(first, 0)).filter((block) => spanning.has(block));
    const under = boxes.slice(over.length);
    if (over.length > 0) {
      // The blank lines that made room for it have nothing to clear any more,
      // nor has the distance a table floats at.
      for (const part of parts) {
        while (part.length > 1 && isBlank(part[0]) && !isLabelled(part[0])) part.shift();
        if (part.length > 0) floats?.keepInPlace(part[0]);
      }
    }
    const atPageTop = over.length === 0 && (i > 0 || onNextPage || above === 0);
    addBoxes(over);
    out.push(row(parts, columns, contentWidth, (cell, isFirst, left) => finish(cell, isFirst && atPageTop, left)));
    addBoxes(under);
  });
  // A break that ends the section still starts a page.
  const last = flow[flow.length - 1];
  if (isBreak(last) && !isColumnBreak(last)) out.push(last);
  return out;
}

/** The columns of one page. */
function row(
  parts: Block[][], columns: Columns, contentWidth: number,
  finish: (cell: Block[], isFirst: boolean, left: number) => void,
): Block {
  const cells: { width: number; blocks: Block[] }[] = [];
  const add = (width: number, content: Block[]) => {
    nestTables(content, contentWidth, width);
    finish(content, cells.length === 0, sum(cells.map((cell) => cell.width)));
    cells.push({ width, blocks: content });
  };
  parts.forEach((part, i) => {
    add(columns.widths[i], part);
    if (columns.gaps[i] > 0) add(columns.gaps[i], []);
  });
  const rest = contentWidth - sum(cells.map((cell) => cell.width));
  if (rest > contentWidth * 0.02) add(rest, []);
  return layoutRow(cells);
}
