// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../../src/view/canvas/test-canvas-env';
import { MemSlidesStore } from '../../../src/store/memory';
import { initialize, type SlidesEditor } from '../../../src/view/editor/editor';
import { startGuideMove, startRulerDragOut } from '../../../src/view/editor/ruler/interactions';

/**
 * A second finger landing turns a press into a pinch: the host dispatches
 * `pointercancel` for the first one. Whatever that press had started must be
 * dropped, not committed by the release that still follows.
 */

let editor: SlidesEditor | null = null;

const press = (type: string, x: number, y: number) =>
  new PointerEvent(type, {
    clientX: x, clientY: y, pointerId: 1, pointerType: 'touch', isPrimary: true, bubbles: true,
  });

function mount() {
  const canvas = document.createElement('canvas');
  canvas.width = 1920;
  canvas.height = 1080;
  const overlay = document.createElement('div');
  overlay.style.position = 'absolute';
  document.body.append(canvas, overlay);
  const store = new MemSlidesStore();
  store.batch(() => store.addSlide('blank'));
  const sid = store.read().slides[0].id;
  const add = (init: Parameters<MemSlidesStore['addElement']>[1]) => {
    let id = '';
    store.batch(() => { id = store.addElement(sid, init); });
    return id;
  };
  const shape = (x: number, kind: 'rect' | 'roundRect' = 'rect') => add({
    type: 'shape',
    frame: { x, y: 200, w: 200, h: 200, rotation: 0 },
    data: { kind, fill: { kind: 'srgb', value: '#aabbcc' } },
  });
  const connector = (routing: 'straight' | 'curved') => add({
    type: 'connector',
    routing,
    start: { kind: 'free', x: 200, y: 200 },
    end: { kind: 'free', x: 600, y: 500 },
    arrowheads: {},
  } as never);
  editor = initialize({ canvas, overlay, store, hostWidth: 1920, hostHeight: 1080, dpr: 1 });
  return { canvas, overlay, store, shape, connector };
}

/** Drag from `from`, cancel, then release somewhere else. */
function dragAndCancel(target: EventTarget, from: [number, number]) {
  target.dispatchEvent(press('pointerdown', ...from));
  document.dispatchEvent(press('pointermove', from[0] + 60, from[1] + 90));
  document.dispatchEvent(press('pointermove', from[0] + 120, from[1] + 140));
  document.dispatchEvent(press('pointercancel', from[0] + 120, from[1] + 140));
  document.dispatchEvent(press('pointermove', from[0] + 300, from[1] + 200));
  document.dispatchEvent(press('pointerup', from[0] + 300, from[1] + 200));
}

beforeEach(() => {
  document.body.innerHTML = '';
});
afterEach(() => {
  editor?.detach();
  editor = null;
});

describe('pointercancel drops a handle drag', () => {
  const cases: Array<[string, string, (m: ReturnType<typeof mount>) => string[]]> = [
    ['resize', 'se', (m) => [m.shape(200)]],
    ['multi-resize', 'se', (m) => [m.shape(200), m.shape(600)]],
    ['rotate', 'rotate', (m) => [m.shape(200)]],
    ['adjust', 'adjust-0', (m) => [m.shape(200, 'roundRect')]],
    ['connector endpoint', 'end', (m) => [m.connector('straight')]],
    ['connector bend', 'bend', (m) => [m.connector('curved')]],
  ];
  it.each(cases)('%s', (_name, handle, build) => {
    const m = mount();
    editor!.setSelection(build(m));
    const el = m.overlay.querySelector<HTMLElement>(`[data-handle="${handle}"]`);
    expect(el).not.toBeNull();
    const before = structuredClone(m.store.read().slides[0].elements);
    const batch = vi.spyOn(m.store, 'batch');
    const px = (v: string) => parseFloat(v);
    const [x, y] = [
      px(el!.style.left) + px(el!.style.width) / 2,
      px(el!.style.top) + px(el!.style.height) / 2,
    ];
    dragAndCancel(el!, [x, y]);
    expect(batch).not.toHaveBeenCalled();
    expect(m.store.read().slides[0].elements).toEqual(before);
    // The same drag, released, does write.
    m.overlay
      .querySelector<HTMLElement>(`[data-handle="${handle}"]`)!
      .dispatchEvent(press('pointerdown', x, y));
    document.dispatchEvent(press('pointermove', x + 60, y + 90));
    document.dispatchEvent(press('pointermove', x + 120, y + 140));
    document.dispatchEvent(press('pointerup', x + 120, y + 140));
    expect(batch).toHaveBeenCalledTimes(1);
  });
});

describe('pointercancel drops an insert', () => {
  it.each(['text', 'rect', 'connector:line'] as const)('%s, and leaves the tool armed', (kind) => {
    const m = mount();
    editor!.setInsertMode(kind);
    const armed = editor!.getInsertMode();
    expect(armed).not.toBeNull();
    dragAndCancel(m.canvas, [300, 300]);
    expect(m.store.read().slides[0].elements).toHaveLength(0);
    expect(editor!.getInsertMode()).toBe(armed);
    // The dropped press left nothing behind: the next one inserts once.
    m.canvas.dispatchEvent(press('pointerdown', 300, 300));
    document.dispatchEvent(press('pointermove', 500, 500));
    document.dispatchEvent(press('pointerup', 500, 500));
    expect(m.store.read().slides[0].elements).toHaveLength(1);
  });
});

describe('pointercancel drops a guide drag', () => {
  it('adds, moves and removes nothing', () => {
    const host = {
      clientToLogical: (x: number, y: number) => ({ x, y }),
      isInsideSlide: () => true,
      isOverRuler: () => true,
      setPendingGuide: vi.fn(),
      setBodyCursor: vi.fn(),
      commitAddGuide: vi.fn(),
      commitMoveGuide: vi.fn(),
      commitRemoveGuide: vi.fn(),
    };
    for (const start of [
      () => startRulerDragOut(host as never, 'x', press('pointerdown', 10, 10)),
      () => startGuideMove(host as never, { id: 'g', axis: 'x', position: 5 } as never, press('pointerdown', 5, 5)),
    ]) {
      start();
      document.dispatchEvent(press('pointermove', 90, 90));
      document.dispatchEvent(press('pointercancel', 90, 90));
      expect(host.setPendingGuide).toHaveBeenLastCalledWith(null);
      document.dispatchEvent(press('pointerup', 200, 200));
    }
    expect(host.commitAddGuide).not.toHaveBeenCalled();
    expect(host.commitMoveGuide).not.toHaveBeenCalled();
    expect(host.commitRemoveGuide).not.toHaveBeenCalled();
  });
});
