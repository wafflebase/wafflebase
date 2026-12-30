import { expect, it, vi } from 'vitest';
import type { PDFDocument } from 'pdf-lib';
import { collectAndEmbedImages } from '../../src/export/pdf-image-painter.js';
import { DEFAULT_BLOCK_STYLE, type Document } from '../../src/model/types.js';

it('reads a picture as what its bytes are, not as what it is called', async () => {
  const doc: Document = {
    blocks: [{
      id: 'p', type: 'paragraph', style: { ...DEFAULT_BLOCK_STYLE },
      inlines: [{ text: '\uFFFC', style: { image: { src: 'a.png', width: 1, height: 1 } } }],
    }],
  };
  const embedJpg = vi.fn(async () => ({ width: 1, height: 1 }));
  const embedPng = vi.fn(async () => { throw new Error('not a PNG'); });
  const jpeg = new Blob([Uint8Array.of(0xff, 0xd8, 0xff, 0xe0)], { type: 'image/png' });
  const images = await collectAndEmbedImages(doc, { embedJpg, embedPng } as unknown as PDFDocument, async () => jpeg);
  expect(embedJpg).toHaveBeenCalledOnce();
  expect(embedPng).not.toHaveBeenCalled();
  expect(images.has('a.png')).toBe(true);
});
