import type { PaginatedLayout } from '../pagination.js';
import { getPageXOffset, getPageYOffset, getTotalHeight, pageMargins } from '../pagination.js';
import type { BlockStyle, PageMargins } from '../../model/types.js';
import { Theme } from '../theme.js';
import {
  detectUnit,
  getGridConfig,
  snapToGrid,
  type RulerUnit,
  type GridConfig,
} from './unit.js';
import { drawTicks, type TickDensity } from './tick-renderer.js';

export { detectUnit, getGridConfig, snapToGrid, drawTicks };
export type { RulerUnit, GridConfig };
export type { TickDensity, DrawTicksOpts } from './tick-renderer.js';

export const RULER_SIZE = 20;
// Colors are read from the active theme at render time.
const marginBg = () => Theme.rulerMarginBackground;
const contentBg = () => Theme.rulerContentBackground;
const tickColor = () => Theme.rulerTickColor;
const HIT_ZONE = 4;

export class Ruler {
  private hCanvas: HTMLCanvasElement;
  private vCanvas: HTMLCanvasElement;
  private corner: HTMLDivElement;
  private hCtx: CanvasRenderingContext2D;
  private vCtx: CanvasRenderingContext2D;
  private unit: RulerUnit;
  private grid: GridConfig;

  // Drag state
  private dragging: 'left-margin' | 'right-margin' | 'top-margin' | 'bottom-margin' | 'text-indent' | 'margin-left' | null = null;
  private dragStartPx = 0;
  private dragCurrentPx = 0;

  // Callbacks
  private marginChangeCb?: (margins: PageMargins, side: keyof PageMargins, shown: number) => void;
  private indentChangeCb?: (style: Partial<BlockStyle>) => void;
  private dragGuidelineCb?: (position: { x?: number; y?: number } | null) => void;

  // Cached layout info for hit testing
  private cachedPageX = 0;
  private cachedMargins: PageMargins = { top: 0, bottom: 0, left: 0, right: 0 };
  private cachedPageWidth = 0;
  private cachedPageHeight = 0;
  private cachedBlockStyle: BlockStyle | null = null;
  private cachedVContentTop = 0;
  private cachedVContentBottom = 0;
  // Document zoom of the last render: screen px per document px. Cached
  // values above stay in document px; hit tests and drags convert.
  private scale = 1;
  private cachedScrollY = 0;

  // Event handler references for cleanup
  private boundHandlers: Array<[EventTarget, string, EventListener]> = [];

  constructor(container: HTMLElement, docCanvas: HTMLCanvasElement, readOnly?: boolean) {
    const doc = typeof document !== 'undefined' ? document : null;

    // Corner element: collapses into hRuler's space via negative margin
    this.corner = (doc?.createElement('div') ?? { style: {} }) as HTMLDivElement;
    if (doc) {
      this.corner.style.cssText =
        `position:sticky;top:0;left:0;width:${RULER_SIZE}px;height:${RULER_SIZE}px;`
        + `z-index:3;background:${marginBg()};margin-bottom:${-RULER_SIZE}px;`;
    }

    // Horizontal ruler: takes 20px in flow so doc canvas is pushed below it.
    //
    // Both rulers are marked as chrome rather than content: they live in the
    // same container as the document canvas, and anything compositing that
    // container to make a picture of the document — the template gallery's
    // thumbnail capture — must leave them out
    // (packages/frontend/src/lib/thumbnail-capture.ts).
    this.hCanvas = (doc?.createElement('canvas') ?? { style: {}, dataset: {}, getContext: () => null }) as HTMLCanvasElement;
    if (doc) {
      this.hCanvas.dataset.canvasChrome = 'true';
      this.hCanvas.style.cssText =
        `display:block;position:sticky;top:0;z-index:2;height:${RULER_SIZE}px;`;
    }

    // Vertical ruler: absolutely positioned, manually updated in render()
    this.vCanvas = (doc?.createElement('canvas') ?? { style: {}, dataset: {}, getContext: () => null }) as HTMLCanvasElement;
    if (doc) {
      this.vCanvas.dataset.canvasChrome = 'true';
      this.vCanvas.style.cssText =
        `display:block;position:absolute;left:0;top:${RULER_SIZE}px;z-index:1;`
        + `width:${RULER_SIZE}px;`;
    }

    this.hCtx = (this.hCanvas.getContext?.('2d') ?? {}) as CanvasRenderingContext2D;
    this.vCtx = (this.vCanvas.getContext?.('2d') ?? {}) as CanvasRenderingContext2D;

    // Insert before doc canvas
    if (doc) {
      container.insertBefore(this.corner, docCanvas);
      container.insertBefore(this.hCanvas, docCanvas);
      container.insertBefore(this.vCanvas, docCanvas);
    }

    // Doc canvas sticks below the horizontal ruler
    docCanvas.style.top = `${RULER_SIZE}px`;

    // Detect unit from locale
    this.unit = detectUnit(typeof navigator !== 'undefined' ? navigator?.language : undefined);
    this.grid = getGridConfig(this.unit);

    if (typeof document !== 'undefined' && !readOnly) {
      this.addMouseHandlers();
    }
  }

  render(
    paginatedLayout: PaginatedLayout,
    scrollY: number,
    canvasWidth: number,
    viewportHeight: number,
    cursorBlockStyle: BlockStyle | null,
    cursorPageIndex: number = 0,
    scale: number = 1,
    scrollLeft: number = 0,
  ): void {
    if (paginatedLayout.pages.length === 0) return;

    // Update corner background for theme changes
    this.corner.style.background = marginBg();

    // `scrollY` and `canvasWidth` are in document px; everything drawn is
    // in screen px, `scale` times larger.
    this.scale = scale;
    this.cachedScrollY = scrollY;

    const page = paginatedLayout.pages[cursorPageIndex] ?? paginatedLayout.pages[0];
    const pageX = getPageXOffset(paginatedLayout, canvasWidth, page.pageIndex);
    const margins = pageMargins(paginatedLayout, page.pageIndex);

    this.cachedPageX = pageX;
    this.cachedMargins = margins;
    this.cachedPageWidth = page.width;
    this.cachedPageHeight = page.height;
    this.cachedBlockStyle = cursorBlockStyle;

    this.resizeH(canvasWidth * scale);
    this.renderHorizontal(pageX, page.width, margins, cursorBlockStyle);

    // Position vCanvas to simulate sticky behavior (absolute + manual top).
    // Clamp height so the absolute element doesn't extend past the document
    // content — otherwise it grows scrollHeight, creating a feedback loop
    // where each scroll event adds RULER_SIZE px of extra scroll range.
    // `left` follows the horizontal scroll the same way, so a page zoomed
    // wider than the viewport keeps its vertical ruler at the left edge.
    const vTop = scrollY * scale + RULER_SIZE;
    const totalHeight = getTotalHeight(paginatedLayout) * scale;
    const vHeight = Math.max(0, Math.min(viewportHeight, totalHeight - vTop));
    this.vCanvas.style.top = `${vTop}px`;
    this.vCanvas.style.left = `${scrollLeft}px`;
    this.resizeV(vHeight);
    this.renderVertical(scrollY, paginatedLayout, cursorPageIndex);
  }

  /**
   * Tick density for a page drawn at `scale`: every tick at 100% and up,
   * fewer as the page shrinks so the marks never smear together. Also the
   * test seam for the band the renderer picks.
   */
  densityFor(scale: number): TickDensity {
    if (scale >= 1) return 'full';
    const majorOnScreen = this.grid.majorStepPx * scale;
    if (majorOnScreen >= 60) return 'full';
    if (majorOnScreen >= 30) return 'half-only';
    if (majorOnScreen >= 15) return 'major';
    return 'major-thinned';
  }

  /** The grid in screen px at the current scale. */
  private scaledGrid(): GridConfig {
    return {
      subdivisions: this.grid.subdivisions,
      majorStepPx: this.grid.majorStepPx * this.scale,
      minorStepPx: this.grid.minorStepPx * this.scale,
    };
  }

  private renderHorizontal(
    pageX: number,
    pageWidth: number,
    margins: PageMargins,
    blockStyle: BlockStyle | null,
  ): void {
    const ctx = this.hCtx;
    const totalWidth = this.hCanvas.width / (typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);

    // 1. Fill entire ruler with margin background
    ctx.fillStyle = marginBg();
    ctx.fillRect(0, 0, totalWidth, RULER_SIZE);

    // 2. Fill content area with white background (inputs are document px)
    const s = this.scale;
    const contentLeft = (pageX + margins.left) * s;
    const contentRight = (pageX + pageWidth - margins.right) * s;
    ctx.fillStyle = contentBg();
    ctx.fillRect(contentLeft, 0, contentRight - contentLeft, RULER_SIZE);

    // 3. Draw tick marks from page left to page right
    drawTicks({
      ctx,
      axis: 'h',
      start: pageX * s,
      length: pageWidth * s,
      grid: this.scaledGrid(),
      color: tickColor(),
      rulerSize: RULER_SIZE,
      density: this.densityFor(s),
    });

    // 4. Draw indent handles if blockStyle is available
    if (blockStyle !== null) {
      const firstLineX = contentLeft + blockStyle.textIndent * s;
      const leftIndentX = contentLeft + blockStyle.marginLeft * s;
      // ▽ text-indent at top half of ruler
      this.drawDownTriangle(ctx, firstLineX, 6);
      // △ margin-left at bottom half of ruler
      this.drawUpTriangle(ctx, leftIndentX, RULER_SIZE - 1);
    }
  }

  private drawDownTriangle(ctx: CanvasRenderingContext2D, x: number, baseY: number): void {
    const size = 5;
    ctx.fillStyle = tickColor();
    ctx.beginPath();
    ctx.moveTo(x - size / 2, baseY - size);
    ctx.lineTo(x + size / 2, baseY - size);
    ctx.lineTo(x, baseY);
    ctx.closePath();
    ctx.fill();
  }

  private drawUpTriangle(ctx: CanvasRenderingContext2D, x: number, baseY: number): void {
    const size = 5;
    ctx.fillStyle = tickColor();
    ctx.beginPath();
    ctx.moveTo(x - size / 2, baseY);
    ctx.lineTo(x + size / 2, baseY);
    ctx.lineTo(x, baseY - size);
    ctx.closePath();
    ctx.fill();
  }

  private resizeH(width: number): void {
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    this.hCanvas.width = width * dpr;
    this.hCanvas.height = RULER_SIZE * dpr;
    this.hCanvas.style.width = `${width}px`;
    this.hCanvas.style.height = `${RULER_SIZE}px`;
    this.hCtx.scale(dpr, dpr);
  }

  private renderVertical(
    scrollY: number,
    paginatedLayout: PaginatedLayout,
    cursorPageIndex: number = 0,
  ): void {
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    const h = this.vCanvas.height / dpr;

    this.vCtx.save();
    this.vCtx.fillStyle = marginBg();
    this.vCtx.fillRect(0, 0, RULER_SIZE, h);

    if (paginatedLayout.pages.length === 0) {
      this.vCtx.restore();
      return;
    }

    const focusedPage = paginatedLayout.pages[cursorPageIndex] ?? paginatedLayout.pages[0];
    const pageY = getPageYOffset(paginatedLayout, focusedPage.pageIndex);
    const margins = pageMargins(paginatedLayout, focusedPage.pageIndex);

    // Map to viewport-relative screen px (matches the doc canvas, which
    // draws `(y - scrollY) * scale`)
    const s = this.scale;
    const pageTopInViewport = (pageY - scrollY) * s;
    const contentTop = pageTopInViewport + margins.top * s;
    const contentBottom = pageTopInViewport + (focusedPage.height - margins.bottom) * s;

    // Cache for vertical hit testing (screen px)
    this.cachedVContentTop = contentTop;
    this.cachedVContentBottom = contentBottom;

    // Content area
    this.vCtx.fillStyle = contentBg();
    this.vCtx.fillRect(0, contentTop, RULER_SIZE, contentBottom - contentTop);

    // Tick marks
    drawTicks({
      ctx: this.vCtx,
      axis: 'v',
      start: pageTopInViewport,
      length: focusedPage.height * s,
      grid: this.scaledGrid(),
      color: tickColor(),
      rulerSize: RULER_SIZE,
      density: this.densityFor(s),
    });

    this.vCtx.restore();
  }

  private resizeV(height: number): void {
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    this.vCanvas.width = RULER_SIZE * dpr;
    this.vCanvas.height = height * dpr;
    this.vCanvas.style.width = `${RULER_SIZE}px`;
    this.vCanvas.style.height = `${height}px`;
    this.vCtx.scale(dpr, dpr);
  }

  private getHitTarget(x: number, y: number, source: 'h' | 'v'): typeof this.dragging {
    if (source === 'h') {
      // `x` is screen px; the cached geometry is document px.
      const s = this.scale;
      const leftMarginX = (this.cachedPageX + this.cachedMargins.left) * s;
      const rightMarginX =
        (this.cachedPageX + this.cachedPageWidth - this.cachedMargins.right) * s;

      // Check indent handles first (higher priority)
      if (this.cachedBlockStyle) {
        const indentX = leftMarginX + (this.cachedBlockStyle.textIndent ?? 0) * s;
        const marginLeftX = leftMarginX + (this.cachedBlockStyle.marginLeft ?? 0) * s;
        if (Math.abs(x - indentX) < HIT_ZONE && y < RULER_SIZE / 2) return 'text-indent';
        if (Math.abs(x - marginLeftX) < HIT_ZONE && y >= RULER_SIZE / 2) return 'margin-left';
      }

      if (Math.abs(x - leftMarginX) < HIT_ZONE) return 'left-margin';
      if (Math.abs(x - rightMarginX) < HIT_ZONE) return 'right-margin';
    } else {
      const contentTop = this.cachedVContentTop;
      const contentBottom = this.cachedVContentBottom;
      if (Math.abs(y - contentTop) < HIT_ZONE) return 'top-margin';
      if (Math.abs(y - contentBottom) < HIT_ZONE) return 'bottom-margin';
    }
    return null;
  }

  private addMouseHandlers(): void {
    const onHMouseDown = (e: MouseEvent) => {
      const rect = this.hCanvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const target = this.getHitTarget(x, y, 'h');
      if (target) {
        this.dragging = target;
        this.dragStartPx = x;
        this.dragCurrentPx = x;
        e.preventDefault();
      }
    };

    const onVMouseDown = (e: MouseEvent) => {
      const rect = this.vCanvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const target = this.getHitTarget(x, y, 'v');
      if (target) {
        this.dragging = target;
        this.dragStartPx = y;
        this.dragCurrentPx = y;
        e.preventDefault();
      }
    };

    const onMouseMove = (e: MouseEvent) => {
      if (!this.dragging) {
        // Update cursor on hover for horizontal ruler
        const hRect = this.hCanvas.getBoundingClientRect();
        const hx = e.clientX - hRect.left;
        const hy = e.clientY - hRect.top;
        if (hx >= 0 && hx <= hRect.width && hy >= 0 && hy <= hRect.height) {
          const target = this.getHitTarget(hx, hy, 'h');
          this.hCanvas.style.cursor = target
            ? (target.includes('margin') ? 'col-resize' : 'pointer')
            : 'default';
        }
        return;
      }
      // During drag, track position
      if (this.dragging === 'top-margin' || this.dragging === 'bottom-margin') {
        const rect = this.vCanvas.getBoundingClientRect();
        this.dragCurrentPx = e.clientY - rect.top;
      } else {
        const rect = this.hCanvas.getBoundingClientRect();
        this.dragCurrentPx = e.clientX - rect.left;
      }
      // Notify guideline callback, in document coordinates (logical canvas
      // x, document y) — the space the table border drag reports in too.
      if (
        this.dragging === 'left-margin' ||
        this.dragging === 'right-margin' ||
        this.dragging === 'text-indent' ||
        this.dragging === 'margin-left'
      ) {
        this.dragGuidelineCb?.({ x: this.dragCurrentPx / this.scale });
      } else if (this.dragging === 'top-margin' || this.dragging === 'bottom-margin') {
        this.dragGuidelineCb?.({ y: this.cachedScrollY + this.dragCurrentPx / this.scale });
      }
    };

    const onVMouseMove = (e: MouseEvent) => {
      if (this.dragging) return;
      const rect = this.vCanvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const target = this.getHitTarget(x, y, 'v');
      this.vCanvas.style.cursor = target ? 'row-resize' : 'default';
    };

    const onMouseUp = () => {
      if (!this.dragging) return;
      try {
        this.applyDrag();
      } finally {
        // Also where the margins were refused: the drag is over.
        this.dragging = null;
        this.dragGuidelineCb?.(null);
      }
    };

    this.bindEvent(this.hCanvas, 'mousedown', onHMouseDown as EventListener);
    this.bindEvent(this.vCanvas, 'mousedown', onVMouseDown as EventListener);
    this.bindEvent(this.vCanvas, 'mousemove', onVMouseMove as EventListener);
    this.bindEvent(document, 'mousemove', onMouseMove as EventListener);
    this.bindEvent(document, 'mouseup', onMouseUp as EventListener);
  }

  private bindEvent(target: EventTarget, event: string, handler: EventListener): void {
    target.addEventListener(event, handler);
    this.boundHandlers.push([target, event, handler]);
  }

  private applyDrag(): void {
    // The drag is measured in screen px; margins and indents are document px.
    const delta = snapToGrid(
      (this.dragCurrentPx - this.dragStartPx) / this.scale,
      this.grid.minorStepPx,
    );
    if (Math.abs(delta) < 1) return;

    if (
      this.dragging === 'left-margin' ||
      this.dragging === 'right-margin' ||
      this.dragging === 'top-margin' ||
      this.dragging === 'bottom-margin'
    ) {
      const margins = { ...this.cachedMargins };
      const side = this.dragging.replace('-margin', '') as keyof PageMargins;
      margins[side] += side === 'left' || side === 'top' ? delta : -delta;
      margins.left = Math.max(0, margins.left);
      margins.right = Math.max(0, margins.right);
      margins.top = Math.max(0, margins.top);
      margins.bottom = Math.max(0, margins.bottom);

      // Ensure content area remains positive
      const minContent = 20;
      if (margins.left + margins.right > this.cachedPageWidth - minContent) return;
      if (margins.top + margins.bottom > this.cachedPageHeight - minContent) return;

      this.marginChangeCb?.(margins, side, this.cachedMargins[side]);
    } else if (this.dragging === 'text-indent') {
      const newIndent = Math.max(0, (this.cachedBlockStyle?.textIndent ?? 0) + delta);
      this.indentChangeCb?.({ textIndent: snapToGrid(newIndent, this.grid.minorStepPx) });
    } else if (this.dragging === 'margin-left') {
      const newML = Math.max(0, (this.cachedBlockStyle?.marginLeft ?? 0) + delta);
      this.indentChangeCb?.({ marginLeft: snapToGrid(newML, this.grid.minorStepPx) });
    }
  }

  /** `side` is the one dragged; the others are as last rendered. */
  /** `shown` is what the ruler drew before the drag. */
  onMarginChange(cb: (margins: PageMargins, side: keyof PageMargins, shown: number) => void): void {
    this.marginChangeCb = cb;
  }

  onIndentChange(cb: (style: Partial<BlockStyle>) => void): void {
    this.indentChangeCb = cb;
  }

  onDragGuideline(cb: (position: { x?: number; y?: number } | null) => void): void {
    this.dragGuidelineCb = cb;
  }

  /**
   * Hide all ruler elements (a phone's Fit width that shrinks the page;
   * see `rulersVisible`).
   */
  hide(): void {
    this.hCanvas.style.display = 'none';
    this.vCanvas.style.display = 'none';
    this.corner.style.display = 'none';
  }

  /**
   * Show all ruler elements.
   */
  show(): void {
    this.hCanvas.style.display = 'block';
    this.vCanvas.style.display = 'block';
    this.corner.style.display = 'block';
  }

  dispose(): void {
    for (const [target, event, handler] of this.boundHandlers) {
      target.removeEventListener(event, handler);
    }
    this.boundHandlers = [];
    this.hCanvas.remove?.();
    this.vCanvas.remove?.();
    this.corner.remove?.();
  }
}
