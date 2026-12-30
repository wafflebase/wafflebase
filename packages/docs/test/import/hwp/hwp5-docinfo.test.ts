import { describe, expect, it } from 'vitest';
import {
  decodeDocInfo,
  parseBinData,
  parseBorderFill,
  parseBullet,
  parseCharShape,
  parseNumbering,
  parseParaShape,
  parseStyle,
} from '../../../src/import/hwp/hwp5/docinfo.js';
import { parseRecords, TAG } from '../../../src/import/hwp/hwp5/records.js';
import { createHwpReadContext } from '../../../src/import/hwp/index.js';
import { concatBytes, encodeRecord, faceName, idMappings, payload } from './helpers/hwp5-builder.js';

function charShapePayload(o: { attr?: number; color?: number; shade?: number; borderFill?: number; height?: number } = {}) {
  const w = payload();
  for (let i = 0; i < 7; i++) w.u16(i); // font ids
  for (let i = 0; i < 7; i++) w.u8(90 + i); // ratios
  for (let i = 0; i < 7; i++) w.i8(-i); // spacings
  for (let i = 0; i < 7; i++) w.u8(100); // rel sizes
  for (let i = 0; i < 7; i++) w.i8(0); // offsets
  w.i32(o.height ?? 1200).u32(o.attr ?? 0).i8(0).i8(0);
  w.u32(o.color ?? 0x000000ff).u32(0x0000ff00).u32(o.shade ?? 0xffffffff).u32(0xb2b2b2);
  if (o.borderFill !== undefined) w.u16(o.borderFill);
  return w.build();
}

function paraShapePayload(o: {
  attr1: number;
  attr2?: number;
  lineSpacing?: number;
  numbering?: number;
  borderFill?: number;
  v2?: [number, number];
  tail?: number;
}) {
  const w = payload().u32(o.attr1).i32(100).i32(200).i32(-300).i32(400).i32(500).i32(o.lineSpacing ?? 160);
  w.u16(0).u16(o.numbering ?? 0).u16(o.borderFill ?? 0).i16(0).i16(0).i16(0).i16(0);
  w.u32(o.attr2 ?? 0);
  if (o.v2) w.u32(o.v2[0]).u32(o.v2[1]);
  if (o.tail !== undefined) w.u32(o.tail);
  return w.build();
}

describe('HWP5 DocInfo decoding', () => {
  it('reads the tab stops of a paragraph shape, stored at twice their place', () => {
    const tabs = payload().u32(2).u32(3)
      .u32(20000).u8(1).u8(3).u16(0)
      .u32(8000).u8(0).u8(0).u16(0)
      .u32(30000).u8(9).u8(9).u16(0)
      .build();
    const shape = paraShapePayload({ attr1: 0 });
    new DataView(shape.buffer, shape.byteOffset).setUint16(28, 1, true);
    const info = decodeDocInfo(parseRecords(concatBytes([
      encodeRecord(TAG.TAB_DEF, 1, payload().u32(0).u32(0).build()),
      encodeRecord(TAG.TAB_DEF, 1, tabs),
      encodeRecord(TAG.PARA_SHAPE, 1, paraShapePayload({ attr1: 0 })),
      encodeRecord(TAG.PARA_SHAPE, 1, shape),
    ]), createHwpReadContext()));
    expect(info.paraShapes.map((ps) => ps.tabStops)).toEqual([undefined, [
      { pos: 10000, align: 'right', leader: 'dot' }, { pos: 4000, align: 'left' }, { pos: 15000, align: 'left' },
    ]]);
    // Bit 1: a tab after the last stop goes to the right edge.
    expect(info.paraShapes.map((ps) => ps.autoTabRight)).toEqual([undefined, true]);
  });

  it('reads whether lines are as high as their font', () => {
    expect([1 << 22, 0].map((attr1) => parseParaShape(paraShapePayload({ attr1 })).fontLineHeight)).toEqual([true, undefined]);
  });

  it('distributes FACE_NAME records over languages by ID_MAPPINGS counts', () => {
    const stream = concatBytes([
      encodeRecord(TAG.ID_MAPPINGS, 0, idMappings({ fonts: [2, 1, 0, 1, 1, 1, 1] })),
      encodeRecord(TAG.FACE_NAME, 1, faceName('함초롬바탕')),
      encodeRecord(TAG.FACE_NAME, 1, faceName('맑은 고딕', 'Malgun Gothic')),
      encodeRecord(TAG.FACE_NAME, 1, faceName('Arial')),
      encodeRecord(TAG.FACE_NAME, 1, faceName('MS Mincho')),
      encodeRecord(TAG.FACE_NAME, 1, faceName('Other')),
      encodeRecord(TAG.FACE_NAME, 1, faceName('Symbol')),
      encodeRecord(TAG.FACE_NAME, 1, faceName('User')),
    ]);
    const info = decodeDocInfo(parseRecords(stream, createHwpReadContext()));
    expect(info.fontFaces[0]).toEqual([{ name: '함초롬바탕' }, { name: '맑은 고딕', altName: 'Malgun Gothic' }]);
    expect(info.fontFaces[1]).toEqual([{ name: 'Arial' }]);
    expect(info.fontFaces[2]).toEqual([]);
    expect(info.fontFaces[3]).toEqual([{ name: 'MS Mincho' }]);
    expect(info.fontFaces[6]).toEqual([{ name: 'User' }]);
  });

  it('tells Hangul\'s own outline fonts from the others', () => {
    // Bits 0-1 of the attributes: 1 TrueType, 2 HFT.
    const faces = [1, 2].map((attr) => encodeRecord(TAG.FACE_NAME, 1, payload().u8(attr).hwpString('휴먼명조').build()));
    const stream = concatBytes([encodeRecord(TAG.ID_MAPPINGS, 0, idMappings({ fonts: [2, 0, 0, 0, 0, 0, 0] })), ...faces]);
    expect(decodeDocInfo(parseRecords(stream, createHwpReadContext())).fontFaces[0]).toEqual([{ name: '휴먼명조' }, { name: '휴먼명조', hft: true }]);
  });

  it('decodes border fills (interleaved lines, width ladder, solid fill)', () => {
    const w = payload().u16(0);
    w.u8(1).u8(0).u32(0x000000ff); // left: solid 0.1mm red
    w.u8(8).u8(10).u32(0x00ff0000); // right: double 1.0mm blue
    w.u8(3).u8(15).u32(0); // top: dot 5mm black
    w.u8(0).u8(1).u32(0); // bottom: none
    w.u8(0).u8(0).u32(0); // diagonal
    w.u32(1).u32(0x00336699).u32(0).i32(-1); // solid fill
    const bf = parseBorderFill(w.build());
    expect(bf.left).toEqual({ type: 'solid', widthMm: 0.1, color: '#ff0000' });
    expect(bf.right).toEqual({ type: 'double', widthMm: 1.0, color: '#0000ff' });
    expect(bf.top).toEqual({ type: 'dot', widthMm: 5.0, color: '#000000' });
    expect(bf.bottom.type).toBe('none');
    expect(bf.fillColor).toBe('#996633');

    const none = payload().u16(0).bytes(new Uint8Array(30)).u32(0).build();
    expect(parseBorderFill(none).fillColor).toBeUndefined();
  });

  it('reads the picture stretched over a cell, behind the other fills it follows', () => {
    const fill = (type: number) => payload().u16(0).bytes(new Uint8Array(30)).u32(type);
    const picture = (w: ReturnType<typeof payload>, mode = 5) => parseBorderFill(w.u8(mode).u8(0).u8(0).u8(0).u16(7).build()).fillPicture;
    expect(picture(fill(2))).toBe('7');
    expect(picture(fill(3).u32(0x00ffffff).u32(0).i32(-1))).toBe('7');
    const gradient = (colors: number) => {
      const w = fill(6).u8(1).bytes(new Uint8Array(16)).u32(colors);
      return w.bytes(new Uint8Array((colors > 2 ? 4 * colors : 0) + 4 * colors));
    };
    expect(picture(gradient(2))).toBe('7');
    expect(picture(gradient(3))).toBe('7');
    // Tiled, or cut off.
    expect(picture(fill(2), 0)).toBeUndefined();
    expect(parseBorderFill(fill(2).u8(5).build()).fillPicture).toBeUndefined();
  });

  it('reads cell diagonals from the shape bits and the diagonal line', () => {
    const fill = (attr: number, type: number) =>
      parseBorderFill(payload().u16(attr).bytes(new Uint8Array(24)).u8(type).u8(5).u32(0x00b2b2b2).u32(0).build());
    const line = { type: 'solid', widthMm: 0.3, color: '#b2b2b2' };
    expect(fill(0b010 << 2, 1).diagonal).toEqual({ line, slash: true, backSlash: false });
    expect(fill(0b010 << 5, 1).diagonal).toEqual({ line, slash: false, backSlash: true });
    expect(fill((0b010 << 2) | (0b010 << 5), 1).diagonal).toEqual({ line, slash: true, backSlash: true });
    // Several lines from one corner, or a bent one: the plain diagonal.
    for (const shape of [0b011, 0b110, 0b111]) expect(fill(shape << 2, 1).diagonal?.slash).toBe(true);
    expect(fill((0b010 << 5) | (1 << 10), 1).diagonal?.backSlash).toBe(true);
  });

  it('reads no diagonal when its line is none or its shape bits are 0', () => {
    const fill = (attr: number, type: number) =>
      parseBorderFill(payload().u16(attr).bytes(new Uint8Array(24)).u8(type).u8(5).u32(0).u32(0).build());
    expect(fill((0b010 << 2) | (0b010 << 5), 0)).not.toHaveProperty('diagonal');
    expect(fill(0, 1)).not.toHaveProperty('diagonal');
    // 3D and shadow, the bits below.
    expect(fill(0b11, 1)).not.toHaveProperty('diagonal');
    expect(fill(1 << 13, 1)).toMatchObject({ centerLine: true });
    expect(fill(1 << 13, 1)).not.toHaveProperty('diagonal');
    expect(fill(1 << 13, 0)).not.toHaveProperty('centerLine');
  });

  it('decodes char shapes including attribute bits and colors', () => {
    const attr =
      0x01 | // italic
      0x02 | // bold
      (1 << 2) | // underline bottom
      (2 << 4) | // underline shape: dot
      (1 << 8) | // outline
      (1 << 11) | // shadow
      (1 << 13) | // emboss
      (1 << 25) | // useFontSpace
      (1 << 15) | // superscript
      (1 << 18) | // strike
      (0 << 26); // strike shape solid
    const cs = parseCharShape(charShapePayload({ attr, shade: 0x0000ffff, borderFill: 3 }));
    expect(cs.fontIds).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(cs.ratios).toEqual([90, 91, 92, 93, 94, 95, 96]);
    expect(cs.spacings).toEqual([0, -1, -2, -3, -4, -5, -6]);
    expect(cs.height).toBe(1200);
    expect(cs).toMatchObject({
      italic: true,
      bold: true,
      underline: 'bottom',
      underlineShape: 'dot',
      underlineColor: '#00ff00',
      outline: true,
      shadow: true,
      emboss: true,
      useFontSpace: true,
      engrave: false,
      superscript: true,
      subscript: false,
      strike: true,
      strikeShape: 'solid',
      color: '#ff0000',
      shadeColor: '#ffff00',
      borderFillId: 2,
    });

    const plain = parseCharShape(charShapePayload({ attr: (3 << 2) | (1 << 16) | (1 << 14) }));
    expect(plain).toMatchObject({ underline: 'top', subscript: true, engrave: true, strike: false });
    expect(plain.shadeColor).toBeUndefined();
    expect(plain.borderFillId).toBeUndefined();

    // Strike bits set but shape 15 (= none) → no strike.
    expect(parseCharShape(charShapePayload({ attr: (1 << 18) | (15 << 26) })).strike).toBe(false);
    // 5.0.2.4 quirk: strike bits = 1 is not a strike.
    expect(parseCharShape(charShapePayload({ attr: 1 << 18 }), 0x05000204).strike).toBe(false);
  });

  it('decodes para shapes (align, heading, ids, margins, line spacing)', () => {
    const attr1 = (3 << 2) | (2 << 23) | (2 << 25) | (7 << 16) | (1 << 19) | 1; // center, number, level 2, fixed
    const ps = parseParaShape(paraShapePayload({ attr1, lineSpacing: 1500, numbering: 2, borderFill: 1 }));
    expect(ps).toEqual({
      align: 'center',
      marginLeft: 100,
      marginRight: 200,
      indent: -300,
      spacingBefore: 400,
      spacingAfter: 500,
      lineSpacingType: 'fixed',
      lineSpacing: 1500,
      headingType: 'number',
      headingLevel: 2,
      headingRefId: 1,
      borderFillId: 0,
      widowOrphan: true,
      keepWithNext: true,
      keepLines: true,
      pageBreakBefore: true,
    });

    // Bit 7 is the Hangul break unit; bits 5-6 beside it are the Latin one.
    expect(parseParaShape(paraShapePayload({ attr1: 1 << 7 })).breakHangul).toBe(true);
    expect(parseParaShape(paraShapePayload({ attr1: 0b11 << 5 })).breakHangul).toBeUndefined();
    // Words, hyphens, characters.
    expect([0, 1, 2].map((unit) => parseParaShape(paraShapePayload({ attr1: unit << 5 })).breakLatin))
      .toEqual([undefined, undefined, true]);

    // Bits 0-1 of the second word: letter spacing keeps one line.
    expect([0, 1, 2, 1 << 4].map((attr2) => parseParaShape(paraShapePayload({ attr1: 0, attr2 })).oneLine))
      .toEqual([undefined, true, undefined, undefined]);

    // Bits 9-15 are the minimum space, between bit 8 and the ones from 16.
    expect(parseParaShape(paraShapePayload({ attr1: (25 << 9) | (1 << 8) | (1 << 16) })).condense).toBe(25);
    expect(parseParaShape(paraShapePayload({ attr1: (1 << 8) | (1 << 16) })).condense).toBeUndefined();

    // 5.0.2.5+ line spacing field wins; tail outline level beyond attr1's 3 bits.
    const newer = parseParaShape(paraShapePayload({ attr1: (1 << 23) | (6 << 25), lineSpacing: 100, v2: [3, 2000], tail: 8 }));
    expect(newer).toMatchObject({ lineSpacingType: 'atLeast', lineSpacing: 2000, headingType: 'outline', headingLevel: 8 });
    expect(newer.headingRefId).toBeUndefined();
    expect(newer.borderFillId).toBeUndefined();

    const old = parseParaShape(paraShapePayload({ attr1: 0 }).subarray(0, 42));
    expect(old).toMatchObject({ align: 'justify', lineSpacingType: 'percent', lineSpacing: 160, headingType: 'none' });
  });

  it('decodes styles', () => {
    const data = payload().hwpString('바탕글').hwpString('Normal').u8(0).u8(1).i16(1042).u16(3).u16(4).u16(0).build();
    expect(parseStyle(data)).toEqual({ name: '바탕글', engName: 'Normal', kind: 'para', paraShapeId: 3, charShapeId: 4, nextStyleId: 1 });
    const charStyle = payload().hwpString('강조').hwpString('').u8(1).u8(0).i16(1042).u16(0).u16(7).build();
    expect(parseStyle(charStyle)).toMatchObject({ kind: 'char', charShapeId: 7 });
  });

  it('decodes numberings (7 levels, per-level starts, 5.1 extra levels)', () => {
    const level = (w: ReturnType<typeof payload>, fmt: string, numberFormat: number) =>
      w.u32(numberFormat << 5).i16(0).i16(0).u32(0xffffffff).hwpString(fmt);
    const base = () => {
      const w = payload();
      for (let i = 0; i < 7; i++) level(w, `^${i + 1}.`, i === 1 ? 8 : 0);
      return w.u16(5);
    };
    const old = parseNumbering(base().build());
    expect(old.levels).toHaveLength(7);
    expect(old.levels[0]).toEqual({ format: '^1.', numberFormat: 'digit', start: 5 });
    expect(old.levels[1]).toMatchObject({ format: '^2.', numberFormat: 'hangulSyllable', start: 1 });

    const w = base();
    for (let i = 0; i < 7; i++) w.u32(i + 10);
    const v25 = parseNumbering(w.build());
    expect(v25.levels.map((l) => l.start)).toEqual([10, 11, 12, 13, 14, 15, 16]);

    for (let i = 0; i < 3; i++) level(w, `^${i + 8})`, 2);
    for (let i = 0; i < 3; i++) w.u32(i + 20);
    const v51 = parseNumbering(w.build());
    expect(v51.levels).toHaveLength(10);
    expect(v51.levels[9]).toEqual({ format: '^10)', numberFormat: 'romanUpper', start: 22 });
  });

  it('decodes bullets', () => {
    const b = parseBullet(payload().u32(0).i16(0).i16(0).u32(2).u16(0x25a0).i32(0).u32(0).u16(0).build());
    expect(b).toEqual({ char: '■', charShapeId: 2 });
  });

  it('decodes BIN_DATA entries', () => {
    const emb = parseBinData(payload().u16(0x0001).u16(10).hwpString('PNG').build(), 1);
    expect(emb).toEqual({ id: 1, kind: 'embedding', storageId: 10, ext: 'PNG', compression: 'default' });
    const nc = parseBinData(payload().u16(0x0021).u16(2).hwpString('bmp').build(), 2);
    expect(nc.compression).toBe('none');
    const link = parseBinData(payload().u16(0x0000).hwpString('C:\\img\\a.JPG').hwpString('').build(), 3);
    expect(link).toMatchObject({ kind: 'link', ext: 'JPG', linkPath: 'C:\\img\\a.JPG' });
  });

  it('normalizes para shape margins: 2× HWPUNIT, odd values in character units', () => {
    // Stored values are twice HWPUNIT; an odd value counts characters of
    // the base style's size (10 pt → 5 HU per unit). Matches rhwp
    // `para_margin_hwpunit`: 1001 → 500 units × 5 HU = 2500 HU.
    const shape = (attr1: number, m: number[], lineSpacing: number) => {
      const w = payload().u32(attr1);
      for (const v of m) w.i32(v);
      w.i32(lineSpacing).u16(0).u16(0).u16(0).i16(0).i16(0).i16(0).i16(0).u32(0);
      return w.build();
    };
    const style = payload().hwpString('바탕글').hwpString('Normal').u8(0).u8(0).i16(1042).u16(0).u16(0).u16(0).build();
    const stream = concatBytes([
      encodeRecord(TAG.CHAR_SHAPE, 1, charShapePayload({ height: 1000 })),
      encodeRecord(TAG.PARA_SHAPE, 1, shape(0, [2000, 1001, -600, 400, 2001], 160)),
      encodeRecord(TAG.PARA_SHAPE, 1, shape(1, [0, 0, 0, 0, 0], 3000)),
      encodeRecord(TAG.STYLE, 1, style),
    ]);
    const info = decodeDocInfo(parseRecords(stream, createHwpReadContext()));
    expect(info.paraShapes[0]).toMatchObject({
      marginLeft: 1000,
      marginRight: 2500,
      indent: -300,
      spacingBefore: 200,
      spacingAfter: 5000,
      lineSpacingType: 'percent',
      lineSpacing: 160,
    });
    // Fixed line spacing is stored doubled too; percent is not.
    expect(info.paraShapes[1]).toMatchObject({ lineSpacingType: 'fixed', lineSpacing: 1500 });
  });

  it('ignores unknown records and tolerates truncated payloads', () => {
    const stream = concatBytes([
      encodeRecord(TAG.DOCUMENT_PROPERTIES, 0, new Uint8Array(26)),
      encodeRecord(TAG.CHAR_SHAPE, 1, new Uint8Array(10)),
      encodeRecord(TAG.PARA_SHAPE, 1, new Uint8Array(0)),
      encodeRecord(0x3ff, 1, new Uint8Array(4)),
    ]);
    const info = decodeDocInfo(parseRecords(stream, createHwpReadContext()));
    expect(info.charShapes).toHaveLength(1);
    expect(info.paraShapes).toHaveLength(1);
    expect(info.paraShapes[0].align).toBe('justify');
  });
});
