// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../../src/view/canvas/test-canvas-env';
import type { Block } from '@wafflebase/docs';
import type { ElementInit, TextElement } from '../../../src/model/element';
import { MemSlidesStore } from '../../../src/store/memory';
import { initialize, textOverflowBounds, type SlidesEditor } from '../../../src/view/editor/editor';
import {
  mountSlidesTextBox,
  type MountSlidesTextBoxOptions,
} from '../../../src/view/editor/text-box-editor';

const block = (text: string, alignment = 'left'): Block =>
  ({ id: 'b1', type: 'paragraph', inlines: [{ text, style: {} }], style: { alignment } }) as Block;
const frame = (ms = 16) => new Promise((r) => setTimeout(r, ms));

/** Give a mounted container the bounds a browser reports for it. */
function mockBounds(el: HTMLElement, rect: { left: number; top: number; width: number; height: number }) {
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
    ...rect, x: rect.left, y: rect.top, right: rect.left + rect.width, bottom: rect.top + rect.height, toJSON: () => '',
  } as DOMRect);
}

async function clickOffset(opts: Partial<MountSlidesTextBoxOptions>, bounds: Parameters<typeof mockBounds>[1], at: [number, number]) {
  const overlay = document.createElement('div');
  document.body.appendChild(overlay);
  const tb = mountSlidesTextBox({
    overlay, scale: 1, blocks: [block('XXXXXXXXXX')],
    frame: { x: 0, y: 0, w: 200, h: 40, rotation: 0 },
    onCommit: () => {}, onCancel: () => {}, ...opts,
  });
  let offset = -1;
  tb.onCursorMove((pos) => { offset = pos.offset; });
  tb.focus();
  await frame();
  mockBounds(tb.container, bounds);
  const f = { w: 200, h: 40, ...opts.frame };
  Object.defineProperty(tb.container, 'offsetWidth', { value: f.w });
  Object.defineProperty(tb.container, 'offsetHeight', { value: f.h });
  for (const type of ['mousedown', 'mouseup']) {
    tb.container.dispatchEvent(new MouseEvent(type, { clientX: at[0], clientY: at[1], button: 0, bubbles: true }));
  }
  await frame(40);
  tb.detach();
  return offset;
}

describe('clicks in a turned text box', () => {
  beforeEach(() => { document.body.innerHTML = ''; });

  // 8 px per character; the turned 200×40 box shows as 40×200 at (100, 100).
  const bounds = { left: 100, top: 100, width: 40, height: 200 };
  const turned = (rotation: number) => ({ frame: { x: 0, y: 0, w: 200, h: 40, rotation } });

  it('reads the offset down the line for vert and up it for vert270', async () => {
    expect(await clickOffset(turned(Math.PI / 2), bounds, [130, 100 + 40])).toBe(5);
    expect(await clickOffset(turned(-Math.PI / 2), bounds, [110, 300 - 24])).toBe(3);
  });

  it('reads the offset in a line running out of a right-aligned box', async () => {
    const offset = await clickOffset(
      { wrap: 'none', blocks: [block('XXXXXXXXXX', 'right')], frame: { x: 0, y: 0, w: 40, h: 40, rotation: 0 } },
      { left: 0, top: 0, width: 40, height: 40 },
      [24, 10],
    );
    expect(offset).toBe(8); // text spans -40..40
  });
});

describe('clicks in tabbed and columned text', () => {
  const at = (opts: Partial<MountSlidesTextBoxOptions>, x: number, y = 10) =>
    clickOffset(
      { frame: { x: 0, y: 0, w: 200, h: 40, rotation: 0 }, ...opts },
      { left: 0, top: 0, width: 200, height: 40 },
      [x, y],
    );

  it('lands after the tab in text that a stop placed', async () => {
    const tabbed = block('ab\tcdef');
    tabbed.style = { ...tabbed.style, tabStops: [{ pos: 100, align: 'left' }] };
    expect(await at({ blocks: [tabbed] }, 100 + 17)).toBe(5);
  });

  it('lands in the second column', async () => {
    // One 22 px line fits in 40 px, so the second starts the second column.
    const text = block('aaaa\nbbbb');
    expect(await at({ blocks: [text], columns: { count: 2, gap: 20 } }, 110 + 17)).toBe(7);
  });
});

describe('clicking upright text', () => {
  it('reads one em per glyph along the column', async () => {
    const offset = await clickOffset(
      { direction: 'eaVert', blocks: [block('세로쓰기')], frame: { x: 0, y: 0, w: 300, h: 60, rotation: 0 } },
      { left: 0, top: 0, width: 300, height: 60 },
      [2.1 * (11 * 96) / 72, 10],
    );
    expect(offset).toBe(2);
  });
});

describe('editing turned text on a slide', () => {
  let editor: SlidesEditor | null = null;
  let current: MemSlidesStore | undefined;
  afterEach(() => { editor?.detach(); editor = null; });

  function open(init: ElementInit): MountSlidesTextBoxOptions {
    document.body.innerHTML = '';
    const canvas = document.createElement('canvas');
    const overlay = document.createElement('div');
    document.body.append(canvas, overlay);
    const store = new MemSlidesStore();
    current = store;
    let id = '';
    store.batch(() => { id = store.addElement(store.addSlide('blank'), init); });
    let captured: MountSlidesTextBoxOptions | undefined;
    editor = initialize({
      canvas, overlay, store, hostWidth: 1920, hostHeight: 1080, dpr: 1,
      mountTextBox: (opts) => { captured = opts; return mountSlidesTextBox(opts); },
    });
    editor.enterTextEditing(id);
    return captured!;
  }

  it('mounts on the turned flow box and does not grow it', () => {
    const opts = open({
      type: 'text',
      frame: { x: 100, y: 100, w: 60, h: 300, rotation: 0 },
      data: { blocks: [block('hi')], direction: 'vert270', autofit: 'grow' },
    });
    expect(opts.frame).toEqual({ x: -20, y: 220, w: 300, h: 60, rotation: -Math.PI / 2 });
    expect(opts.growMode).toBe('never');
    expect(opts.overflowBounds!.left).toBeGreaterThanOrEqual(0);
  });

  it('edits upright text turned like its paint and keeps its direction', () => {
    const opts = open({
      type: 'text',
      frame: { x: 100, y: 100, w: 60, h: 300, rotation: 0 },
      data: { blocks: [block('세로')], direction: 'wordArtVert' },
    });
    expect(opts.frame.rotation).toBeCloseTo(Math.PI / 2);
    expect(opts.direction).toBe('wordArtVert');
    expect(opts.verticalAnchor).toBe('bottom'); // the left edge
    const input = document.querySelector('textarea')!;
    input.value = '큰';
    input.dispatchEvent(new InputEvent('input', { data: '큰', inputType: 'insertText', bubbles: true }));
    editor!.exitTextEditing();
    expect((current!.read().slides[0].elements[0] as TextElement).data).toMatchObject({
      direction: 'wordArtVert',
      blocks: [{ inlines: [{ text: expect.stringMatching(/^(큰세로|세로큰)$/) }] }],
    });
  });

  it('mounts text with its own turn, columns or upright where it is painted', () => {
    const frame = { x: 100, y: 100, w: 300, h: 60, rotation: 0 };
    const data = { blocks: [block('hi')], autofit: 'grow' as const };
    const columns = open({ type: 'text', frame, data: { ...data, columns: { count: 2, gap: 20 } } });
    expect(columns).toMatchObject({ frame, columns: { count: 2, gap: 20 }, growMode: 'never' });
    expect(open({ type: 'text', frame, data: { ...data, rotation: 1 } }).frame.rotation).toBe(1);
    const upright = open({
      type: 'text', frame: { ...frame, rotation: Math.PI / 2 }, data: { ...data, upright: true },
    });
    expect(upright.frame).toEqual({ x: 220, y: -20, w: 60, h: 300, rotation: 0 });
  });

  it('passes wrap through and gives long lines room sideways', () => {
    const opts = open({
      type: 'text',
      frame: { x: 100, y: 100, w: 60, h: 40, rotation: 0 },
      data: { blocks: [block('hi')], wrap: 'none' },
    });
    expect(opts.wrap).toBe('none');
    expect(opts.growMode).toBe('auto');
    expect(opts.overflowBounds).toEqual({ left: 100, top: 0, width: 1920, height: 40 });
  });

  it('measures the room to the slide edges in the box axes', () => {
    const b = textOverflowBounds({ x: -20, y: 220, w: 300, h: 60, rotation: Math.PI / 2 }, 1080, false);
    expect(b.left).toBeCloseTo(100, 6); // above the box
    expect(b.width).toBeCloseTo(1080, 6);
    expect(b.top).toBeCloseTo(1760, 6); // right of it
    expect(b.height).toBeCloseTo(1920, 6);
  });
});
