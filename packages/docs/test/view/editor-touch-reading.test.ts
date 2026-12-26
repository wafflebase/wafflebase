// @vitest-environment jsdom
import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';
import { MemDocStore } from '../../src/store/memory.js';
import { initialize, type EditorAPI, type EditorViewOptions } from '../../src/view/editor.js';
import {
  createEmptyBlock, createTableBlock, generateBlockId, normalizeBlockStyle,
} from '../../src/model/types.js';
import type { Block, InlineStyle } from '../../src/model/types.js';

/**
 * The phone side of the docs editor (docs/design/document-zoom.md): reading
 * mode, the reflowed column, the touch selection handles and the caret
 * staying clear of the software keyboard.
 */

let width = 393;
let height = 600;
let resize: (() => void)[] = [];
/** Every string painted since it was last cleared. */
let painted: string[] = [];
/** Every other canvas call since it was last cleared. */
let drawn: string[] = [];
const saved = {
  getContext: HTMLCanvasElement.prototype.getContext,
  rect: HTMLElement.prototype.getBoundingClientRect,
  raf: window.requestAnimationFrame,
  resizeObserver: (globalThis as { ResizeObserver?: unknown }).ResizeObserver,
  fromPoint: document.elementFromPoint,
};

function installShims(): void {
  const ctx = new Proxy({}, {
    get(_t, prop) {
      if (prop === 'measureText') {
        return (text: string) => ({
          width: text.length * 8, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2,
        });
      }
      if (prop === 'font') return '12px sans-serif';
      if (prop === 'canvas') return null;
      if (prop === 'fillText') return (text: string) => void painted.push(text);
      return () => void drawn.push(String(prop));
    },
    set: () => true,
  });
  HTMLCanvasElement.prototype.getContext =
    ((kind: string) => (kind === '2d' ? ctx : null)) as never;
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    constructor(cb: () => void) { resize.push(cb); }
    observe(): void {} unobserve(): void {} disconnect(): void {}
  };
  HTMLElement.prototype.getBoundingClientRect = () => ({
    x: 0, y: 0, left: 0, top: 0, right: width, bottom: height, width, height, toJSON: () => ({}),
  }) as DOMRect;
  window.requestAnimationFrame = () => 0;
}

function para(text: string, style: Partial<InlineStyle> = {}, block = {}): Block {
  return {
    id: generateBlockId(), type: 'paragraph',
    inlines: [{ text, style }], style: normalizeBlockStyle(block),
  };
}

describe('docs editor on a phone', () => {
  const editors: EditorAPI[] = [];
  beforeEach(() => {
    width = 393;
    height = 600;
    resize = [];
    painted = [];
    installShims();
  });
  afterEach(() => {
    vi.useRealTimers();
    for (const e of editors.splice(0)) e.dispose();
    document.body.innerHTML = '';
    HTMLCanvasElement.prototype.getContext = saved.getContext;
    HTMLElement.prototype.getBoundingClientRect = saved.rect;
    window.requestAnimationFrame = saved.raf;
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = saved.resizeObserver;
    document.elementFromPoint = saved.fromPoint;
  });

  function setup(
    blocks: Block[], options: EditorViewOptions = {}, readOnly = false,
    extra: { header?: Block[] } = {},
  ) {
    const store = new MemDocStore();
    store.setDocument({
      blocks,
      ...(extra.header && { header: { blocks: extra.header, marginFromEdge: 48 } }),
    });
    const container = document.createElement('div');
    document.body.appendChild(container);
    document.elementFromPoint = () => container.querySelector('canvas');
    const editor = initialize(container, store, 'light', readOnly, options);
    editors.push(editor);
    const textarea = container.querySelector('textarea')!;
    const canvas = container.querySelector<HTMLCanvasElement>('canvas[data-role="doc-canvas"]')!;
    const caretAt = (blockId: string, offset: number) => {
      const at = { blockId, offset };
      editor._setSelectionForTest({ anchor: at, focus: at });
      const r = editor.getCursorScreenRect()!;
      return { x: r.x, y: r.y + r.height / 2, height: r.height };
    };
    const press = (x: number, y: number, pointerType = 'touch') => {
      const down = new Event('pointerdown', { bubbles: true });
      Object.defineProperties(down, {
        pointerType: { value: pointerType }, clientX: { value: x }, clientY: { value: y },
        pointerId: { value: 1 },
      });
      canvas.dispatchEvent(down);
      for (const type of ['mousedown', 'mouseup']) {
        canvas.dispatchEvent(new MouseEvent(type, {
          bubbles: true, cancelable: true, clientX: x, clientY: y, detail: 1,
        }));
      }
    };
    return { store, container, editor, textarea, canvas, caretAt, press };
  }

  const text = (e: EditorAPI) =>
    e.getDoc().document.blocks.map((b) => b.inlines.map((i) => i.text).join('')).join('|');

  describe('reading mode', () => {
    test('opens unfocused and a tap raises no keyboard', () => {
      const body = para('hello brave new world');
      const { editor, textarea, caretAt, press } = setup([body], { reading: true });
      expect(document.activeElement).not.toBe(textarea);
      const { x, y } = caretAt(body.id, 4);
      press(x, y);
      expect(document.activeElement).not.toBe(textarea);
      expect(textarea.inputMode).toBe('none');
      expect(editor.isReading()).toBe(true);
    });

    test('a mouse press still takes focus, so copy by keyboard works', () => {
      const body = para('hello brave new world');
      const { textarea, caretAt, press } = setup([body], { reading: true });
      const { x, y } = caretAt(body.id, 4);
      press(x, y, 'mouse');
      expect(document.activeElement).toBe(textarea);
    });

    test('a tap on a link opens it', () => {
      const open = vi.spyOn(window, 'open').mockReturnValue(null);
      const body = para('a link here', { href: 'https://example.com/' });
      const { caretAt, press } = setup([body], { reading: true });
      const { x, y } = caretAt(body.id, 4);
      press(x, y);
      expect(open).toHaveBeenCalledTimes(1);
      expect(open.mock.calls[0][0]).toBe('https://example.com/');
      open.mockRestore();
    });

    test('typed text is refused until editing starts', () => {
      const body = para('hello');
      const { editor, textarea } = setup([body], { reading: true });
      const type = () => {
        textarea.value = 'X';
        textarea.dispatchEvent(new Event('input', { bubbles: true }));
      };
      type();
      expect(text(editor)).toBe('hello');
      textarea.value = '';

      const changed = vi.fn();
      editor.onReadingChange(changed);
      editor.startEditing();
      expect(changed).toHaveBeenCalledTimes(1);
      expect(editor.isReading()).toBe(false);
      expect(document.activeElement).toBe(textarea);
      expect(textarea.inputMode).toBe('');
      type();
      expect(text(editor)).toContain('X');

      editor.setReading(true);
      expect(document.activeElement).not.toBe(textarea);
    });

    test('Edit puts the caret in the text shown, even over a page margin', () => {
      const body = Array.from({ length: 120 }, (_, i) => para(`line ${i}`));
      const { editor, container } = setup(body, { reading: true, viewMode: 'pages' });
      const top = { blockId: body[0].id, offset: 0 };
      // Across a page break, some of these put a margin a quarter down the
      // screen, where the caret goes.
      const missed: number[] = [];
      for (let y = 600; y < 1800; y += 20) {
        editor.setReading(true);
        editor._setSelectionForTest({ anchor: top, focus: top });
        container.scrollTop = y;
        editor.render();
        editor.startEditing();
        if (editor._getCursorForTest().blockId === body[0].id) missed.push(y);
      }
      expect(missed).toEqual([]);
    });

    test('focus() from a closing menu does not raise the keyboard', () => {
      const { editor, textarea } = setup([para('hello')], { reading: true });
      editor.focus();
      expect(document.activeElement).not.toBe(textarea);
    });

    test('a viewer cannot start editing, and a tap takes no focus', () => {
      const body = para('hello');
      const { editor, textarea, caretAt, press } = setup([body], {}, true);
      const { x, y } = caretAt(body.id, 2);
      press(x, y);
      editor.startEditing();
      expect(document.activeElement).not.toBe(textarea);
      expect(textarea.inputMode).toBe('none');
    });

    test('a desktop mount still opens focused for editing', () => {
      const { editor, textarea } = setup([para('hello')]);
      expect(document.activeElement).toBe(textarea);
      expect(editor.isReading()).toBe(false);
      expect(editor.getViewMode()).toBe('pages');
    });
  });

  describe('the software keyboard', () => {
    const many = () => Array.from({ length: 60 }, (_, i) => para(`line ${i}`));

    test('a caret it would cover is scrolled into view', () => {
      const blocks = many();
      const { container, caretAt, press } = setup(blocks, { viewMode: 'reflow' });
      const low = blocks.filter((b) => caretAt(b.id, 0).y < 560).at(-1)!;
      const { x, y } = caretAt(low.id, 0);
      press(x, y);
      expect(container.scrollTop).toBe(0);
      height = 280;
      for (const cb of resize) cb();
      expect(container.scrollTop).toBeGreaterThan(0);
      expect(caretAt(low.id, 0).y).toBeLessThan(280);
    });

    test('a reader who scrolled away from the caret is left alone', () => {
      const blocks = many();
      const { container, caretAt, press } = setup(blocks, { viewMode: 'reflow' });
      const { x, y } = caretAt(blocks[0].id, 0);
      press(x, y);
      container.scrollTop = 700;
      container.dispatchEvent(new Event('scroll'));
      height = 280;
      for (const cb of resize) cb();
      expect(container.scrollTop).toBe(700);
    });

    test('bottom room extends the scroll range and goes away again', () => {
      const { container, editor } = setup(many(), { viewMode: 'reflow' });
      const range = () => Math.max(
        ...[...container.children].map((el) => parseFloat((el as HTMLElement).style.height) || 0),
      );
      const before = range();
      editor.setBottomRoom(300);
      expect(range()).toBeCloseTo(before + 300);
      editor.setBottomRoom(0);
      expect(range()).toBeCloseTo(before);
    });

    test('the hidden textarea stays inside the visible area', () => {
      const blocks = many();
      const { editor, textarea } = setup(blocks);
      const at = { blockId: blocks[59].id, offset: 0 };
      editor._setSelectionForTest({ anchor: at, focus: at });
      editor.render();
      const top = parseFloat(textarea.style.top);
      expect(top).toBeGreaterThanOrEqual(0);
      expect(top).toBeLessThan(height);
    });
  });

  describe('reflowed view', () => {
    const long = 'word '.repeat(60).trim();

    test('wraps to the viewport at full size and writes nothing', () => {
      const { store, editor, caretAt } = setup(
        [para(long)], { viewMode: 'reflow' }, false, { header: [para('HEAD')] },
      );
      const before = JSON.stringify(store.getDocument());
      const id = store.getDocument().blocks[0].id;
      expect(editor.getScaleFactor()).toBe(1);
      for (let offset = 0; offset <= long.length; offset += 7) {
        expect(caretAt(id, offset).x).toBeLessThanOrEqual(width);
      }
      editor.setZoom(1.5);
      editor.setViewMode('pages');
      editor.setViewMode('reflow');
      expect(JSON.stringify(store.getDocument())).toBe(before);
    });

    test('a click lands on the character under it, at any text scale', () => {
      const body = para(long);
      const { editor, caretAt, press } = setup([body], { viewMode: 'reflow' });
      for (const scale of [1, 1.6, 0.7]) {
        editor.setZoom(scale);
        for (const offset of [3, 47, 111]) {
          const { x, y } = caretAt(body.id, offset);
          press(x, y);
          expect(editor._getCursorForTest().offset).toBe(offset);
        }
      }
    });

    test('a larger text scale re-wraps instead of widening', () => {
      const body = para(long);
      const { editor, caretAt } = setup([body], { viewMode: 'reflow' });
      const end = caretAt(body.id, long.length);
      editor.setZoom(2);
      const bigger = caretAt(body.id, long.length);
      expect(bigger.y).toBeGreaterThan(end.y * 2);
      expect(bigger.x).toBeLessThanOrEqual(width);
    });

    test('page breaks and deep indents do not cost the column its width', () => {
      const deep = para(long, {}, { marginLeft: 360 });
      const pageBreak: Block = { ...createEmptyBlock(), type: 'page-break', inlines: [] };
      const { editor, caretAt } = setup(
        [para('one'), pageBreak, deep], { viewMode: 'reflow' },
      );
      expect(caretAt(deep.id, 0).x).toBeLessThan(width / 2);
      expect(caretAt(deep.id, 0).y).toBeLessThan(200);
      expect(editor.getDoc().document.blocks[2].style.marginLeft).toBe(360);
    });

    test('a table fits the column', () => {
      const table = createTableBlock(2, 3);
      const last = table.tableData!.rows[1].cells[2].blocks[0];
      const { caretAt } = setup([table, para('x')], { viewMode: 'reflow' });
      expect(caretAt(last.id, 0).x).toBeLessThan(width);
    });

    test('switching views keeps the passage that was on screen', () => {
      const blocks = Array.from({ length: 80 }, () => para(long));
      const { container, editor, caretAt } = setup(blocks, { viewMode: 'reflow' });
      container.scrollTop = 6000;
      container.dispatchEvent(new Event('scroll'));
      const near = blocks.reduce((a, b) =>
        Math.abs(caretAt(b.id, 0).y - 200) < Math.abs(caretAt(a.id, 0).y - 200) ? b : a);
      editor.setViewMode('pages');
      const { y } = caretAt(near.id, 0);
      expect(y).toBeGreaterThan(-100);
      expect(y).toBeLessThan(height);
    });

    test('repeated text scaling about a point does not drift', () => {
      const blocks = Array.from({ length: 80 }, () => para(long));
      const { container, editor, caretAt } = setup(blocks, { viewMode: 'reflow' });
      container.scrollTop = 6000;
      container.dispatchEvent(new Event('scroll'));
      const near = blocks.reduce((a, b) =>
        Math.abs(caretAt(b.id, 0).y - 300) < Math.abs(caretAt(a.id, 0).y - 300) ? b : a);
      const anchor = { clientX: 200, clientY: caretAt(near.id, 0).y };
      for (let i = 0; i < 20; i++) editor.setZoom(1 + (i % 2 ? i : -i) / 100, anchor);
      editor.setZoom(1, anchor);
      expect(Math.abs(caretAt(near.id, 0).y - anchor.clientY)).toBeLessThan(40);
    });
  });

  describe('Copy from the menu', () => {
    /** A browser's `copy` command: what reached the clipboard, or null. */
    const withClipboard = (run: () => void, fail = false): string | null => {
      let copied: string | null = null;
      const doc = document as { execCommand?: unknown };
      doc.execCommand = () => {
        if (fail) throw new Error('denied');
        const from = document.activeElement as HTMLTextAreaElement;
        const event = new Event('copy', { bubbles: true, cancelable: true });
        Object.defineProperty(event, 'clipboardData', {
          value: { setData: (type: string, v: string) => { if (type === 'text/plain') copied = v; } },
        });
        // Unclaimed, the browser copies the field's own selection.
        if (from.dispatchEvent(event)) {
          copied = from.value.slice(from.selectionStart, from.selectionEnd) || null;
        }
        return true;
      };
      try { run(); } finally { delete doc.execCommand; }
      return copied;
    };
    const selectHello = (reading: boolean, end = 5) => {
      const body = para('hello world');
      const all = setup([body], { reading });
      all.editor._setSelectionForTest({
        anchor: { blockId: body.id, offset: 0 }, focus: { blockId: body.id, offset: end },
      });
      return all;
    };

    test('copies the selection and leaves nothing behind, keyboard down', () => {
      const { store, editor, textarea } = selectHello(true);
      expect(withClipboard(() => editor.copy())).toBe('hello');
      expect(textarea.value).toBe('');
      expect(document.activeElement).not.toBe(textarea);
      expect(store.getDocument().blocks[0].inlines[0].text).toBe('hello world');
    });

    test('keeps the focus of someone typing', () => {
      const { editor, textarea } = selectHello(false);
      editor.focus();
      expect(withClipboard(() => editor.copy())).toBe('hello');
      expect(document.activeElement).toBe(textarea);
    });

    test('leaves the clipboard alone with nothing selected', () => {
      const { editor } = selectHello(true, 0);
      expect(withClipboard(() => editor.copy())).toBeNull();
    });

    test('leaves nothing to type when the browser refuses', () => {
      const { editor, textarea } = selectHello(true);
      expect(() => withClipboard(() => editor.copy(), true)).toThrow('denied');
      expect(textarea.value).toBe('');
    });
  });

  test('says where the selection is on screen', () => {
    const body = para('hello brave new world');
    const { editor, caretAt } = setup([body], { viewMode: 'reflow' });
    const from = caretAt(body.id, 6);
    const to = caretAt(body.id, 11);
    editor._setSelectionForTest({
      anchor: { blockId: body.id, offset: 6 }, focus: { blockId: body.id, offset: 11 },
    });
    const rect = editor.getSelectionScreenRect!()!;
    expect(rect.x).toBeCloseTo(from.x);
    expect(rect.x + rect.width).toBeCloseTo(to.x);
    expect(rect.y).toBeLessThanOrEqual(from.y);
    expect(rect.y + rect.height).toBeGreaterThanOrEqual(from.y);
  });

  describe('what the reflowed view paints', () => {
    const paintAt = (container: HTMLElement, editor: EditorAPI, top: number) => {
      container.scrollTop = top;
      container.dispatchEvent(new Event('scroll'));
      painted = [];
      editor.render();
      return painted.join('');
    };

    test('every line on screen, and not the whole document', () => {
      const blocks = Array.from({ length: 200 }, (_, i) => para(`<${i}>`));
      const { container, editor, caretAt } = setup(blocks, { viewMode: 'reflow' });
      for (const top of [0, 1500, 3000]) {
        const text = paintAt(container, editor, top);
        const onScreen = blocks.filter((b) => {
          const { y, height: h } = caretAt(b.id, 0);
          return y + h / 2 > 0 && y - h / 2 < height;
        });
        expect(onScreen.length).toBeGreaterThan(5);
        for (const b of onScreen) expect(text).toContain(b.inlines[0].text);
        expect(text).not.toContain('<199>');
      }
    });

    test('the rows of a table that starts far above the screen', () => {
      const table = createTableBlock(120, 1);
      table.tableData!.rows.forEach((row, i) => {
        row.cells[0].blocks[0].inlines = [{ text: `<${i}>`, style: {} }];
      });
      const { container, editor, caretAt } = setup([table, para('x')], { viewMode: 'reflow' });
      const text = paintAt(container, editor, 1500);
      const onScreen = table.tableData!.rows.map((r) => r.cells[0].blocks[0]).filter((b) => {
        const { y } = caretAt(b.id, 0);
        return y > 0 && y < height;
      });
      expect(onScreen.length).toBeGreaterThan(5);
      for (const b of onScreen) expect(text).toContain(b.inlines[0].text);
    });
  });

  describe('a selected image', () => {
    const image = (): Block => ({
      ...para(''),
      inlines: [{ text: '\uFFFC', style: { image: { src: 'x', width: 722, height: 200 } } }],
    });
    const stored = (store: MemDocStore) => {
      const { width: w, height: h } = store.getDocument().blocks[0].inlines[0].style.image!;
      return [w, h];
    };
    const touch = (target: Element, type: string, ...points: [number, number][]) => {
      const e = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(e, 'touches', {
        value: points.map(([clientX, clientY], identifier) => ({ clientX, clientY, identifier })),
      });
      target.dispatchEvent(e);
      return e;
    };
    /** Reflowed to half its stored size, and selected. */
    const select = (options: EditorViewOptions = {}) => {
      const block = image();
      const all = setup([block, para('after')], { viewMode: 'reflow', ...options });
      const { x, y } = all.caretAt(block.id, 0);
      all.press(x + 100, y);
      expect(all.editor.getSelectedImage()).not.toBeNull();
      // The middle of the right edge.
      return { ...all, grip: [x + 361, y] as [number, number] };
    };

    test('has resize handles only while editing', () => {
      // The outline is one stroke; each handle is another.
      const strokes = (options: EditorViewOptions) => {
        const { editor } = select(options);
        drawn = [];
        editor.render();
        return drawn.filter((call) => call === 'strokeRect').length;
      };
      expect(strokes({ reading: true })).toBe(1);
      expect(strokes({})).toBeGreaterThan(1);
    });

    test('is resized by a finger, in its stored size rather than the drawn one', () => {
      const { store, canvas, grip: [x, y] } = select();
      expect(touch(canvas, 'touchstart', [x, y]).defaultPrevented).toBe(true);
      touch(canvas, 'touchmove', [x - 61, y]);
      expect(stored(store)).toEqual([722, 200]);
      touch(canvas, 'touchend');
      expect(stored(store)[0]).toBe(600);
    });

    test.each([
      ['the system takes the touch', (c: Element) => touch(c, 'touchcancel')],
      ['a second finger lands', (c: Element, x: number, y: number) => {
        touch(c, 'touchmove', [x - 90, y], [10, 10]);
        touch(c, 'touchend', [x - 90, y]);
        touch(c, 'touchend');
      }],
    ])('keeps its size when %s', (_name, interrupt) => {
      const { store, canvas, grip: [x, y] } = select();
      touch(canvas, 'touchstart', [x, y]);
      touch(canvas, 'touchmove', [x - 61, y]);
      interrupt(canvas, x, y);
      expect(stored(store)).toEqual([722, 200]);
    });

    test('still lands when its upload ends after Done', () => {
      const { store, editor } = setup([para('hello')]);
      editor.setReading(true);
      editor.insertImage('late.png', 10, 10);
      const images = store.getDocument().blocks.flatMap((b) => b.inlines)
        .filter((i) => i.style.image);
      expect(images.map((i) => i.style.image!.src)).toEqual(['late.png']);
      expect(editor.isReading()).toBe(true);
    });

    test('is not deleted by a key while reading', () => {
      const { store, textarea } = select({ reading: true });
      for (const key of ['Backspace', 'Delete']) {
        textarea.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      }
      expect(stored(store)).toEqual([722, 200]);
    });
  });

  describe('selection handles', () => {
    const handles = (c: HTMLElement) =>
      [...c.querySelectorAll<HTMLElement>('[data-role="selection-handle"]')];
    const visible = (c: HTMLElement) => handles(c)[0].parentElement!.style.display !== 'none';

    function pointer(el: HTMLElement, type: string, x: number, y: number) {
      const ev = new Event(type, { bubbles: true });
      Object.defineProperties(ev, {
        pointerType: { value: 'touch' }, pointerId: { value: 1 },
        clientX: { value: x }, clientY: { value: y },
      });
      el.dispatchEvent(ev);
    }

    test('appear for a touch selection only, with a fingertip hit area', () => {
      const body = para('hello brave new world');
      const s = setup([body], { reading: true, viewMode: 'reflow' });
      const { x, y } = s.caretAt(body.id, 8);
      s.press(x, y);
      expect(visible(s.container)).toBe(false);
      s.press(x, y);
      expect(s.editor.getActiveSelection()).toBeTruthy();
      expect(visible(s.container)).toBe(true);
      for (const h of handles(s.container)) {
        expect(parseFloat(h.style.width)).toBeGreaterThanOrEqual(44);
        expect(parseFloat(h.style.height)).toBeGreaterThanOrEqual(44);
      }
      s.press(x, y, 'mouse');
      s.editor.render();
      expect(visible(s.container)).toBe(false);
    });

    test('dragging the end extends it, and crossing the start flips it', () => {
      const body = para('hello brave new world');
      const s = setup([body], { reading: true, viewMode: 'reflow' });
      const target = s.caretAt(body.id, 15);
      const early = s.caretAt(body.id, 2);
      const from = s.caretAt(body.id, 11);
      const mid = s.caretAt(body.id, 8);
      const menus = vi.fn();
      s.container.addEventListener('contextmenu', menus);
      s.press(mid.x, mid.y);
      s.press(mid.x, mid.y);
      const span = () => {
        const r = s.editor.getActiveSelection()!;
        return [r.anchor.offset, r.focus.offset];
      };
      expect(span()).toEqual([6, 11]);
      const end = handles(s.container).find((h) => h.dataset.edge === 'end')!;
      pointer(end, 'pointerdown', from.x, from.y + 20);
      pointer(end, 'pointermove', target.x, target.y + 20);
      expect(span()).toEqual([6, 15]);
      pointer(end, 'pointermove', early.x, early.y + 20);
      expect(span()).toEqual([6, 2]);
      expect(end.dataset.edge).toBe('start');
      pointer(end, 'pointerup', early.x, early.y + 20);
      expect(span()).toEqual([6, 2]);
      expect(menus).toHaveBeenCalledTimes(1);
      expect(text(s.editor)).toBe('hello brave new world');
    });
  });
});
