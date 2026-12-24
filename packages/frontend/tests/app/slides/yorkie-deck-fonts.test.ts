// @vitest-environment dom-free
import { describe, it, expect } from 'vitest';
import yorkie from '@yorkie-js/sdk';
import type { DeckFont } from '@wafflebase/slides';
import type { YorkieSlidesRoot } from '../../../src/types/slides-document.ts';
import {
  YorkieSlidesStore,
  ensureSlidesRoot,
} from '../../../src/app/slides/yorkie-slides-store.ts';

const font = (family: string, n: number, weight?: string): DeckFont => ({
  family,
  src: `/fonts/00000000-0000-4000-8000-${String(n).padStart(12, '0')}.ttf`,
  ...(weight && { weight }),
});

function makeStore(): YorkieSlidesStore {
  const doc = new yorkie.Document<YorkieSlidesRoot>(`test-${Date.now()}-${Math.random()}`);
  ensureSlidesRoot(doc);
  return new YorkieSlidesStore(doc);
}

describe('YorkieSlidesStore.addDeckFonts', () => {
  it('appends new families and leaves the deck\'s own alone', () => {
    const store = makeStore();
    store.batch(() => store.addDeckFonts([font('Brand', 1), font('Brand', 2, '700')]));
    store.batch(() => store.addDeckFonts([font('brand', 3), font('Other', 4)]));
    expect(store.read().meta.fonts).toEqual([font('Brand', 1), font('Brand', 2, '700'), font('Other', 4)]);
  });

  it('drops invalid entries without touching the document', () => {
    const store = makeStore();
    store.batch(() => store.addDeckFonts([{ family: 'Evil', src: 'https://attacker.example/x.ttf' }]));
    expect(store.read().meta.fonts).toBeUndefined();
    expect(store.canUndo()).toBe(false);
  });

  it('is undone and redone together with the pasted element', () => {
    const store = makeStore();
    let slide = '';
    store.batch(() => { slide = store.addSlide('blank'); });
    store.batch(() => store.addDeckFonts([font('Brand', 1)]));
    store.batch(() => {
      store.addElement(slide, {
        type: 'shape',
        frame: { x: 0, y: 0, w: 10, h: 10, rotation: 0 },
        data: { kind: 'rect' },
      });
      store.addDeckFonts([font('Other', 2)]);
    });
    store.undo();
    expect(store.read().slides[0].elements).toHaveLength(0);
    expect(store.read().meta.fonts).toEqual([font('Brand', 1)]);
    store.redo();
    expect(store.read().slides[0].elements).toHaveLength(1);
    expect(store.read().meta.fonts).toEqual([font('Brand', 1), font('Other', 2)]);
  });
});
