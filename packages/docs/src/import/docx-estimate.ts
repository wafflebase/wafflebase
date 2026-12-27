/**
 * Rough sizes of imported blocks, for the importer to place content by. Text
 * is not measured: there may be no canvas, and the fonts are not loaded yet.
 */
import { tabRuler } from '../model/tab-stops.js';
import type { Block, Inline } from '../model/types.js';
import { EAST_ASIAN } from '../view/drawn-text.js';

/** Line height of a font, in ems, for want of its metrics. */
export const LINE_EM = 1.25;

/** Rough width of `text` in ems: enough to tell a short line from a full one. */
export function textEms(text: string): number {
  let ems = 0;
  for (const ch of text) {
    ems += EAST_ASIAN.test(ch) ? 1 : /[\sijltfr.,:;'"|!()[\]]/.test(ch) ? 0.28 : /[A-Z@%&mwMW]/.test(ch) ? 0.7 : 0.48;
  }
  return ems;
}

/** The picture of an inline, unless it takes no room in the line. */
export const inLineImage = ({ style: { image } }: Inline) => (image?.float ? undefined : image);

export const emPx = (inline: Inline) => ((inline.style.fontSize ?? 11) * 96) / 72;

/** Where each line of a paragraph starts and ends, as broken by its line breaks only. */
export function lineSpans(block: Block): [number, number][] {
  const { marginLeft, textIndent } = block.style;
  // Half-inch stops, the default.
  const nextStop = tabRuler(block)?.next ?? ((x: number) => ({ pos: (Math.floor(x / 48) + 1) * 48, align: 'left' }));
  const starts = [marginLeft + textIndent];
  const widths = [0];
  for (const inline of block.inlines) {
    if (inline.style.image) {
      widths[widths.length - 1] += inLineImage(inline)?.width ?? 0;
      continue;
    }
    inline.text.split('\n').forEach((part, i) => {
      if (i > 0) {
        starts.push(marginLeft);
        widths.push(0);
      }
      part.split('\t').forEach((piece, tab) => {
        const at = widths.length - 1;
        const width = textEms(piece) * emPx(inline);
        if (tab > 0) {
          const { pos, align } = nextStop(starts[at] + widths[at]);
          const share = align === 'right' ? 1 : align === 'center' ? 0.5 : 0;
          widths[at] = Math.max(widths[at], pos - width * share - starts[at]);
        }
        widths[at] += width;
      });
    });
  }
  return widths.map((width, i) => [starts[i], starts[i] + width]);
}

/** Height of a block laid out `columnWidth` px wide, with its margins. */
export function estimateHeight(block: Block, columnWidth: number): number {
  if (block.tableData) {
    const { rows, columnWidths, rowHeights } = block.tableData;
    return rows.reduce((sum, row, r) => sum + Math.max(rowHeights?.[r] ?? 0, ...row.cells.map((cell, c) => {
      if (cell.colSpan === 0 || (cell.rowSpan ?? 1) > 1) return 0;
      const span = columnWidths.slice(c, c + (cell.colSpan ?? 1)).reduce((a, b) => a + b, 0);
      return estimateBlocks(cell.blocks, span * columnWidth - 2 * (cell.style.padding ?? 0));
    })), 0);
  }
  const { style } = block;
  const room = Math.max(columnWidth - style.marginLeft, 24);
  let line = Math.max(...block.inlines.map(emPx)) * LINE_EM * (style.lineHeightPt ? 1 : style.lineHeight);
  if (style.lineHeightPt) line = (style.lineHeightPt * 96) / 72;
  else if (style.minLineHeightPt) line = Math.max(line, (style.minLineHeightPt * 96) / 72);
  const lines = lineSpans(block).reduce((n, [, end]) => n + Math.max(1, Math.ceil((end - style.marginLeft) / room - 0.05)), 0);
  const pictures = style.lineHeightPt ? 0 : Math.max(0, ...block.inlines.map((i) => inLineImage(i)?.height ?? 0));
  return Math.max(lines * line, pictures) + style.marginTop + style.marginBottom;
}

export function estimateBlocks(blocks: Block[], columnWidth: number): number {
  return blocks.reduce((sum, block) => sum + estimateHeight(block, columnWidth), 0);
}
