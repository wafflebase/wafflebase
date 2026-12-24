import { describe, it, expect } from 'vitest';
import yorkie from '@yorkie-js/sdk';
import type { Document } from '@yorkie-js/sdk';
import { MemSlidesStore } from '@wafflebase/slides';
import type { ConnectorElement, ElementInit, SlidesStore } from '@wafflebase/slides';
import { SYNTHETIC_SLIDE_ID } from '@wafflebase/board';
import type { YorkieSlidesRoot } from '../../../src/types/slides-document.ts';
import { YorkieSlidesStore, ensureSlidesRoot } from '../../../src/app/slides/yorkie-slides-store.ts';
import { YorkieBoardStore } from '../../../src/app/board/yorkie-board-store.ts';
import { makeYorkieBoardDoc } from '../../../src/app/board/__testkit__';

const preset = { bends: 3 as const, adj: [150000], angle: Math.PI / 2, span: { x: 100, y: 200 } };
const init = (): ElementInit => ({
  type: 'connector',
  routing: 'elbow',
  start: { kind: 'free', x: 0, y: 0 },
  end: { kind: 'free', x: 100, y: 200 },
  arrowheads: {},
  frame: { x: 0, y: 0, w: 0, h: 0, rotation: 0 },
  preset,
});
const slide = (store: SlidesStore) => {
  let slideId = '';
  store.batch(() => {
    slideId = store.addSlide('blank');
  });
  return { store, slideId };
};

describe.each([
  ['MemSlidesStore', () => slide(new MemSlidesStore())],
  [
    'YorkieSlidesStore',
    () => {
      const doc: Document<YorkieSlidesRoot> = new yorkie.Document<YorkieSlidesRoot>(`preset-${Math.random()}`);
      ensureSlidesRoot(doc);
      return slide(new YorkieSlidesStore(doc));
    },
  ],
  ['YorkieBoardStore', () => ({ store: new YorkieBoardStore(makeYorkieBoardDoc()) as SlidesStore, slideId: SYNTHETIC_SLIDE_ID })],
])('%s connector preset', (_name, make) => {
  const setup = () => {
    const { store, slideId } = make();
    let id = '';
    store.batch(() => {
      id = store.addElement(slideId, init());
    });
    const read = () => store.read().slides[0].elements.find((e) => e.id === id) as ConnectorElement;
    return { store, slideId, id, read };
  };

  it('is stored, framed, updated and undone', () => {
    const { store, slideId, id, read } = setup();
    expect(read().preset).toEqual(preset);
    expect(read().frame.h).toBeCloseTo(301);
    store.batch(() => store.updateConnectorPreset(slideId, id, { ...preset, adj: [50000] }));
    expect(read().preset?.adj).toEqual([50000]);
    expect(read().frame.h).toBeCloseTo(201);
    store.undo();
    expect(read().preset).toEqual(preset);
    store.batch(() => store.updateConnectorEndpoint(slideId, id, 'end', { kind: 'free', x: 100, y: 300 }));
    expect(read().preset).toEqual(preset);
    expect(read().frame.h).toBeCloseTo(401);
  });

  it('keeps effects beside it, and those of a group', () => {
    const { store, slideId, id, read } = setup();
    const black = { kind: 'srgb' as const, value: '#000000' };
    const effects = { shadow: { color: black, opacity: 1, angle: 0, distance: 1, blur: 2, rotWithShape: true } };
    let [line, group] = ['', ''];
    store.batch(() => {
      line = store.addElement(slideId, { ...init(), effects } as ElementInit);
      group = store.addElement(slideId, {
        type: 'group',
        frame: { x: 0, y: 0, w: 9, h: 9, rotation: 0 },
        data: { children: [{ ...read(), id: 'inner', effects }], refSize: { w: 9, h: 9 }, effects },
      } as ElementInit);
    });
    const find = (of: string) => store.read().slides[0].elements.find((e) => e.id === of);
    expect(find(line)).toMatchObject({ effects });
    expect(find(group)).toMatchObject({ data: { effects, children: [{ effects }] } });
    expect(find(id)).not.toHaveProperty('effects');
  });

  it('is dropped by a routing change and by an auto-route bend', () => {
    const a = setup();
    a.store.batch(() => a.store.updateConnectorRouting(a.slideId, a.id, 'curved'));
    expect(a.read().preset).toBeUndefined();
    const b = setup();
    b.store.batch(() => b.store.updateConnectorElbowBend(b.slideId, b.id, 0.3));
    expect(b.read().preset).toBeUndefined();
    expect(b.read().elbowBend).toBe(0.3);
  });

  it('turns back to parent axes when a rotated, stretched group is dissolved', () => {
    const { store, slideId, id, read } = setup();
    let gid = '';
    store.batch(() => {
      const other = store.addElement(slideId, {
        type: 'shape', frame: { x: 0, y: 0, w: 100, h: 100, rotation: 0 }, data: { kind: 'rect' },
      } as ElementInit);
      gid = store.group(slideId, [id, other]).groupId;
    });
    store.batch(() => {
      const g = store.read().slides[0].elements.find((e) => e.id === gid)!;
      store.updateElementFrame(slideId, gid, { h: g.frame.h * 2, rotation: Math.PI / 2 });
      store.bakeGroupResize(slideId, gid);
      store.ungroup(slideId, gid);
    });
    const p = read().preset!;
    expect(p.angle).toBeCloseTo(Math.PI);
    expect(p.span.x).toBeCloseTo(-400);
    expect(p.span.y).toBeCloseTo(100);
  });
});
