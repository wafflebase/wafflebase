/**
 * Text of a table cell set in columns (다단). The model has columns nowhere,
 * so they become the cells of a table without lines in that cell. Which
 * paragraph is in which column is what the file says: a column break, or the
 * place Hangul last gave the paragraph.
 */
import type { HwpColumns, HwpParagraph } from './ir.js';

export interface ColumnRun {
  /** Absent for text across the whole cell. */
  columns?: HwpColumns;
  /** The paragraphs of each column; one list without `columns`. */
  parts: HwpParagraph[][];
}

/** The paragraphs of a cell by column definition, each of which goes as far as the next. */
export function columnRuns(paragraphs: HwpParagraph[]): ColumnRun[] {
  if (!paragraphs.some(({ columns }) => columns && columns.count > 1)) return [{ parts: [paragraphs] }];
  const out: ColumnRun[] = [];
  let start = 0;
  for (let i = 1; i <= paragraphs.length; i++) {
    if (i < paragraphs.length && !paragraphs[i].columns) continue;
    const [first, ...rest] = paragraphs.slice(start, i);
    const { columns } = first;
    // Without the definition, which is in the table now.
    const own = [{ ...first, columns: undefined }, ...rest];
    const parts = columns && columns.count > 1 ? columnParts(own, columns.count) : [own];
    // More breaks than columns: Hangul goes on in the first column of the next page.
    if (parts.length === 1) out.push({ parts });
    else for (let p = 0; p < parts.length; p += columns!.count) out.push({ columns, parts: parts.slice(p, p + columns!.count) });
    start = i;
  }
  return out;
}

function columnParts(paragraphs: HwpParagraph[], count: number): HwpParagraph[][] {
  const broken = (p: HwpParagraph) => p.breakBefore === 'column';
  let top = -Infinity;
  const parts = splitBefore(paragraphs, (p) => {
    const at = p.laidOut?.top;
    const higher = at !== undefined && at < top;
    // A break before a paragraph set further down the same column is an old one.
    const lower = at !== undefined && at > top && top !== -Infinity;
    top = at ?? top;
    return higher || (broken(p) && !lower);
  });
  if (parts.length > 1 && parts.length <= count) return parts;
  // Cut by a page as well, where the columns start over, or never laid out.
  const authored = splitBefore(paragraphs, broken);
  if (authored.length > 1) return authored;
  const lines = (p: HwpParagraph) => Math.max(1, p.laidOut?.count ?? 1);
  const each = paragraphs.reduce((sum, p) => sum + lines(p), 0) / count;
  let above = 0;
  let column = 0;
  return splitBefore(paragraphs, (p) => {
    const next = above >= each * (column + 1);
    if (next) column++;
    above += lines(p);
    return next;
  });
}

function splitBefore(paragraphs: HwpParagraph[], starts: (p: HwpParagraph) => boolean): HwpParagraph[][] {
  const parts: HwpParagraph[][] = [];
  for (const p of paragraphs) {
    // Asked of every paragraph, as it may keep count.
    if (starts(p) && parts.length > 0) parts.push([p]);
    else if (parts.length > 0) parts[parts.length - 1].push(p);
    else parts.push([p]);
  }
  return parts;
}

/** The width of each column and the gap after it, which fill `width` (HWPUNIT). */
export function columnSizes({ count, gap, sizes }: HwpColumns, width: number): { width: number; gap: number }[] {
  const total = sizes?.length === count ? sizes.reduce((sum, [own, after], i) => sum + own + (i < count - 1 ? after : 0), 0) : 0;
  if (total > 0 && sizes!.every(([own]) => own > 0)) {
    // Shares of the whole, not lengths.
    return sizes!.map(([own, after], i) => ({ width: (own / total) * width, gap: i < count - 1 ? (after / total) * width : 0 }));
  }
  const between = gap * (count - 1) < width / 2 ? gap : 0;
  return Array.from({ length: count }, (_, i) => ({ width: (width - between * (count - 1)) / count, gap: i < count - 1 ? between : 0 }));
}
