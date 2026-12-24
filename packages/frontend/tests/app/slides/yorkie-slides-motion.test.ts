// @vitest-environment dom-free
import { describe, expect, it } from 'vitest';
import yorkie from '@yorkie-js/sdk';
import type { YorkieSlidesRoot } from '../../../src/types/slides-document.ts';
import {
  YorkieSlidesStore,
  ensureSlidesRoot,
} from '../../../src/app/slides/yorkie-slides-store.ts';

const frame = { x: 0, y: 0, w: 100, h: 100, rotation: 0 };
const anim = (id: string, elementId: string) =>
  ({ id, elementId, category: 'entrance', effect: 'appear', start: 'onClick', durationMs: 0, timing: '{"v":1}' }) as const;
const media = { kind: 'video', src: '/media/00000000-0000-4000-8000-000000000000.mp4', loop: true };

function build() {
  const doc = new yorkie.Document<YorkieSlidesRoot>(`test-${Date.now()}-${Math.random()}`);
  ensureSlidesRoot(doc);
  const store = new YorkieSlidesStore(doc);
  let slideId = '';
  const ids: string[] = [];
  store.batch(() => {
    slideId = store.addSlide('blank');
    ids.push(store.addElement(slideId, { type: 'image', frame, morphKey: 'k', data: { src: 'a.png', media, hoverLink: '#slide:next', linkSound: 'stop' } } as never));
    ids.push(store.addElement(slideId, {
      type: 'connector', routing: 'straight', frame, arrowheads: {}, morphKey: 'c', link: '#slide:end', hoverLink: '#slide:next', hoverSound: 'stop',
      start: { kind: 'free', x: 0, y: 0 }, end: { kind: 'free', x: 9, y: 9 },
    } as never));
    store.setSlideTransition(slideId, { type: 'fade', durationMs: 500, effect: 'wheel;spokes=8', sound: 'stop' });
    store.addAnimation(slideId, anim('m', ids[1]));
  });
  doc.update((root) => {
    root.slides[0].triggers = [{ elementId: ids[0], animations: [anim('t', ids[1])] }];
    root.meta.customShows = [{ id: '1', name: 'Short', slideIds: [slideId] }];
  });
  return { store, slideId, ids };
}

describe('the motion of a slide in Yorkie', () => {
  it('is read back whole', () => {
    const { store, slideId, ids } = build();
    const { meta, slides: [slide] } = store.read();
    expect(meta.customShows).toEqual([{ id: '1', name: 'Short', slideIds: [slideId] }]);
    expect(slide.transition).toEqual({ type: 'fade', durationMs: 500, effect: 'wheel;spokes=8', sound: 'stop' });
    expect(slide.animations).toEqual([anim('m', ids[1])]);
    expect(slide.triggers).toEqual([{ elementId: ids[0], animations: [anim('t', ids[1])] }]);
    expect(slide.elements).toMatchObject([
      { morphKey: 'k', data: { media, hoverLink: '#slide:next', linkSound: 'stop' } },
      { morphKey: 'c', link: '#slide:end', hoverLink: '#slide:next', hoverSound: 'stop' },
    ]);
  });

  it('goes with a copy, on the elements of the copy', () => {
    const { store, slideId } = build();
    store.batch(() => store.duplicateSlide(slideId));
    const { elements, animations, triggers, transition } = store.read().slides[1];
    expect(transition?.effect).toBe('wheel;spokes=8');
    expect(animations).toMatchObject([{ elementId: elements[1].id }]);
    expect(triggers).toMatchObject([{ elementId: elements[0].id, animations: [{ elementId: elements[1].id }] }]);
  });

  it('is dropped with what it moves, and comes back with undo', () => {
    const { store, slideId, ids } = build();
    store.batch(() => store.removeElement(slideId, ids[1]));
    expect(store.read().slides[0].triggers).toBeUndefined();
    store.undo();
    expect(store.read().slides[0].triggers).toHaveLength(1);
  });
});
