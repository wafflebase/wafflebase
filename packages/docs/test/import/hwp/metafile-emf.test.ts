import { describe, it, expect } from 'vitest';
import { parseEmf } from '../../../src/import/hwp/metafile/emf.js';
import { DEFAULT_METAFILE_LIMITS } from '../../../src/import/hwp/metafile/gdi.js';
import type { PathCommand, TextCommand, ImageCommand } from '../../../src/import/hwp/metafile/display-list.js';
import { Bytes, emf, emfRecord } from './metafile-builders.js';

const E = {
  SETWINDOWEXTEX: 9,
  SETWINDOWORGEX: 10,
  SETVIEWPORTEXTEX: 11,
  SETVIEWPORTORGEX: 12,
  SETMAPMODE: 17,
  SETPOLYFILLMODE: 19,
  SETTEXTALIGN: 22,
  SETTEXTCOLOR: 24,
  MOVETOEX: 27,
  INTERSECTCLIPRECT: 30,
  SAVEDC: 33,
  RESTOREDC: 34,
  SETWORLDTRANSFORM: 35,
  MODIFYWORLDTRANSFORM: 36,
  SELECTOBJECT: 37,
  CREATEPEN: 38,
  CREATEBRUSHINDIRECT: 39,
  DELETEOBJECT: 40,
  RECTANGLE: 43,
  LINETO: 54,
  BEGINPATH: 59,
  ENDPATH: 60,
  CLOSEFIGURE: 61,
  FILLPATH: 62,
  SELECTCLIPPATH: 67,
  STRETCHDIBITS: 81,
  EXTCREATEFONTINDIRECTW: 82,
  EXTTEXTOUTW: 84,
  POLYGON16: 86,
  POLYLINE16: 87,
  POLYBEZIERTO16: 88,
  POLYPOLYGON16: 91,
  EXTCREATEPEN: 95,
};

const u32 = (...v: number[]) => new Bytes().u32(...v);
const rect = (l: number, t: number, r: number, b: number) => emfRecord(E.RECTANGLE, u32(l, t, r, b));
const select = (h: number) => emfRecord(E.SELECTOBJECT, u32(h));

describe('parseEmf', () => {
  it('maps the header frame (0.01 mm) to device pixels and the natural size', () => {
    const list = parseEmf(emf([rect(10, 20, 30, 40)]))!;
    expect(list.viewBox).toEqual({ left: 0, top: 0, right: 1000, bottom: 500 });
    expect(list.naturalSize!.width).toBeCloseTo((250 / 25.4) * 96, 6);
    const cmd = list.commands[0] as PathCommand;
    expect(cmd.path[0]).toEqual(['M', 10, 20]);
  });

  it('applies the anisotropic window/viewport mapping', () => {
    const list = parseEmf(
      emf([
        emfRecord(E.SETMAPMODE, u32(8)),
        emfRecord(E.SETWINDOWORGEX, u32(100, 100)),
        emfRecord(E.SETWINDOWEXTEX, u32(200, 100)),
        emfRecord(E.SETVIEWPORTORGEX, u32(10, 10)),
        emfRecord(E.SETVIEWPORTEXTEX, u32(1000, 500)),
        rect(100, 100, 300, 200),
      ]),
    )!;
    const cmd = list.commands[0] as PathCommand;
    expect(cmd.path.slice(0, 3)).toEqual([
      ['M', 10, 10],
      ['L', 1010, 10],
      ['L', 1010, 510],
    ]);
  });

  it('applies and modifies the world transform', () => {
    const list = parseEmf(
      emf([
        emfRecord(E.SETWORLDTRANSFORM, new Bytes().f32(2, 0, 0, 2, 5, 5)),
        emfRecord(E.MODIFYWORLDTRANSFORM, new Bytes().f32(1, 0, 0, 1, 10, 0).u32(2)), // left-multiply
        rect(0, 0, 1, 1),
      ]),
    )!;
    const cmd = list.commands[0] as PathCommand;
    // p · translate(10, 0) · scale(2) + (5, 5)
    expect(cmd.path[0]).toEqual(['M', 25, 5]);
    expect(cmd.path[2]).toEqual(['L', 27, 7]);
  });

  it('creates, selects and deletes pens and brushes, including stock objects', () => {
    const list = parseEmf(
      emf([
        emfRecord(E.CREATEPEN, u32(1, 0, 3, 0, 0x00ff00)),
        emfRecord(E.CREATEBRUSHINDIRECT, u32(2, 0, 0x0000ff, 0)),
        select(1),
        select(2),
        emfRecord(E.SETPOLYFILLMODE, u32(2)),
        rect(0, 0, 10, 10),
        select(0x80000008), // NULL_PEN
        select(0x80000004), // BLACK_BRUSH
        rect(0, 0, 10, 10),
        emfRecord(E.DELETEOBJECT, u32(1)),
        select(1), // deleted: ignored
        rect(0, 0, 10, 10),
      ]),
    )!;
    const [a, b, c] = list.commands as PathCommand[];
    expect(a.stroke).toMatchObject({ color: '#00ff00', width: 3, cosmetic: false });
    expect(a.fill).toEqual({ color: '#ff0000', rule: 'nonzero' });
    expect(b.stroke).toBeUndefined();
    expect(b.fill?.color).toBe('#000000');
    expect(c.fill?.color).toBe('#000000');
  });

  it('reads EXTCREATEPEN geometric and cosmetic pens', () => {
    const geometric = new Bytes().u32(1, 0, 0, 0, 0).u32(0x00010000 | 0x2200, 4, 0, 0x123456, 0, 0);
    const list = parseEmf(emf([emfRecord(E.EXTCREATEPEN, geometric), select(1), emfRecord(E.LINETO, u32(10, 10))]))!;
    expect((list.commands[0] as PathCommand).stroke).toMatchObject({
      color: '#563412',
      width: 4,
      cap: 'butt',
      join: 'miter',
    });
  });

  it('plays path brackets into FILLPATH and SELECTCLIPPATH', () => {
    const list = parseEmf(
      emf([
        emfRecord(E.BEGINPATH),
        emfRecord(E.MOVETOEX, u32(0, 0)),
        emfRecord(E.POLYBEZIERTO16, u32(0, 0, 0, 0, 3).u16(1, 1, 2, 2, 3, 0)),
        emfRecord(E.LINETO, u32(3, 3)),
        emfRecord(E.CLOSEFIGURE),
        emfRecord(E.ENDPATH),
        emfRecord(E.FILLPATH, u32(0, 0, 0, 0)),
        emfRecord(E.BEGINPATH),
        rect(0, 0, 5, 5),
        emfRecord(E.ENDPATH),
        emfRecord(E.SELECTCLIPPATH, u32(5)),
        rect(0, 0, 9, 9),
      ]),
    )!;
    expect(list.commands).toHaveLength(2);
    const [fill, clipped] = list.commands as PathCommand[];
    expect(fill.path).toEqual([['M', 0, 0], ['C', 1, 1, 2, 2, 3, 0], ['L', 3, 3], ['Z']]);
    expect(fill.fill?.color).toBe('#ffffff');
    expect(fill.stroke).toBeUndefined();
    expect(clipped.clip).toHaveLength(1);
  });

  it('draws 16-bit polylines, polygons and polypolygons', () => {
    const list = parseEmf(
      emf([
        emfRecord(E.POLYLINE16, u32(0, 0, 0, 0, 3).u16(0, 0, 5, 5, 10, 0)),
        emfRecord(E.POLYGON16, u32(0, 0, 0, 0, 3).u16(0, 0, 5, 5, 10, 0)),
        emfRecord(E.POLYPOLYGON16, u32(0, 0, 0, 0, 2, 6, 3, 3).u16(0, 0, 1, 0, 1, 1, 5, 5, 6, 5, 6, 6)),
      ]),
    )!;
    const [line, poly, pp] = list.commands as PathCommand[];
    expect(line.fill).toBeUndefined();
    expect(line.path).toHaveLength(3);
    expect(poly.path[poly.path.length - 1]).toEqual(['Z']);
    expect(pp.path.filter((op) => op[0] === 'M')).toHaveLength(2);
  });

  it('restores clipping with RESTOREDC', () => {
    const list = parseEmf(
      emf([
        emfRecord(E.SAVEDC),
        emfRecord(E.INTERSECTCLIPRECT, u32(0, 0, 5, 5)),
        rect(0, 0, 9, 9),
        emfRecord(E.RESTOREDC, u32(-1)),
        rect(0, 0, 9, 9),
      ]),
    )!;
    expect((list.commands[0] as PathCommand).clip).toHaveLength(1);
    expect((list.commands[1] as PathCommand).clip).toBeUndefined();
  });

  it('reads EXTTEXTOUTW with a font, alignment and dx array', () => {
    const face = Array.from('맑은 고딕').flatMap((c) => [c.charCodeAt(0) & 0xff, c.charCodeAt(0) >> 8]);
    const logfont = new Bytes()
      .u32(1)
      .u32(-24, 0, 0, 0, 400)
      .u8(1, 0, 0, 129, 0, 0, 0, 0)
      .bytes(face)
      .bytes(new Array(64 - face.length).fill(0));
    // EMRTEXT at 36: ref, nChars, offString, options, rect, offDx; string at 76, dx at 84.
    const text = new Bytes()
      .u32(0, 0, 0, 0) // bounds
      .u32(1)
      .f32(1, 1)
      .u32(100, 50, 3, 76, 0, 0, 0, 0, 0, 84)
      .u16(0xac00, 0x41, 0x42, 0) // "가AB"
      .u32(20, 10, 10);
    const list = parseEmf(
      emf([
        emfRecord(E.EXTCREATEFONTINDIRECTW, logfont),
        select(1),
        emfRecord(E.SETTEXTALIGN, u32(6 | 24)), // TA_CENTER | TA_BASELINE
        emfRecord(E.SETTEXTCOLOR, u32(0x336699)),
        emfRecord(E.EXTTEXTOUTW, text),
      ]),
    )!;
    const t = list.commands[0] as TextCommand;
    expect(t.text).toBe('가AB');
    expect(t.font).toMatchObject({ family: '맑은 고딕', size: 24, italic: true, weight: 400 });
    expect(t.color).toBe('#996633');
    // Centered over the 40-unit run.
    expect(t.glyphs).toEqual([
      { text: '가', x: 80, y: 50 },
      { text: 'A', x: 100, y: 50 },
      { text: 'B', x: 110, y: 50 },
    ]);
  });

  it('decodes STRETCHDIBITS 8-bit palettized bitmaps', () => {
    // 2×1, 8-bit, 2 palette entries; offBmi 80, cbBmi 48, offBits 128, cbBits 4.
    const payload = new Bytes()
      .u32(0, 0, 0, 0) // bounds
      .u32(5, 6, 0, 0, 2, 1, 80, 48, 128, 4, 0, 0x00cc0020, 20, 10)
      .u32(40, 2, 1)
      .u16(1, 8)
      .u32(0, 0, 0, 0, 2, 0)
      .u8(0, 0, 255, 0, 255, 0, 0, 0) // red, blue
      .u8(1, 0, 0, 0);
    const list = parseEmf(emf([emfRecord(E.STRETCHDIBITS, payload)]))!;
    const img = list.commands[0] as ImageCommand;
    expect(Array.from(img.image.data)).toEqual([0, 0, 255, 255, 255, 0, 0, 255]);
    expect(img.origin).toEqual([5, 6]);
    expect(img.ex).toEqual([20, 0]);
    expect(img.ey).toEqual([0, 10]);
  });
});

describe('parseEmf bounds and limits', () => {
  const base = emf([rect(0, 0, 10, 10), rect(1, 1, 5, 5)]);

  it('rejects non-EMF headers', () => {
    expect(parseEmf(new Uint8Array(200))).toBeUndefined();
    expect(parseEmf(base.subarray(0, 60))).toBeUndefined();
  });

  it('never throws on any truncation', () => {
    for (let cut = 0; cut <= base.length; cut++) expect(() => parseEmf(base.subarray(0, cut))).not.toThrow();
    expect(parseEmf(base.subarray(0, base.length - 30))!.stats.truncated).toBe(true);
  });

  it('stops on a zero or oversize record size', () => {
    const zero = new Uint8Array(base);
    zero.set([0, 0, 0, 0], 88 + 4);
    expect(parseEmf(zero)!.stats.truncated).toBe(true);
    const huge = new Uint8Array(base);
    huge.set([0xf0, 0xff, 0xff, 0xff], 88 + 4);
    expect(parseEmf(huge)!.stats.truncated).toBe(true);
  });

  it('survives counts that overrun the record and absurd DIB dimensions', () => {
    const list = parseEmf(
      emf([
        emfRecord(E.POLYGON16, u32(0, 0, 0, 0, 0xffffffff).u16(0, 0)),
        emfRecord(E.POLYPOLYGON16, u32(0, 0, 0, 0, 0x7fffffff, 0x7fffffff)),
        emfRecord(E.EXTTEXTOUTW, u32(0, 0, 0, 0, 1, 0, 0, 0, 0, 0x7fffffff, 76, 0x100, 0)),
        emfRecord(
          E.STRETCHDIBITS,
          u32(0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 80, 40, 120, 4, 0, 0x00cc0020, 1, 1).u32(40, 100000, 100000).u16(1, 32).u32(0, 0, 0, 0, 0, 0).u32(0),
        ),
        rect(0, 0, 1, 1),
      ]),
    )!;
    expect(list.commands.map((c) => c.kind)).toEqual(['path']);
  });

  it('caps records, handles and points', () => {
    const many = Array.from({ length: 40 }, () => rect(0, 0, 1, 1));
    expect(parseEmf(emf(many), { ...DEFAULT_METAFILE_LIMITS, maxRecords: 10 })!.stats.truncated).toBe(true);

    const brushes = Array.from({ length: 40 }, (_, i) => emfRecord(E.CREATEBRUSHINDIRECT, u32(i + 1, 0, 0, 0)));
    expect(parseEmf(emf(brushes), { ...DEFAULT_METAFILE_LIMITS, maxObjects: 16 })!.stats.truncated).toBe(true);

    const pts = new Bytes().u32(0, 0, 0, 0, 1000);
    for (let i = 0; i < 1000; i++) pts.u16(i, i);
    const poly = emfRecord(E.POLYLINE16, pts);
    const capped = parseEmf(emf([poly, poly, poly]), { ...DEFAULT_METAFILE_LIMITS, maxPoints: 2500 })!;
    expect(capped.commands).toHaveLength(2);
    expect(capped.stats.truncated).toBe(true);
  });
});
