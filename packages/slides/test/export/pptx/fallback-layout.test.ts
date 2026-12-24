// @vitest-environment jsdom
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { exportPptx } from '../../../src/export/pptx/index';
import { MemSlidesStore } from '../../../src/store/memory';

describe('the layout a slide with an unknown one falls back to', () => {
  it('is never a decorated layout', async () => {
    const store = new MemSlidesStore();
    store.batch(() => store.addSlide('blank'));
    const deck = structuredClone(store.read());
    const frame = { x: 0, y: 0, w: 10, h: 10, rotation: 0 };
    deck.layouts = [
      {
        ...deck.layouts[0],
        id: 'logo',
        masterId: deck.masters[0].id,
        staticElements: [{ id: 'bar', type: 'shape', frame, data: { kind: 'rect' } }],
      },
    ];
    deck.slides[0].layoutId = 'gone';
    const zip = await JSZip.loadAsync(await exportPptx(deck));
    const first = await zip.file('ppt/slideLayouts/slideLayout1.xml')!.async('string');
    expect(first).not.toContain('<p:sp>');
    expect(await zip.file('ppt/slideLayouts/slideLayout2.xml')!.async('string')).toContain('<p:sp>');
  });
});
