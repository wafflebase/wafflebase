// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import { Ruler, RULER_SIZE } from '../../src/view/ruler/index.js';
import { getPageYOffset, type PaginatedLayout } from '../../src/view/pagination.js';
import type { PageMargins } from '../../src/model/types.js';

const MARGINS: PageMargins = { top: 96, bottom: 96, left: 96, right: 96 };

function layout(): PaginatedLayout {
  return {
    pages: [{ pageIndex: 0, lines: [], width: 816, height: 1056 }],
    pageSetup: { margins: { ...MARGINS } },
  } as unknown as PaginatedLayout;
}

function installCanvasShim(): void {
  const ctx = new Proxy({}, {
    get: (_t, prop) => (prop === 'canvas' ? null : () => {}),
    set: () => true,
  });
  (HTMLCanvasElement.prototype as unknown as { getContext: () => unknown }).getContext =
    () => ctx;
}

function mouse(target: EventTarget, type: string, clientX: number, clientY: number): void {
  target.dispatchEvent(new MouseEvent(type, { clientX, clientY, bubbles: true }));
}

/**
 * The rulers follow document zoom (finding F12): they draw at the page's
 * scale rather than vanishing, and a drag on them is read back through the
 * same scale, so a margin moves by document px, not screen px.
 */
describe('Ruler at a zoom', () => {
  let container: HTMLElement;
  let docCanvas: HTMLCanvasElement;
  let ruler: Ruler;
  let hCanvas: HTMLCanvasElement;
  let vCanvas: HTMLCanvasElement;

  beforeEach(() => {
    installCanvasShim();
    document.body.innerHTML = '';
    container = document.createElement('div');
    docCanvas = document.createElement('canvas');
    container.appendChild(docCanvas);
    document.body.appendChild(container);
    ruler = new Ruler(container, docCanvas);
    [hCanvas, vCanvas] = [
      ...container.querySelectorAll<HTMLCanvasElement>('canvas[data-canvas-chrome="true"]'),
    ];
  });

  it('spans the scaled canvas and tracks the physical scroll', () => {
    // Logical canvas 816 (page at x 0), 200%, scrolled 100 document px down
    // and 50 CSS px across.
    ruler.render(layout(), 100, 816, 600, null, 0, 2, 50);
    expect(hCanvas.style.width).toBe('1632px');
    expect(vCanvas.style.top).toBe(`${100 * 2 + RULER_SIZE}px`);
    expect(vCanvas.style.left).toBe('50px');
  });

  it('reads a horizontal margin drag back in document px', () => {
    const margins: PageMargins[] = [];
    const sides: string[] = [];
    const guides: Array<{ x?: number; y?: number } | null> = [];
    ruler.onMarginChange((m, side) => { margins.push(m); sides.push(side); });
    ruler.onDragGuideline((g) => guides.push(g));
    ruler.render(layout(), 0, 816, 600, null, 0, 2);

    // The left margin edge is at document x 96, i.e. 192 screen px at 200%.
    mouse(hCanvas, 'mousedown', 192, 15);
    mouse(document, 'mousemove', 240, 15);
    // The guideline is in document coordinates: 240 / 2.
    expect(guides.at(-1)).toEqual({ x: 120 });
    mouse(document, 'mouseup', 240, 15);
    // 48 screen px at 200% is 24 document px.
    expect(margins.at(-1)?.left).toBe(96 + 24);
    expect(guides.at(-1)).toBeNull();

    // The right margin edge: dragged outwards, it shrinks.
    mouse(hCanvas, 'mousedown', (816 - 96) * 2, 15);
    mouse(document, 'mousemove', (816 - 96) * 2 + 48, 15);
    mouse(document, 'mouseup', (816 - 96) * 2 + 48, 15);
    expect(margins.at(-1)?.right).toBe(96 - 24);
    expect(sides).toEqual(['left', 'right']);
  });

  it('ends a drag whose margin could not be stored', () => {
    let calls = 0;
    const guides: unknown[] = [];
    ruler.onMarginChange(() => { calls++; throw new Error('refused'); });
    ruler.onDragGuideline((g) => guides.push(g));
    ruler.render(layout(), 0, 816, 600, null, 0, 2);
    const refused = (event: Event) => event.preventDefault();
    window.addEventListener('error', refused);
    mouse(hCanvas, 'mousedown', 192, 15);
    mouse(document, 'mousemove', 240, 15);
    mouse(document, 'mouseup', 240, 15);
    mouse(document, 'mouseup', 240, 15);
    window.removeEventListener('error', refused);
    expect(calls).toBe(1);
    expect(guides.at(-1)).toBeNull();
  });

  it('reads a vertical margin drag back in document px', () => {
    const margins: PageMargins[] = [];
    const sides: string[] = [];
    const guides: Array<{ x?: number; y?: number } | null> = [];
    ruler.onMarginChange((m, side) => { margins.push(m); sides.push(side); });
    ruler.onDragGuideline((g) => guides.push(g));
    const scrollY = 100;
    ruler.render(layout(), scrollY, 816, 600, null, 0, 2);

    const pageY = getPageYOffset(layout(), 0);
    const contentTop = (pageY - scrollY) * 2 + MARGINS.top * 2;
    mouse(vCanvas, 'mousedown', 10, contentTop);
    mouse(document, 'mousemove', 10, contentTop + 48);
    // Document y: the scroll plus the viewport offset read at 200%.
    expect(guides.at(-1)).toEqual({ y: scrollY + (contentTop + 48) / 2 });
    mouse(document, 'mouseup', 10, contentTop + 48);
    expect(margins.at(-1)?.top).toBe(96 + 24);
    expect(sides).toEqual(['top']);
  });

  it('thins its ticks when the page is small on screen', () => {
    expect(ruler.densityFor(1)).toBe('full');
    expect(ruler.densityFor(2)).toBe('full');
    expect(ruler.densityFor(0.25)).not.toBe('full');
  });
});
