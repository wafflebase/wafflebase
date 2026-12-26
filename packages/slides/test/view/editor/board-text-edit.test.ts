// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../../src/view/canvas/test-canvas-env';
import type { ElementInit, Frame } from '../../../src/model/element';
import { MemSlidesStore } from '../../../src/store/memory';
import { REGION_MAX_AREA, REGION_MAX_SIDE } from '../../../src/view/canvas/raster-size';
import { initialize, type SlidesEditor } from '../../../src/view/editor/editor';
import {
  mountSlidesTextBox,
  type MountSlidesTextBoxOptions,
} from '../../../src/view/editor/text-box-editor';

const blocks = [
  { id: 'b1', type: 'paragraph', inlines: [{ text: 'hi', style: {} }], style: {} },
];

/** A board is the slides editor with a viewport: a plane without edges. */
describe('text editing on a board', () => {
  let editor: SlidesEditor | null = null;
  afterEach(() => { editor?.detach(); editor = null; vi.unstubAllGlobals(); });

  function open(init: unknown, zoom = 1): MountSlidesTextBoxOptions {
    document.body.innerHTML = '';
    const canvas = document.createElement('canvas');
    const overlay = document.createElement('div');
    document.body.append(canvas, overlay);
    const store = new MemSlidesStore();
    let id = '';
    store.batch(() => { id = store.addElement(store.addSlide('blank'), init as ElementInit); });
    let captured: MountSlidesTextBoxOptions | undefined;
    editor = initialize({
      canvas, overlay, store, hostWidth: 1920, hostHeight: 1080, dpr: 1,
      viewport: { panX: 0, panY: 0, zoom },
      mountTextBox: (opts) => { captured = opts; return mountSlidesTextBox(opts); },
    });
    editor.enterTextEditing(id);
    return captured!;
  }

  const sticky = (frame: Partial<Frame>) => ({
    type: 'shape',
    frame: { x: 0, y: 0, w: 180, h: 180, rotation: 0, ...frame },
    data: { kind: 'roundRect', text: { blocks, autofit: 'shrink', verticalAnchor: 'middle' } },
  });

  /** The box, at (left, top) in its paint surface, has room on all sides. */
  function expectBoxInside({ frame, overflowBounds: b }: MountSlidesTextBoxOptions) {
    expect(b!.left).toBeGreaterThan(0);
    expect(b!.top).toBeGreaterThan(0);
    expect(b!.left + frame.w).toBeLessThan(b!.width);
    expect(b!.top + frame.h).toBeLessThan(b!.height);
  }

  it.each([
    ['above the origin', { x: 55, y: -254 }],
    ['left of the origin', { x: -900, y: 200 }],
    ['past 1920×1080', { x: 5000, y: 4000 }],
    ['turned, far away', { x: -40000, y: 30000, rotation: 1 }],
  ])('paints the whole box %s', (_name, at) => {
    expectBoxInside(open(sticky(at)));
  });

  it('keeps the paint surface the same size however far the box is', () => {
    const near = open(sticky({ x: 100, y: 100 })).overflowBounds;
    expect(open(sticky({ x: -40000, y: 30000 })).overflowBounds).toEqual(near);
  });

  it('gives a box larger than a slide room too', () => {
    expectBoxInside(open(sticky({ w: 4000, h: 3000 })));
  });

  it('stays within the browser canvas limit at the highest board zoom', () => {
    vi.stubGlobal('devicePixelRatio', 2);
    for (const size of [{}, { w: 4000, h: 3000 }]) {
      open(sticky(size), 8);
      const { width, height } = document.querySelector<HTMLCanvasElement>('div canvas')!;
      expect(Math.max(width, height)).toBeLessThanOrEqual(REGION_MAX_SIDE);
      expect(width * height).toBeLessThanOrEqual(REGION_MAX_AREA);
      expect(width).toBeGreaterThan(1000);
    }
  });

  it('gives turned text room on all sides', () => {
    const opts = open({
      type: 'text',
      frame: { x: -5000, y: -5000, w: 60, h: 300, rotation: 0 },
      data: { blocks, direction: 'vert270' },
    });
    expectBoxInside(opts);
    expect(opts.overflowBounds!.width).toBeLessThan(4000);
  });

  it('leaves a growing text box its own canvas', () => {
    const { growMode, overflowBounds } = open({
      type: 'text',
      frame: { x: -5000, y: -5000, w: 300, h: 40, rotation: 0 },
      data: { blocks, autofit: 'grow' },
    });
    expect(growMode).toBe('auto');
    expect(overflowBounds).toBeUndefined();
  });

  it('gives a growing non-wrapping text room sideways only', () => {
    const { frame, overflowBounds } = open({
      type: 'text',
      frame: { x: -5000, y: -5000, w: 60, h: 40, rotation: 0 },
      data: { blocks, wrap: 'none' },
    });
    expect(overflowBounds).toEqual({ left: 960, top: 0, width: 60 + 1920, height: frame.h });
  });
});
