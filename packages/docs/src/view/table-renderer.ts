import type { LayoutTable, LayoutTableCell } from './table-layout.js';
import type { LayoutRun } from './layout.js';
import type { TableCell, TableData, BorderStyle } from '../model/types.js';
import { DEFAULT_BORDER_STYLE, LIST_INDENT_PX, UNORDERED_MARKERS } from '../model/types.js';
import { normalizeListLevel } from '../model/list-level.js';
import { defaultColorResolver, resolveStoredColor } from '../model/color.js';
import { Theme, buildFont, ptToPx, lineBaselineY, lineContentBottom } from './theme.js';
import { getOrLoadImage } from './image-cache.js';
import { imageIntersectsSelection } from './image-selection-overlay.js';
import {
  computeMergedCellLineLayouts,
  getBlockIndexForLine,
} from './table-geometry.js';
import { drawInlineRunBackgroundsForLine } from './paint-layout.js';

// Re-export the shared geometry helpers and types so existing call
// sites that import them from `./table-renderer` keep working without
// touching every consumer. New code (notably the PDF table painter)
// should import directly from `./table-geometry`.
export {
  computeMergedCellLineLayouts,
  getBlockIndexForLine,
  cellOriginPx,
  computeTableRangeForPageLine,
  isCellCovered,
} from './table-geometry.js';
export type { MergedCellLineLayout } from './table-geometry.js';

/**
 * Compute the absolute Y coordinate of every line in a cell so the
 * background pre-pass and the text content pass place inline run
 * backgrounds and the runs they belong to at the same vertical
 * position. Returns `null` for lines that physically belong to a
 * different page (only possible with merged cells split across a page
 * break).
 *
 * `cellY` / `cellHeight` are the unclipped origin and total height of
 * the cell (spanning `rowSpan` rows). `pageStart` / `rowEnd` define
 * the row band physically rendered on this page.
 */
function computeCellLineAbsoluteYs(
  layoutCell: LayoutTableCell,
  cell: TableCell,
  r: number,
  rowSpan: number,
  cellY: number,
  cellHeight: number,
  padding: number,
  pageStart: number,
  rowEnd: number,
  tableY: number,
  rowYOffsets: number[],
  rowHeights: number[],
): Array<number | null> {
  const verticalAlign = cell.style?.verticalAlign ?? 'top';
  const totalTextHeight = layoutCell.lines.reduce((sum, l) => sum + l.height, 0);
  let textYOffset: number;
  if (verticalAlign === 'middle') {
    textYOffset = padding + (cellHeight - padding * 2 - totalTextHeight) / 2;
  } else if (verticalAlign === 'bottom') {
    textYOffset = cellHeight - padding - totalTextHeight;
  } else {
    textYOffset = padding;
  }
  const mergedLineLayouts =
    rowSpan > 1 && verticalAlign === 'top'
      ? computeMergedCellLineLayouts(
          layoutCell.lines,
          r,
          rowSpan,
          padding,
          rowYOffsets,
          rowHeights,
        )
      : undefined;

  return layoutCell.lines.map((line, li) => {
    if (mergedLineLayouts) {
      const ll = mergedLineLayouts[li];
      if (ll.ownerRow < pageStart || ll.ownerRow >= rowEnd) return null;
      return tableY + ll.runLineY;
    }
    return cellY + textYOffset + line.y;
  });
}

/**
 * Render a table on the Canvas using pre-computed layout data.
 *
 * Rendering order: cell backgrounds, cell text, borders. This is a
 * convenience facade for tests and single-pass callers — the real
 * editor pipeline uses `renderTableBackgrounds` and
 * `renderTableContent` separately so that the local selection
 * highlight can land between the two passes (otherwise opaque cell
 * backgrounds would cover the translucent selection overlay).
 */
export function renderTable(
  ctx: CanvasRenderingContext2D,
  tableData: TableData,
  tableLayout: LayoutTable,
  tableX: number,
  tableY: number,
  startRow = 0,
  endRow?: number,
): void {
  renderTableBackgrounds(ctx, tableData, tableLayout, tableX, tableY, startRow, endRow);
  renderTableContent(ctx, tableData, tableLayout, tableX, tableY, startRow, endRow);
}

/**
 * First pass of the table render pipeline: fill each cell's background
 * color (if any). Called before the editor draws its selection
 * highlight so the highlight overlays the background instead of being
 * hidden underneath it.
 */
export function renderTableBackgrounds(
  ctx: CanvasRenderingContext2D,
  tableData: TableData,
  tableLayout: LayoutTable,
  tableX: number,
  tableY: number,
  startRow = 0,
  endRow?: number,
  pageStartRow?: number,
  rowSplitOffset?: number,
  rowSplitHeight?: number,
): void {
  const { rows } = tableData;
  const { cells, columnXOffsets, columnPixelWidths, rowYOffsets, rowHeights } = tableLayout;

  const numRows = cells.length;
  const numCols = columnPixelWidths.length;
  const rowEnd = endRow ?? numRows;
  const pageStart = pageStartRow ?? startRow;

  const isSplit = rowSplitOffset !== undefined && rowSplitHeight !== undefined;
  if (isSplit) {
    const clipY = tableY + rowYOffsets[pageStart] + rowSplitOffset;
    ctx.save();
    ctx.beginPath();
    ctx.rect(tableX, clipY, tableLayout.totalWidth, rowSplitHeight);
    ctx.clip();
  }

  for (let r = startRow; r < rowEnd; r++) {
    for (let c = 0; c < numCols; c++) {
      const layoutCell = cells[r][c];
      if (layoutCell.merged) continue;

      const cell = rows[r]?.cells[c];
      if (!cell) continue;

      const colSpan = cell.colSpan ?? 1;
      const rowSpan = cell.rowSpan ?? 1;
      const padding = cell.style?.padding ?? 4;

      // Clip the cell to the rows physically rendered on this page so a
      // merged cell split across pages shows its background on each page
      // as if it were a standalone cell.
      const visibleStart = Math.max(r, pageStart);
      const visibleEnd = Math.min(r + rowSpan, rowEnd, numRows);
      if (visibleStart >= visibleEnd) continue;

      let cellWidth = 0;
      for (let s = 0; s < colSpan && c + s < numCols; s++) {
        cellWidth += columnPixelWidths[c + s];
      }

      let visibleHeight = 0;
      for (let rr = visibleStart; rr < visibleEnd; rr++) {
        visibleHeight += rowHeights[rr];
      }

      // Draw this cell's own background. Route through the resolver
      // so the cell `backgroundColor` honors the `StoredColor` widening
      // (string | { kind: 'srgb' | 'role' }) — same path as the inline
      // run backgrounds below.
      const cellBg = defaultColorResolver(cell.style?.backgroundColor);
      if (cellBg) {
        ctx.fillStyle = cellBg;
        ctx.fillRect(
          tableX + columnXOffsets[c],
          tableY + rowYOffsets[visibleStart],
          cellWidth,
          visibleHeight,
        );
      }

      // Walk the cell's lines once for two background-pass duties:
      //   (1) recurse into nested tables so their cell backgrounds also
      //       land before the selection layer, and
      //   (2) paint the line's `style.backgroundColor` bands here in the
      //       background pass instead of inside the content pass —
      //       otherwise the opaque inline bg fillRect would later
      //       cover the translucent selection / search / peer
      //       highlights drawn between the two passes.
      const cellX = tableX + columnXOffsets[c];
      const cellY = tableY + rowYOffsets[r];
      let cellHeight = 0;
      for (let s = 0; s < rowSpan && r + s < numRows; s++) {
        cellHeight += rowHeights[r + s];
      }
      const lineAbsoluteYs = computeCellLineAbsoluteYs(
        layoutCell, cell, r, rowSpan, cellY, cellHeight, padding,
        pageStart, rowEnd, tableY, rowYOffsets, rowHeights,
      );
      for (let li = 0; li < layoutCell.lines.length; li++) {
        const line = layoutCell.lines[li];
        const lineAbsoluteY = lineAbsoluteYs[li];
        if (lineAbsoluteY === null) continue;

        if (line.nestedTable) {
          const blockIndex = getBlockIndexForLine(layoutCell.blockBoundaries, li);
          const nestedBlock = cell.blocks[blockIndex];
          if (nestedBlock?.tableData) {
            renderTableBackgrounds(
              ctx, nestedBlock.tableData, line.nestedTable,
              cellX + padding, lineAbsoluteY,
            );
          }
          continue;
        }

        drawInlineRunBackgroundsForLine(
          ctx,
          line.runs,
          cellX + padding,
          lineAbsoluteY,
          line.height,
          defaultColorResolver,
        );
      }
    }
  }

  if (isSplit) {
    ctx.restore();
  }
}

/**
 * Second pass of the table render pipeline: draw cell text (including
 * inline run backgrounds), list markers, and borders. Assumes
 * `renderTableBackgrounds` has already run for the same row range, and
 * that any selection highlight the editor wants under the text has
 * been drawn in between.
 *
 * `pageStartRow` is the first row physically laid out on the current
 * page (normally equal to `startRow`). It differs only for merged cells
 * that span a page break: the caller sweeps `startRow` back to the
 * merge's top-left so the cell gets visited here, but only the lines
 * whose vertical position lies within `[pageStartRow, endRow)` should
 * actually be drawn. Without that filter, merged-cell text is rendered
 * twice (once on each page) and lines near the break appear on both.
 */
export function renderTableContent(
  ctx: CanvasRenderingContext2D,
  tableData: TableData,
  tableLayout: LayoutTable,
  tableX: number,
  tableY: number,
  startRow = 0,
  endRow?: number,
  pageStartRow?: number,
  requestRender?: () => void,
  /**
   * Optional: a LayoutRun that is currently being resized. When
   * supplied, the content pass skips drawing that specific image run
   * so the editor's drag-lift pass can draw the image at the
   * preview rect with a drop shadow instead. Exactly mirrors the
   * same skip in `DocCanvas.render`'s body loop.
   */
  dragImageRun?: LayoutRun,
  selectionRects?: Array<{ x: number; y: number; width: number; height: number }>,
  focused?: boolean,
  rowSplitOffset?: number,
  rowSplitHeight?: number,
  /**
   * Current 1-based page number. When supplied, a run whose inline carries
   * `style.pageNumber` paints this value instead of its `#` placeholder
   * glyph — header/footer table cells can host page-number fields just like
   * flat header/footer paragraphs. Undefined in the body, where page-number
   * fields are not supported.
   */
  pageNumber?: number,
): void {
  const { rows } = tableData;
  const { cells, columnXOffsets, columnPixelWidths, rowYOffsets, rowHeights } = tableLayout;

  const numRows = cells.length;
  const numCols = columnPixelWidths.length;
  const rowEnd = endRow ?? numRows;
  const pageStart = pageStartRow ?? startRow;

  const isSplit = rowSplitOffset !== undefined && rowSplitHeight !== undefined;
  if (isSplit) {
    const clipY = tableY + rowYOffsets[pageStart] + rowSplitOffset;
    ctx.save();
    ctx.beginPath();
    ctx.rect(tableX, clipY, tableLayout.totalWidth, rowSplitHeight);
    ctx.clip();
  }

  // 2. Cell text
  for (let r = startRow; r < rowEnd; r++) {
    for (let c = 0; c < numCols; c++) {
      const layoutCell = cells[r][c];
      if (layoutCell.merged) continue;

      const cell = rows[r]?.cells[c];
      if (!cell) continue;

      const padding = cell.style?.padding ?? 4;
      const colSpan = cell.colSpan ?? 1;
      const rowSpan = cell.rowSpan ?? 1;

      // A non-merged cell on a swept-back row (r < pageStart) belongs to
      // an earlier page — it was already rendered there, skip it here so
      // the canvas state isn't wasted on clipped draws.
      if (rowSpan === 1 && r < pageStart) continue;

      let cellWidth = 0;
      for (let s = 0; s < colSpan && c + s < numCols; s++) {
        cellWidth += columnPixelWidths[c + s];
      }

      let cellHeight = 0;
      for (let s = 0; s < rowSpan && r + s < numRows; s++) {
        cellHeight += rowHeights[r + s];
      }

      const cellX = tableX + columnXOffsets[c];
      const cellY = tableY + rowYOffsets[r];

      // Compute total text content height for vertical alignment
      const totalTextHeight = layoutCell.lines.reduce((sum, l) => sum + l.height, 0);
      const verticalAlign = cell.style?.verticalAlign ?? 'top';

      let textYOffset: number;
      if (verticalAlign === 'middle') {
        textYOffset = padding + (cellHeight - padding * 2 - totalTextHeight) / 2;
      } else if (verticalAlign === 'bottom') {
        textYOffset = cellHeight - padding - totalTextHeight;
      } else {
        // top
        textYOffset = padding;
      }

      // For top-aligned merged cells, distribute lines across the
      // spanned rows so each row gets its own top padding and content
      // flows into the next row when one fills up. Non-merged cells, or
      // merged cells with middle/bottom alignment, stay on the
      // `textYOffset + line.y` path so the vertical alignment math in
      // renderTableContent keeps working. (Pagination of middle/
      // bottom-aligned merged cells is a pre-existing limitation — the
      // semantics of "align-middle across two pages" is undefined.)
      const mergedLineLayouts =
        rowSpan > 1 && verticalAlign === 'top'
          ? computeMergedCellLineLayouts(
              layoutCell.lines,
              r,
              rowSpan,
              padding,
              rowYOffsets,
              rowHeights,
            )
          : undefined;

      // Render each line's runs
      for (let li = 0; li < layoutCell.lines.length; li++) {
        const line = layoutCell.lines[li];
        let lineAbsoluteY: number;
        if (mergedLineLayouts) {
          const ll = mergedLineLayouts[li];
          if (ll.ownerRow < pageStart || ll.ownerRow >= rowEnd) continue;
          lineAbsoluteY = tableY + ll.runLineY;
        } else {
          lineAbsoluteY = cellY + textYOffset + line.y;
        }
        // Render nested table if this line contains one.
        // Backgrounds were already drawn in the first pass
        // (renderTableBackgrounds recurses into nested tables)
        // so only the content pass is needed here.
        if (line.nestedTable) {
          const blockIndex = getBlockIndexForLine(layoutCell.blockBoundaries, li);
          const nestedBlock = cell.blocks[blockIndex];
          if (nestedBlock?.tableData) {
            const nestedX = cellX + padding;
            const nestedY = lineAbsoluteY;
            renderTableContent(
              ctx, nestedBlock.tableData, line.nestedTable,
              nestedX, nestedY,
              0, undefined, undefined,
              requestRender, dragImageRun, selectionRects, focused,
              undefined, undefined, pageNumber,
            );
          }
          continue;
        }
        for (const run of line.runs) {
          // Drag-lift: skip the image currently being resized so the
          // editor's separate shadow pass can draw it at the preview
          // rect instead. Symmetric with the body-block path in
          // `DocCanvas.render`.
          if (dragImageRun && run === dragImageRun) continue;
          const style = run.inline.style;
          const fontSize = style.fontSize ?? Theme.defaultFontSize;
          const fontSizePx = ptToPx(fontSize);

          const runX = cellX + padding + run.x;
          const runLineY = lineAbsoluteY;

          // Soft line break run (`\n`): emitted by `layoutBlock` to keep
          // cursor / selection offsets continuous, but it has no glyphs
          // to paint. Same skip as in `renderRun` for the body path.
          if (run.text === '\n') continue;
          // Image inlines carry the Object Replacement Character (￼) in
          // `run.text`; drawing them via fillText would paint that glyph
          // instead of the picture. Mirror the image path used for body
          // paragraphs in doc-canvas: bottom-align the (possibly scaled)
          // image to the line and call drawImage once it finishes loading.
          if (style.image) {
            const drawHeight = run.imageHeight ?? line.height;
            const box = {
              x: runX,
              y: runLineY + lineContentBottom(line) - drawHeight,
              width: run.width,
              height: drawHeight,
            };
            const imgX = Math.round(box.x);
            const imgY = Math.round(box.y);
            const img = getOrLoadImage(style.image.src, () => {
              requestRender?.();
            });
            if (img) {
              ctx.drawImage(img, imgX, imgY, run.width, drawHeight);
            }
            // Re-draw selection overlay on top of the opaque image,
            // mirroring the body path in DocCanvas.render — including
            // testing the overlap in unrounded layout coordinates while
            // only the fill rounds. See `imageIntersectsSelection`.
            if (selectionRects && imageIntersectsSelection(box, selectionRects)) {
              ctx.fillStyle = focused ? Theme.selectionColor : Theme.selectionColorInactive;
              ctx.fillRect(imgX, imgY, box.width, box.height);
            }
            continue;
          }

          // Super/subscript and letter spacing mirror `renderRun` (the body
          // path): `layoutBlock` measured this run at 0.6× size with the
          // spacing folded into `run.width`, so painting it at full size or
          // without the spacing makes it overflow into the next run.
          const isSuperscript = style.superscript === true;
          const isSubscript = style.subscript === true;
          const isSuperOrSub = isSuperscript || isSubscript;
          ctx.font = buildFont(
            isSuperOrSub ? fontSize * 0.6 : style.fontSize,
            style.fontFamily,
            style.bold,
            style.italic,
          );
          // Table cell text never passes through `renderRun` (paint-layout
          // skips `block.type === 'table'` and this renderer sets its own
          // font / fillStyle), so it needs the same issue-#728 guard: a
          // cleared color stored as '' must fall back to the theme default
          // instead of being assigned to `ctx.fillStyle`, where the canvas
          // ignores it and the run inherits the preceding selection fill.
          const runTextColor =
            resolveStoredColor(defaultColorResolver, style.color) ?? Theme.defaultColor;
          ctx.fillStyle = runTextColor;
          ctx.textBaseline = 'alphabetic';

          // Centered-baseline formula, matching doc-canvas's body path and
          // the list-marker path below. The old `runLineY + line.height *
          // 0.75` leaked the glyph ~0.05 * fontSize above runLineY for
          // tight line heights (lineHeight ≈ 1.0), so a line clipped
          // exactly at its top — the case at a paginated row split —
          // bled a sliver onto the previous page.
          let baselineY = Math.round(
            lineBaselineY(runLineY, line.height, line.maxFontSizePx ?? fontSizePx, line.baseline),
          );
          if (isSuperscript) baselineY -= Math.round(fontSizePx * 0.4);
          else if (isSubscript) baselineY += Math.round(fontSizePx * 0.2);

          // Inline run backgrounds (style.backgroundColor) were drawn
          // in `renderTableBackgrounds` before the selection layer, so
          // the translucent selection highlight stays visible inside a
          // colored span. Don't redraw them here.

          // Page-number field: substitute the resolved page number for the
          // `#` placeholder. Mirrors `renderRunWithPageNumber` on the flat
          // header/footer paragraph path.
          const drawText =
            pageNumber !== undefined && style.pageNumber
              ? String(pageNumber)
              : run.text;
          const letterSpacingPx = style.letterSpacing
            ? ptToPx(isSuperOrSub ? style.letterSpacing * 0.6 : style.letterSpacing)
            : 0;
          const spacingCtx = ctx as CanvasRenderingContext2D & { letterSpacing: string };
          if (letterSpacingPx) spacingCtx.letterSpacing = `${letterSpacingPx}px`;
          ctx.fillText(drawText, runX, baselineY);
          if (letterSpacingPx) spacingCtx.letterSpacing = '0px';

          // Underline
          if (style.underline) {
            const underlineY = baselineY + 2;
            ctx.beginPath();
            ctx.strokeStyle = runTextColor;
            ctx.lineWidth = 1;
            ctx.moveTo(runX, underlineY);
            ctx.lineTo(runX + run.width, underlineY);
            ctx.stroke();
          }

          // Strikethrough
          if (style.strikethrough) {
            const strikeY = baselineY - fontSizePx * 0.25;
            ctx.beginPath();
            ctx.strokeStyle = runTextColor;
            ctx.lineWidth = 1;
            ctx.moveTo(runX, strikeY);
            ctx.lineTo(runX + run.width, strikeY);
            ctx.stroke();
          }
        }
      }

      // Render list markers for list-item blocks in this cell
      const { blockBoundaries } = layoutCell;
      if (cell.blocks && blockBoundaries.length > 0) {
        // Track ordered list counter per level within this cell
        const listCounters = new Map<number, number>();
        for (let bi = 0; bi < cell.blocks.length; bi++) {
          const cellBlock = cell.blocks[bi];
          if (cellBlock.type !== 'list-item') {
            listCounters.clear();
            continue;
          }
          // Normalized: this is a `Map` key as well as a marker offset, so a
          // NaN level would never match itself on reset and would place the
          // marker at a NaN x. It also has to agree with the clamped indent
          // `table-layout` laid the cell out with.
          const level = normalizeListLevel(cellBlock.listLevel);
          // Reset counters for deeper levels and when kind changes
          for (const [k] of listCounters) {
            if (k > level) listCounters.delete(k);
          }
          if (cellBlock.listKind === 'unordered') {
            listCounters.delete(level);
          }
          const count = cellBlock.listKind === 'ordered'
            ? (listCounters.get(level) ?? 0) + 1
            : 0;
          if (cellBlock.listKind === 'ordered') {
            listCounters.set(level, count);
          }

          const firstLineIdx = blockBoundaries[bi];
          if (firstLineIdx === undefined || firstLineIdx >= layoutCell.lines.length) continue;
          const firstLine = layoutCell.lines[firstLineIdx];

          // Keep the marker on whichever page actually renders the
          // first line of this list-item block, and anchor it to the
          // same Y used by the text run above.
          let markerLineY: number;
          if (mergedLineLayouts) {
            const ll = mergedLineLayouts[firstLineIdx];
            if (ll.ownerRow < pageStart || ll.ownerRow >= rowEnd) continue;
            markerLineY = tableY + ll.runLineY;
          } else {
            markerLineY = cellY + textYOffset + firstLine.y;
          }

          const markerIndent = LIST_INDENT_PX * level + LIST_INDENT_PX / 2 - 4;
          const markerX = cellX + padding + markerIndent;

          const marker = cellBlock.listKind === 'unordered'
            ? UNORDERED_MARKERS[level % UNORDERED_MARKERS.length]
            : `${count}.`;

          const fontSize = cellBlock.inlines[0]?.style.fontSize ?? Theme.defaultFontSize;
          const fontSizePx = ptToPx(fontSize);
          const baselineY = Math.round(
            lineBaselineY(markerLineY, firstLine.height, firstLine.maxFontSizePx ?? fontSizePx, firstLine.baseline),
          );
          ctx.font = buildFont(fontSize, cellBlock.inlines[0]?.style.fontFamily, false, false);
          // Same '' guard as the cell-text pass above (issue #728).
          ctx.fillStyle =
            resolveStoredColor(defaultColorResolver, cellBlock.inlines[0]?.style.color)
            ?? Theme.defaultColor;
          ctx.fillText(marker, markerX, baselineY);
        }
      }
    }
  }

  // 3. Borders. Clip each cell to the rows physically rendered on this
  // page so a merged cell split by a page break draws a full 4-sided
  // rectangle on each page instead of one half-open shape per page.
  for (let r = startRow; r < rowEnd; r++) {
    for (let c = 0; c < numCols; c++) {
      const layoutCell = cells[r][c];
      if (layoutCell.merged) continue;

      const cell = rows[r]?.cells[c];
      if (!cell) continue;

      const colSpan = cell.colSpan ?? 1;
      const rowSpan = cell.rowSpan ?? 1;

      const visibleStart = Math.max(r, pageStart);
      const visibleEnd = Math.min(r + rowSpan, rowEnd, numRows);
      if (visibleStart >= visibleEnd) continue;

      let cellWidth = 0;
      for (let s = 0; s < colSpan && c + s < numCols; s++) {
        cellWidth += columnPixelWidths[c + s];
      }

      let visibleHeight = 0;
      for (let rr = visibleStart; rr < visibleEnd; rr++) {
        visibleHeight += rowHeights[rr];
      }

      const x = tableX + columnXOffsets[c];
      const y = tableY + rowYOffsets[visibleStart];

      // Use theme-aware default border color so borders adapt to dark mode
      const themeBorder: BorderStyle = { ...DEFAULT_BORDER_STYLE, color: Theme.defaultColor };
      drawBorder(ctx, cell.style?.borderTop ?? themeBorder, x, y, x + cellWidth, y);
      drawBorder(ctx, cell.style?.borderBottom ?? themeBorder, x, y + visibleHeight, x + cellWidth, y + visibleHeight);
      drawBorder(ctx, cell.style?.borderLeft ?? themeBorder, x, y, x, y + visibleHeight);
      drawBorder(ctx, cell.style?.borderRight ?? themeBorder, x + cellWidth, y, x + cellWidth, y + visibleHeight);
    }
  }

  if (isSplit) {
    ctx.restore();
  }
}

/**
 * Draw a single border line if its style is not 'none'.
 */
function drawBorder(
  ctx: CanvasRenderingContext2D,
  border: BorderStyle,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): void {
  if (border.style === 'none') return;

  ctx.beginPath();
  ctx.strokeStyle = border.color;
  ctx.lineWidth = border.width;
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}
