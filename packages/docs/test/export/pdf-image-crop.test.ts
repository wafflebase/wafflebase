import { describe, it, expect, vi } from 'vitest';
import { PDFDocument, type PDFImage } from 'pdf-lib';
import { PdfPainter } from '../../src/export/pdf-painter.js';

describe('PDF: cropped picture', () => {
  it('draws the picture larger and clips it to its box', async () => {
    const page = (await PDFDocument.create()).addPage([600, 800]);
    const drawImage = vi.spyOn(page, 'drawImage').mockImplementation(() => {});
    const ops: string[] = [];
    vi.spyOn(page, 'pushOperators').mockImplementation((...given) => { ops.push(...given.map(String)); });
    // 100 × 60 pt at the top left; the top half and the right fifth are hidden.
    const image = { src: 'a', width: 400 / 3, height: 80, cropTop: 0.5, cropRight: 0.2 };
    const run = { x: 0, width: 400 / 3, imageHeight: 80, inline: { text: '\uFFFC', style: { image } } };
    (PdfPainter as unknown as { paintRun: (...args: unknown[]) => void }).paintRun(
      page, run, 0, 0, 80, undefined, 800, {}, { imageMap: new Map([['a', { embedded: {} as PDFImage }]]) },
    );
    const box = drawImage.mock.calls[0][1]!;
    expect(box.width).toBeCloseTo(125);
    expect(box.height).toBeCloseTo(120);
    expect(box.x).toBeCloseTo(0);
    // The bottom of the picture stays on the bottom of the box.
    expect(box.y).toBeCloseTo(740);
    expect(ops.map((op) => op.split(' ').pop())).toEqual(['q', 're', 'W', 'n', 'Q']);
  });

  it('turns the picture around the middle of its box', async () => {
    const page = (await PDFDocument.create()).addPage([600, 800]);
    const drawImage = vi.spyOn(page, 'drawImage').mockImplementation(() => {});
    const ops: string[] = [];
    vi.spyOn(page, 'pushOperators').mockImplementation((...given) => { ops.push(...given.map(String)); });
    const image = { src: 'a', width: 40, height: 80, rotation: 90 };
    const run = { x: 0, width: 40, imageHeight: 80, inline: { text: '\uFFFC', style: { image } } };
    (PdfPainter as unknown as { paintRun: (...args: unknown[]) => void }).paintRun(
      page, run, 0, 0, 80, undefined, 800, {}, { imageMap: new Map([['a', { embedded: {} as PDFImage, width: 200, height: 100 }]]) },
    );
    expect(drawImage.mock.calls[0][1]).toEqual({ x: -30, y: -15, width: 60, height: 30 });
    const [save, matrix, restore] = ops;
    expect([save, restore]).toEqual(['q', 'Q']);
    // Clockwise, with y going up: x runs down the page.
    expect(matrix.split(' ').slice(0, 6).map(Number)).toEqual([0, -1, 1, 0, 15, 770].map((v) => expect.closeTo(v)));
  });
});
