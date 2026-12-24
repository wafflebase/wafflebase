// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import '../../../src/view/canvas/test-canvas-env';
import type { Block } from '@wafflebase/docs';
import type { ElementInit, Frame } from '../../../src/model/element';
import { invert, multiply, type Affine } from '../../../src/model/effects';
import { defaultLight } from '../../../src/themes/default-light';
import { MemSlidesStore } from '../../../src/store/memory';
import { drawElement } from '../../../src/view/canvas/element-renderer';
import { initialize, type SlidesEditor } from '../../../src/view/editor/editor';
import { mountSlidesTextBox, type MountSlidesTextBoxOptions } from '../../../src/view/editor/text-box-editor';

const block = { id: 'b', type: 'paragraph', inlines: [{ text: 'hi', style: {} }], style: { alignment: 'left' } } as Block;
/** Its text box is the left part of the frame, or the right one when flipped. */
const callout = (frame: Partial<Frame>): ElementInit => ({
  type: 'shape',
  frame: { x: 100, y: 80, w: 300, h: 160, rotation: 0, ...frame },
  data: { kind: 'rightArrowCallout', text: { blocks: [block], verticalAnchor: 'top' } },
});
const grouped = (child: ElementInit, frame: Partial<Frame>): ElementInit => ({
  type: 'group',
  frame: { x: 200, y: 100, w: 600, h: 400, rotation: 0, ...frame },
  data: { children: [{ ...child, id: 'leaf' }], refSize: { w: 600, h: 400 } },
}) as ElementInit;

const turn = (a: number): Affine => ({ a: Math.cos(a), b: Math.sin(a), c: -Math.sin(a), d: Math.cos(a), e: 0, f: 0 });
const shift = (e: number, f: number): Affine => ({ a: 1, b: 0, c: 0, d: 1, e, f });

/** A context that keeps only where the first text is painted, and how. */
function textRecorder() {
  let m = shift(0, 0);
  const stack: Affine[] = [];
  const found: Affine[] = [];
  const known: Record<string, unknown> = {
    save: () => stack.push(m),
    restore: () => { m = stack.pop() ?? m; },
    translate: (x: number, y: number) => { m = multiply(m, shift(x, y)); },
    rotate: (a: number) => { m = multiply(m, turn(a)); },
    scale: (a: number, d: number) => { m = multiply(m, { a, b: 0, c: 0, d, e: 0, f: 0 }); },
    getTransform: () => m,
    fillText: (_: string, x: number, y: number) => { found.push(multiply(m, shift(x, y))); },
    measureText: (text: string) => ({ width: text.length * 8 }),
  };
  const ctx = new Proxy(known, { get: (o, k) => (k in o ? o[k as string] : () => {}) });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, found };
}

describe('the frame text is edited in', () => {
  let editor: SlidesEditor | undefined;
  afterEach(() => { editor?.detach(); editor = undefined; });

  /** Where the text is painted, in the axes of the box it is edited in. */
  function painted(init: ElementInit): Affine {
    document.body.innerHTML = '';
    const canvas = document.createElement('canvas');
    const overlay = document.createElement('div');
    document.body.append(canvas, overlay);
    const store = new MemSlidesStore();
    let id = '';
    store.batch(() => { id = store.addElement(store.addSlide('blank'), init); });
    let mounted: MountSlidesTextBoxOptions | undefined;
    editor = initialize({
      canvas, overlay, store, hostWidth: 1920, hostHeight: 1080, dpr: 1,
      mountTextBox: (opts) => { mounted = opts; return mountSlidesTextBox(opts); },
    });
    const doc = store.read();
    const [element] = doc.slides[0].elements;
    editor.enterTextEditing(element.type === 'group' ? element.data.children[0].id : id);
    const { ctx, found } = textRecorder();
    drawElement(ctx, element, doc, defaultLight, () => {});
    const { x, y, w, h, rotation } = mounted!.frame;
    // As CSS places it: turned about its own middle.
    const box = multiply(multiply(shift(x + w / 2, y + h / 2), turn(rotation)), shift(-w / 2, -h / 2));
    return multiply(invert(box)!, found[0]);
  }

  const plain = () => painted(callout({}));
  const cases: Array<[string, () => ElementInit]> = [
    ['flipped', () => callout({ flipH: true, flipV: true })],
    ['turned', () => callout({ rotation: 0.6 })],
    ['turned and flipped', () => callout({ rotation: 0.6, flipH: true })],
    ['in a flipped group', () => grouped(callout({}), { flipH: true })],
    ['turned in a flipped and turned group', () => grouped(callout({ rotation: 0.4, flipV: true }), { flipH: true, rotation: 1 })],
  ];
  it.each(cases)('is where it is painted: %s', (_, init) => {
    const want = plain();
    const got = painted(init());
    for (const k of ['a', 'b', 'c', 'd'] as const) expect(got[k], k).toBeCloseTo(want[k], 4);
    // Text is painted at whole pixels.
    for (const k of ['e', 'f'] as const) expect(Math.abs(got[k] - want[k]), k).toBeLessThanOrEqual(1);
  });
});
