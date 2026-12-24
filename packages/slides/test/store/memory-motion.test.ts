import { describe, expect, it } from 'vitest';
import type { SlideAnimation } from '../../src/model/presentation';
import { MemSlidesStore } from '../../src/store/memory';

const anim = (id: string, elementId: string): SlideAnimation =>
  ({ id, elementId, category: 'entrance', effect: 'appear', start: 'onClick', durationMs: 0 });

describe('the motion of a slide', () => {
  const build = () => {
    const store = new MemSlidesStore();
    const ids: string[] = [];
    let slideId = '';
    store.batch(() => {
      slideId = store.addSlide('blank');
      for (let i = 0; i < 2; i++) {
        ids.push(store.addElement(slideId, { type: 'shape', frame: { x: 0, y: 0, w: 9, h: 9, rotation: 0 }, data: { kind: 'rect' } }));
      }
      store.addAnimation(slideId, anim('m', ids[1]));
    });
    const doc = store.read() as ReturnType<typeof store.read> & object;
    doc.slides[0].triggers = [{ elementId: ids[0], animations: [anim('t', ids[1])] }];
    return { store: new MemSlidesStore(doc), slideId, ids };
  };

  it('follows the elements of a copy', () => {
    const { store, slideId } = build();
    store.batch(() => store.duplicateSlide(slideId));
    const { elements, animations, triggers } = store.read().slides[1];
    expect(animations).toMatchObject([{ elementId: elements[1].id }]);
    expect(triggers).toMatchObject([{ elementId: elements[0].id, animations: [{ elementId: elements[1].id }] }]);
  });

  it.each([0, 1])('loses a trigger with element %i of it', (i) => {
    const { store, slideId, ids } = build();
    store.batch(() => store.removeElement(slideId, ids[i]));
    expect(store.read().slides[0].triggers).toBeUndefined();
    expect(store.read().slides[0].animations?.length).toBe(i === 0 ? 1 : undefined);
  });
});
