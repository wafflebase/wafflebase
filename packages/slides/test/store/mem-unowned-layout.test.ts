import { describe, it, expect } from 'vitest';
import { MemSlidesStore } from '../../src/store/memory';
import { SLIDE_WIDTH } from '../../src/model/presentation';

/**
 * A deck created before a built-in layout existed (or one whose layouts were
 * pruned) has no copy of it; `addSlide` / `applyLayout` fall back to the
 * built-in. That fallback is authored in the canonical 1080-high space, so
 * it must be scaled to the deck's height like the deck's own copies are.
 */
function deckWithout(layoutId: string, slideHeight?: number): MemSlidesStore {
  const base = new MemSlidesStore();
  if (slideHeight !== undefined)
    base.batch(() => base.setSlideHeight(slideHeight));
  const doc = base.read();
  doc.layouts = doc.layouts.filter((l) => l.id !== layoutId);
  return new MemSlidesStore(doc);
}

/** Placeholder frames of a fresh `layoutId` slide, relative to the slide. */
function relativeFrames(
  store: MemSlidesStore,
  layoutId: string,
  height: number,
) {
  let id!: string;
  store.batch(() => {
    id = store.addSlide(layoutId);
  });
  const slide = store.read().slides.find((s) => s.id === id)!;
  expect(slide.layoutId).toBe(layoutId);
  return slide.elements.map((e) => {
    // Inside the slide.
    expect(e.frame.y).toBeGreaterThanOrEqual(0);
    expect(e.frame.y + e.frame.h).toBeLessThanOrEqual(height + 1e-6);
    expect(e.frame.x + e.frame.w).toBeLessThanOrEqual(SLIDE_WIDTH + 1e-6);
    return {
      x: e.frame.x / SLIDE_WIDTH,
      y: e.frame.y / height,
      w: e.frame.w / SLIDE_WIDTH,
      h: e.frame.h / height,
    };
  });
}

describe('MemSlidesStore with a built-in layout the deck does not own', () => {
  it('places placeholders at the same relative positions on 16:9 and 4:3 decks', () => {
    const wide = relativeFrames(deckWithout('quote'), 'quote', 1080);
    const square = relativeFrames(deckWithout('quote', 1440), 'quote', 1440);
    expect(wide.length).toBeGreaterThan(0);
    expect(square).toHaveLength(wide.length);
    square.forEach((f, i) => {
      expect(f.x).toBeCloseTo(wide[i].x, 6);
      expect(f.y).toBeCloseTo(wide[i].y, 6);
      expect(f.w).toBeCloseTo(wide[i].w, 6);
      expect(f.h).toBeCloseTo(wide[i].h, 6);
    });
  });

  it('matches a slide from the deck’s own (scaled) copy of the layout', () => {
    const owned = relativeFrames(
      new MemSlidesStore(withHeight(1440)),
      'quote',
      1440,
    );
    const unowned = relativeFrames(deckWithout('quote', 1440), 'quote', 1440);
    expect(unowned).toEqual(owned);
  });

  it('scales the fallback on applyLayout too', () => {
    const store = deckWithout('quote', 1440);
    let id!: string;
    store.batch(() => {
      id = store.addSlide('blank');
    });
    store.batch(() => store.applyLayout(id, 'quote'));
    const ownedStore = new MemSlidesStore(withHeight(1440));
    let ownedId!: string;
    ownedStore.batch(() => {
      ownedId = ownedStore.addSlide('blank');
    });
    ownedStore.batch(() => ownedStore.applyLayout(ownedId, 'quote'));
    const frames = (s: MemSlidesStore, sid: string) =>
      s
        .read()
        .slides.find((x) => x.id === sid)!
        .elements.map((e) => e.frame);
    expect(frames(store, id)).toEqual(frames(ownedStore, ownedId));
  });
});

function withHeight(h: number) {
  const base = new MemSlidesStore();
  base.batch(() => base.setSlideHeight(h));
  return base.read();
}
