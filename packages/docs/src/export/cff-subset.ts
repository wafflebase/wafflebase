import fontkit from '@pdf-lib/fontkit';
import type { Fontkit } from 'pdf-lib/cjs/types/fontkit';

/**
 * A subset of an OpenType font with CFF outlines, for the Korean Noto faces.
 *
 * `@pdf-lib/fontkit` has a CFF subsetter, but it writes a subroutine index of
 * tens of thousands of entries with offsets too narrow for it ("value argument
 * is out of bounds"), and gives a glyph the private dictionary of whichever
 * font dictionary it met last. This one puts the subroutines a glyph calls into
 * the glyph itself, so none have to be written, and copies everything else of
 * the outlines as it is.
 */

/** Operators of a CFF DICT; two-byte ones have 0x0c00 added. */
const OP = {
  notice: 1, fontBBox: 5, charset: 15, charStrings: 17, privateDict: 18, subrs: 19,
  fontMatrix: 0x0c07, ros: 0x0c1e, cidCount: 0x0c22, fdArray: 0x0c24, fdSelect: 0x0c25,
};

/** The first string number that is not one of the standard strings. */
const FIRST_CUSTOM_SID = 391;
/** Calls nest at most this deep (Type 2 charstring format, appendix B). */
const MAX_SUBR_DEPTH = 10;
/** Most bytes of one glyph, which the format bounds at 65,535. */
const MAX_CHAR_STRING = 65_535;

type Dict = Map<number, Uint8Array>;

interface FontDict {
  dict: Dict;
  privateDict: Dict;
  subrs: Uint8Array[];
}

/** The parts of a CFF table that a subset is made of. */
interface CffTable {
  name: Uint8Array;
  top: Dict;
  notice?: Uint8Array;
  globalSubrs: Uint8Array[];
  charStrings: Uint8Array[];
  fontDicts: FontDict[];
  fontDictOf: (gid: number) => number;
}

/** The `CFF ` table of an OpenType file, or `undefined` when it has none. */
function cffTableOf(data: Uint8Array): Uint8Array | undefined {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (data.length < 12 || view.getUint32(0) !== 0x4f54544f /* OTTO */) return undefined;
  for (let i = 0, at = 12; i < view.getUint16(4) && at + 16 <= data.length; i++, at += 16) {
    if (view.getUint32(at) === 0x43464620 /* 'CFF ' */) {
      return data.subarray(view.getUint32(at + 8), view.getUint32(at + 8) + view.getUint32(at + 12));
    }
  }
  return undefined;
}

function uint(bytes: Uint8Array, at: number, size: number): number {
  let value = 0;
  for (let i = 0; i < size; i++) value = value * 256 + bytes[at + i];
  return value;
}

function readIndex(bytes: Uint8Array, at: number): { items: Uint8Array[]; end: number } {
  const count = uint(bytes, at, 2);
  if (count === 0) return { items: [], end: at + 2 };
  const offSize = bytes[at + 2];
  const base = at + 2 + (count + 1) * offSize;
  const offset = (i: number) => base + uint(bytes, at + 3 + i * offSize, offSize);
  const items = Array.from({ length: count }, (_, i) => bytes.subarray(offset(i), offset(i + 1)));
  return { items, end: offset(count) };
}

/** Bytes a number takes in a DICT, from the first one. */
function dictNumberLength(bytes: Uint8Array, at: number): number {
  const b0 = bytes[at];
  if (b0 === 28) return 3;
  if (b0 === 29) return 5;
  if (b0 === 30) {
    let end = at + 1;
    while (end < bytes.length && (bytes[end] & 0xf) !== 0xf && bytes[end] >> 4 !== 0xf) end++;
    return end + 1 - at;
  }
  return b0 >= 247 ? 2 : 1;
}

/** Operands stay encoded: a subset copies most of them. */
function readDict(bytes: Uint8Array): Dict {
  const dict: Dict = new Map();
  for (let at = 0, start = 0; at < bytes.length;) {
    if (bytes[at] > 21) {
      at += dictNumberLength(bytes, at);
      continue;
    }
    const operands = bytes.subarray(start, at);
    const op = bytes[at] === 12 ? 0x0c00 + bytes[at + 1] : bytes[at];
    dict.set(op, operands);
    at += op >= 0x0c00 ? 2 : 1;
    start = at;
  }
  return dict;
}

/** The whole-number operands of `op`; offsets, sizes and string numbers. */
function dictInts(dict: Dict, op: number): number[] {
  const bytes = dict.get(op) ?? new Uint8Array();
  const out: number[] = [];
  for (let at = 0; at < bytes.length; at += dictNumberLength(bytes, at)) {
    const b0 = bytes[at];
    if (b0 === 28) out.push((uint(bytes, at + 1, 2) << 16) >> 16);
    else if (b0 === 29) out.push(uint(bytes, at + 1, 4) | 0);
    else if (b0 <= 246) out.push(b0 - 139);
    else if (b0 <= 250) out.push((b0 - 247) * 256 + bytes[at + 1] + 108);
    else out.push(-(b0 - 251) * 256 - bytes[at + 1] - 108);
  }
  return out;
}

function readFontDictSelector(cff: Uint8Array, at: number): (gid: number) => number {
  if (cff[at] === 0) return (gid) => cff[at + 1 + gid];
  if (cff[at] !== 3) throw new Error(`CFF: FDSelect format ${cff[at]}`);
  const count = uint(cff, at + 1, 2);
  return (gid) => {
    let low = 0;
    let high = count - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (uint(cff, at + 3 + middle * 3, 2) <= gid) low = middle;
      else high = middle - 1;
    }
    return cff[at + 5 + low * 3];
  };
}

function readCff(cff: Uint8Array): CffTable {
  const names = readIndex(cff, cff[2]);
  const tops = readIndex(cff, names.end);
  const strings = readIndex(cff, tops.end);
  const top = readDict(tops.items[0]);
  const fontDict = (dict: Dict): FontDict => {
    const [size = 0, offset = 0] = dictInts(dict, OP.privateDict);
    const privateDict = readDict(cff.subarray(offset, offset + size));
    const [subrs] = dictInts(privateDict, OP.subrs);
    return { dict, privateDict, subrs: subrs === undefined ? [] : readIndex(cff, offset + subrs).items };
  };
  const isCid = top.has(OP.ros);
  const [noticeSid] = dictInts(top, OP.notice);
  return {
    name: names.items[0],
    top,
    notice: noticeSid === undefined ? undefined : strings.items[noticeSid - FIRST_CUSTOM_SID],
    globalSubrs: readIndex(cff, strings.end).items,
    charStrings: readIndex(cff, dictInts(top, OP.charStrings)[0]).items,
    fontDicts: isCid
      ? readIndex(cff, dictInts(top, OP.fdArray)[0]).items.map((item) => fontDict(readDict(item)))
      : [fontDict(new Map([[OP.privateDict, top.get(OP.privateDict) ?? new Uint8Array()]]))],
    fontDictOf: isCid ? readFontDictSelector(cff, dictInts(top, OP.fdSelect)[0]) : () => 0,
  };
}

/** What is added to the number a charstring calls a subroutine by. */
const subrBias = (subrs: Uint8Array[]) => (subrs.length < 1240 ? 107 : subrs.length < 33900 ? 1131 : 32768);

/**
 * A charstring with the subroutines it calls written out in place. Hints are
 * counted because a hint mask is followed by one bit for each of them.
 */
export function flattenCharString(code: Uint8Array, globalSubrs: Uint8Array[], localSubrs: Uint8Array[]): Uint8Array {
  const out: number[] = [];
  /** Where in `out` each number on the stack starts. */
  let stack: number[] = [];
  let hints = 0;
  let ended = false;

  const run = (bytes: Uint8Array, depth: number): void => {
    if (depth > MAX_SUBR_DEPTH) throw new Error('CFF: subroutines nest too deep');
    let at = 0;
    const copy = (length: number) => {
      for (let i = 0; i < length; i++) out.push(bytes[at + i]);
      at += length;
    };
    while (at < bytes.length && !ended) {
      // Subroutines that call each other several times over double at each depth.
      if (out.length > MAX_CHAR_STRING) throw new Error('CFF: glyph too long');
      const b0 = bytes[at];
      if (b0 >= 32 || b0 === 28) {
        stack.push(out.length);
        copy(b0 === 255 ? 5 : b0 === 28 ? 3 : b0 >= 247 ? 2 : 1);
        continue;
      }
      if (b0 === 11) return;
      if (b0 === 10 || b0 === 29) {
        const subrs = b0 === 10 ? localSubrs : globalSubrs;
        const start = stack.pop();
        const subr = start === undefined ? undefined : subrs[charStringInt(out, start) + subrBias(subrs)];
        if (!subr) throw new Error('CFF: call of a missing subroutine');
        out.length = start!;
        at++;
        run(subr, depth + 1);
        continue;
      }
      if (b0 === 12) {
        // Flex takes the whole stack; arithmetic leaves numbers no call can
        // be read from, so a call after it fails above.
        copy(2);
        stack = [];
        continue;
      }
      // hstem, vstem, hstemhm, vstemhm; a mask may follow its vstems unnamed.
      if (b0 === 1 || b0 === 3 || b0 === 18 || b0 === 23 || b0 === 19 || b0 === 20) hints += stack.length >> 1;
      stack = [];
      copy(b0 === 19 || b0 === 20 ? 1 + ((hints + 7) >> 3) : 1);
      if (b0 === 14) ended = true;
    }
  };
  run(code, 0);
  return Uint8Array.from(out);
}

/** The number that ends `out`, from where it starts. */
function charStringInt(out: number[], start: number): number {
  const b0 = out[start];
  if (b0 === 28) return ((out[start + 1] << 24) >> 16) | out[start + 2];
  if (b0 === 255) throw new Error('CFF: subroutine called by a fraction');
  if (b0 <= 246) return b0 - 139;
  if (b0 <= 250) return (b0 - 247) * 256 + out[start + 1] + 108;
  return -(b0 - 251) * 256 - out[start + 1] - 108;
}

function concat(parts: ReadonlyArray<ArrayLike<number>>): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const bigEndian = (value: number, size: number) =>
  Array.from({ length: size }, (_, i) => Math.floor(value / 256 ** (size - 1 - i)) % 256);

function writeIndex(items: ReadonlyArray<Uint8Array>): Uint8Array {
  if (items.length === 0) return Uint8Array.of(0, 0);
  const total = items.reduce((sum, item) => sum + item.length, 1);
  const offSize = total < 0x100 ? 1 : total < 0x10000 ? 2 : total < 0x1000000 ? 3 : 4;
  const offsets: number[] = [];
  let at = 1;
  for (const item of items) {
    offsets.push(...bigEndian(at, offSize));
    at += item.length;
  }
  offsets.push(...bigEndian(at, offSize));
  return concat([bigEndian(items.length, 2), [offSize], offsets, ...items]);
}

/** Always five bytes, so a DICT has its size before its offsets are known. */
const dictInt = (value: number) => [29, ...bigEndian(value >>> 0, 4)];

const writeDict = (entries: ReadonlyArray<[number, ArrayLike<number>]>) =>
  concat(entries.flatMap(([op, operands]) => [operands, op >= 0x0c00 ? [12, op & 0xff] : [op]]));

const copied = (dict: Dict, ...ops: number[]): [number, Uint8Array][] =>
  ops.flatMap((op) => (dict.has(op) ? [[op, dict.get(op)!] as [number, Uint8Array]] : []));

/** Glyph `gid` of `font` with nothing to call. */
const flatGlyph = (font: CffTable, gid: number) =>
  flattenCharString(font.charStrings[gid], font.globalSubrs, font.fontDicts[font.fontDictOf(gid)].subrs);

/** A CID-keyed CFF font of `glyphs`, by their number in `font`; their CIDs are their places in the list. */
function writeSubset(font: CffTable, glyphs: ReadonlyMap<number, Uint8Array>): Uint8Array {
  const gids = [...glyphs.keys()];
  const usedDicts = [...new Set(gids.map(font.fontDictOf))];
  const charStrings = writeIndex([...glyphs.values()]);
  // One range of the second format: every CID after 0, in order.
  const charset = gids.length > 1 ? [2, ...bigEndian(1, 2), ...bigEndian(gids.length - 2, 2)] : [0];
  const fdSelect = [0, ...gids.map((gid) => usedDicts.indexOf(font.fontDictOf(gid)))];
  const privates = usedDicts.map((fd) =>
    writeDict([...font.fontDicts[fd].privateDict].filter(([op]) => op !== OP.subrs)));

  const head = concat([[1, 0, 4, 4], writeIndex([font.name])]);
  const text = (value: string) => Uint8Array.from(value, (c) => c.charCodeAt(0));
  const strings = writeIndex([text('Adobe'), text('Identity'), ...(font.notice ? [font.notice] : [])]);
  const noSubrs = writeIndex([]);
  const build = (offsets: { charset: number; fdSelect: number; charStrings: number; fdArray: number }) =>
    writeIndex([writeDict([
      [OP.ros, [...dictInt(FIRST_CUSTOM_SID), ...dictInt(FIRST_CUSTOM_SID + 1), ...dictInt(0)]],
      ...(font.notice ? [[OP.notice, dictInt(FIRST_CUSTOM_SID + 2)] as [number, number[]]] : []),
      ...copied(font.top, OP.fontMatrix, OP.fontBBox),
      [OP.cidCount, dictInt(gids.length)],
      [OP.charset, dictInt(offsets.charset)],
      [OP.charStrings, dictInt(offsets.charStrings)],
      [OP.fdSelect, dictInt(offsets.fdSelect)],
      [OP.fdArray, dictInt(offsets.fdArray)],
    ])]);

  const topSize = build({ charset: 0, fdSelect: 0, charStrings: 0, fdArray: 0 }).length;
  const charsetAt = head.length + topSize + strings.length + noSubrs.length;
  const fdSelectAt = charsetAt + charset.length;
  const charStringsAt = fdSelectAt + fdSelect.length;
  let privateAt = charStringsAt + charStrings.length;
  const fontDicts = usedDicts.map((fd, i) => {
    const dict = writeDict([
      ...copied(font.fontDicts[fd].dict, OP.fontMatrix),
      [OP.privateDict, [...dictInt(privates[i].length), ...dictInt(privateAt)]],
    ]);
    privateAt += privates[i].length;
    return dict;
  });
  const top = build({ charset: charsetAt, fdSelect: fdSelectAt, charStrings: charStringsAt, fdArray: privateAt });
  return concat([head, top, strings, noSubrs, charset, fdSelect, charStrings, ...privates, writeIndex(fontDicts)]);
}

/**
 * Collects the glyphs a document draws; the shape pdf-lib asks of a subset.
 * Throws for a font it can not read.
 */
export class CffSubset {
  /** Read by pdf-lib: the embedded font program is a bare CFF table. */
  readonly cff = true;
  private readonly font: CffTable;
  private readonly glyphs: Map<number, Uint8Array>;
  private readonly ids = new Map([[0, 0]]);

  constructor(cff: Uint8Array) {
    this.font = readCff(cff);
    this.glyphs = new Map([[0, flatGlyph(this.font, 0)]]);
  }

  /** The glyph's number in the subset: 0, the missing glyph, for one that can not be written. */
  includeGlyph(glyph: number | { id: number }): number {
    const gid = typeof glyph === 'number' ? glyph : glyph.id;
    let id = this.ids.get(gid);
    if (id === undefined) {
      try {
        const flat = flatGlyph(this.font, gid);
        id = this.glyphs.size;
        this.glyphs.set(gid, flat);
      } catch {
        id = 0;
      }
      this.ids.set(gid, id);
    }
    return id;
  }

  encode(): Uint8Array {
    return writeSubset(this.font, this.glyphs);
  }

  encodeStream() {
    return streamOf(() => this.encode());
  }
}

/** All of `encode` at once, by the events of a stream, which is how pdf-lib reads a font. */
function streamOf(encode: () => Uint8Array) {
  const stream = {
    on: (event: string, listener: (bytes?: Uint8Array) => void) => {
      if (event === 'data') listener(encode());
      else if (event === 'end') listener();
      return stream;
    },
  };
  return stream;
}

/** A subset of the CFF table `cff`, or all of it where it can not be read: a large PDF, not a failed one. */
function subsetOf(cff: Uint8Array) {
  try {
    return new CffSubset(cff);
  } catch {
    return {
      cff: true,
      includeGlyph: (glyph: number | { id: number }) => (typeof glyph === 'number' ? glyph : glyph.id),
      encode: () => cff,
      encodeStream: () => streamOf(() => cff),
    };
  }
}

/** What fontkit's subset of a TrueType font keeps while it is written. */
interface TrueTypeSubset {
  loca: { version?: number };
  _addGlyph(gid: number): number;
}

/**
 * Fontkit writes the offsets of glyphs halved, which takes a byte off those
 * after a glyph of odd length, and they are not drawn. So they are written whole.
 */
function wholeOffsets<T>(subset: T): T {
  const own = subset as unknown as TrueTypeSubset;
  const add = own._addGlyph;
  own._addGlyph = function (this: TrueTypeSubset, gid) {
    this.loca.version = 1;
    return add.call(this, gid);
  };
  return subset;
}

/**
 * Fontkit for `PDFDocument.registerFontkit`, with this subsetter for CFF fonts.
 * The glyphs of the keys of `readAs` are copied and searched as its values.
 */
export const subsettingFontkit = ({ readAs = {} }: { readAs?: Record<string, string> } = {}) => ({
  create(data: Uint8Array, postscriptName?: string) {
    const font = fontkit.create(data, postscriptName);
    for (const [drawn, stored] of Object.entries(readAs)) {
      // Fontkit hands out one object per glyph, and pdf-lib reads its text there.
      const glyph = font.glyphForCodePoint(drawn.codePointAt(0)!);
      if (glyph.id !== 0) glyph.codePoints = [stored.codePointAt(0)!];
    }
    const cff = cffTableOf(data);
    const createSubset = font.createSubset.bind(font);
    font.createSubset = () => (cff ? subsetOf(cff) as unknown as ReturnType<typeof createSubset> : wholeOffsets(createSubset()));
    return font;
  },
}) as Fontkit;
