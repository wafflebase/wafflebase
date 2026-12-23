// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { initialize, type EditorAPI } from '../../src/view/editor.js';
import { MemDocStore } from '../../src/store/memory.js';
import { createEmptyBlock } from '../../src/model/types.js';

/**
 * Press-and-hold on a touch screen is the docs editor's right-click: it
 * selects the word under the finger and opens the context menu there.
 * iOS fires no `contextmenu` for a held canvas, so the editor times the
 * hold and dispatches one; Android fires its own as well, and the two must
 * open the menu once between them.
 */
function makeCtx() {
  const noop = vi.fn();
  return new Proxy({ measureText: (t: string) => ({ width: t.length * 8 }) }, {
    get(target, prop) {
      if (prop in target) return (target as Record<string | symbol, unknown>)[prop];
      return noop;
    },
    set() {
      return true;
    },
  });
}

describe('touch press-and-hold in the docs editor', () => {
  const TEXT = 'alpha bravo charlie';
  let container: HTMLElement;
  let editor: EditorAPI;
  let blockId: string;
  let points: Array<{ x: number; y: number }>;
  let menus: MouseEvent[];
  let origGetContext: HTMLCanvasElement['getContext'];
  let origRect: typeof Element.prototype.getBoundingClientRect;
  let origRAF: typeof window.requestAnimationFrame;

  beforeEach(() => {
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    };
    (globalThis as unknown as { OffscreenCanvas: unknown }).OffscreenCanvas = class {
      getContext(): unknown {
        return makeCtx();
      }
    };
    origGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (id: string): unknown {
      return id === '2d' ? makeCtx() : null;
    } as HTMLCanvasElement['getContext'];
    // Every box is the page's own, so scale is 1 and client x = document x.
    origRect = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function (): DOMRect {
      return {
        x: 0, y: 0, left: 0, top: 0, right: 816, bottom: 1056,
        width: 816, height: 1056, toJSON: () => ({}),
      } as DOMRect;
    };
    origRAF = window.requestAnimationFrame;
    window.requestAnimationFrame = (): number => 0;

    container = document.createElement('div');
    document.body.appendChild(container);
    // jsdom has no hit testing; the canvas is what a finger lands on.
    document.elementFromPoint = () => container.querySelector('canvas');
    const store = new MemDocStore();
    store.setDocument({ blocks: [createEmptyBlock()] });
    editor = initialize(container, store);
    const ta = container.querySelector('textarea') as HTMLTextAreaElement;
    ta.value = TEXT;
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    blockId = editor.getDoc().document.blocks[0].id;

    points = [];
    for (let offset = 0; offset <= TEXT.length; offset++) {
      editor._setSelectionForTest({ anchor: { blockId, offset }, focus: { blockId, offset } });
      const rect = editor.getCursorScreenRect();
      if (!rect) throw new Error(`no caret rect at offset ${offset}`);
      points.push({ x: rect.x, y: rect.y + rect.height / 2 });
    }
    editor._setSelectionForTest(null);

    // Stands in for the frontend menus, which listen on the container. A
    // swallowed duplicate is stopped in the capture phase and never lands.
    menus = [];
    container.addEventListener('contextmenu', (e) => menus.push(e));
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    editor.dispose();
    document.body.removeChild(container);
    HTMLCanvasElement.prototype.getContext = origGetContext;
    Element.prototype.getBoundingClientRect = origRect;
    window.requestAnimationFrame = origRAF;
  });

  function touch(type: string, x: number, y: number): Event {
    const ev = new Event(type, { bubbles: true, cancelable: true });
    const list = type === 'touchend' ? [] : [{ clientX: x, clientY: y }];
    Object.defineProperty(ev, 'touches', { value: list });
    container.querySelector('canvas')!.dispatchEvent(ev);
    return ev;
  }

  function nativeContextMenu(x: number, y: number): MouseEvent {
    const ev = new MouseEvent('contextmenu', {
      bubbles: true, cancelable: true, clientX: x, clientY: y, button: 2,
    });
    container.querySelector('canvas')!.dispatchEvent(ev);
    return ev;
  }

  function span() {
    const sel = editor.getActiveSelection();
    return sel ? { anchor: sel.anchor.offset, focus: sel.focus.offset } : null;
  }

  // "bravo" is offsets 6..11.
  const BRAVO = 8;

  it('a hold selects the word and opens the menu once at the finger (iOS)', () => {
    const { x, y } = points[BRAVO];
    touch('touchstart', x, y);
    vi.advanceTimersByTime(499);
    expect(menus).toHaveLength(0);
    vi.advanceTimersByTime(1);

    expect(span()).toEqual({ anchor: 6, focus: 11 });
    expect(menus).toHaveLength(1);
    expect(menus[0].clientX).toBe(x);
    expect(menus[0].clientY).toBe(y);
    // The lifted finger's compatibility mousedown would move the caret
    // and close the menu, so the touchend is cancelled.
    expect(touch('touchend', x, y).defaultPrevented).toBe(true);
    expect(span()).toEqual({ anchor: 6, focus: 11 });
  });

  it("Android's native contextmenu after the timer is swallowed", () => {
    const { x, y } = points[BRAVO];
    touch('touchstart', x, y);
    vi.advanceTimersByTime(500);
    const native = nativeContextMenu(x, y);

    expect(native.defaultPrevented).toBe(true);
    expect(menus).toHaveLength(1);
  });

  it("Android's native contextmenu that lands after the lift is swallowed", () => {
    const { x, y } = points[BRAVO];
    touch('touchstart', x, y);
    vi.advanceTimersByTime(500);
    touch('touchend', x, y);
    const late = nativeContextMenu(x, y);

    expect(late.defaultPrevented).toBe(true);
    expect(menus).toHaveLength(1);

    // Long after, a right-click is a right-click again.
    vi.advanceTimersByTime(2000);
    nativeContextMenu(x, y);
    expect(menus).toHaveLength(2);
  });

  it("Android's native contextmenu before the timer takes the hold over", () => {
    const { x, y } = points[BRAVO];
    touch('touchstart', x, y);
    vi.advanceTimersByTime(300);
    nativeContextMenu(x, y);
    // The menu heard it with the word already selected.
    expect(menus).toHaveLength(1);
    expect(span()).toEqual({ anchor: 6, focus: 11 });

    vi.advanceTimersByTime(1000);
    expect(menus).toHaveLength(1);
  });

  it('a finger that travels is a scroll, not a hold', () => {
    const { x, y } = points[BRAVO];
    touch('touchstart', x, y);
    touch('touchmove', x, y + 20);
    vi.advanceTimersByTime(1000);

    expect(menus).toHaveLength(0);
    expect(span()).toBeNull();
    expect(touch('touchend', x, y + 20).defaultPrevented).toBe(false);
  });

  it('a hold inside the current selection keeps it', () => {
    editor._setSelectionForTest({
      anchor: { blockId, offset: 0 },
      focus: { blockId, offset: 11 },
    });
    const { x, y } = points[BRAVO];
    touch('touchstart', x, y);
    vi.advanceTimersByTime(500);

    expect(span()).toEqual({ anchor: 0, focus: 11 });
    expect(menus).toHaveLength(1);
  });

  it('a mouse right-click just after a hold lifts still opens the menu', () => {
    const { x, y } = points[BRAVO];
    touch('touchstart', x, y);
    vi.advanceTimersByTime(500);
    touch('touchend', x, y);
    expect(menus).toHaveLength(1);

    // A hybrid device: the mouse is pressed well inside the late-menu
    // window. Its mousedown marks the contextmenu as the mouse's own.
    vi.advanceTimersByTime(100);
    container.querySelector('canvas')!.dispatchEvent(new MouseEvent('mousedown', {
      bubbles: true, cancelable: true, clientX: x, clientY: y, button: 2,
    }));
    nativeContextMenu(x, y);

    expect(menus).toHaveLength(2);
  });

  it('a mouse right-click while the held finger stays down opens its menu', () => {
    const { x, y } = points[BRAVO];
    touch('touchstart', x, y);
    vi.advanceTimersByTime(500);
    expect(menus).toHaveLength(1);

    // The finger has not lifted; the mouse's own press makes the next
    // contextmenu the mouse's, not a second opening of the hold.
    container.querySelector('canvas')!.dispatchEvent(new MouseEvent('mousedown', {
      bubbles: true, cancelable: true, clientX: x, clientY: y, button: 2,
    }));
    nativeContextMenu(x, y);

    expect(menus).toHaveLength(2);
    // Lifting the finger still ends the hold as a hold (no compat click).
    expect(touch('touchend', x, y).defaultPrevented).toBe(true);
  });

  it('a keyboard menu key just after a hold lifts still opens the menu', () => {
    const { x, y } = points[BRAVO];
    touch('touchstart', x, y);
    vi.advanceTimersByTime(500);
    touch('touchend', x, y);

    const ta = container.querySelector('textarea') as HTMLTextAreaElement;
    ta.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ContextMenu' }));
    nativeContextMenu(x, y);

    expect(menus).toHaveLength(2);
  });

  it('a hold that selects a word drops a click-selected image', async () => {
    await editor.insertImage('https://example.test/cat.png', 8, 8, {
      position: { blockId, offset: TEXT.length },
    });
    editor.selectImageAt(blockId, TEXT.length);
    expect(editor.getSelectedImage()).not.toBeNull();

    editor._setSelectionForTest({ anchor: { blockId, offset: BRAVO }, focus: { blockId, offset: BRAVO } });
    const rect = editor.getCursorScreenRect()!;
    editor._setSelectionForTest(null);
    const x = rect.x;
    const y = rect.y + rect.height / 2;
    touch('touchstart', x, y);
    vi.advanceTimersByTime(500);

    expect(span()).toEqual({ anchor: 6, focus: 11 });
    expect(editor.getSelectedImage()).toBeNull();
  });

  it('a hold inside a header selection keeps it', () => {
    editor.dispose();
    document.body.removeChild(container);
    container = document.createElement('div');
    document.body.appendChild(container);
    const store = new MemDocStore();
    const header = createEmptyBlock();
    header.inlines = [{ text: TEXT, style: {} }];
    store.setDocument({
      blocks: [createEmptyBlock()],
      header: { blocks: [header], marginFromEdge: 48 },
    });
    editor = initialize(container, store);
    menus = [];
    container.addEventListener('contextmenu', (e) => menus.push(e));
    editor._setEditContextForTest('header', 0);
    editor._setSelectionForTest({
      anchor: { blockId: header.id, offset: BRAVO },
      focus: { blockId: header.id, offset: BRAVO },
    });
    const rect = editor.getCursorScreenRect()!;
    const x = rect.x;
    const y = rect.y + rect.height / 2;

    editor._setSelectionForTest({
      anchor: { blockId: header.id, offset: 0 },
      focus: { blockId: header.id, offset: 11 },
    });
    touch('touchstart', x, y);
    vi.advanceTimersByTime(500);

    expect(span()).toEqual({ anchor: 0, focus: 11 });
    expect(menus).toHaveLength(1);
  });

  it('a mouse right-click is left alone', () => {
    const { x, y } = points[BRAVO];
    nativeContextMenu(x, y);
    expect(menus).toHaveLength(1);
    expect(span()).toBeNull();
  });
});
