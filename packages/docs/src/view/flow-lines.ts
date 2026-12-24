/**
 * Presentation text bodies that place their lines after layout: columns
 * (`<a:bodyPr numCol>`) and text centred as a whole (`anchorCtr`).
 *
 * Both return new blocks and lines: the originals stay in the layout cache.
 */
import type { DocumentLayout, LayoutBlock, LayoutLine } from './layout.js';

/** `ST_TextColumnCount` allows 16. */
export const MAX_TEXT_COLUMNS = 16;

export interface TextColumns {
  /** 2 to {@link MAX_TEXT_COLUMNS}. */
  count: number;
  /** Space between two columns, in px. */
  gap: number;
  /** Height a column is filled to, in px. The last one overflows. */
  height: number;
  /** The first column is the rightmost. */
  rtl?: boolean;
}

/** The columns a layout was flowed into, for hit-testing. */
export interface FlowedColumns {
  /** Left edge of each column, in reading order. */
  lefts: number[];
  width: number;
}

/** Width of one of `columns` in a box of `width`; at least a pixel. */
export function columnWidth(columns: Pick<TextColumns, 'count' | 'gap'>, width: number): number {
  return Math.max(1, (width - columns.gap * (columns.count - 1)) / columns.count);
}

/** Pour the lines of `layout`, laid out in one column, into `columns`. */
export function flowColumns(layout: DocumentLayout, columns: TextColumns, width: number): DocumentLayout {
  const { count, gap, height, rtl } = columns;
  const colWidth = columnWidth(columns, width);
  const lefts = Array.from({ length: count }, (_, c) => (rtl ? count - 1 - c : c) * (colWidth + gap));

  let column = 0;
  let columnTop = 0;
  let filled = false;
  let tallest = 0;
  const blocks = layout.blocks.map((lb): LayoutBlock => {
    const tops: number[] = [];
    const lines = lb.lines.map((line): LayoutLine => {
      const top = lb.y + line.y;
      // Rounding in the sums must not push a line that just fits.
      if (filled && column < count - 1 && top + line.height - columnTop > height + 0.01) {
        column++;
        columnTop = top;
      }
      filled = true;
      tallest = Math.max(tallest, top + line.height - columnTop);
      tops.push(top - columnTop);
      return { ...line, x: (line.x ?? 0) + lefts[column], column };
    });
    const y = tops[0] ?? lb.y - columnTop;
    lines.forEach((line, i) => { line.y = tops[i] - y; });
    return { ...lb, y, lines };
  });
  return {
    ...layout,
    blocks,
    totalHeight: Math.max(tallest, layout.totalHeight - columnTop),
    columns: { lefts, width: colWidth },
  };
}

/** The column `x` falls in, or the nearest. */
export function columnAt(columns: FlowedColumns, x: number): number {
  let best = 0;
  let distance = Infinity;
  columns.lefts.forEach((left, c) => {
    const d = Math.max(left - x, x - (left + columns.width), 0);
    if (d < distance) {
      best = c;
      distance = d;
    }
  });
  return best;
}

/**
 * Centre the text of `layout` as one box in `width`: the box shrinks to its
 * widest line and each line keeps its alignment inside it.
 */
export function centerLines(layout: DocumentLayout, width: number): DocumentLayout {
  let widest = 0;
  const alignmentOf = (lb: LayoutBlock) => {
    const { alignment, rtl } = lb.block.style;
    return alignment === 'justify' ? (rtl ? 'right' : 'left') : alignment;
  };
  for (const lb of layout.blocks) {
    const alignment = alignmentOf(lb);
    for (const line of lb.lines) {
      let left = Infinity;
      let right = -Infinity;
      for (const run of line.runs) {
        const ink = run.text.trimEnd().length;
        if (run.imageHeight === undefined && ink === 0) continue;
        const inked = run.imageHeight !== undefined ? run.width : run.charOffsets[ink - 1] ?? run.width;
        const from = run.rtl ? run.x + run.width - inked : run.x;
        left = Math.min(left, from);
        right = Math.max(right, from + inked);
      }
      if (right < left) continue;
      // The side a line is aligned to keeps its indent inside the box.
      const extent = alignment === 'left' ? right : alignment === 'right' ? width - left : right - left;
      widest = Math.max(widest, extent);
    }
  }
  const slack = (width - widest) / 2;
  return {
    ...layout,
    blocks: layout.blocks.map((lb) => {
      const alignment = alignmentOf(lb);
      const shift = alignment === 'left' ? slack : alignment === 'right' ? -slack : 0;
      return shift === 0 ? lb : { ...lb, lines: lb.lines.map((l) => ({ ...l, x: (l.x ?? 0) + shift })) };
    }),
  };
}
