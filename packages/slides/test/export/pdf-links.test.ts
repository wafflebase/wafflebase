import { expect, it } from 'vitest';
import * as lib from 'pdf-lib';
import { addPdfLinks } from '../../src/export/pdf-links';
import type { Slide } from '../../src/model/presentation';

it('puts links on the pages, and leaves out what a file cannot follow', async () => {
  const pdf = await lib.PDFDocument.create();
  const pages = [0, 1].map(() => pdf.addPage([960, 540]));
  const slides = [{ id: 'a' }, { id: 'b' }] as Slide[];
  const quad = [{ x: 100, y: 100 }, { x: 300, y: 100 }, { x: 300, y: 200 }, { x: 100, y: 200 }] as never;
  addPdfLinks(lib, pdf, pages, slides, [[
    { quad, target: { kind: 'url', url: 'https://example.com/a(b)' } },
    { quad, target: { kind: 'jump', jump: 'next' } },
    { quad, target: { kind: 'slide', slideId: 'gone' } },
    { quad, target: { kind: 'url', url: '/relative' } },
  ], []], 0.5);
  const annots = pages[0].node.Annots()!.asArray().map((ref) => pdf.context.lookup(ref)!.toString().replace(/\s+/g, ' '));
  expect(annots).toHaveLength(2);
  expect(annots[0]).toContain('/Rect [ 50 440 150 490 ]');
  expect(annots[0]).toContain('/URI (https://example.com/a\\(b\\))');
  expect(annots[1]).toContain(`/D [ ${pages[1].ref} /Fit ]`);
  expect(pages[1].node.Annots()).toBeUndefined();
});
