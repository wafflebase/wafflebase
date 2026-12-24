// @vitest-environment dom-free
import { describe, it, expect } from 'vitest';
import yorkie from '@yorkie-js/sdk';
import type { YorkieSlidesRoot } from '../../../src/types/slides-document.ts';
import {
  YorkieSlidesStore,
  ensureSlidesRoot,
} from '../../../src/app/slides/yorkie-slides-store.ts';

describe('element links and group effects', () => {
  it('survive the store, on a group and on its children', () => {
    const doc = new yorkie.Document<YorkieSlidesRoot>(`test-${Date.now()}-${Math.random()}`);
    ensureSlidesRoot(doc);
    const store = new YorkieSlidesStore(doc);
    const frame = { x: 0, y: 0, w: 100, h: 100, rotation: 0 };
    const effects = { glow: { color: { kind: 'role', role: 'accent1' }, opacity: 0.4, radius: 8 } };
    store.batch(() => {
      const slide = store.addSlide('blank');
      const child = { id: 'c', type: 'shape', frame, data: { kind: 'rect', link: '#slide:next' } };
      store.addElement(slide, {
        type: 'group',
        frame,
        data: { children: [child], refSize: { w: 100, h: 100 }, link: 'https://example.com/', effects },
      } as never);
    });
    const [group] = store.read().slides[0].elements;
    expect(group).toMatchObject({
      type: 'group',
      data: { link: 'https://example.com/', effects, children: [{ data: { link: '#slide:next' } }] },
    });
  });
});
