// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import '../../../../src/view/canvas/test-canvas-env';
import type { ConnectorElement } from '../../../../src/model/connector';
import type { ElementInit } from '../../../../src/model/element';
import { MemSlidesStore } from '../../../../src/store/memory';
import { buildConnectorPath } from '../../../../src/view/canvas/connector-frame';
import { initialize, type SlidesEditor } from '../../../../src/view/editor/editor';

describe('dragging an imported connector', () => {
  let editor: SlidesEditor | null = null;
  afterEach(() => {
    editor?.detach();
    editor = null;
    document.body.innerHTML = '';
  });

  function setup() {
    const canvas = document.createElement('canvas');
    const overlay = document.createElement('div');
    document.body.append(canvas, overlay);
    const store = new MemSlidesStore();
    let id = '';
    store.batch(() => store.addSlide('blank'));
    store.batch(() => {
      id = store.addElement(store.read().slides[0].id, {
        type: 'connector',
        routing: 'elbow',
        start: { kind: 'free', x: 400, y: 400 },
        end: { kind: 'free', x: 600, y: 600 },
        arrowheads: {},
        frame: { x: 0, y: 0, w: 0, h: 0, rotation: 0 },
        preset: { bends: 5, adj: [25000, 50000, 75000], span: { x: 200, y: 200 } },
      } as ElementInit);
    });
    editor = initialize({ canvas, overlay, store, hostWidth: 1920, hostHeight: 1080, dpr: 1 });
    editor.setSelection([id]);
    editor.render();
    const drag = (from: [number, number], to: [number, number]) => {
      const fire = (t: EventTarget, type: string, [clientX, clientY]: [number, number]) =>
        t.dispatchEvent(new PointerEvent(type, { clientX, clientY, bubbles: true }));
      fire(canvas, 'pointerdown', from);
      fire(document, 'pointermove', to);
      fire(document, 'pointerup', to);
    };
    const read = () => store.read().slides[0].elements[0] as ConnectorElement;
    const points = () => {
      const p = buildConnectorPath(read(), new Map());
      return 'points' in p ? p.points.map((q) => [q.x, q.y]) : [];
    };
    return { store, overlay, drag, read, points };
  }

  it('shows three handles; the second moves only the middle leg, in one undo step', () => {
    const { store, overlay, drag, points } = setup();
    expect(overlay.querySelectorAll('.wfb-slides-bend')).toHaveLength(3);
    drag([500, 500], [500, 650]);
    expect(points()).toEqual([[400, 400], [450, 400], [450, 650], [550, 650], [550, 600], [600, 600]]);
    store.undo();
    expect(points()[2]).toEqual([450, 500]);
  });

  it('keeps the preset when an end is dragged', () => {
    const { drag, read, points } = setup();
    drag([600, 600], [800, 600]);
    expect(read().preset?.bends).toBe(5);
    expect(points()).toEqual([[400, 400], [500, 400], [500, 500], [700, 500], [700, 600], [800, 600]]);
  });
});
