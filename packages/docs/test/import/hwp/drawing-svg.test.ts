import { describe, expect, it } from 'vitest';
import type { HwpDrawItem } from '../../../src/import/hwp/ir.js';
import { drawingSvg } from '../../../src/import/hwp/metafile/svg.js';
import { drawingToEmf } from '../../../src/import/hwp/shape-emf.js';

const LINE: HwpDrawItem = {
  path: [['M', 0, 0], ['L', 1500, 0]],
  stroke: { color: '#ff0000', width: 33, lineType: 'solid', endArrow: { style: 'arrow', filled: true, size: 0 } },
};
const RECT: HwpDrawItem = { path: [['M', 0, 0], ['L', 1500, 0], ['L', 1500, 750], ['L', 0, 750], ['Z']], fill: '#bbbbbb' };
const svgOf = (items: HwpDrawItem[], frame = { width: 1500, height: 750 }) =>
  drawingSvg(drawingToEmf(items, frame)!.bytes, 'image/emf');

describe('drawingSvg', () => {
  it('draws a filled shape at three pixels for one of the page', () => {
    // 1500 × 750 HWPUNIT are 20 × 10 px.
    const { svg, width, height } = svgOf([RECT])!;
    expect([width, height]).toEqual([60, 30]);
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="60" height="30"><path d="M0 0L60[.\d]* 0L[^"]+Z" fill="#bbbbbb" fill-rule="nonzero"\/><\/svg>$/);
  });

  it('draws a line with its arrowhead, no thinner than a pixel of the page', () => {
    const { svg } = svgOf([LINE])!;
    expect(svg.match(/<path /g)).toHaveLength(2);
    expect(svg).toContain('stroke="#ff0000" stroke-width="3"');
    expect(svg).toContain('fill="#ff0000"');
    expect(svgOf([LINE])).toEqual(svgOf([LINE]));
  });

  it('keeps the dashes of a line', () => {
    expect(svgOf([{ ...LINE, stroke: { ...LINE.stroke!, endArrow: undefined, lineType: 'dash' } }])!.svg).toContain('stroke-dasharray="');
  });

  it('draws a big one with fewer pixels', () => {
    const { width, height } = svgOf([RECT], { width: 300000, height: 300000 })!;
    expect(width * height).toBeLessThanOrEqual(1024 * 1024 + 2048);
  });

  it('leaves out dashes too many to draw', () => {
    // A pen of 1 unit with dashes of 1 unit, along 200 lines across the picture.
    const { bytes } = drawingToEmf([{ ...LINE, stroke: { color: '#000000', width: 1, lineType: 'dash' }, path: Array.from({ length: 200 }, (_, i) => [i ? 'L' : 'M', i % 2 ? 75000 : 0, i]) }], { width: 75000, height: 750 })!;
    const view = new DataView(bytes.buffer, bytes.byteOffset);
    const small = bytes.slice();
    const out = new DataView(small.buffer);
    // EMR_EXTCREATEPEN is 95: its dash entries are the last of the record.
    for (let at = 0; at < bytes.length; at += view.getUint32(at + 4, true)) {
      if (view.getUint32(at, true) !== 95) continue;
      const count = view.getUint32(at + 48, true);
      for (let i = 0; i < count; i++) out.setUint32(at + 52 + 4 * i, 1, true);
    }
    expect(drawingSvg(small, 'image/emf')).toBeUndefined();
  });

  it('leaves out what is drawn in another mode than the pen has', () => {
    const { bytes } = drawingToEmf([RECT], { width: 1500, height: 750 })!;
    const withMode = (mode: number) => {
      // EMR_SETROP2 behind the header.
      const at = new DataView(bytes.buffer, bytes.byteOffset).getUint32(4, true);
      const out = new Uint8Array(bytes.length + 12);
      out.set(bytes.subarray(0, at));
      out.set(bytes.subarray(at), at + 12);
      const view = new DataView(out.buffer);
      [20, 12, mode].forEach((v, i) => view.setUint32(at + 4 * i, v, true));
      return drawingSvg(out, 'image/emf');
    };
    expect(withMode(13)).toBeDefined();
    expect(withMode(4)).toBeUndefined();
  });

  it('leaves out what it can not draw in full', () => {
    const text: HwpDrawItem = { path: RECT.path, text: { text: 'a', x: 0, y: 500, size: 500, color: '#000000', align: 'left' } as HwpDrawItem['text'] };
    expect(svgOf([RECT, text])).toBeUndefined();
    const { bytes } = drawingToEmf([RECT], { width: 1500, height: 750 })!;
    expect(drawingSvg(bytes.slice(0, bytes.length - 40), 'image/emf')).toBeUndefined();
    expect(drawingSvg(bytes, 'image/bmp')).toBeUndefined();
    expect(drawingSvg(new Uint8Array(300 * 1024), 'image/emf')).toBeUndefined();
    const many: HwpDrawItem = { ...RECT, path: Array.from({ length: 6000 }, (_, i) => [i ? 'L' : 'M', i % 1500, i % 700]) };
    expect(svgOf([many])).toBeUndefined();
  });
});
