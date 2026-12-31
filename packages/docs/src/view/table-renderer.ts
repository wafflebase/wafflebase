import { drawCropped } from '../model/image-crop.js';
import type { LayoutTable, LayoutTableCell } from './table-layout.js';
import type { LayoutRun } from './layout.js';
import type { TableCell, TableData, BorderStyle } from '../model/types.js';
import { DEFAULT_BORDER_STYLE, borderDashPattern, borderStrokeOffsets } from '../model/types.js';
import { isMarkerCollapsed, listMarkerText, listMarkerX } from '../model/list-geometry.js';
import { normalizeListLevel } from '../model/list-level.js';
import { automaticColor, defaultColorResolver, resolveStoredColor } from '../model/color.js';
import { Theme, buildFont, ptToPx, lineBaselineY, lineContentBottom } from './theme.js';
import { getOrLoadImage } from './image-cache.js';
import { imageIntersectsSelection } from './image-selection-overlay.js';
import {
  cellContentClip,
  cellDiagonals,
  computeCellLineLayouts,
  getBlockIndexForLine,
  isLineInBand,
} from './table-geometry.js';
import { drawInlineRunBackgroundsForLine, fillSpacedText } from './paint-layout.js';
import { coverPixels, devicePixels, pixelStrokes, snapBox, type DevicePixels } from './device-pixels.js';

// Re-export the shared geometry helpers and types so existing call
// sites that import them from `./table-renderer` keep working without
// touching every consumer. New code (notably the PDF table painter)
// should import directly from `./table-geometry`.
export {
  computeCellLineLayouts,
  computeMergedCellLineLayouts,
  getBlockIndexForLine,
  cellOriginPx,
  computeTableRangeForPageLine,
  isCellCovered,
  isLineInBand,
} from './table-geometry.js';
export type { MergedCellLineLayout } from './table-geometry.js';
import type { TableBand } from './table-geometry.js';

/** Wider than any page: the page's own clip bounds the sides. */
const SIDE_ROOM = 10_000;

/**
 * Open a state that cuts a cell's content to its row, where the row's height is
 * exact and the content is taller. Returns whether there is one to restore.
 */
function clipExactRow(
  ctx: CanvasRenderingContext2D, tableData: TableData, tableLayout: LayoutTable,
  row: number, cell: TableCell, layoutCell: LayoutTableCell, tableX: number, tableY: number,
): boolean {
  const band = cellContentClip(tableLayout, tableData, row, cell, layoutCell.lines);
  if (!band) return false;
  ctx.save();
  ctx.beginPath();
  // The height only: indented text may lie outside the cell.
  ctx.rect(tableX - SIDE_ROOM, tableY + band.top, tableLayout.totalWidth + 2 * SIDE_ROOM, band.bottom - band.top);
  ctx.clip();
  return true;
}

/**
 * Compute the absolute Y coordinate of every line in a cell so the
 * background pre-pass and the text content pass place inline run
 * backgrounds and the runs they belong to at the same vertical
 * position. Returns `null` for lines owned by a row outside the band
 * physically rendered on this page (only possible with merged cells
 * split across a page break).
 *
 * Placement comes from `computeCellLineLayouts`, the same helper the
 * caret, selection and hit-testing use, so all of them agree for every
 * vertical alignment.
 */
function computeCellLineAbsoluteYs(
  layoutCell: LayoutTableCell,
  cell: TableCell,
  r: number,
  pageStart: number,
  rowEnd: number,
  tableY: number,
  rowYOffsets: number[],
  rowHeights: number[],
  earlier: TableBand[],
): Array<number | null> {
  return computeCellLineLayouts(
    layoutCell.lines, cell, r, rowYOffsets, rowHeights,
  ).map((ll, li) =>
    isLineInBand(ll, layoutCell.lines[li].height, cell, rowYOffsets, pageStart, rowEnd, earlier)
      ? tableY + ll.runLineY
      : null,
  );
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
  /** The table's earlier passes, from `tableBandsBefore`. */
  earlier: TableBand[] = [],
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
    // The fragment's height only: indented text may lie outside the table.
    ctx.rect(tableX - SIDE_ROOM, clipY, tableLayout.totalWidth + 2 * SIDE_ROOM, rowSplitHeight);
    ctx.clip();
  }

  // Fills that share part of a pixel leave a pale seam between them.
  const pixels = tableData.cellLayout === 'hwp' ? devicePixels(ctx) : undefined;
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
        const box = [
          tableX + columnXOffsets[c], tableY + rowYOffsets[visibleStart], cellWidth, visibleHeight,
        ] as const;
        ctx.fillRect(...(pixels ? snapBox(pixels, ...box) : box));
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
      const cut = clipExactRow(ctx, tableData, tableLayout, r, cell, layoutCell, tableX, tableY);
      const lineAbsoluteYs = computeCellLineAbsoluteYs(
        layoutCell, cell, r, pageStart, rowEnd, tableY, rowYOffsets, rowHeights,
        earlier,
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
      if (cut) ctx.restore();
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
  /** The table's earlier passes, from `tableBandsBefore`. */
  earlier: TableBand[] = [],
  /** From `tableExtentOnPage`: where a merged cell's box closes. */
  extent?: { top: number; bottom: number },
  /** Fills under a nested table, nearest first. */
  outerFills: ReadonlyArray<string | undefined> = [],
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
    // The fragment's height only: indented text may lie outside the table.
    ctx.rect(tableX - SIDE_ROOM, clipY, tableLayout.totalWidth + 2 * SIDE_ROOM, rowSplitHeight);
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

      const cellX = tableX + columnXOffsets[c];
      const fills = [cell.style?.backgroundColor, ...outerFills];

      // Line placement (vertical alignment, and the row-by-row flow of a
      // top-aligned merged cell) comes from the helper the caret,
      // selection and hit-testing share. A line owned by a row outside
      // this page's band is painted on the page that holds that row.
      const lineLayouts = computeCellLineLayouts(
        layoutCell.lines, cell, r, rowYOffsets, rowHeights,
      );

      const cut = clipExactRow(ctx, tableData, tableLayout, r, cell, layoutCell, tableX, tableY);

      // Render each line's runs
      for (let li = 0; li < layoutCell.lines.length; li++) {
        const line = layoutCell.lines[li];
        const ll = lineLayouts[li];
        if (!isLineInBand(ll, line.height, cell, rowYOffsets, pageStart, rowEnd, earlier)) continue;
        const lineAbsoluteY = tableY + ll.runLineY;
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
              undefined, undefined, pageNumber, undefined, undefined, fills,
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
          if (run.text === '\n' || run.floating) continue;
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
              drawCropped(ctx, img, style.image, imgX, imgY, run.width, drawHeight);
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
            resolveStoredColor(defaultColorResolver, style.color)
            ?? automaticColor(Theme.defaultColor, style.backgroundColor, ...fills);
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
              : run.label ?? run.text;
          fillSpacedText(ctx, drawText, runX, baselineY, style);

          // Underline
          if (style.underline) {
            const underlineY = baselineY + 2;
            ctx.beginPath();
            ctx.strokeStyle = (style.underlineColor
              && resolveStoredColor(defaultColorResolver, style.underlineColor)) || runTextColor;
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

          if (isMarkerCollapsed(cellBlock)) continue;
          const firstLineIdx = blockBoundaries[bi];
          if (firstLineIdx === undefined || firstLineIdx >= layoutCell.lines.length) continue;
          const firstLine = layoutCell.lines[firstLineIdx];

          // Keep the marker on whichever page actually renders the
          // first line of this list-item block, and anchor it to the
          // same Y used by the text run above.
          const markerLayout = lineLayouts[firstLineIdx];
          if (!isLineInBand(
            markerLayout, firstLine.height, cell, rowYOffsets, pageStart, rowEnd, earlier,
          )) continue;
          const markerLineY = tableY + markerLayout.runLineY;

          const markerX = cellX + padding + listMarkerX(cellBlock, firstLine.runs[0]?.x);
          const marker = listMarkerText(cellBlock, `${count}.`);

          const fontSize = cellBlock.inlines[0]?.style.fontSize ?? Theme.defaultFontSize;
          const fontSizePx = ptToPx(fontSize);
          const baselineY = Math.round(
            lineBaselineY(markerLineY, firstLine.height, firstLine.maxFontSizePx ?? fontSizePx, firstLine.baseline),
          );
          ctx.font = buildFont(fontSize, cellBlock.inlines[0]?.style.fontFamily, false, false);
          // Same '' guard as the cell-text pass above (issue #728).
          ctx.fillStyle =
            resolveStoredColor(defaultColorResolver, cellBlock.inlines[0]?.style.color)
            ?? automaticColor(Theme.defaultColor, ...fills);
          ctx.fillText(marker, markerX, baselineY);
        }
      }
      if (cut) ctx.restore();
    }
  }

  // 3. Borders. Clip each cell to the rows physically rendered on this
  // page (`extent`, which can take several passes) so a merged cell split
  // by a page break draws a full 4-sided rectangle on each page instead of
  // one half-open shape per page.
  const pixels = tableData.cellLayout === 'hwp' ? devicePixels(ctx) : undefined;
  if (isSplit && pixels) {
    // The text's clip would take part of the pixels of a line at the cut.
    ctx.restore();
    ctx.save();
    ctx.beginPath();
    ctx.rect(...coverPixels(
      pixels, tableX - SIDE_ROOM, tableY + rowYOffsets[pageStart] + rowSplitOffset,
      tableLayout.totalWidth + 2 * SIDE_ROOM, rowSplitHeight,
    ));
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

      const visibleStart = Math.max(r, pageStart);
      const visibleEnd = Math.min(r + rowSpan, rowEnd, numRows);
      if (visibleStart >= visibleEnd) continue;

      let cellWidth = 0;
      for (let s = 0; s < colSpan && c + s < numCols; s++) {
        cellWidth += columnPixelWidths[c + s];
      }

      let top = rowYOffsets[visibleStart];
      let visibleHeight = 0;
      // Hangul closes the box of a split row at the cut too.
      if ((rowSpan > 1 || pixels) && extent) {
        const last = Math.min(r + rowSpan, numRows) - 1;
        top = Math.max(rowYOffsets[r], extent.top);
        // A last row moved up at the end of a page starts at its cut, below other rows.
        if (isSplit && r === pageStart) top = Math.max(top, rowYOffsets[r] + rowSplitOffset);
        visibleHeight = Math.min(rowYOffsets[last] + rowHeights[last], extent.bottom) - top;
      } else {
        for (let rr = visibleStart; rr < visibleEnd; rr++) {
          visibleHeight += rowHeights[rr];
        }
      }

      const x = tableX + columnXOffsets[c];
      const y = tableY + top;

      // Use theme-aware default border color so borders adapt to dark mode
      const themeBorder: BorderStyle = { ...DEFAULT_BORDER_STYLE, color: Theme.defaultColor };
      drawBorder(ctx, cell.style?.borderTop ?? themeBorder, x, y, x + cellWidth, y, pixels);
      drawBorder(ctx, cell.style?.borderBottom ?? themeBorder, x, y + visibleHeight, x + cellWidth, y + visibleHeight, pixels);
      drawBorder(ctx, cell.style?.borderLeft ?? themeBorder, x, y, x, y + visibleHeight, pixels);
      drawBorder(ctx, cell.style?.borderRight ?? themeBorder, x + cellWidth, y, x + cellWidth, y + visibleHeight, pixels);

      // Like the PDF: across the part of the cell on this page, a split row's too.
      const boxTop = Math.max(top, extent?.top ?? top);
      const boxHeight = Math.min(top + visibleHeight, extent?.bottom ?? Infinity) - boxTop;
      const diagonals = cellDiagonals(cell.style, x, tableY + boxTop, cellWidth, boxHeight);
      if (diagonals.length > 0) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(x, tableY + boxTop, cellWidth, boxHeight);
        ctx.clip();
        for (const { border, from, to } of diagonals) drawBorder(ctx, border, ...from, ...to, pixels);
        ctx.restore();
      }
    }
  }

  if (isSplit) {
    ctx.restore();
  }
}

/**
 * Draw one border edge unless its style is 'none': a dash pattern for
 * dotted/dashed, two parallel strokes for double.
 */
export function drawBorder(
  ctx: CanvasRenderingContext2D,
  border: BorderStyle,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  /** Draw it as whole pixels of this canvas. */
  pixels?: DevicePixels,
): void {
  if (border.style === 'none') return;

  const len = Math.hypot(x2 - x1, y2 - y1) || 1;
  const nx = -(y2 - y1) / len;
  const ny = (x2 - x1) / len;
  const dash = borderDashPattern(border);
  ctx.save();
  ctx.strokeStyle = border.color;
  ctx.lineWidth = border.width;
  ctx.setLineDash(dash);
  ctx.beginPath();
  const offsets = borderStrokeOffsets(border);
  let lines = offsets.map((o): [number, number, number, number] => (
    [x1 + nx * o, y1 + ny * o, x2 + nx * o, y2 + ny * o]));
  if (pixels) {
    const gap = offsets.length > 1 ? offsets[1] - offsets[0] - border.width : undefined;
    ({ width: ctx.lineWidth, lines } = pixelStrokes(pixels, border.width, gap, [x1, y1, x2, y2]));
  }
  for (const [fromX, fromY, toX, toY] of lines) {
    ctx.moveTo(fromX, fromY);
    ctx.lineTo(toX, toY);
  }
  ctx.stroke();
  ctx.restore();
}
