// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../../../src/view/canvas/test-canvas-env';
import { MemSlidesStore } from '../../../src/store/memory';
import { initialize, type SlidesEditor } from '../../../src/view/editor/editor';
import { textEditRevealDelta } from '../../../src/view/editor/text-edit-reveal';

let editor: SlidesEditor | null = null;

function editText(viewport?: { zoom: number; panX: number; panY: number }) {
  const canvas = document.createElement('canvas');
  const overlay = document.createElement('div');
  document.body.append(canvas, overlay);
  const store = new MemSlidesStore();
  store.batch(() => store.addSlide('blank'));
  let id = '';
  store.batch(() => {
    id = store.addElement(store.read().slides[0].id, {
      type: 'text',
      frame: { x: 200, y: 100, w: 400, h: 100, rotation: 0 },
      data: {
        autofit: 'none',
        blocks: [{ id: 'b', type: 'paragraph', inlines: [{ text: 'abc', style: {} }], style: {} }],
      },
    } as never);
  });
  editor = initialize({
    canvas, overlay, store, hostWidth: 960, hostHeight: 540, dpr: 1,
    ...(viewport ? { viewport } : {}),
  } as never);
  editor.setSelection([id]);
  editor.enterTextEditing(id);
  const box = overlay.querySelector<HTMLElement>('.wfb-slides-text-box-editor');
  expect(box).not.toBeNull();
  return box!;
}

beforeEach(() => {
  document.body.innerHTML = '';
});
afterEach(() => {
  editor?.detach();
  editor = null;
});

describe('an open text box follows the view', () => {
  it('when the host resizes', () => {
    const box = editText();
    expect([box.style.left, box.style.top, box.style.width]).toEqual(['100px', '50px', '200px']);
    const caret = editor!.getTextEditRects()!.caret!;
    editor!.setHostSize(1920, 1080);
    expect([box.style.left, box.style.top, box.style.width]).toEqual(['200px', '100px', '400px']);
    expect(box.querySelector('canvas')!.style.width).toBe('400px');
    const grown = editor!.getTextEditRects()!.caret!;
    expect(grown.left).toBeCloseTo(caret.left * 2);
    expect(grown.top).toBeCloseTo(caret.top * 2);
    expect(grown.bottom - grown.top).toBeCloseTo((caret.bottom - caret.top) * 2);
  });

  it('when the board pans and zooms', () => {
    const box = editText({ zoom: 1, panX: 10, panY: 20 });
    expect([box.style.left, box.style.top]).toEqual(['210px', '120px']);
    editor!.setViewport({ zoom: 1, panX: -30, panY: 40 });
    expect([box.style.left, box.style.top, box.style.width]).toEqual(['170px', '140px', '400px']);
    editor!.setViewport({ zoom: 0.5, panX: 0, panY: 0 });
    expect([box.style.left, box.style.top, box.style.width]).toEqual(['100px', '50px', '200px']);
  });

  it('reports nothing while no text is edited', () => {
    editText();
    editor!.exitTextEditing();
    expect(editor!.getTextEditRects()).toBeNull();
  });
});

describe('textEditRevealDelta', () => {
  const view = { left: 0, top: 0, right: 400, bottom: 300 };
  const at = (left: number, top: number, w: number, h: number) => ({
    left, top, right: left + w, bottom: top + h,
  });

  it('moves nothing that already shows', () => {
    expect(textEditRevealDelta({ box: at(50, 50, 200, 100), caret: at(60, 60, 0, 20) }, view)).toEqual({ dx: 0, dy: 0 });
  });

  it('brings in the whole box when it fits', () => {
    expect(textEditRevealDelta({ box: at(50, 350, 200, 100), caret: at(60, 360, 0, 20) }, view)).toEqual({ dx: 0, dy: 284 - 450 });
  });

  it('follows the caret in a box larger than the view', () => {
    expect(textEditRevealDelta({ box: at(-100, -400, 900, 900), caret: at(500, 400, 0, 20) }, view)).toEqual({ dx: 384 - 500, dy: 284 - 420 });
  });
});
