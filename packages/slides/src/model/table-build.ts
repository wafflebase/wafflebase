import {
  DEFAULT_BLOCK_STYLE,
  generateBlockId,
  type Block,
  type BlockStyle,
  type InlineStyle,
} from '@wafflebase/docs';
import {
  DEFAULT_CELL_BORDER,
  DEFAULT_CELL_PADDING,
  type CellStyle,
  type TableElement,
  type TableRow,
} from './element';
import type { ThemeColor } from './theme';

/**
 * A table element from a plain description — rows of cell text, an optional
 * styled header row, relative column widths — for agents building slides
 * through the API. Produces the same `TableElement` the editor's insert
 * tool makes (`insertTable`: light-grey borders on every side), plus text,
 * a header fill and per-cell fills, with the frame-sync invariant kept:
 * `frame.w = sum(columnWidths)`, `frame.h = sum(row heights)`.
 */
export type TableSpec = {
  x: number;
  y: number;
  /** Total width in slide px. */
  width: number;
  /** Minimum total height; rows are sized to fit their text when larger. */
  height?: number;
  /** Cell text, row by row. Short rows are padded with empty cells. */
  rows: string[][];
  /** Style the first row as a header (bold on a filled band). Default true. */
  header?: boolean;
  /** Relative column widths (`[2, 1, 1]`); default equal. */
  columnWeights?: number[];
  /** Points. Default 18. */
  fontSize?: number;
  /** Header band fill; default the theme's first accent. */
  headerFill?: ThemeColor;
  /** Header text colour; default the theme background (reads on accent1). */
  headerColor?: ThemeColor;
  /** Per-cell fills, 0-based row (header included) and column. */
  cellFills?: Array<{ row: number; col: number; fill: ThemeColor }>;
};

/** The typography a cell's text starts from: its run and paragraph style. */
export type TableCellBase = { inline: InlineStyle; block: BlockStyle };

/**
 * Cell text → the cell's blocks, each starting from `base`. The default reads
 * the text as plain, one paragraph per line; the backend passes its Markdown
 * reader (the docs importer, which this browser-bundled package must not
 * pull in) for `format: 'markdown'`.
 */
export type TableCellReader = (text: string, base: TableCellBase) => Block[];

export const DEFAULT_TABLE_FONT_SIZE = 18;
const LINE_HEIGHT = 1.2;
/** Stored points paint at the docs canvas's 96 DPI on an in-app deck. */
const PX_PER_STORED_PT = 96 / 72;
/** Average glyph advance as a fraction of the em, for the row-height estimate. */
const AVG_ADVANCE_EM = 0.55;

export function buildTableElement(
  spec: TableSpec,
  readCell: TableCellReader = plainCellBlocks,
): Omit<TableElement, 'id'> {
  const cols = Math.max(1, ...spec.rows.map((r) => r.length));
  const fontSize = spec.fontSize ?? DEFAULT_TABLE_FONT_SIZE;
  const header = spec.header ?? true;
  const weights = normalizeWeights(spec.columnWeights, cols);
  const columnWidths = weights.map((w) => w * spec.width);

  const fills = new Map<string, ThemeColor>();
  for (const f of spec.cellFills ?? []) fills.set(`${f.row}:${f.col}`, f.fill);

  const rows: TableRow[] = spec.rows.map((source, r) => {
    const isHeader = header && r === 0;
    const inline: InlineStyle = {
      fontSize,
      color: isHeader
        ? (spec.headerColor ?? { kind: 'role', role: 'background' })
        : { kind: 'role', role: 'text' },
      ...(isHeader ? { bold: true } : {}),
    } as InlineStyle;
    const base: TableCellBase = {
      inline,
      block: { ...DEFAULT_BLOCK_STYLE, lineHeight: LINE_HEIGHT, marginTop: 0, marginBottom: 0 },
    };
    const cells = Array.from({ length: cols }, (_, c) => {
      const text = source[c] ?? '';
      const blocks = readCell(text, base);
      const fill =
        fills.get(`${r}:${c}`) ??
        (isHeader ? (spec.headerFill ?? { kind: 'role', role: 'accent1' }) : undefined);
      const style: CellStyle = {
        border: {
          top: { ...DEFAULT_CELL_BORDER },
          right: { ...DEFAULT_CELL_BORDER },
          bottom: { ...DEFAULT_CELL_BORDER },
          left: { ...DEFAULT_CELL_BORDER },
        },
        verticalAlign: 'middle',
        ...(fill ? { fill } : {}),
      };
      return { body: { blocks }, style };
    });
    const height = Math.max(
      ...cells.map((cell, c) => estimateCellHeight(cell.body.blocks, columnWidths[c], fontSize)),
    );
    return { height, cells };
  });

  const natural = rows.reduce((sum, r) => sum + r.height, 0);
  if (spec.height !== undefined && spec.height > natural && rows.length > 0) {
    const extra = (spec.height - natural) / rows.length;
    for (const row of rows) row.height += extra;
  }
  const h = rows.reduce((sum, r) => sum + r.height, 0);
  return {
    type: 'table',
    frame: { x: spec.x, y: spec.y, w: spec.width, h, rotation: 0 },
    data: { columnWidths, rows },
  };
}

function normalizeWeights(weights: number[] | undefined, cols: number): number[] {
  const usable =
    weights && weights.length > 0 && weights.every((w) => Number.isFinite(w) && w > 0)
      ? weights
      : [];
  const full = Array.from({ length: cols }, (_, i) => usable[i] ?? (usable.length ? avg(usable) : 1));
  const total = full.reduce((a, b) => a + b, 0);
  return full.map((w) => w / total);
}

function avg(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

/** Plain cell text: one paragraph per line, blank lines kept as written. */
function plainCellBlocks(text: string, base: TableCellBase): Block[] {
  return text.split(/\r\n|\r|\n/).map((line) => ({
    id: generateBlockId(),
    type: 'paragraph',
    inlines: [{ text: line, style: { ...base.inline } }],
    style: { ...base.block },
  }));
}

/** Font-free estimate of a cell's laid-out height in slide px. */
export function estimateCellHeight(blocks: Block[], width: number, fontSize: number): number {
  const fontPx = fontSize * PX_PER_STORED_PT;
  const inner = Math.max(1, width - DEFAULT_CELL_PADDING.left - DEFAULT_CELL_PADDING.right);
  const perLine = Math.max(1, Math.floor(inner / (fontPx * AVG_ADVANCE_EM)));
  let lines = 0;
  for (const b of blocks) {
    const chars = (b.inlines ?? []).reduce((n, i) => n + (i.text ?? '').length, 0);
    lines += Math.max(1, Math.ceil(chars / perLine));
  }
  return Math.ceil(
    Math.max(1, lines) * fontPx * LINE_HEIGHT + DEFAULT_CELL_PADDING.top + DEFAULT_CELL_PADDING.bottom + 8,
  );
}
