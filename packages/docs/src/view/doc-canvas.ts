import { SEPARATOR_WIDTH } from './footnote-area.js';
import { hangingBottom, visibleRight } from './visible-right.js';
import { drawCropped } from '../model/image-crop.js';
import { CanvasTextMeasurer } from './canvas-measurer.js';
import type { RegionSide } from '../model/page-regions.js';
import { layoutForPage, runsOver, type regionOnPage } from './header-footer-layout.js';
import type { TextMeasurer } from './measurer.js';
import { isMarkerCollapsed, listMarkerText, listMarkerX } from '../model/list-geometry.js';
import type { PaginatedLayout, LayoutPage } from './pagination.js';
import { bodyHeight, getPageYOffset, getPageXOffset, getHeaderYStart, getFooterYStart, getTableOriginYForPageLine, pageMargins } from './pagination.js';
import type { EditContext } from '../model/document.js';
import type { DocumentLayout, LayoutBlock, LayoutRun } from './layout.js';
import { computeListCounters } from './layout.js';
import { Theme, lineContentBottom } from './theme.js';
import { drawPeerCaret, drawPeerLabel } from './peer-cursor.js';
import { docsViewMessages } from './messages.js';
import { renderTableBackgrounds, renderTableContent } from './table-renderer.js';
import { coverPixels, devicePixels } from './device-pixels.js';
import { automaticColor } from '../model/color.js';
import { computeTableRangeForPageLine, tableBandsBefore, tableExtentOnPage, type TableBand } from './table-geometry.js';
import type { LineRect } from './selection.js';
import { getOrLoadImage } from './image-cache.js';
import { floatsInRegion, floatsOnPage, type PlacedFloat } from './floats.js';
import {
  drawImageSelection,
  drawResizeHud,
  imageIntersectsSelection,
  type ImageRect,
} from './image-selection-overlay.js';
import {
  renderRun as paintRenderRun,
  renderListMarker as paintRenderListMarker,
  drawInlineRunBackgroundsForPage,
  paintFloats,
} from './paint-layout.js';

/**
 * Convert a peer cursor color (hex) to a translucent selection fill.
 */
function peerColorToSelectionColor(hex: string): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, 0.2)`;
}

export interface TableRenderRange {
  layoutBlock: LayoutBlock;
  tableX: number;
  tableOriginY: number;
  pageStartRow: number;
  renderStartRow: number;
  endRowIndex: number;
  rowSplitOffset?: number;
  rowSplitHeight?: number;
  /** See `tableBandsBefore`. */
  earlier: TableBand[];
}

/**
 * Decide whether the PageLine at `plIndex` should kick off a fresh
 * table render pass on this page. Both the background pre-pass
 * (`collectTableRenderRanges`) and the body content pass call this so
 * they stay in lockstep — divergence would produce backgrounds without
 * borders/text or vice versa.
 *
 * A render starts when:
 * - it's the first PageLine on the page, OR
 * - the previous PageLine belonged to a different block, OR
 * - this PageLine is a split fragment (always renders on its own), OR
 * - the previous PageLine was a split fragment of the same block —
 *   that prior render only covered its own row (the sweep in
 *   `computeTableRangeForPageLine` is suppressed for split fragments),
 *   so the follow-up rows need their own sweep here, otherwise they
 *   would be silently skipped.
 */
export function shouldStartTableRender(page: LayoutPage, plIndex: number): boolean {
  if (plIndex === 0) return true;
  const pl = page.lines[plIndex];
  const prev = page.lines[plIndex - 1];
  if (prev.blockIndex !== pl.blockIndex) return true;
  if (pl.rowSplitOffset !== undefined) return true;
  if (prev.rowSplitOffset !== undefined) return true;
  return false;
}

/**
 * Collect render args for every table block that has at least one row
 * on this page. Returns one entry per table (deduped across PageLines)
 * so the background pre-pass touches each table once per page.
 */
export function collectTableRenderRanges(
  page: LayoutPage,
  layout: DocumentLayout,
  pageX: number,
  pageY: number,
  margins: { left: number; right: number; top: number; bottom: number },
  pages: LayoutPage[] = [page],
): TableRenderRange[] {
  const ranges: TableRenderRange[] = [];
  // Rows shown again: a pass of their own over the first rows of their table.
  for (const { blockIndex, count, y } of page.repeatedRows ?? []) {
    const layoutBlock = layout.blocks[blockIndex];
    if (!layoutBlock?.layoutTable || !layoutBlock.block.tableData) continue;
    ranges.push({
      layoutBlock, tableX: pageX + margins.left, tableOriginY: pageY + y,
      pageStartRow: 0, renderStartRow: 0, endRowIndex: count, earlier: [],
    });
  }
  for (let plIndex = 0; plIndex < page.lines.length; plIndex++) {
    if (!shouldStartTableRender(page, plIndex)) continue;
    const pl = page.lines[plIndex];
    const lb = layout.blocks[pl.blockIndex];
    if (!lb || lb.block.type !== 'table' || !lb.layoutTable || !lb.block.tableData) {
      continue;
    }
    const range = computeTableRangeForPageLine(page, lb, pl, plIndex);
    const tableOriginY = getTableOriginYForPageLine(pageY, pl, lb.layoutTable.rowYOffsets);
    ranges.push({
      layoutBlock: lb,
      tableX: pageX + margins.left,
      tableOriginY,
      pageStartRow: range.pageStartRow,
      renderStartRow: range.renderStartRow,
      endRowIndex: range.endRowIndex,
      rowSplitOffset: pl.rowSplitOffset,
      rowSplitHeight: pl.rowSplitHeight,
      earlier: tableBandsBefore(
        pages, pages.indexOf(page), plIndex, lb.layoutTable.rowYOffsets,
        range.renderStartRow, margins.bottom,
      ),
    });
  }
  return ranges;
}

/**
 * Generate the zigzag (squiggle) points for a red wavy underline.
 * Exported so it can be unit-tested without a canvas environment.
 *
 * @param x     Left edge of the underline in document coordinates.
 * @param w     Width of the underline.
 * @param baseY Y coordinate of the baseline (bottom of the glyph rect).
 * @param amp   Amplitude of the zigzag in pixels (default 1.5).
 * @param step  Horizontal distance between zigzag vertices (default 2).
 * @returns     Array of [x, y] points starting at [x, baseY].
 */
export function squigglePoints(
  x: number,
  w: number,
  baseY: number,
  amp = 1.5,
  step = 2,
): Array<[number, number]> {
  const pts: Array<[number, number]> = [[x, baseY]];
  let up = true;
  for (let px = x; px <= x + w; px += step) {
    pts.push([px, baseY + (up ? -amp : 0)]);
    up = !up;
  }
  return pts;
}

/**
 * Canvas rendering engine for the document editor.
 * Paints paginated pages with shadows, styled text runs, cursor, and selection highlights.
 */
export class DocCanvas {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  /**
   * Optional re-render trigger invoked after async resources (e.g. inline
   * images) finish loading. Set by the owning editor via
   * {@link setRequestRender}. Null while not wired (tests, headless use).
   */
  private requestRender: (() => void) | null = null;

  /**
   * View-only mount. The only thing it changes here is the image selection
   * overlay, which drops its eight resize handles: a viewer can select an
   * image (to copy it) but cannot resize one, and handles that do nothing
   * on drag are an offer the editor cannot keep.
   */
  private readOnly: boolean;

  /** Sizes page numbers per page; pass the one the layouts were made with. */
  private measurer: TextMeasurer;

  constructor(canvas: HTMLCanvasElement, readOnly = false, measurer: TextMeasurer = new CanvasTextMeasurer()) {
    this.canvas = canvas;
    this.measurer = measurer;
    this.readOnly = readOnly;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Failed to get 2d context');
    this.ctx = ctx;
  }

  /** Follow a mount that turns view-only for a while (reading mode). */
  setReadOnly(readOnly: boolean): void {
    this.readOnly = readOnly;
  }

  getContext(): CanvasRenderingContext2D {
    return this.ctx;
  }

  /**
   * Register a callback used to trigger a re-render when asynchronous
   * resources (currently inline images) finish loading.
   */
  setRequestRender(cb: () => void): void {
    this.requestRender = cb;
  }

  /**
   * Render the full paginated document.
   */
  render(
    paginatedLayout: PaginatedLayout,
    scrollY: number,
    canvasWidth: number,
    viewportHeight: number,
    cursor?: { x: number; y: number; height: number; visible: boolean; color?: string },
    selectionRects?: Array<{ x: number; y: number; width: number; height: number }>,
    focused: boolean = true,
    peerCursors?: Array<{
      pixel: { x: number; y: number; height: number };
      color: string;
      username: string;
      labelVisible: boolean;
      stackIndex: number;
    }>,
    peerSelections?: Array<{
      color: string;
      rects: Array<{ x: number; y: number; width: number; height: number }>;
    }>,
    layout?: DocumentLayout,
    searchLineRects?: Array<Array<{ x: number; y: number; width: number; height: number }>>,
    activeSearchIndex?: number,
    scaleFactor: number = 1,
    /** The header or footer a page shows. */
    regionAt?: (side: RegionSide, pageIndex: number) => ReturnType<typeof regionOnPage>,
    editContext?: EditContext,
    headerCursor?: { x: number; y: number; height: number; visible: boolean; color?: string },
    footerCursor?: { x: number; y: number; height: number; visible: boolean; color?: string },
    hfSelectionRects?: Array<{ x: number; y: number; width: number; height: number }>,
    imageSelectionRect?: ImageRect,
    imageResizeHudText?: string,
    /**
     * When an image resize drag is active, the caller passes the
     * LayoutRun of the image being dragged. The normal content pass
     * skips drawing it at its committed (pre-drag) size, and a final
     * shadow-lift pass draws it at `imageSelectionRect` (which is the
     * preview rect during drag). The result feels like the image is
     * being physically scaled under the cursor instead of the
     * overlay floating off the committed image.
     */
    dragImageRun?: LayoutRun,
    /**
     * Yellow highlight rectangles for comment markers. Drawn in the same
     * z-order pass as search matches (behind selections, above inline
     * backgrounds). Comment-naive — the canvas does not interpret the ids.
     */
    commentMarkers?: ReadonlyArray<{
      id: string;
      x: number;
      y: number;
      width: number;
      height: number;
      textHeight?: number;
    }>,
    /** Red wavy underlines for misspelled words. View-local; the canvas
     *  is spell-naive — it just strokes the rects it is given. */
    spellErrorRects?: ReadonlyArray<LineRect>,
    /** Boxes around the blanks of the form field being filled in. */
    fieldMarks?: ReadonlyArray<LineRect>,
  ): void {
    const dpr = window.devicePixelRatio || 1;
    const logicalWidth = this.canvas.width / dpr;
    const logicalHeight = this.canvas.height / dpr;

    const listCounters = layout ? computeListCounters(layout.blocks.map(b => b.block)) : new Map<string, string>();

    // Clear with canvas background
    this.ctx.fillStyle = Theme.canvasBackground;
    this.ctx.fillRect(0, 0, logicalWidth, logicalHeight);

    // Canvas is viewport-sized. Translate by -scrollY so that absolute
    // document coordinates map into the visible canvas area.
    const visibleTop = scrollY;
    const visibleBottom = scrollY + viewportHeight / scaleFactor;

    this.ctx.save();
    if (scaleFactor !== 1) {
      this.ctx.scale(scaleFactor, scaleFactor);
    }
    this.ctx.translate(0, -scrollY);

    for (const page of paginatedLayout.pages) {
      const pageY = getPageYOffset(paginatedLayout, page.pageIndex);
      const pageX = getPageXOffset(paginatedLayout, canvasWidth, page.pageIndex);

      // Viewport culling
      if (pageY + page.height < visibleTop || pageY > visibleBottom) continue;

      // Draw shadow
      this.ctx.save();
      this.ctx.shadowColor = Theme.pageShadowColor;
      this.ctx.shadowBlur = Theme.pageShadowBlur;
      this.ctx.shadowOffsetX = Theme.pageShadowOffsetX;
      this.ctx.shadowOffsetY = Theme.pageShadowOffsetY;
      this.ctx.fillStyle = Theme.pageBackground;
      this.ctx.fillRect(pageX, pageY, page.width, page.height);
      this.ctx.restore();

      const floats = layout ? floatsOnPage(page, layout.blocks) : [];
      // They may lie in the margins, so the clip of the text is not theirs.
      const paintLayer = (own: PlacedFloat[], behind: boolean, dimmed = false) => {
        if (own.length === 0) return;
        this.ctx.save();
        if (dimmed) this.ctx.globalAlpha = Theme.headerFooterDimAlpha;
        this.ctx.beginPath();
        this.ctx.rect(pageX, pageY, page.width, page.height);
        this.ctx.clip();
        paintFloats(this.ctx, own, behind, pageX, pageY, { requestRender: this.requestRender ?? undefined, skip: dragImageRun });
        this.ctx.restore();
      };
      const bodyDimmed = editContext === 'header' || editContext === 'footer';
      const margins = pageMargins(paginatedLayout, page.pageIndex);
      const header = regionAt?.('header', page.pageIndex);
      const footer = regionAt?.('footer', page.pageIndex);
      const region = (hf: DocumentLayout, top: number) => floatsInRegion(hf.blocks, margins.left, top - pageY, 0);
      const headerFloats = header
        ? region(header.layout, getHeaderYStart(paginatedLayout, page.pageIndex, header.marginFromEdge)) : [];
      const footerFloats = footer
        ? region(footer.layout, getFooterYStart(paginatedLayout, page.pageIndex, footer.layout, footer.marginFromEdge)) : [];
      const regionFloats = [...headerFloats, ...footerFloats];
      paintLayer(regionFloats, true);
      paintLayer(floats, true, bodyDimmed);

      // Content area dimensions
      const contentX = pageX + margins.left;
      const contentY = pageY + margins.top;
      const contentWidth = page.width - margins.left - margins.right;
      const contentHeight = bodyHeight(page, margins);

      // Draw header
      if (header) {
        const { layout: headerLayout, marginFromEdge: hfMargin } = header;
        const headerY = getHeaderYStart(paginatedLayout, page.pageIndex, hfMargin);
        // These margins already make room for the header (`pushPageMargins`),
        // so this cuts only one too tall for the page.
        const headerClipHeight = Math.max(0, (runsOver(headerLayout) ? page.height : margins.top) - hfMargin);

        this.ctx.save();
        this.ctx.beginPath();
        const right = Math.min(pageX + page.width, visibleRight(contentX, contentWidth, headerLayout.blocks));
        this.ctx.rect(pageX, pageY + hfMargin, right - pageX, headerClipHeight);
        this.ctx.clip();

        // Draw header selection highlights
        if (editContext === 'header' && hfSelectionRects) {
          this.ctx.fillStyle = Theme.selectionColor;
          for (const rect of hfSelectionRects) {
            if (rect.y + rect.height > pageY && rect.y < pageY + page.height) {
              this.ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
            }
          }
        }

        this.renderHeaderFooterBlocks(
          headerLayout, contentX, headerY, page.pageIndex + 1,
        );

        if (editContext === 'header' && headerCursor?.visible) {
          this.ctx.fillStyle = headerCursor.color ?? Theme.cursorColor;
          this.ctx.fillRect(headerCursor.x, headerCursor.y, Theme.cursorWidth, headerCursor.height);
        }

        this.ctx.restore();

        if (editContext === 'header') {
          // Draw separator line between header and body
          const lineY = pageY + margins.top;
          this.ctx.save();
          this.ctx.strokeStyle = Theme.headerFooterBorderColor;
          this.ctx.lineWidth = 1;
          this.ctx.beginPath();
          this.ctx.moveTo(pageX, lineY);
          this.ctx.lineTo(pageX + page.width, lineY);
          this.ctx.stroke();
          this.ctx.restore();
        }
      }

      // Draw footer
      if (footer) {
        const { layout: footerLayout, marginFromEdge: fMargin } = footer;
        const footerY = getFooterYStart(paginatedLayout, page.pageIndex, footerLayout, fMargin);
        const footerClipY = pageY + page.height - margins.bottom;
        const footerClipHeight = Math.max(0, margins.bottom - (runsOver(footerLayout) ? 0 : fMargin));

        this.ctx.save();
        this.ctx.beginPath();
        const right = Math.min(pageX + page.width, visibleRight(contentX, contentWidth, footerLayout.blocks));
        this.ctx.rect(pageX, footerClipY, right - pageX, footerClipHeight);
        this.ctx.clip();

        // Draw footer selection highlights
        if (editContext === 'footer' && hfSelectionRects) {
          this.ctx.fillStyle = Theme.selectionColor;
          for (const rect of hfSelectionRects) {
            if (rect.y + rect.height > pageY && rect.y < pageY + page.height) {
              this.ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
            }
          }
        }

        this.renderHeaderFooterBlocks(
          footerLayout, contentX, footerY, page.pageIndex + 1,
        );

        if (editContext === 'footer' && footerCursor?.visible) {
          this.ctx.fillStyle = footerCursor.color ?? Theme.cursorColor;
          this.ctx.fillRect(footerCursor.x, footerCursor.y, Theme.cursorWidth, footerCursor.height);
        }

        this.ctx.restore();

        if (editContext === 'footer') {
          // Draw separator line between body and footer
          const lineY = pageY + page.height - margins.bottom;
          this.ctx.save();
          this.ctx.strokeStyle = Theme.headerFooterBorderColor;
          this.ctx.lineWidth = 1;
          this.ctx.beginPath();
          this.ctx.moveTo(pageX, lineY);
          this.ctx.lineTo(pageX + page.width, lineY);
          this.ctx.stroke();
          this.ctx.restore();
        }
      }

      paintLayer(regionFloats, false);

      const tableRanges = layout
        ? collectTableRenderRanges(page, layout, pageX, pageY, margins, paginatedLayout.pages)
        : [];
      const shown = new Set(page.lines.map((pl) => layout?.blocks[pl.blockIndex]).filter((b) => b !== undefined));
      const bodyWidth = Math.min(page.width, visibleRight(contentX, contentWidth, shown) - pageX);

      // Clip to the content's height and what hangs below it, and to its width on the right.
      this.ctx.save();
      if (editContext === 'header' || editContext === 'footer') {
        this.ctx.globalAlpha = Theme.headerFooterDimAlpha;
      }
      this.ctx.beginPath();
      // A Hangul table draws its borders as whole pixels: keep those of a line
      // on the edge of the content.
      const hangul = tableRanges.some((tr) => tr.layoutBlock.block.tableData!.cellLayout === 'hwp');
      const pixels = hangul ? devicePixels(this.ctx) : undefined;
      const contentBottom = margins.top + contentHeight;
      const shownBottom = Math.min(page.height, hangingBottom(contentBottom, page.lines, layout?.blocks ?? []));
      const content = [pageX, contentY, bodyWidth, contentHeight + shownBottom - contentBottom] as const;
      this.ctx.rect(...(pixels ? coverPixels(pixels, ...content) : content));
      this.ctx.clip();

      // Draw table cell backgrounds FIRST, before any highlight layer.
      // Cell backgrounds are opaque fillRects that would otherwise cover
      // the translucent selection highlight and hide it inside colored
      // cells. Splitting the table render into a background pass here
      // plus a content pass in the text loop below keeps the selection
      // overlay visible.
      if (layout) {
        for (const tr of tableRanges) {
          renderTableBackgrounds(
            this.ctx,
            tr.layoutBlock.block.tableData!,
            tr.layoutBlock.layoutTable!,
            tr.tableX,
            tr.tableOriginY,
            tr.renderStartRow,
            tr.endRowIndex,
            tr.pageStartRow,
            tr.rowSplitOffset,
            tr.rowSplitHeight,
            tr.earlier,
          );
        }
      }

      // Draw inline run backgrounds for body paragraphs in the same
      // background pass as table cells, so the selection / search /
      // peer highlight layers below sit on top of them. Without this,
      // renderRun's opaque bg fillRect would later paint over the
      // translucent highlights and hide them inside a colored span.
      drawInlineRunBackgroundsForPage(this.ctx, page, layout, pageX, pageY);

      // Draw search match highlights for this page (behind all selections)
      if (searchLineRects) {
        for (let mi = 0; mi < searchLineRects.length; mi++) {
          const isActive = mi === activeSearchIndex;
          this.ctx.fillStyle = isActive ? '#f4a939' : '#fff2a8';
          for (const rect of searchLineRects[mi]) {
            if (rect.y + rect.height > pageY && rect.y < pageY + page.height) {
              this.ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
            }
          }
        }
      }

      // Draw comment marker highlights for this page (same z-order as
      // search matches). Background + 1px underline at the bottom edge
      // (Google Docs parity).
      if (commentMarkers) {
        for (const rect of commentMarkers) {
          if (rect.y + rect.height <= pageY || rect.y >= pageY + page.height) continue;
          // The text box, not the line box: a line's extra spacing sits
          // below its text, and the rule belongs under the words.
          const textHeight = rect.textHeight ?? rect.height;
          this.ctx.fillStyle = 'rgba(251, 188, 4, 0.25)';
          this.ctx.fillRect(rect.x, rect.y, rect.width, textHeight);
          this.ctx.fillStyle = '#fbbc04';
          this.ctx.fillRect(rect.x, rect.y + textHeight - 1, rect.width, 1);
        }
      }

      if (fieldMarks?.length) this.ctx.save();
      for (const rect of fieldMarks ?? []) {
        if (rect.y + rect.height <= pageY || rect.y >= pageY + page.height) continue;
        const box = [rect.x, rect.y, rect.width, rect.textHeight ?? rect.height] as const;
        this.ctx.fillStyle = Theme.selectionColor;
        this.ctx.fillRect(...box);
        this.ctx.strokeStyle = Theme.objectSelectionColor;
        this.ctx.lineWidth = 1;
        this.ctx.strokeRect(...box);
      }
      if (fieldMarks?.length) this.ctx.restore();

      // Draw red wavy underlines for spell errors on this page.
      if (spellErrorRects?.length) {
        this.ctx.save();
        this.ctx.strokeStyle = '#e53935';
        this.ctx.lineWidth = 1;
        for (const rect of spellErrorRects) {
          if (rect.y + rect.height <= pageY || rect.y >= pageY + page.height) continue;
          const baseY = rect.y + (rect.textHeight ?? rect.height) - 1;
          const pts = squigglePoints(rect.x, rect.width, baseY);
          this.ctx.beginPath();
          this.ctx.moveTo(pts[0][0], pts[0][1]);
          for (let i = 1; i < pts.length; i++) {
            this.ctx.lineTo(pts[i][0], pts[i][1]);
          }
          this.ctx.stroke();
        }
        this.ctx.restore();
      }

      // Draw peer selection highlights for this page (behind local selection)
      if (peerSelections) {
        for (const ps of peerSelections) {
          this.ctx.fillStyle = peerColorToSelectionColor(ps.color);
          for (const rect of ps.rects) {
            if (rect.y + rect.height > pageY && rect.y < pageY + page.height) {
              this.ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
            }
          }
        }
      }

      // Draw local selection highlights for this page
      if (selectionRects) {
        this.ctx.fillStyle = focused ? Theme.selectionColor : Theme.selectionColorInactive;
        for (const rect of selectionRects) {
          if (rect.y + rect.height > pageY && rect.y < pageY + page.height) {
            this.ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
          }
        }
      }

      for (const { blockIndex, count, y, height } of page.repeatedRows ?? []) {
        const lb = layout?.blocks[blockIndex];
        if (!lb?.layoutTable || !lb.block.tableData) continue;
        renderTableContent(
          this.ctx, lb.block.tableData, lb.layoutTable, pageX + margins.left, pageY + y,
          0, count, 0, this.requestRender ?? undefined, dragImageRun, undefined, focused,
          undefined, undefined, undefined, [], { top: 0, bottom: height },
        );
      }

      // Draw text. Iterate via index rather than for-of so the table
      // branch below can reuse the loop index instead of calling
      // page.lines.indexOf(pl), which would turn this hot render path
      // into O(n^2) on pages with many table rows.
      for (let plIndex = 0; plIndex < page.lines.length; plIndex++) {
        const pl = page.lines[plIndex];
        // The page loop above culls whole pages; a continuous page is the
        // whole document, so there its lines are culled. The slack covers
        // glyphs that hang out of a tight line.
        if (paginatedLayout.continuous) {
          const top = pageY + pl.y;
          const tall = layout?.blocks[pl.blockIndex]?.layoutTable?.totalHeight ?? pl.line.height;
          if (top > visibleBottom + 50 || top + tall < visibleTop - 50) continue;
        }
        // Render horizontal-rule blocks as a thin line
        if (layout) {
          const block = layout.blocks[pl.blockIndex]?.block;
          if (block && block.type === 'horizontal-rule') {
            const lineY = Math.round(pageY + pl.y + pl.line.height / 2);
            this.ctx.beginPath();
            this.ctx.strokeStyle = Theme.defaultColor;
            this.ctx.lineWidth = 1;
            this.ctx.moveTo(pageX + margins.left, lineY);
            this.ctx.lineTo(pageX + page.width - margins.right, lineY);
            this.ctx.stroke();
            continue;
          }

          if (block && block.type === 'page-break') {
            const lineY = Math.round(pageY + pl.y + pl.line.height / 2);
            // Draw "Page break" label centered
            this.ctx.font = '9px Arial, sans-serif';
            this.ctx.fillStyle = '#aaa';
            this.ctx.textAlign = 'center';
            this.ctx.textBaseline = 'middle';
            const centerX = pageX + page.width / 2;
            const pageBreakLabel = docsViewMessages().pageBreak;
            this.ctx.fillText(pageBreakLabel, centerX, lineY);
            // Draw dashed line on both sides of the label
            const labelWidth = this.ctx.measureText(pageBreakLabel).width + 16;
            this.ctx.beginPath();
            this.ctx.strokeStyle = '#ccc';
            this.ctx.lineWidth = 1;
            this.ctx.setLineDash([4, 4]);
            this.ctx.moveTo(pageX + margins.left, lineY);
            this.ctx.lineTo(centerX - labelWidth / 2, lineY);
            this.ctx.moveTo(centerX + labelWidth / 2, lineY);
            this.ctx.lineTo(pageX + page.width - margins.right, lineY);
            this.ctx.stroke();
            this.ctx.setLineDash([]);
            this.ctx.textAlign = 'left';
            this.ctx.textBaseline = 'alphabetic';
            continue;
          }

          const lb = layout.blocks[pl.blockIndex];
          if (lb && lb.block.type === 'table' && lb.layoutTable && lb.block.tableData) {
            // Mirror the predicate used by `collectTableRenderRanges`
            // (background pass) so backgrounds and content stay in
            // lockstep.
            if (shouldStartTableRender(page, plIndex)) {
              const range = computeTableRangeForPageLine(page, lb, pl, plIndex);
              const tableOriginY = getTableOriginYForPageLine(pageY, pl, lb.layoutTable.rowYOffsets);
              renderTableContent(
                this.ctx,
                lb.block.tableData,
                lb.layoutTable,
                pageX + margins.left,
                tableOriginY,
                range.renderStartRow,
                range.endRowIndex,
                range.pageStartRow,
                this.requestRender ?? undefined,
                dragImageRun,
                selectionRects,
                focused,
                pl.rowSplitOffset,
                pl.rowSplitHeight,
                undefined,
                tableBandsBefore(
                  paginatedLayout.pages, page.pageIndex, plIndex,
                  lb.layoutTable.rowYOffsets, range.renderStartRow, margins.bottom,
                ),
                tableExtentOnPage(page, plIndex, lb.layoutTable),
              );
            }
            continue;
          }
        }

        for (const run of pl.line.runs) {
          // Skip the image run that's currently being resized — it's
          // drawn in a later pass at the preview rect with a lift
          // shadow, so that the overlay handles and the image stay in
          // lockstep instead of visually diverging during the drag.
          if (dragImageRun && run === dragImageRun) continue;
          paintRenderRun(this.ctx, run, pageX + pl.x, pageY + pl.y, pl.line.height, pl.line.maxFontSizePx, {
            baseline: pl.line.baseline,
            textHeight: pl.line.textHeight,
            theme: Theme,
            automaticColor: automaticColor(Theme.defaultColor, run.inline.style.backgroundColor),
            skipBackground: true,
            requestRender: this.requestRender ?? undefined,
          });

          // Image runs are opaque and cover the selection highlight
          // drawn earlier. Re-draw a semi-transparent overlay on top
          // of the image when it intersects the selection, so that
          // selected images show a visible blue tint.
          //
          // Overlap is tested in layout coordinates; only the fill
          // rounds, matching how `renderRun` places the image itself.
          // See `imageIntersectsSelection`.
          if (run.inline.style.image && !run.floating && selectionRects) {
            const drawH = run.imageHeight ?? pl.line.height;
            const box = {
              x: pageX + pl.x + run.x,
              y: pageY + pl.y + lineContentBottom(pl.line) - drawH,
              width: run.width,
              height: drawH,
            };
            if (imageIntersectsSelection(box, selectionRects)) {
              this.ctx.fillStyle = focused ? Theme.selectionColor : Theme.selectionColorInactive;
              this.ctx.fillRect(Math.round(box.x), Math.round(box.y), box.width, box.height);
            }
          }
        }

        // Render list markers on the first line of each list-item block
        if (pl.lineIndex === 0 && layout) {
          const block = layout.blocks[pl.blockIndex]?.block;
          if (block?.type === 'list-item' && !isMarkerCollapsed(block)) {
            const markerX = pageX + margins.left + listMarkerX(block, pl.line.runs[0]?.x);
            const marker = listMarkerText(block, listCounters.get(block.id));
            paintRenderListMarker(this.ctx, block, pageY + pl.y, pl.line.height, pl.line.maxFontSizePx, markerX, marker, Theme, undefined, pl.line.baseline);
          }
        }
      }

      // Draw cursor if on this page (only when focused).
      // When an image is selected the text caret is suppressed — the
      // selection overlay stands in for the caret and showing both
      // would read as "insertion point is inside the image" which is
      // misleading.
      if (focused && cursor?.visible && !imageSelectionRect) {
        if (cursor.y >= pageY + margins.top &&
            cursor.y < pageY + margins.top + contentHeight) {
          this.ctx.fillStyle = cursor.color ?? Theme.cursorColor;
          this.ctx.fillRect(cursor.x, cursor.y, Theme.cursorWidth, cursor.height);
        }
      }

      this.ctx.restore();
      if (page.notes) {
        this.renderNotes(
          page, contentX, pageX, pageY, bodyDimmed,
          editContext === 'footnote' ? hfSelectionRects : undefined, editContext === 'footnote' ? footerCursor : undefined,
        );
      }
      paintLayer(floats, false, bodyDimmed);

      // Over the whole page, so white fills and pictures soften with the paper.
      if (Theme.pageTint) {
        this.ctx.save();
        this.ctx.globalCompositeOperation = 'multiply';
        this.ctx.fillStyle = Theme.pageTint;
        this.ctx.fillRect(pageX, pageY, page.width, page.height);
        this.ctx.restore();
      }

      // Draw peer cursors on this page (after clip restore so labels aren't clipped)
      if (peerCursors) {
        const pageTop = pageY + margins.top;
        const pageBottom = pageY + margins.top + contentHeight;
        for (const peer of peerCursors) {
          if (peer.pixel.y >= pageTop && peer.pixel.y < pageBottom) {
            // Clip only the caret to the content area
            this.ctx.save();
            this.ctx.beginPath();
            this.ctx.rect(pageX, contentY, bodyWidth, contentHeight);
            this.ctx.clip();
            drawPeerCaret(this.ctx, peer.pixel, peer.color);
            this.ctx.restore();

            // Draw label unclipped
            if (peer.labelVisible) {
              drawPeerLabel(
                this.ctx,
                peer.pixel,
                peer.username,
                peer.color,
                pageTop,
                canvasWidth,
                peer.stackIndex,
              );
            }
          }
        }
      }
    }

    // Drag-lift pass: if the user is resizing an image, render it at
    // the preview rect with a soft drop shadow so it feels lifted
    // off the page. Drawn before the selection rect so the overlay
    // and handles paint on top of both the image and its shadow.
    if (dragImageRun && imageSelectionRect) {
      const imgStyle = dragImageRun.inline.style.image;
      if (imgStyle) {
        const img = getOrLoadImage(imgStyle.src, () => {
          this.requestRender?.();
        });
        if (img) {
          this.ctx.save();
          this.ctx.shadowColor = 'rgba(0, 0, 0, 0.30)';
          this.ctx.shadowBlur = 16;
          this.ctx.shadowOffsetX = 0;
          this.ctx.shadowOffsetY = 4;
          drawCropped(
            this.ctx,
            img,
            imgStyle,
            imageSelectionRect.x,
            imageSelectionRect.y,
            imageSelectionRect.width,
            imageSelectionRect.height,
          );
          this.ctx.restore();
        }
      }
    }

    // Image selection overlay — drawn after every page's content so it
    // sits on top of whichever image run is currently selected.
    // `imageSelectionRect` is already in document-layout coordinates,
    // matching the translation that's still active on the context.
    // The optional HUD renders after the handles so the pill sits
    // above the se handle instead of getting clipped by it.
    if (imageSelectionRect) {
      drawImageSelection(this.ctx, imageSelectionRect, { handles: !this.readOnly });
      if (imageResizeHudText) {
        drawResizeHud(this.ctx, imageSelectionRect, imageResizeHudText);
      }
    }

    // Restore the scrollY translation
    this.ctx.restore();
  }

  /**
   * Render a header/footer run, substituting the page number token if
   * applicable. Header/footer paths predate the body's two-pass
   * background pipeline, so this passes `skipBackground: false` to
   * paint each run's bg fill inline.
   */
  private renderRunWithPageNumber(
    run: LayoutRun,
    lineX: number,
    lineY: number,
    lineHeight: number,
    lineMaxFontSizePx: number | undefined,
    pageNumber: number,
    lineBaseline?: number,
    lineTextHeight?: number,
  ): void {
    const target = run.inline.style.pageNumber
      ? {
          ...run,
          text: String(pageNumber),
          inline: { ...run.inline, text: String(pageNumber) },
        }
      : run;
    paintRenderRun(this.ctx, target, lineX, lineY, lineHeight, lineMaxFontSizePx, {
      baseline: lineBaseline,
      textHeight: lineTextHeight,
      theme: Theme,
      automaticColor: automaticColor(Theme.defaultColor, run.inline.style.backgroundColor),
      skipBackground: false,
      requestRender: this.requestRender ?? undefined,
    });
  }

  /**
   * Paint the blocks of a header or footer layout at the given origin.
   * Mirrors the body paint path: a `table` block routes through the shared
   * table renderer (backgrounds + content), everything else draws its text
   * runs. Without the table branch an imported header/footer table lays out
   * but paints nothing — its single line carries no runs, only `layoutTable`.
   * Header/footer regions are a single un-paginated band, so each table is
   * drawn in one non-split pass.
   */
  private renderHeaderFooterBlocks(
    layout: DocumentLayout,
    originX: number,
    originY: number,
    pageNumber: number,
  ): void {
    for (const lb of layoutForPage(layout, pageNumber, this.measurer).blocks) {
      if (lb.block.type === 'table' && lb.layoutTable && lb.block.tableData) {
        const tableY = originY + lb.y;
        renderTableBackgrounds(
          this.ctx, lb.block.tableData, lb.layoutTable, originX, tableY,
        );
        renderTableContent(
          this.ctx, lb.block.tableData, lb.layoutTable, originX, tableY,
          0, undefined, undefined, this.requestRender ?? undefined,
          undefined, undefined, undefined, undefined, undefined, pageNumber,
        );
        continue;
      }
      for (const line of lb.lines) {
        for (const run of line.runs) {
          this.renderRunWithPageNumber(
            run, originX, originY + lb.y + line.y, line.height, line.maxFontSizePx, pageNumber,
            line.baseline, line.textHeight,
          );
        }
      }
    }
  }

  /** Paint the footnotes of a page and the line above them. */
  private renderNotes(
    page: LayoutPage,
    contentX: number,
    pageX: number,
    pageY: number,
    dimmed: boolean,
    selection?: Array<{ x: number; y: number; width: number; height: number }>,
    cursor?: { x: number; y: number; height: number; visible: boolean; color?: string },
  ): void {
    const { lineY, notes } = page.notes!;
    this.ctx.save();
    if (dimmed) this.ctx.globalAlpha = Theme.headerFooterDimAlpha;
    this.ctx.fillStyle = Theme.defaultColor;
    this.ctx.fillRect(contentX, Math.round(pageY + lineY), SEPARATOR_WIDTH, 1);
    if (selection) {
      this.ctx.fillStyle = Theme.selectionColor;
      for (const rect of selection) {
        if (rect.y + rect.height > pageY && rect.y < pageY + page.height) this.ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
      }
    }
    for (const { layout, label, y, from, to } of notes) {
      this.ctx.save();
      // One that is parted between pages shows what this page has of it.
      this.ctx.beginPath();
      this.ctx.rect(pageX, pageY + y + from, page.width, to - from);
      this.ctx.clip();
      this.renderHeaderFooterBlocks(layout, contentX, pageY + y, page.pageIndex + 1);
      const counters = layout.blocks.some(({ block }) => block.type === 'list-item')
        ? computeListCounters(layout.blocks.map(({ block }) => block)) : undefined;
      for (const { block, lines: [line], y: top } of layout.blocks) {
        if (!counters || !line || block.type !== 'list-item' || isMarkerCollapsed(block)) continue;
        paintRenderListMarker(
          this.ctx, block, pageY + y + top + line.y, line.height, line.maxFontSizePx, contentX + listMarkerX(block, line.runs[0]?.x),
          listMarkerText(block, counters.get(block.id)), Theme, undefined, line.baseline,
        );
      }
      const first = layout.blocks[0]?.lines[0];
      if (from === 0 && first) {
        this.renderRunWithPageNumber(
          label, contentX, pageY + y + layout.blocks[0].y + first.y, first.height, first.maxFontSizePx, page.pageIndex + 1,
          first.baseline, first.textHeight,
        );
      }
      this.ctx.restore();
    }
    if (cursor?.visible && cursor.y >= pageY && cursor.y < pageY + page.height) {
      this.ctx.fillStyle = cursor.color ?? Theme.cursorColor;
      this.ctx.fillRect(cursor.x, cursor.y, Theme.cursorWidth, cursor.height);
    }
    this.ctx.restore();
  }

  /**
   * Resize the canvas to fill its container.
   */
  resize(width: number, height: number): void {
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = width * dpr;
    this.canvas.height = height * dpr;
    this.canvas.style.width = `${width}px`;
    this.canvas.style.height = `${height}px`;
    this.ctx.scale(dpr, dpr);
  }
}
