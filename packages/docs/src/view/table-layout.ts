import type { TableCell, TableData, Block, BlockCellInfo } from '../model/types.js';
import { withTextIndents } from '../model/list-geometry.js';
import { normalizeCellPadding } from '../model/numeric-attrs.js';
import { normalizeRowHeight } from '../model/row-height.js';
import { MAX_TABLE_NESTING_DEPTH } from '../model/table-nesting.js';
import { effectiveBlockSpacing } from '../model/named-styles.js';
import type { BlockSpacingContext, DocStyles, StyleSurface } from '../model/named-styles.js';
import type { ComposingContext, LayoutLine } from './layout.js';
import { applyAlignment, assignLineHeights, distributeLine, lastLetterSpacing, layoutBlock, lineAlignWidth, endsText, fillsLastLine, spreadsLetters } from './layout.js';
import { ptToPx, Theme } from './theme.js';
import type { TextMeasurer } from './measurer.js';
import { pushContentDown, rowBorderRoom } from './word-rows.js';
import { alignedDrop, cellLinesHeight, cellPaddingY, computeCellLineLayouts, getBlockIndexForLine } from './table-geometry.js';

export interface LayoutTableCell {
  lines: LayoutLine[];
  blockBoundaries: number[];
  width: number;
  height: number;
  merged: boolean;
}

export interface LayoutTable {
  cells: LayoutTableCell[][]; // [row][col]
  columnXOffsets: number[];
  columnPixelWidths: number[];
  rowYOffsets: number[];
  rowHeights: number[];
  /** Width of the columns, without the indent before them. */
  totalWidth: number;
  totalHeight: number;
  blockParentMap: Map<string, BlockCellInfo>;
}

const DEFAULT_CELL_PADDING = 4;
const MIN_ROW_HEIGHT = 20;

/**
 * Most paragraph spacing (px) a cell honours: Word's own ceiling, 1584 pt.
 * Spacing is a stored attribute no reader bands, and here it becomes a row
 * height, which the paginator splits one page at a time.
 */
const MAX_CELL_SPACING = ptToPx(1584);

function boundedSpacing(value: number): number | undefined {
  return Number.isFinite(value) && value > 0 ? Math.min(value, MAX_CELL_SPACING) : undefined;
}

/**
 * The height one line of default-size text occupies — what an empty cell's
 * placeholder line gets, and so the height step 5d substitutes for a line
 * whose own arithmetic came out unusable.
 */
function defaultLineHeight(): number {
  return ptToPx(Theme.defaultFontSize) * 1.5;
}

/**
 * Band one cell's own geometry: every line height finite, the `y` offsets
 * that run off them, and the `height` they sum to.
 *
 * A line height is untrusted arithmetic — `assignLineHeights` multiplies a
 * peer-written line-spacing multiple by a peer-written font size, or takes an
 * inline image's height — so one `Infinity` or `NaN` propagates into
 * `LayoutTableCell.height` and, through step 4, into the row. Repairing only
 * the row (step 5d's original shape) leaves a finite row whose cells and
 * lines are still unusable, and `computeMergedCellLineLayouts`, the painters,
 * the hit-tests and the caret math all read those — a blank, untouchable cell
 * inside a visible row.
 *
 * Repaired in the shape `layoutCellBlocks` produced: the substitute is the
 * placeholder line's height and the offsets are re-flowed as the running sum,
 * so the geometry still reads as a laid-out cell rather than a special case.
 */
function bandCellGeometry(cell: LayoutTableCell, padding: number): void {
  if (cell.merged) return;
  let repaired = !Number.isFinite(cell.height);
  for (const line of cell.lines) {
    if (!(Number.isFinite(line.height) && line.height >= 0)) {
      line.height = defaultLineHeight();
      repaired = true;
    }
    // The baseline and text box are the same untrusted arithmetic. One that
    // is not finite, or that lies outside a (possibly just repaired) line
    // and its text (Hangul sets lines closer than their text is high),
    // is dropped: painters then centre the glyphs in the line box, which is
    // always drawable.
    if (line.baseline !== undefined
      && !(Number.isFinite(line.baseline) && line.baseline >= 0
        && line.baseline <= Math.max(line.height, line.maxFontSizePx ?? 0))) {
      line.baseline = undefined;
      line.textHeight = undefined;
    }
    if (line.textHeight !== undefined
      && !(Number.isFinite(line.textHeight) && line.textHeight >= 0 && line.textHeight <= line.height)) {
      line.textHeight = undefined;
    }
  }
  if (!repaired) return;
  // The padding is the other term of the sum, and it is a stored attribute
  // too — banded on read, but `Doc` and the DOCX importer write `tableData`
  // without passing a read boundary, and a `NaN` padding would put the `NaN`
  // straight back.
  const pad = normalizeCellPadding(padding) ?? DEFAULT_CELL_PADDING;
  let total = reflowCellLines(cell.lines);
  // Line heights that are each finite can still sum past `Number.MAX_VALUE`
  // — a cell whose every line is merely huge. Step 5d derives the row from
  // this height, so returning a non-finite one would reintroduce exactly the
  // `Infinity` row it exists to prevent: the second pass gives every line the
  // placeholder height instead.
  if (!Number.isFinite(total)) {
    for (const line of cell.lines) {
      line.height = defaultLineHeight();
      // A baseline or text box measured inside the old, huge height no
      // longer fits the placeholder line; painters centre without them.
      line.baseline = undefined;
      line.textHeight = undefined;
    }
    total = reflowCellLines(cell.lines);
  }
  cell.height = total + pad * 2;
}

/**
 * Re-flow a cell's line `y` offsets over their (repaired) heights, the way
 * `layoutCellBlocks` laid them out. Returns the height they sum to.
 */
function reflowCellLines(lines: LayoutLine[]): number {
  let y = 0;
  for (const line of lines) {
    line.y = y + (line.spaceBefore ?? 0);
    y = line.y + line.height + (line.spaceAfter ?? 0);
  }
  return y;
}

/**
 * Layout blocks within a table cell into wrapped lines.
 * Mirrors the body-side path in `computeLayout`: list indent is merged
 * into `marginLeft`, then the shared `layoutBlock` produces lines.
 * Returns lines and blockBoundaries (line index where each block starts).
 */
function layoutCellBlocks(
  blocks: Block[],
  measurer: TextMeasurer,
  maxWidth: number,
  blockParentMap?: Map<string, BlockCellInfo>,
  composingContext?: ComposingContext,
  docStyles?: DocStyles,
  surface?: StyleSurface,
  spacingCtx?: BlockSpacingContext,
  nestingDepth = 0,
  hwpCells = false,
): { lines: LayoutLine[]; blockBoundaries: number[] } {
  if (blocks.length === 0) {
    const line: LayoutLine = { runs: [], y: 0, height: defaultLineHeight(), width: 0 };
    // The placeholder is the cell's last line too, so Hangul's rule applies
    // to it as it does to an empty paragraph: it keeps its (default) font
    // height and drops the spacing gap below it.
    if (hwpCells) {
      line.maxFontSizePx = ptToPx(Theme.defaultFontSize);
      trimTrailingLineGap(line);
    }
    return { lines: [line], blockBoundaries: [0] };
  }

  const allLines: LayoutLine[] = [];
  const blockBoundaries: number[] = [];

  for (const block of blocks) {
    blockBoundaries.push(allLines.length);

    if (block.type === 'table' && block.tableData) {
      // Bounded for the same reason the CRDT reader is
      // (`MAX_TABLE_NESTING_DEPTH`): this is the second half of the same
      // structural recursion, so a nesting chain a peer wrote deeper than any
      // reader's stack overflows here on the first paint. The reader already
      // truncates such a chain, but the layout takes documents from other
      // producers too (DOCX import, paste), so it bounds itself rather than
      // trusting its input. Past the cap the nested table lays out as one
      // empty line, which keeps the cell's line/`blockBoundaries` arrays in
      // step with its blocks — every caret and hit-test index depends on that
      // correspondence.
      if (nestingDepth >= MAX_TABLE_NESTING_DEPTH) {
        allLines.push({ runs: [], y: 0, height: defaultLineHeight(), width: 0 });
        continue;
      }
      const nestedLayout = computeTableLayout(
        block.tableData,
        block.id,
        measurer,
        maxWidth,
        composingContext,
        docStyles,
        // Recursion carries the surface too: without it a heading nested two
        // tables deep would keep the light grey while its siblings in the body
        // switched, which reads as a different bug rather than a partial fix.
        surface,
        spacingCtx,
        nestingDepth + 1,
        block.style.marginLeft,
      );
      if (blockParentMap) {
        for (const [k, v] of nestedLayout.blockParentMap) {
          blockParentMap.set(k, v);
        }
      }
      allLines.push({
        runs: [],
        y: 0,
        height: nestedLayout.totalHeight,
        width: nestedLayout.totalWidth,
        nestedTable: nestedLayout,
      });
      continue;
    }

    const effectiveBlock = hwpCells
      ? fitIndents(withTextIndents(block), maxWidth)
      : withTextIndents(block);

    const blockLines = layoutBlock(
      effectiveBlock, measurer, maxWidth, composingContext, docStyles, surface,
      spacingCtx?.breakCjkBySyllable, undefined, undefined,
      // Hangul stacks a label one character per line in a column too narrow
      // for two; two would be painted over the borders on both sides.
      hwpCells ? 1 : undefined, spacingCtx?.noteLabels,
    );
    // A cell paragraph resolves its leading the same way a body paragraph
    // does. Without the context it would decline `normal`'s catalog spacing
    // and lay out at 1.5 while the body around the table ran at 1.15.
    assignLineHeights(blockLines, effectiveBlock, docStyles, undefined, spacingCtx);

    const alignment = effectiveBlock.style.alignment ?? 'left';
    for (let li = 0; li < blockLines.length; li++) {
      const line = blockLines[li];
      const width = lineAlignWidth(maxWidth, effectiveBlock.style, li);
      const { hangulWidths } = effectiveBlock.style;
      const isLast = (hangulWidths ? endsText(blockLines, li) : li === blockLines.length - 1)
        && !fillsLastLine(line, effectiveBlock.style);
      const room = hwpCells ? width + lastLetterSpacing(line, alignment === 'justify' ? effectiveBlock.inlines : undefined) : width;
      if (spreadsLetters(line, effectiveBlock.style, isLast)) {
        distributeLine(line, room);
      } else if (hwpCells) {
        // Hangul spreads only the lines that wrap by themselves; Word also
        // spreads one that ends in a manual break.
        const ends = isLast || (line.runs[line.runs.length - 1]?.text === '\n' && !fillsLastLine(line, effectiveBlock.style));
        applyAlignment(line, room, alignment, ends);
      } else {
        applyAlignment(line, room, alignment, isLast);
      }
    }

    allLines.push(...blockLines);
  }

  if (hwpCells) {
    trimTrailingLineGap(allLines[allLines.length - 1]);
    for (const line of allLines) placeHangulBaseline(line);
  }

  // Paragraph spacing counts in a cell as it does in the body, above the first
  // paragraph and below the last too, as in Word and Google Docs. Hangul leaves
  // it out below the last (`hwpCells`), like that line's own gap. Not
  // for a host that declines the docs spacing.
  if (spacingCtx?.namedStyleSpacing) {
    blocks.forEach((block, i) => {
      const spacing = effectiveBlockSpacing(block, docStyles, {
        ...spacingCtx, prev: blocks[i - 1], next: blocks[i + 1],
      });
      const first = allLines[blockBoundaries[i]];
      const last = allLines[(blockBoundaries[i + 1] ?? allLines.length) - 1];
      if (first) first.spaceBefore = boundedSpacing(spacing.marginTop);
      // What is below a table there is its own outer margin, which stays.
      if (last && !(hwpCells && i === blocks.length - 1 && block.type !== 'table')) {
        last.spaceAfter = boundedSpacing(spacing.marginBottom);
      }
    });
  }

  reflowCellLines(allLines);

  return { lines: allLines, blockBoundaries };
}

/**
 * Forms set hanging indents wider than the narrow cell they are in, which only
 * shows once the text wraps: the next line then starts outside the cell. A line
 * left without room for two characters starts where the first one does, or as
 * far right as leaves that room.
 */
export function fitIndents(block: Block, width: number): Block {
  const { marginLeft = 0, textIndent = 0 } = block.style;
  // Not a spread: a file may hold more inlines than a call takes arguments.
  const fontSize = block.inlines.reduce((max, { style }) => Math.max(max, style.fontSize ?? Theme.defaultFontSize), 0);
  const spare = Math.max(0, width - 2 * ptToPx(fontSize));
  const marginRight = Math.min(block.style.marginRight ?? 0, spare);
  const limit = spare - marginRight;
  const first = Math.min(marginLeft + textIndent, limit);
  const rest = marginLeft > limit ? Math.max(0, first) : marginLeft;
  if (rest === marginLeft && first === marginLeft + textIndent && marginRight === (block.style.marginRight ?? 0)) return block;
  return { ...block, style: { ...block.style, marginLeft: rest, textIndent: first - rest, marginRight } };
}

/**
 * Hangul ends a cell at its last line's text: a line is its font height
 * plus the line-spacing gap to the next line, and the last line has no next
 * line (rhwp: "셀 마지막 줄의 높이는 유지하고, 뒤에 줄이 없으면 줄간격은
 * 제외한다"). The line keeps its tallest font size (or inline image) and
 * loses the rest. Lines set closer than that (90 %) overlap the one above; the
 * last is as high as its text all the same.
 *
 * Not the font-relative glyph box (`textHeight`): the importer sets the
 * multiplier to Hangul's pitch over the font's single line
 * (`hwpLineHeight`), so below ~188 % the glyph box is squeezed to the whole
 * pitch and holds Hangul's gap — trimming to it would trim nothing (the
 * sample's 12×9 table measured 256.9 px against Hangul's 226.5).
 *
 * The baseline is placed afterwards by `placeHangulBaseline`, which keeps
 * it inside the trimmed line.
 */
function trimTrailingLineGap(line: LayoutLine | undefined): void {
  if (!line || line.nestedTable) return;
  const content = lineContentHeight(line);
  if (!(Number.isFinite(content) && content > 0)) return;
  line.height = content;
  if (line.textHeight !== undefined && line.textHeight > content) line.textHeight = content;
  if (line.baseline !== undefined && line.baseline > content) line.baseline = content;
}

/** A line's tallest font size or inline image, in px. */
export function lineContentHeight(line: LayoutLine): number {
  let content = line.maxFontSizePx ?? 0;
  for (const run of line.runs) {
    if (run.imageHeight !== undefined) content = Math.max(content, run.imageHeight);
  }
  return content;
}

/**
 * Hangul's share of a line's text height that lies above the baseline
 * (rhwp `baseline_distance_hwp`: `round(line_height × 0.85)`, the line
 * height being the tallest font size, gap excluded).
 */
export const HANGUL_BASELINE_RATIO = 0.85;

/**
 * Hangul puts a line's baseline 0.85 × its tallest font size below the
 * line top, whatever the face. The font-relative rule (`above` scaled into
 * the squeezed glyph box) puts a CJK face's baseline ~1.02 em down at
 * 140 % and the trimmed last line's at 1.0 em, so imported cell text sat
 * 3–4 px low against Hangul. Line heights stay as they are; only where the
 * glyphs hang in them moves. A line whose inline image is taller than its
 * text keeps the image rule (glyphs and image share the content bottom).
 */
function placeHangulBaseline(line: LayoutLine): void {
  if (line.nestedTable) return;
  const size = line.maxFontSizePx;
  if (size === undefined || !(Number.isFinite(size) && size > 0)) return;
  if (lineContentHeight(line) > size) return;
  line.baseline = hangulBaseline(line, size);
}

/** Where the baseline of a line of `size` px text is, its pictures no higher than that. */
export function hangulBaseline(line: LayoutLine, size: number): number {
  const baseline = size * HANGUL_BASELINE_RATIO;
  // A picture stands on the line's bottom, and the text with it.
  return line.runs.some((run) => run.imageHeight !== undefined) ? Math.min(baseline, line.height) : baseline;
}

/** Raise rows to their stored (user, DOCX or HWP) heights, as minimums. */
function applyStoredRowHeights(tableData: TableData, rowHeights: number[]): void {
  if (!tableData.rowHeights) return;
  for (let r = 0; r < rowHeights.length; r++) {
    const stored = normalizeRowHeight(tableData.rowHeights[r]);
    if (stored !== undefined && stored > rowHeights[r]) rowHeights[r] = stored;
  }
}

/**
 * Compute the spatial layout of a table.
 *
 * `nestingDepth` counts the tables already entered on the way here and is
 * carried into `layoutCellBlocks`, which stops descending at
 * `MAX_TABLE_NESTING_DEPTH`. Callers outside this mutual recursion leave it at
 * its default.
 *
 * `indent` moves the table right of the text edge, or left when negative. It
 * is part of `columnXOffsets`, so whoever places a cell by those follows.
 */
export function computeTableLayout(
  tableData: TableData,
  tableBlockId: string,
  measurer: TextMeasurer,
  contentWidth: number,
  composingContext?: ComposingContext,
  docStyles?: DocStyles,
  surface?: StyleSurface,
  spacingCtx?: BlockSpacingContext,
  nestingDepth = 0,
  indent = 0,
): LayoutTable {
  const { rows, columnWidths } = tableData;
  const numCols = columnWidths.length;
  const numRows = rows.length;
  const hwpCells = tableData.cellLayout === 'hwp';
  // Word's rows are as low as their content.
  const wordRows = tableData.cellLayout === 'word';

  // 1. Convert column width ratios to pixel widths
  const columnPixelWidths = columnWidths.map((ratio) => ratio * contentWidth);

  // 2. Compute column X offsets (cumulative sum)
  const columnXOffsets: number[] = [];
  let xOffset = Number.isFinite(indent) ? indent : 0;
  for (let c = 0; c < numCols; c++) {
    columnXOffsets.push(xOffset);
    xOffset += columnPixelWidths[c];
  }

  // 3. Layout each cell
  const blockParentMap = new Map<string, BlockCellInfo>();
  const cells: LayoutTableCell[][] = [];
  for (let r = 0; r < numRows; r++) {
    const row = rows[r];
    const cellRow: LayoutTableCell[] = [];
    const borderRoom = wordRows ? rowBorderRoom(tableData, r) : 0;
    for (let c = 0; c < numCols; c++) {
      const cell = row.cells[c];
      const colSpan = cell?.colSpan ?? 1;

      if (colSpan === 0) {
        // Merged cell placeholder
        cellRow.push({ lines: [], blockBoundaries: [], width: 0, height: 0, merged: true });
        continue;
      }

      // Compute cell width as sum of spanned columns
      let cellWidth = 0;
      for (let s = 0; s < colSpan && c + s < numCols; s++) {
        cellWidth += columnPixelWidths[c + s];
      }

      const padding = cell?.style?.padding ?? DEFAULT_CELL_PADDING;
      const innerWidth = Math.max(cellWidth - padding * 2, 0);

      const { lines, blockBoundaries } = layoutCellBlocks(
        cell?.blocks ?? [], measurer, innerWidth, blockParentMap, composingContext, docStyles, surface,
        spacingCtx, nestingDepth, hwpCells,
      );
      pushContentDown(lines, borderRoom);
      const cellHeight = cellLinesHeight(lines) + cellPaddingY(cell) * 2;
      if ((wordRows || hwpCells) && (cell?.rowSpan ?? 1) > 1) for (const line of lines) line.acrossRows = true;

      cellRow.push({ lines, blockBoundaries, width: cellWidth, height: cellHeight, merged: false });
    }
    cells.push(cellRow);
  }

  // 4. Compute row heights: max cell height per row
  const rowHeights: number[] = new Array(numRows).fill(0);
  // Rows of an exact height take nothing from their content.
  const exactHeights = rows.map((row, r) =>
    row.exactHeight ? normalizeRowHeight(tableData.rowHeights?.[r]) : undefined);
  // Hangul's and Word's stored heights are floors of their own: merged cells
  // spread only what exceeds them, so apply them before that is worked out.
  if (hwpCells || wordRows) applyStoredRowHeights(tableData, rowHeights);

  for (let r = 0; r < numRows; r++) {
    for (let c = 0; c < numCols; c++) {
      const cell = cells[r][c];
      if (cell.merged) continue;

      const rowSpan = rows[r].cells[c]?.rowSpan ?? 1;
      if (rowSpan === 1) {
        rowHeights[r] = Math.max(rowHeights[r], cell.height);
      }
    }
    if (exactHeights[r] !== undefined) rowHeights[r] = exactHeights[r]!;
  }

  // Handle rowSpan > 1: distribute extra height to the last spanned row
  const spans: { r: number; lastRow: number; height: number }[] = [];
  for (let r = 0; r < numRows; r++) {
    for (let c = 0; c < numCols; c++) {
      const rowSpan = rows[r].cells[c]?.rowSpan ?? 1;
      if (cells[r][c].merged || rowSpan <= 1) continue;
      spans.push({ r, lastRow: Math.min(r + rowSpan - 1, numRows - 1), height: cells[r][c].height });
    }
  }
  // Hangul settles the rows above first: a cell over many rows takes what the
  // shorter ones in them have grown. Other tables keep the heights they had.
  if (hwpCells) spans.sort((a, b) => a.lastRow - b.lastRow || b.r - a.r);
  for (const { r, lastRow, height } of spans) {
    let spannedHeight = 0;
    for (let sr = r; sr <= lastRow; sr++) spannedHeight += rowHeights[sr];
    let growing = lastRow;
    while (growing >= r && exactHeights[growing] !== undefined) growing--;
    if (height > spannedHeight && growing >= r) rowHeights[growing] += height - spannedHeight;
  }

  // 5. Ensure MIN_ROW_HEIGHT for each row. A Word or Hangul row only needs it
  // with nothing to measure: spacer rows a few pixels tall are common there.
  for (let r = 0; r < numRows; r++) {
    if ((wordRows || hwpCells) && rowHeights[r] > 0) continue;
    if (exactHeights[r] !== undefined) continue;
    if (rowHeights[r] < MIN_ROW_HEIGHT) {
      rowHeights[r] = MIN_ROW_HEIGHT;
    }
  }

  // 5b. Apply user-specified row heights as minimums.
  // Normalized here as well as at the CRDT read boundaries and in the paste
  // sanitizer: this is the one place a stored height becomes geometry, and the
  // readers are not the only producers. `Doc.setRowHeight` writes the drag
  // straight into the in-memory `tableData`, and the DOCX importer writes
  // `rowHeights` from `<w:trHeight>` (`import/docx-importer.ts`) — neither
  // passes a read boundary before layout runs. Everything downstream — the
  // paginator's per-page row-split loop above all — reads
  // `LayoutTable.rowHeights`, so bounding it here bounds all of them.
  applyStoredRowHeights(tableData, rowHeights);

  // 5c. Grow rows that overflow due to merged-cell content redistribution.
  // computeMergedCellLineLayouts (used at render time) pushes lines from
  // shorter rows into later rows. When staggered merges make an
  // intermediate row short, all content may pile into the last spanned
  // row whose height was calculated without that extra load. Simulate
  // the redistribution here and grow the receiving row as needed.
  // Word's and Hangul's merged cells run through their rows, so step 4 made
  // them fit.
  for (let r = 0; r < numRows && !wordRows && !hwpCells; r++) {
    for (let c = 0; c < numCols; c++) {
      const cell = cells[r][c];
      if (cell.merged) continue;
      const rowSpan = rows[r].cells[c]?.rowSpan ?? 1;
      if (rowSpan <= 1) continue;

      const padding = cellPaddingY(rows[r].cells[c]);
      const spanEnd = Math.min(r + rowSpan, numRows);

      // Simulate the line redistribution (mirrors computeMergedCellLineLayouts)
      let curRow = r;
      let yInRow = padding;

      for (const line of cell.lines) {
        const before = line.spaceBefore ?? 0;
        if (
          curRow + 1 < spanEnd &&
          yInRow + before + line.height > rowHeights[curRow] - padding
        ) {
          curRow++;
          yInRow = padding;
        }
        yInRow += before + line.height + (line.spaceAfter ?? 0);

        // Ensure every receiving row has enough height for the content
        // already assigned to it (not just the last row).
        const needed = yInRow + padding;
        if (needed > rowHeights[curRow] && exactHeights[curRow] === undefined) {
          rowHeights[curRow] = needed;
        }
      }
    }
  }

  // 5d. Publish geometry every consumer can use.
  //
  // Step 5b bands the *user-specified* height, but steps 3–4 derive one from
  // the cell's content — summing line heights that come from a font size, an
  // inline image and a paragraph's line spacing, each its own untrusted Tree
  // attribute. A non-finite one of those makes the cell height, this row
  // height, the offsets below and `totalHeight` (the scroll extent) `NaN`,
  // which blanks the table for every reader.
  //
  // Cell and row are repaired together because they are one number: a line
  // height is summed into `LayoutTableCell.height`, which is maxed into the
  // row. A row-only repair publishes a finite row whose own cells and lines
  // are still `NaN` — and it cannot even be conditioned on the row, since a
  // `rowSpan > 1` cell is skipped by step 4's `rowSpan === 1` pass and its
  // `cell.height > spannedHeight` test is false for `NaN`, so a poisoned
  // merged cell leaves every row height finite and nothing to key on.
  //
  // This is the *one* place a row height becomes geometry, so it is the only
  // place that may substitute one: the paginator, the renderers, the
  // hit-tests and the selection math all read `LayoutTable.rowHeights` raw
  // and have to agree with each other, and a second clamp anywhere else is a
  // desync. The substitute is re-derived from the repaired cells the way step
  // 4 derives a healthy height, so the row still fits the geometry it
  // publishes, with `MIN_ROW_HEIGHT` as its floor — which keeps the row
  // visible and hit-testable rather than collapsing it to nothing.
  for (let r = 0; r < numRows; r++) {
    for (let c = 0; c < numCols; c++) {
      bandCellGeometry(cells[r][c], cellPaddingY(rows[r]?.cells[c]));
    }
    if (Number.isFinite(rowHeights[r]) && rowHeights[r] > 0) continue;
    let derived = MIN_ROW_HEIGHT;
    for (let c = 0; c < numCols; c++) {
      const cell = cells[r][c];
      if (cell.merged || (rows[r]?.cells[c]?.rowSpan ?? 1) !== 1) continue;
      derived = Math.max(derived, cell.height);
    }
    rowHeights[r] = derived;
  }

  // 6. Compute row Y offsets (cumulative sum)
  const rowYOffsets: number[] = [];
  let yOffset = 0;
  for (let r = 0; r < numRows; r++) {
    rowYOffsets.push(yOffset);
    yOffset += rowHeights[r];
  }

  // 7. Register direct-child blocks in BlockParentMap
  // (nested table blocks are already merged by layoutCellBlocks)
  for (let r = 0; r < numRows; r++) {
    for (let c = 0; c < numCols; c++) {
      const cell = rows[r]?.cells[c];
      if (!cell || (cell.colSpan === 0)) continue;
      for (const block of cell.blocks) {
        blockParentMap.set(block.id, { tableBlockId, rowIndex: r, colIndex: c });
      }
    }
  }

  // 8. Return LayoutTable
  const totalWidth = columnPixelWidths.reduce((sum, w) => sum + w, 0);
  const totalHeight = rowHeights.reduce((sum, h) => sum + h, 0);

  return {
    cells,
    columnXOffsets,
    columnPixelWidths,
    rowYOffsets,
    rowHeights,
    totalWidth,
    totalHeight,
    blockParentMap,
  };
}

/**
 * Result of resolving a nested table's layout context.
 */
export interface ResolvedNestedTable {
  /** The top-level LayoutBlock containing this table. */
  lb: { block: Block; layoutTable: LayoutTable; blockIndex: number };
  /** The LayoutTable for the target table (may be the top-level or inner). */
  layoutTable: LayoutTable;
  /** The data Block for the target table. */
  dataBlock: Block;
  /** Accumulated X offset from the top-level table origin. */
  xOffset: number;
  /** Accumulated Y offset from the top-level table origin (table-logical). */
  yOffset: number;
  /** The row index of the outermost nesting level (for paginated Y lookup). */
  outerRowIndex: number;
}

/**
 * Resolve a (possibly nested) table block ID to its LayoutTable and
 * accumulated coordinate offsets from the top-level layout block.
 *
 * For a top-level table, xOffset and yOffset are 0.
 * For nested tables, they accumulate cell padding and line offsets at each level.
 */
export function resolveNestedTableLayout(
  tableBlockId: string,
  layout: { blocks: Array<{ block: Block; layoutTable?: LayoutTable }>; blockParentMap: Map<string, BlockCellInfo> },
): ResolvedNestedTable | undefined {
  // Walk up to find the top-level table.
  //
  // Block ids arrive verbatim from peer-written CRDT attributes
  // (`crdt-tree.ts`), so a parent chain that loops back on itself — a
  // duplicated or hostile id — is representable. This walk now runs once per
  // render for every painted cell rectangle, so an unbounded one would hang
  // the tab of anyone who merely selects cells. `seen` makes a cycle bail out
  // with `undefined` (the same answer every other unresolvable id gets) rather
  // than spin.
  let topTableId = tableBlockId;
  const seen = new Set<string>([topTableId]);
  while (true) {
    const parentInfo = layout.blockParentMap.get(topTableId);
    if (!parentInfo) break;
    if (seen.has(parentInfo.tableBlockId)) return undefined;
    topTableId = parentInfo.tableBlockId;
    seen.add(topTableId);
  }

  const lbIdx = layout.blocks.findIndex((b) => b.block.id === topTableId);
  const lb = layout.blocks[lbIdx];
  if (!lb?.layoutTable) return undefined;

  // If the target is the top-level table itself, return directly
  if (topTableId === tableBlockId) {
    return {
      lb: { block: lb.block, layoutTable: lb.layoutTable, blockIndex: lbIdx },
      layoutTable: lb.layoutTable,
      dataBlock: lb.block,
      xOffset: 0,
      yOffset: 0,
      outerRowIndex: -1, // not applicable for top-level
    };
  }

  // Build the nesting path from outermost to target table. This descends the
  // same chain the walk above just proved finite and acyclic, so it needs no
  // visited set of its own.
  const path: BlockCellInfo[] = [];
  let cur = tableBlockId;
  while (cur !== topTableId) {
    const info = layout.blockParentMap.get(cur);
    if (!info) return undefined;
    path.unshift(info);
    cur = info.tableBlockId;
  }

  let tl = lb.layoutTable;
  let dataBlock = lb.block;
  let xOffset = 0;
  let yOffset = 0;

  for (const seg of path) {
    const { rowIndex, colIndex } = seg;
    const cell = tl.cells[rowIndex]?.[colIndex];
    if (!cell || cell.merged) return undefined;

    const cellData = dataBlock.tableData?.rows[rowIndex]?.cells[colIndex];
    const cellPadding = cellData?.style.padding ?? 4;

    // Find the nested table line for this segment's target
    const targetId = seg === path[path.length - 1]
      ? tableBlockId
      : path[path.indexOf(seg) + 1].tableBlockId;

    let nestedLine: LayoutLine | undefined;
    let nestedLineIdx = -1;
    for (let li = 0; li < cell.lines.length; li++) {
      if (cell.lines[li].nestedTable) {
        let bi = 0;
        for (let b = cell.blockBoundaries.length - 1; b >= 0; b--) {
          if (li >= cell.blockBoundaries[b]) { bi = b; break; }
        }
        if (cellData?.blocks[bi]?.id === targetId) {
          nestedLine = cell.lines[li];
          nestedLineIdx = li;
          break;
        }
      }
    }
    if (!nestedLine?.nestedTable || nestedLineIdx < 0) return undefined;

    // Use computeCellLineLayouts for accurate Y positioning that
    // accounts for merged-row redistribution and vertical alignment.
    const lineLayouts = computeCellLineLayouts(
      cell.lines, cellData, rowIndex, tl.rowYOffsets, tl.rowHeights,
    );
    const ll = lineLayouts[nestedLineIdx];

    xOffset += tl.columnXOffsets[colIndex] + cellPadding;
    yOffset += ll ? ll.runLineY : (tl.rowYOffsets[rowIndex] + cellPaddingY(cellData) + nestedLine.y);

    const nextBlock = cellData?.blocks.find((b) => b.id === targetId);
    if (!nextBlock?.tableData) return undefined;
    tl = nestedLine.nestedTable;
    dataBlock = nextBlock;
  }

  return {
    lb: { block: lb.block, layoutTable: lb.layoutTable, blockIndex: lbIdx },
    layoutTable: tl,
    dataBlock,
    xOffset,
    yOffset,
    outerRowIndex: path[0].rowIndex,
  };
}

/** Whether a page may end after the first `count` of a paragraph's `total` lines. */
export function canSplitAfter(block: Block | undefined, count: number, total: number): boolean {
  if (block?.style.keepLines) return false;
  return !block?.style.widowControl || (count >= 2 && total - count >= 2);
}

/**
 * The text lines of one cell as `[top, bottom]`, where they are drawn, nested
 * tables included; `rowTop` is that of the cell's row, one of `rowHeights`. A nested row's own end is a zero-height entry: a place to
 * split that no line covers.
 */
function cellLineBoxes(
  cell: LayoutTableCell,
  cellData: TableCell | undefined,
  rowTop: number,
  row: number,
  rowHeights: readonly number[],
  out: Array<[number, number]>,
): void {
  // A line of a merged cell that a page end cuts is drawn again on the next page (`isLineInBand`).
  const drop = (cellData?.rowSpan ?? 1) > 1 ? 0 : alignedDrop(cell.lines, cellData, row, rowHeights);
  const padding = cellPaddingY(cellData) + drop;
  cell.lines.forEach((line, li) => {
    const top = rowTop + padding + line.y;
    const nested = line.nestedTable;
    const bi = getBlockIndexForLine(cell.blockBoundaries, li);
    const block = cellData?.blocks[bi];
    if (!nested) {
      out.push([top, top + line.height]);
      // No place to split between two lines the paragraph keeps together.
      const next = cell.lines[li + 1];
      const first = cell.blockBoundaries[bi];
      const end = cell.blockBoundaries[bi + 1] ?? cell.lines.length;
      if (next && li + 1 < end && !canSplitAfter(block, li - first + 1, end - first)) {
        out.push([top, rowTop + padding + next.y + next.height]);
      }
      return;
    }
    const rows = block?.tableData?.rows;
    nested.cells.forEach((cells, r) => {
      const nestedTop = top + nested.rowYOffsets[r];
      // Never split, and lines past its end do not show.
      if (rows?.[r]?.exactHeight) out.push([nestedTop, nestedTop + nested.rowHeights[r]]);
      else cells.forEach((inner, c) => {
        if (!inner.merged) cellLineBoxes(inner, rows?.[r]?.cells[c], nestedTop, r, nested.rowHeights, out);
      });
      const end = nestedTop + nested.rowHeights[r];
      out.push([end, end]);
    });
  });
}

/** Where the lines of a row start and end, from the row's top, those of cells merged into it from above included. */
export function rowContentSpan(layout: LayoutTable, rowIndex: number, tableData?: TableData): [start: number, end: number] {
  let start = Infinity;
  let end = 0;
  for (let r = 0; r <= rowIndex; r++) {
    layout.cells[r]?.forEach((cell, c) => {
      const data = tableData?.rows[r]?.cells[c];
      if (cell.merged || r + (data?.rowSpan ?? 1) <= rowIndex) return;
      const places = computeCellLineLayouts(cell.lines, data, r, layout.rowYOffsets, layout.rowHeights);
      cell.lines.forEach((line, i) => {
        if (!places[i]) return;
        const top = places[i].runLineY - layout.rowYOffsets[rowIndex];
        start = Math.min(start, top);
        // The gap below the last line needs no room.
        end = Math.max(end, top + (lineContentHeight(line) || line.height));
      });
    });
  }
  return [Math.max(0, Math.min(start, end)), end];
}

/** The least height of a row that a page may end after. */
export function firstRowFragment(layout: LayoutTable, rowIndex: number, tableData?: TableData): number {
  const boxes: Array<[number, number]> = [];
  layout.cells[rowIndex]?.forEach((cell, c) => {
    if (!cell.merged) cellLineBoxes(cell, tableData?.rows[rowIndex]?.cells[c], 0, rowIndex, layout.rowHeights, boxes);
  });
  boxes.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let end = 0;
  for (const [top, bottom] of boxes) {
    if (end > 0 && top >= end - 0.01) break;
    end = Math.max(end, bottom);
  }
  return Math.min(layout.rowHeights[rowIndex] ?? 0, end);
}

/**
 * Find the largest height at or below `availableHeight` where a table row can
 * split without cutting a line of any cell. Returns 0 if there is none (the
 * row stays whole), and `availableHeight` if every line ends above it.
 *
 * Columns whose lines are out of step may share no such height for a long
 * way. A row no page can hold has to be cut all the same: pass `forceAbove`
 * and, when no clean height lies above it, the shortest column's last whole
 * line decides, which can cut a line of another column.
 */
export function findRowSplitHeight(
  layout: LayoutTable,
  rowIndex: number,
  availableHeight: number,
  tableData?: TableData,
  forceAbove?: number,
): number {
  const boxes: Array<[number, number]> = [];
  let hasCells = false;
  let shortest = availableHeight;
  layout.cells[rowIndex]?.forEach((cell, c) => {
    if (cell.merged) return;
    hasCells = true;
    const own: Array<[number, number]> = [];
    cellLineBoxes(cell, tableData?.rows[rowIndex]?.cells[c], 0, rowIndex, layout.rowHeights, own);
    let last = 0;
    let allFit = true;
    for (const box of own) {
      if (box[1] <= availableHeight) last = Math.max(last, box[1]);
      else allFit = false;
      boxes.push(box);
    }
    if (!allFit) shortest = Math.min(shortest, last);
  });
  if (!hasCells) return 0;
  if (boxes.every(([, bottom]) => bottom <= availableHeight)) return availableHeight;

  // Merge boxes that overlap; a clean height is the end of a merged run.
  boxes.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const ROUNDING = 0.01;
  let clean = 0;
  let end = 0;
  for (const [top, bottom] of boxes) {
    if (top >= end - ROUNDING && end <= availableHeight) clean = end;
    end = Math.max(end, bottom);
  }
  if (forceAbove !== undefined && clean <= forceAbove) return shortest;
  return clean;
}
