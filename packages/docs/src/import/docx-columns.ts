/**
 * Multi-column sections for the DOCX import. The model lays text out in one
 * column, so a section that fits a page becomes a borderless one-row table
 * with a cell per column. What does not fit is flattened into one column.
 */
import type { Block } from '../model/types.js';
import { MAX_TABLE_NESTING_DEPTH } from '../model/table-nesting.js';
import { estimateBlocks, estimateHeight } from './docx-estimate.js';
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
  const count = intOr(wAttr(cols, 'num'), own.length);
  if (count < 2 || count > MAX_COLUMNS) return undefined;
  const equal = !['0', 'false', 'off'].includes(wAttr(cols, 'equalWidth') ?? '');
  if (!equal && own.length === count && own.every((col) => px(col, 'w') > 0)) {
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
  const found: Pick<DocxSection, 'sectPr' | 'elements' | 'columnEnds'>[] = [];
  let open: Element[] = [];
  for (const el of elements) {
    open.push(el);
    const sectPr = endedSection(el);
    if (!sectPr) continue;
    const last = found[found.length - 1];
    const columns = last && childVal(sectPr, 'type') === 'nextColumn' ? readColumns(sectPr) : undefined;
    if (columns && columns.widths.length === readColumns(last.sectPr)?.widths.length) {
      last.columnEnds.add(last.elements[last.elements.length - 1]);
      last.elements.push(...open);
    } else found.push({ sectPr, elements: open, columnEnds: new Set() });
    open = [];
  }
  const pagesKnown = elements.some((el) => has(el, 'lastRenderedPageBreak'));
  return found.map((section, i) => {
    const next = found[i + 1];
    // Word also marks a column break, and the first paragraph for its own page.
    const crossesPage = section.elements.slice(1).some((el) => startsPage(el) && !hasBreak(el, 'column'))
      || hasBreak(section.elements[0], 'page');
    return {
      ...section,
      columns: readColumns(section.sectPr),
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

/** The content per column, or nothing when it may not fit one page. */
function splitColumns(blocks: Block[], section: DocxSection, columns: Columns): Block[][] | undefined {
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
    return parts.every((part, i) => estimateBlocks(part, widths[i]) <= page * TRUSTED_FILL) ? parts : undefined;
  }
  const heights = blocks.map((block) => estimateHeight(block, Math.min(...widths)));
  const limit = page * (section.knownOnePage ? TRUSTED_FILL : SAFE_FILL);
  // The lowest height at which the columns hold everything.
  let low = 0;
  let high = limit;
  if (fill(blocks, heights, high).length > widths.length || heights.some((h) => h > limit)) return undefined;
  while (high - low > 1) {
    const mid = (low + high) / 2;
    if (fill(blocks, heights, mid).length <= widths.length) high = mid;
    else low = mid;
  }
  // Only a continuous break evens the columns out; else each is filled in turn.
  const out = fill(blocks, heights, section.balanced ? high : Math.max(high, page * SAFE_FILL));
  while (out.length < widths.length) out.push([]);
  return out;
}

/** The blocks of a section left as one column, where a column break has no column to go to. */
export function flattened(blocks: Block[], section: DocxSection | undefined): Block[] {
  // With one column, the next one is on the next page.
  if (!section?.columns) return blocks.map((block) => (isColumnBreak(block) ? pageBreakBlock() : block));
  return blocks.filter((block) => !isColumnBreak(block));
}

function nesting(blocks: Block[]): number {
  return Math.max(0, ...blocks.map((block) => (block.tableData
    ? 1 + Math.max(0, ...block.tableData.rows.flatMap((row) => row.cells.map((cell) => nesting(cell.blocks))))
    : 0)));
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
  finish: (cell: Block[], isFirst: boolean) => void,
): Block[] | undefined {
  const { columns } = section;
  if (!columns || section.crossesPage) return undefined;
  const flow = blocks.filter((block) => !spanning.has(block));
  if (flow.some((block) => block.type === 'page-break' && !isColumnBreak(block))) return undefined;
  if (nesting(flow) + 1 >= MAX_TABLE_NESTING_DEPTH) return undefined;
  if (flow.every((block) => isColumnBreak(block) || (isBlank(block) && !isLabelled(block)))) return undefined;
  const parts = splitColumns(flow, section, columns);
  if (!parts) return undefined;

  // A box hangs on a paragraph: on the first one it is above the columns.
  const first = blocks.findIndex((block) => !spanning.has(block) && !(isBlank(block) && !isLabelled(block)));
  const above = blocks.filter((block, i) => spanning.has(block) && i < first);
  const below = blocks.filter((block, i) => spanning.has(block) && i > first);
  if (above.length > 0) {
    // The blank lines that made room for it have nothing to clear any more.
    for (const part of parts) {
      while (part.length > 1 && isBlank(part[0]) && !isLabelled(part[0])) part.shift();
    }
  }

  const cells: { width: number; blocks: Block[] }[] = [];
  const add = (width: number, content: Block[]) => {
    nestTables(content, contentWidth, width);
    finish(content, cells.length === 0);
    cells.push({ width, blocks: content });
  };
  parts.forEach((part, i) => {
    add(columns.widths[i], part);
    if (columns.gaps[i] > 0) add(columns.gaps[i], []);
  });
  const rest = contentWidth - cells.reduce((sum, cell) => sum + cell.width, 0);
  if (rest > contentWidth * 0.02) add(rest, []);
  return [...above, layoutRow(cells), ...below];
}
