// @vitest-environment jsdom
import { describe, test, expect, beforeEach, afterEach } from 'vitest';
import { MemDocStore } from '../../src/store/memory.js';
import { initialize, type EditorAPI } from '../../src/view/editor.js';
import { normalizeBlockStyle, generateBlockId } from '../../src/model/types.js';
import type { Block } from '../../src/model/types.js';

const EMPTY = normalizeBlockStyle({});

/** The width every element reports; a test narrows it to model a phone. */
let viewportWidth = 1000;

function installCanvasShim(): void {
  const ctxHandler: ProxyHandler<object> = {
    get(_t, prop) {
      if (prop === 'measureText') {
        return (text: string) => ({
          width: typeof text === 'string' ? text.length * 6 : 0,
          actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2,
        });
      }
      if (prop === 'getImageData') {
        return (_x: number, _y: number, w: number, h: number) => ({
          data: new Uint8ClampedArray(Math.max(0, w) * Math.max(0, h) * 4), width: w, height: h,
        });
      }
      if (prop === 'canvas') return null;
      if (prop === 'font') return '12px sans-serif';
      return () => {};
    },
    set() { return true; },
  };
  const fakeCtx = new Proxy({}, ctxHandler) as unknown as CanvasRenderingContext2D;
  (HTMLCanvasElement.prototype as unknown as { getContext: (k: string) => unknown }).getContext =
    (kind: string) => (kind === '2d' ? fakeCtx : null);
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
    observe(): void {} unobserve(): void {} disconnect(): void {}
  };
  // jsdom lays nothing out; every element answers one fixed box so the
  // editor's fit-width factor is a number the test controls.
  HTMLElement.prototype.getBoundingClientRect = function (): DOMRect {
    return {
      x: 0, y: 0, left: 0, top: 0, right: viewportWidth, bottom: 800,
      width: viewportWidth, height: 800, toJSON: () => ({}),
    } as DOMRect;
  };
}

function para(text: string): Block {
  return {
    id: generateBlockId(),
    type: 'paragraph',
    inlines: [{ text, style: { fontFamily: 'Arial', fontSize: 12 } }],
    style: EMPTY,
  };
}

/**
 * The docs half of document zoom (docs/design/document-zoom.md): an
 * absolute user zoom renders at exactly that factor — above 1 too — while
 * Fit keeps today's fit-width factor, capped at 1. Rulers scale with the
 * page instead of vanishing, and every screen-space answer the overlays
 * read follows the scale.
 */
describe('editor zoom', () => {
  const editors: EditorAPI[] = [];
  beforeEach(() => {
    viewportWidth = 1000;
    installCanvasShim();
    document.body.innerHTML = '';
  });
  afterEach(() => {
    for (const editor of editors.splice(0)) editor.dispose();
    document.body.innerHTML = '';
  });

  function setup(
    blocks: Block[] = [para('body text')],
  ): { editor: EditorAPI; container: HTMLElement; body: Block } {
    const store = new MemDocStore();
    const body = blocks[0];
    store.setDocument({ blocks });
    const container = document.createElement('div');
    document.body.appendChild(container);
    const editor = initialize(container, store);
    editors.push(editor);
    editor._setSelectionForTest({
      anchor: { blockId: body.id, offset: 3 },
      focus: { blockId: body.id, offset: 3 },
    });
    return { editor, container, body };
  }

  const docCanvas = (container: HTMLElement) =>
    container.querySelector<HTMLCanvasElement>('canvas[data-role="doc-canvas"]')!;
  const rulerCanvases = (container: HTMLElement) =>
    [...container.querySelectorAll<HTMLCanvasElement>('canvas[data-canvas-chrome="true"]')];

  test('opens at Fit, which is 100% when the page fits', () => {
    const { editor } = setup();
    expect(editor.getZoom()).toBe('fit');
    expect(editor.getScaleFactor()).toBe(1);
  });

  test('a zoom with no anchor stays at the start of the document', () => {
    viewportWidth = 500;
    const { editor, container } = setup([para('one'), ...Array.from({ length: 80 }, () => para('x'))]);
    editor.setZoom(1);
    expect(container.scrollTop).toBe(0);
    expect(container.scrollLeft).toBe(0);
    container.scrollTop = 300;
    editor.setZoom(2);
    expect(container.scrollTop).toBeGreaterThan(300);
  });

  test('an absolute zoom above 1 renders at that factor and widens the canvas', () => {
    const { editor, container } = setup();
    const before = editor.getCursorScreenRect()!;
    editor.setZoom(2);
    expect(editor.getZoom()).toBe(2);
    expect(editor.getScaleFactor()).toBe(2);
    // A Letter page (816px) at 200% is wider than the 1000px viewport, so
    // the canvas grows to it and the container scrolls horizontally.
    expect(docCanvas(container).style.width).toBe('1632px');
    const after = editor.getCursorScreenRect()!;
    expect(after.height).toBeCloseTo(before.height * 2, 5);
  });

  test('Fit clamps to 1 while an absolute zoom below 1 is honoured', () => {
    const { editor } = setup();
    editor.setZoom(0.5);
    expect(editor.getScaleFactor()).toBe(0.5);
    editor.setZoom('fit');
    expect(editor.getScaleFactor()).toBe(1);
  });

  test('reports the fit-width factor, and its changes', () => {
    viewportWidth = 400;
    const { editor } = setup();
    const seen: number[] = [];
    const off = editor.onFitScaleChange((s) => seen.push(s));
    expect(editor.getFitScale()).toBeCloseTo((400 - 32) / 816, 6);
    viewportWidth = 600;
    editor.render();
    expect(seen.at(-1)).toBeCloseTo((600 - 32) / 816, 6);
    off();
    viewportWidth = 700;
    editor.render();
    expect(seen).toHaveLength(1);
  });

  test('rulers scale with the page instead of hiding below 100%', () => {
    viewportWidth = 400;
    const { editor, container } = setup();
    // Fit on a narrow viewport shrinks the page: rulers hide by default.
    expect(rulerCanvases(container).every((c) => c.style.display === 'none')).toBe(true);
    editor.setZoom(0.5);
    expect(rulerCanvases(container).every((c) => c.style.display !== 'none')).toBe(true);
    // The horizontal ruler spans the scaled canvas.
    expect(docCanvas(container).style.top).toBe('20px');
  });

  test('a host can keep rulers at a shrinking Fit (desktop)', () => {
    viewportWidth = 400;
    const { editor, container } = setup();
    editor.setFitHidesRulers(false);
    expect(editor.getZoom()).toBe('fit');
    expect(rulerCanvases(container).every((c) => c.style.display !== 'none')).toBe(true);
  });

  test('zooming about an anchor keeps the point under it in place', () => {
    const { editor, container } = setup();
    container.scrollTop = 0;
    container.scrollLeft = 0;
    editor.setZoom(2, { clientX: 500, clientY: 420 });
    // Before: the page sits at x = (1000 - 816) / 2 = 92, so client x 500
    // is page x 408; y 420 is document y 400 below the 20px ruler. At 200%
    // the page starts at 0 in a 1632px canvas: 408 * 2 - 500 = 316, and
    // 400 * 2 - 400 = 400.
    expect(container.scrollLeft).toBe(316);
    expect(container.scrollTop).toBe(400);
  });

  test("marks its own hidden input as part of the host's zoom surface", () => {
    // The host's zoom shortcuts skip text entry outside a
    // `[data-zoom-surface]`. Only the IME textarea is the document's own
    // input; the host's overlays in the same container (comment box, find
    // bar) are not, so the marker sits on the textarea, not the container.
    const { container } = setup();
    const ime = container.querySelector('textarea');
    expect(ime?.hasAttribute('data-zoom-surface')).toBe(true);
  });

  test('ignores a zoom that is not a positive number', () => {
    const { editor } = setup();
    editor.setZoom(2);
    editor.setZoom(0);
    editor.setZoom(Number.NaN);
    expect(editor.getZoom()).toBe(2);
  });

  // At 200% a Letter page (1632px) is wider than the 1000px viewport, so
  // a caret or match near the right of a long line sits past the right
  // edge until the editor scrolls sideways to it.
  const LONG = 'x'.repeat(100);

  // jsdom pins every box at (0, 0), so the canvas rect never moves with
  // the scroll the way a real one does: `getCursorScreenRect` answers in
  // canvas content px here, and the visible position is that less the
  // container's scroll.
  const visibleCaret = (editor: EditorAPI, container: HTMLElement) => {
    const r = editor.getCursorScreenRect()!;
    return { x: r.x - container.scrollLeft, y: r.y };
  };

  test('keeps the caret in view sideways as an edit moves it', () => {
    const { editor, container, body } = setup([para(LONG)]);
    editor.setZoom(2);
    container.scrollLeft = 0;
    editor._setSelectionForTest({
      anchor: { blockId: body.id, offset: 95 },
      focus: { blockId: body.id, offset: 95 },
    });
    editor.insertLink('y');
    expect(container.scrollLeft).toBeGreaterThan(0);
    // Followed to the 20px margin inside the right edge.
    expect(visibleCaret(editor, container).x).toBeCloseTo(1000 - 20, 0);
  });

  test('brings an off-screen find match in sideways', () => {
    const { editor, container, body } = setup([para(LONG)]);
    editor.setZoom(2);
    container.scrollLeft = 0;
    editor.setSearchMatches([{ blockId: body.id, startOffset: 95, endOffset: 98 }], 0);
    expect(container.scrollLeft).toBeGreaterThan(0);
    // The match lands a third of the way in, not flush against an edge.
    editor._setSelectionForTest({
      anchor: { blockId: body.id, offset: 95 },
      focus: { blockId: body.id, offset: 95 },
    });
    expect(visibleCaret(editor, container).x).toBeCloseTo(1000 / 3, 0);
  });

  // The find scroll measures the viewport as the canvas paint() sized,
  // rulers excluded, so a match lands a third of the way down the canvas
  // at any zoom: the 800px box less the 20px ruler is 780px. (The caret's
  // y is canvas-relative here; jsdom pins the canvas at the top.)
  test('scrolls a match below the fold to a third of the canvas height', () => {
    const blocks = Array.from({ length: 120 }, (_, i) => para(`line ${i}`));
    const { editor, container } = setup(blocks);
    container.scrollTop = 0;
    const target = blocks[100];
    editor.setSearchMatches([{ blockId: target.id, startOffset: 0, endOffset: 4 }], 0);
    expect(container.scrollTop).toBeGreaterThan(0);
    editor._setSelectionForTest({
      anchor: { blockId: target.id, offset: 0 },
      focus: { blockId: target.id, offset: 0 },
    });
    expect(visibleCaret(editor, container).y).toBeCloseTo(780 / 3, 0);
  });
});
