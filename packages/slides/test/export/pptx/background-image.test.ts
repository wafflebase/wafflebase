// @vitest-environment jsdom
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { exportPptx } from '../../../src/export/pptx/index';
import { importPptx } from '../../../src/import/pptx/index';
import {
  resolveBackgroundFill,
  resolveBackgroundImage,
  type Background,
  type SlidesDocument,
} from '../../../src/model/presentation';
import { MemSlidesStore } from '../../../src/store/memory';
import { fromDataUrl } from './normalize';

const src = (n: number): string => `data:image/png;base64,${btoa(`picture ${n}`)}`;
/** Uploads to a data URL, so a picture keeps its `src` through a round trip. */
const uploadImage = async (bytes: Blob | Uint8Array): Promise<string> => {
  const raw = bytes instanceof Uint8Array ? bytes : new Uint8Array(await bytes.arrayBuffer());
  return `data:image/png;base64,${btoa(String.fromCharCode(...raw))}`;
};
const reload = async (doc: SlidesDocument): Promise<SlidesDocument> => {
  const bytes = await exportPptx(doc, { fetchImage: fromDataUrl });
  return (await importPptx(bytes.slice().buffer as ArrayBuffer, { uploadImage: uploadImage as never }))
    .document;
};
const deck = (
  own: Background,
  owners: { layout?: Background; master?: Background } = {},
): SlidesDocument => {
  const store = new MemSlidesStore();
  store.batch(() => store.addSlide('title-body'));
  const doc = structuredClone(store.read());
  doc.slides[0].background = own;
  if (owners.master) doc.masters[0].background = owners.master as never;
  if (owners.layout) doc.layouts.find((l) => l.id === 'title-body')!.background = owners.layout;
  return doc;
};
const image = (doc: SlidesDocument) => resolveBackgroundImage(doc.slides[0], doc);
const RED = { kind: 'srgb' as const, value: '#FF0000' };

describe('background pictures', () => {
  it('round-trips one on the slide, with its opacity and crop', async () => {
    const own = { src: src(1), opacity: 0.4, crop: { x: 0.1, y: 0.2, w: 0.5, h: 0.6 } };
    const back = image(await reload(deck({ image: own })))!;
    expect(back.src).toBe(own.src);
    expect(back.opacity).toBe(0.4);
    for (const k of ['x', 'y', 'w', 'h'] as const) expect(back.crop![k]).toBeCloseTo(own.crop[k], 5);
  });

  it('round-trips one on the master, and leaves the slide inheriting', async () => {
    const back = await reload(deck({}, { master: { fill: RED, image: { src: src(2) } } }));
    expect(image(back)?.src).toBe(src(2));
    expect(back.masters[0].background.image?.src).toBe(src(2));
    expect(back.slides[0].background.image).toBeUndefined();
  });

  it('round-trips one on the layout', async () => {
    expect(image(await reload(deck({}, { layout: { image: { src: src(3) } } })))?.src).toBe(src(3));
  });

  it("writes the fill a slide hides its master's picture with", async () => {
    const back = await reload(deck({ fill: RED }, { master: { fill: RED, image: { src: src(4) } } }));
    expect(image(back)).toBeUndefined();
    expect(resolveBackgroundFill(back.slides[0], back)).toEqual(RED);
  });

  it('writes the fill when the picture cannot be fetched', async () => {
    const failed: string[] = [];
    const bytes = await exportPptx(deck({ fill: RED, image: { src: src(5) } }), {
      fetchImage: async () => {
        throw new Error('gone');
      },
      onImageError: (s) => failed.push(s),
    });
    expect(failed).toEqual([src(5)]);
    const back = (await importPptx(bytes.slice().buffer as ArrayBuffer)).document;
    expect(resolveBackgroundFill(back.slides[0], back)).toEqual(RED);
  });

  it('stores a shared picture once', async () => {
    const doc = deck({ image: { src: src(6) } }, { master: { fill: RED, image: { src: src(6) } } });
    const zip = await JSZip.loadAsync(await exportPptx(doc, { fetchImage: fromDataUrl }));
    expect(Object.keys(zip.files).filter((n) => /^ppt\/media\/./.test(n))).toHaveLength(1);
  });
});
