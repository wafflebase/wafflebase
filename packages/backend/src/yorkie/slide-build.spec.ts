import { MemSlidesStore, type Slide } from '@wafflebase/slides';
import { buildSlide } from './slide-build';

describe('buildSlide', () => {
  it('keeps a replaced slide hidden and without its master decoration', () => {
    const store = new MemSlidesStore();
    store.batch(() => store.addSlide('blank'));
    const deck = store.read();
    const existing: Slide = { ...deck.slides[0], hidden: true, hideMasterShapes: true };
    deck.slides[0] = existing;
    const spec = { texts: {}, elements: [] } as never;
    expect(buildSlide(deck, spec, existing)).toMatchObject({
      ok: true,
      slide: { id: existing.id, hidden: true, hideMasterShapes: true },
    });
    const added = buildSlide(deck, spec);
    expect(added.ok && added.slide.hidden).toBeFalsy();
  });
});
