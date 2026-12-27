// @vitest-environment jsdom
import { describe, test, expect, beforeAll, afterAll, vi } from 'vitest';
import { MemDocStore } from '../../src/store/memory.js';
import { initialize } from '../../src/view/editor.js';
import { createBlock, type ImageFloat } from '../../src/model/types.js';

/** Dragging a picture that floats, by the mouse, through the mounted editor. */

const original = HTMLCanvasElement.prototype.getContext;

beforeAll(() => {
  const ctx = new Proxy({}, {
    get: (_, name) => (name === 'measureText' ? (s: string) => ({ width: s.length * 6 }) : name === 'canvas' ? null : () => {}),
    set: () => true,
  });
  (HTMLCanvasElement.prototype as unknown as { getContext: () => unknown }).getContext = () => ctx;
  // The page's own box, so that a client coordinate is one of the document.
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 816, 1056));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});
afterAll(() => {
  HTMLCanvasElement.prototype.getContext = original;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function mount(float: ImageFloat, readOnly = false) {
  const store = new MemDocStore();
  const block = createBlock();
  block.inlines = [{ text: 'a', style: {} }, { text: '\uFFFC', style: { image: { src: 'x', width: 120, height: 80, float } } }];
  store.setDocument({ blocks: [block] });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const editor = initialize(container, store, undefined, readOnly);
  const image = () => store.getDocument().blocks[0].inlines.find((i) => i.style.image)?.style.image;
  const fire = (target: EventTarget, type: string, x: number, y: number) =>
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y }));
  const drag = (dx: number, dy: number) => {
    // Inside the picture, clear of the text and the handles.
    fire(container, 'mousedown', 260, 230);
    fire(document, 'mousemove', 260 + dx, 230 + dy);
    fire(document, 'mouseup', 260 + dx, 230 + dy);
  };
  /** By the handle at a corner, found by the cursor it shows. */
  const resize = (corner: 'nw' | 'se', dx: number, dy: number) => {
    drag(0, 0);
    const canvas = container.querySelector<HTMLCanvasElement>('[data-role="doc-canvas"]')!;
    const found: [number, number][] = [];
    for (let x = 150; x < 400; x += 3) {
      for (let y = 100; y < 350; y += 3) {
        fire(container, 'mousemove', x, y);
        if (canvas.style.cursor === 'nwse-resize') found.push([x, y]);
      }
    }
    const [x, y] = found.at(corner === 'nw' ? 0 : -1)!;
    fire(container, 'mousedown', x, y);
    fire(document, 'mousemove', x + dx, y + dy);
    fire(document, 'mouseup', x + dx, y + dy);
  };
  return { editor, image, drag, resize };
}

describe('moving a floating picture', () => {
  const at = { x: 100, y: 60 };

  test('a drag changes its place and nothing else', () => {
    const { editor, image, drag } = mount({ ...at, behind: true });
    drag(30, -10);
    const { float, ...rest } = image()!;
    expect(rest).toEqual({ src: 'x', width: 120, height: 80 });
    // The page is shown a little smaller than it is.
    expect(Math.abs(float!.x - 130)).toBeLessThanOrEqual(1);
    expect(float).toMatchObject({ y: 50, behind: true });
    editor.dispose();
  });

  test('a click only selects it, and Undo takes a move back', () => {
    const { editor, image, drag } = mount(at);
    drag(0, 0);
    expect(editor.getSelectedImage()?.data.src).toBe('x');
    expect(image()!.float).toEqual(at);
    drag(10, 10);
    expect(image()!.float).toEqual({ x: 110, y: 70 });
    editor.undo();
    expect(image()!.float).toEqual(at);
    editor.dispose();
  });

  test('resizing by the top left handle moves that corner, by the other one it stays', () => {
    const { editor, image, resize } = mount(at);
    resize('nw', 30, 20);
    const small = image()!;
    expect(small.width).toBeLessThan(120);
    expect(small.height / small.width).toBeCloseTo(80 / 120, 1);
    // The opposite corner has not moved.
    expect(Math.abs(small.float!.x + small.width - 220)).toBeLessThanOrEqual(1);
    expect(Math.abs(small.float!.y + small.height - 140)).toBeLessThanOrEqual(1);
    editor.undo();
    expect(image()).toMatchObject({ width: 120, height: 80, float: at });
    resize('se', 30, 20);
    expect(image()!.width).toBeGreaterThan(120);
    expect(image()!.float).toEqual(at);
    editor.dispose();
  });

  test('it may grow over the margins, up to the size of the page', () => {
    const { editor, image, resize } = mount(at);
    resize('se', 5000, 5000);
    // The text is 624 px wide and the page 816 by 1056.
    expect(image()!.width).toBeGreaterThan(624);
    expect(image()!.width).toBeLessThanOrEqual(816);
    expect(image()!.height).toBeLessThanOrEqual(1056);
    editor.dispose();
  });

  test('a viewer cannot move it', () => {
    const { editor, image, drag } = mount(at, true);
    drag(30, 30);
    expect(image()!.float).toEqual(at);
    editor.dispose();
  });
});
