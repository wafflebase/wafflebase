import { describe, it, expect } from 'vitest';
import { parseWmf } from '../../../src/import/hwp/metafile/wmf.js';
import { rasterizeMetafile, parseMetafile, outputSize } from '../../../src/import/hwp/metafile/index.js';
import { DEFAULT_METAFILE_LIMITS } from '../../../src/import/hwp/metafile/gdi.js';
import type { PathCommand, TextCommand, ImageCommand } from '../../../src/import/hwp/metafile/display-list.js';
import { Bytes, wmf, wmfRecord } from './metafile-builders.js';

const R = {
  SETWINDOWORG: 0x020b,
  SETWINDOWEXT: 0x020c,
  SETMAPMODE: 0x0103,
  SAVEDC: 0x001e,
  RESTOREDC: 0x0127,
  CREATEPEN: 0x02fa,
  CREATEBRUSH: 0x02fc,
  CREATEFONT: 0x02fb,
  SELECTOBJECT: 0x012d,
  DELETEOBJECT: 0x01f0,
  SETTEXTCOLOR: 0x0209,
  SETTEXTALIGN: 0x012e,
  MOVETO: 0x0214,
  LINETO: 0x0213,
  POLYGON: 0x0324,
  POLYPOLYGON: 0x0538,
  RECTANGLE: 0x041b,
  ELLIPSE: 0x0418,
  PIE: 0x081a,
  TEXTOUT: 0x0521,
  EXTTEXTOUT: 0x0a32,
  STRETCHDIB: 0x0f43,
  INTERSECTCLIPRECT: 0x0416,
};

const pen = (style: number, width: number, color: number) =>
  wmfRecord(R.CREATEPEN, new Bytes().u16(style, width, 0).u32(color));
const brush = (style: number, color: number) => wmfRecord(R.CREATEBRUSH, new Bytes().u16(style).u32(color).u16(0));
const select = (i: number) => wmfRecord(R.SELECTOBJECT, [i]);

function font(height: number, charset: number, face: number[]): Uint8Array {
  const b = new Bytes().u16(height, 0, 0, 0, 700).u8(0, 0, 0, charset, 0, 0, 0, 0).bytes(face);
  const pad = 32 - face.length;
  return wmfRecord(R.CREATEFONT, b.bytes(new Array(pad).fill(0)));
}

const window1000 = [wmfRecord(R.SETWINDOWORG, [0, 0]), wmfRecord(R.SETWINDOWEXT, [500, 1000])];

describe('parseWmf', () => {
  it('reads the placeable header: frame and natural size', () => {
    const list = parseWmf(wmf([wmfRecord(R.RECTANGLE, [50, 60, 10, 20])], { placeable: [0, 0, 1440, 720, 1440] }))!;
    expect(list.viewBox).toEqual({ left: 0, top: 0, right: 1440, bottom: 720 });
    expect(list.naturalSize).toEqual({ width: 96, height: 48 });
    const rect = list.commands[0] as PathCommand;
    // Default DC: white brush, black cosmetic pen.
    expect(rect.path).toEqual([['M', 20, 10], ['L', 60, 10], ['L', 60, 50], ['L', 20, 50], ['Z']]);
    expect(rect.fill).toEqual({ color: '#ffffff', rule: 'evenodd' });
    expect(rect.stroke).toMatchObject({ color: '#000000', cosmetic: true });
  });

  it('maps through the window and selects pens and brushes from the object table', () => {
    const list = parseWmf(
      wmf([
        wmfRecord(R.SETWINDOWORG, [100, 200]), // y, x
        wmfRecord(R.SETWINDOWEXT, [-500, 1000]), // y-up window
        pen(0, 10, 0x0000ff),
        brush(1, 0), // BS_NULL
        select(0),
        select(1),
        wmfRecord(R.MOVETO, [100, 200]),
        wmfRecord(R.LINETO, [0, 300]),
        wmfRecord(R.LINETO, [0, 400]),
        wmfRecord(R.DELETEOBJECT, [0]),
        pen(5, 0, 0), // reuses slot 0
        select(0),
        wmfRecord(R.RECTANGLE, [0, 400, 100, 200]),
      ]),
    )!;
    // Window origin → page origin; negative extent flips y.
    expect(list.viewBox).toEqual({ left: 0, top: 0, right: 1000, bottom: 500 });
    expect(list.commands).toHaveLength(1);
    const line = list.commands[0] as PathCommand;
    expect(line.path).toEqual([['M', 0, 0], ['L', 100, 100], ['L', 200, 100]]);
    expect(line.stroke).toMatchObject({ color: '#ff0000', width: 10, cosmetic: false, cap: 'round' });
    expect(line.fill).toBeUndefined();
  });

  it('restores the DC on RESTOREDC and clips with INTERSECTCLIPRECT', () => {
    const list = parseWmf(
      wmf([
        ...window1000,
        wmfRecord(R.SAVEDC),
        wmfRecord(R.INTERSECTCLIPRECT, [100, 100, 0, 0]),
        brush(0, 0x00ff00),
        select(0),
        wmfRecord(R.ELLIPSE, [100, 100, 0, 0]),
        wmfRecord(R.RESTOREDC, [-1]),
        wmfRecord(R.ELLIPSE, [100, 100, 0, 0]),
      ]),
    )!;
    const [a, b] = list.commands as PathCommand[];
    expect(a.fill?.color).toBe('#00ff00');
    expect(a.clip).toHaveLength(1);
    expect(a.path.filter((op) => op[0] === 'C')).toHaveLength(4);
    expect(b.fill?.color).toBe('#ffffff');
    expect(b.clip).toBeUndefined();
  });

  it('builds polygons, polypolygons and pies', () => {
    const list = parseWmf(
      wmf([
        ...window1000,
        wmfRecord(R.POLYGON, [3, 0, 0, 10, 0, 10, 10]),
        wmfRecord(R.POLYPOLYGON, [2, 3, 3, 0, 0, 1, 0, 1, 1, 5, 5, 6, 5, 6, 6]),
        wmfRecord(R.PIE, [0, 100, 100, 50, 100, 100, 0, 0]),
      ]),
    )!;
    const [poly, polypoly, pie] = list.commands as PathCommand[];
    expect(poly.path).toHaveLength(4);
    expect(polypoly.path.filter((op) => op[0] === 'M')).toHaveLength(2);
    expect(pie.path[0]).toEqual(['M', 50, 50]);
    expect(pie.path[pie.path.length - 1]).toEqual(['Z']);
  });

  it('decodes CP949 text for Hangul fonts and spreads a dx array per character', () => {
    // "가A" in CP949 = B0 A1 41; dx is one entry per byte.
    const text = new Bytes()
      .u16(20, 10, 3, 0) // y, x, length, options
      .u8(0xb0, 0xa1, 0x41, 0)
      .u16(30, 0, 15);
    const face = [0xb1, 0xbc, 0xb8, 0xb2]; // 굴림
    const list = parseWmf(
      wmf([
        ...window1000,
        font(-40, 129, face),
        select(0),
        wmfRecord(R.SETTEXTCOLOR, new Bytes().u32(0x0000ff)),
        wmfRecord(R.SETTEXTALIGN, [24]), // TA_BASELINE
        wmfRecord(R.EXTTEXTOUT, text),
      ]),
    )!;
    const t = list.commands[0] as TextCommand;
    expect(t.text).toBe('가A');
    expect(t.font).toMatchObject({ family: '굴림', size: 40, weight: 700 });
    expect(t.color).toBe('#ff0000');
    expect(t.baseline).toBe('alphabetic');
    expect(t.glyphs).toEqual([
      { text: '가', x: 10, y: 20 },
      { text: 'A', x: 40, y: 20 },
    ]);
  });

  it('decodes Latin-1 text for ANSI fonts (TEXTOUT)', () => {
    const list = parseWmf(
      wmf([
        ...window1000,
        font(-12, 0, [0x41, 0x72, 0x69, 0x61, 0x6c]),
        select(0),
        wmfRecord(R.TEXTOUT, new Bytes().u16(3).u8(0x63, 0x61, 0xe9, 0).u16(5, 7)),
      ]),
    )!;
    const t = list.commands[0] as TextCommand;
    expect(t.text).toBe('caé');
    expect([t.x, t.y]).toEqual([7, 5]);
    expect(t.baseline).toBe('top');
  });

  it('decodes a STRETCHDIB 24-bit bitmap into an image command', () => {
    // 2×2, bottom-up BGR rows padded to 8 bytes.
    const dib = new Bytes()
      .u32(40, 2, 2)
      .u16(1, 24)
      .u32(0, 16, 0, 0, 0, 0)
      .u8(0, 0, 255, 0, 255, 0, 0, 0) // bottom row: red, green
      .u8(255, 0, 0, 255, 255, 255, 0, 0); // top row: blue, white
    const params = new Bytes().u32(0x00cc0020).u16(0, 2, 2, 0, 0, 20, 20, 30, 40).bytes(dib.build());
    const list = parseWmf(wmf([...window1000, wmfRecord(R.STRETCHDIB, params)]))!;
    const img = list.commands[0] as ImageCommand;
    expect(img.kind).toBe('image');
    expect([img.image.width, img.image.height]).toEqual([2, 2]);
    expect(Array.from(img.image.data.slice(0, 8))).toEqual([0, 0, 255, 255, 255, 255, 255, 255]);
    expect(Array.from(img.image.data.slice(8, 16))).toEqual([255, 0, 0, 255, 0, 255, 0, 255]);
    expect(img.origin).toEqual([40, 30]);
    expect(img.ex).toEqual([20, 0]);
    expect(img.ey).toEqual([0, 20]);
  });

  it('counts unknown records and skips them by size', () => {
    const list = parseWmf(wmf([...window1000, wmfRecord(0x0999, [1, 2, 3]), wmfRecord(R.RECTANGLE, [1, 1, 0, 0])]))!;
    expect(list.stats.unknown).toEqual({ '0x0999': 1 });
    expect(list.commands).toHaveLength(1);
  });
});

describe('parseWmf bounds and limits', () => {
  const base = wmf([...window1000, wmfRecord(R.RECTANGLE, [10, 10, 0, 0])]);

  it('rejects non-WMF headers', () => {
    expect(parseWmf(new Uint8Array())).toBeUndefined();
    expect(parseWmf(new Uint8Array(40))).toBeUndefined();
  });

  it('stops at a truncated record and keeps what was drawn', () => {
    for (let cut = 0; cut < base.length; cut++) {
      expect(() => parseWmf(base.subarray(0, cut))).not.toThrow();
    }
    const truncated = parseWmf(base.subarray(0, base.length - 8))!;
    expect(truncated.stats.truncated).toBe(true);
  });

  it('stops on a zero-size or oversize record instead of looping', () => {
    const placeable = wmf([wmfRecord(R.RECTANGLE, [10, 10, 0, 0])], { placeable: [0, 0, 100, 100, 1440] });
    // First record follows the 22-byte placeable and 18-byte headers.
    const zero = new Uint8Array(placeable);
    zero.set([0, 0, 0, 0], 40);
    expect(parseWmf(zero)!.stats).toMatchObject({ records: 0, truncated: true });
    const huge = new Uint8Array(placeable);
    huge.set([0xff, 0xff, 0xff, 0x7f], 40);
    expect(parseWmf(huge)!.stats).toMatchObject({ records: 0, truncated: true });
  });

  it('survives records whose fields overrun the record', () => {
    const list = parseWmf(
      wmf([
        ...window1000,
        wmfRecord(R.POLYGON, [30000, 0, 0]), // claims 30000 points
        wmfRecord(R.POLYPOLYGON, [30000]),
        wmfRecord(R.EXTTEXTOUT, [0, 0, 30000, 0]),
        wmfRecord(R.CREATEFONT, [1]),
        wmfRecord(R.STRETCHDIB, new Bytes().u32(0xcc0020).u16(0, 1, 1, 0, 0, 1, 1, 0, 0).u32(40, 30000, 30000)),
        wmfRecord(R.RECTANGLE, [1, 1, 0, 0]),
      ]),
    )!;
    expect(list.commands[list.commands.length - 1]?.kind).toBe('path');
    expect(list.stats.truncated).toBe(false);
  });

  it('caps the record count', () => {
    const records = Array.from({ length: 50 }, () => wmfRecord(R.RECTANGLE, [1, 1, 0, 0]));
    const list = parseWmf(wmf([...window1000, ...records]), { ...DEFAULT_METAFILE_LIMITS, maxRecords: 10 })!;
    expect(list.stats.truncated).toBe(true);
    expect(list.commands.length).toBeLessThan(10);
  });

  it('caps the object table', () => {
    const records = Array.from({ length: 20 }, () => brush(0, 0));
    const list = parseWmf(wmf([...window1000, ...records], { objects: 2 }), { ...DEFAULT_METAFILE_LIMITS, maxObjects: 4 })!;
    expect(list.stats.truncated).toBe(true);
  });

  it('caps polygon points and SaveDC depth', () => {
    const pts = Array.from({ length: 2000 }, (_, i) => i % 100);
    const poly = wmfRecord(R.POLYGON, [1000, ...pts]);
    const list = parseWmf(wmf([...window1000, poly, poly, poly]), { ...DEFAULT_METAFILE_LIMITS, maxPoints: 2500 })!;
    expect(list.stats.truncated).toBe(true);
    expect(list.commands).toHaveLength(2);

    const saves = Array.from({ length: 50 }, () => wmfRecord(R.SAVEDC));
    const deep = parseWmf(wmf([...window1000, ...saves]), { ...DEFAULT_METAFILE_LIMITS, maxSaveDepth: 8 })!;
    expect(deep.stats.truncated).toBe(true);
  });

  it('ignores absurd window extents without NaN geometry', () => {
    const list = parseWmf(
      wmf([wmfRecord(R.SETWINDOWEXT, [0, 0]), wmfRecord(R.SETWINDOWEXT, [1, 32767]), wmfRecord(R.RECTANGLE, [1, 1, 0, 0])]),
    )!;
    expect(list.commands[0].kind).toBe('path');
    expect(outputSize(list)).toEqual({ width: 1600, height: 1, pixelScale: 2 });
  });
});

describe('rasterizeMetafile', () => {
  it('returns undefined without OffscreenCanvas, for garbage, and for empty pictures', async () => {
    expect(typeof OffscreenCanvas).toBe('undefined');
    expect(await rasterizeMetafile(wmf([...window1000, wmfRecord(R.RECTANGLE, [1, 1, 0, 0])]), 'wmf')).toBeUndefined();
    expect(parseMetafile(new Uint8Array([1, 2, 3]), 'wmf')).toBeUndefined();
    expect(parseMetafile(wmf(window1000), 'wmf')).toBeUndefined();
    expect(parseMetafile(new Uint8Array(100), 'emf')).toBeUndefined();
  });

  it('sizes output from the natural size, scale and pixel cap', () => {
    const list = parseWmf(wmf([wmfRecord(R.RECTANGLE, [1, 1, 0, 0])], { placeable: [0, 0, 1440, 720, 1440] }))!;
    expect(outputSize(list)).toEqual({ width: 192, height: 96, pixelScale: 2 });
    expect(outputSize(list, { scale: 1 })).toEqual({ width: 96, height: 48, pixelScale: 1 });
    const capped = outputSize(list, { scale: 100, maxPixels: 20_000 })!;
    expect(capped.width * capped.height).toBeLessThanOrEqual(20_000);
    expect(capped.width / capped.height).toBeCloseTo(2, 1);
  });
});
