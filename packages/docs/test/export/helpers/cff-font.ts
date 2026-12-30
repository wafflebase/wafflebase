/** Bytes of a small CID-keyed OpenType font with CFF outlines, made here. */

const be = (value: number, size: number) => Array.from({ length: size }, (_, i) => (value >>> (8 * (size - 1 - i))) & 0xff);
const text = (value: string) => Array.from(value, (c) => c.charCodeAt(0));
const int = (value: number) => [29, ...be(value, 4)];

const index = (items: number[][]): number[] => {
  if (items.length === 0) return [0, 0];
  let at = 1;
  const offsets = [at, ...items.map((item) => (at += item.length))];
  return [...be(items.length, 2), 2, ...offsets.flatMap((offset) => be(offset, 2)), ...items.flat()];
};

/** A number of a charstring, from -107 to 107. */
const n = (value: number) => value + 139;
const [HSTEMHM, HINTMASK, RMOVETO, HLINETO, VLINETO, CALLSUBR, CALLGSUBR, RETURN, ENDCHAR] =
  [18, 19, 21, 6, 7, 10, 29, 11, 14];
/** What a short list of subroutines numbers its first one. */
const FIRST = n(-107);
const box = (width: number, height: number) => [n(width), HLINETO, n(height), VLINETO, n(-width), HLINETO, RETURN];

/** The mask byte of `C` is the number of `callsubr`, to tell it from one. */
export const HINT_MASK = CALLSUBR;
export const CHAR_STRINGS = [
  [ENDCHAR],
  // A and C are of the first font dictionary, B between them of the second.
  [n(10), n(10), RMOVETO, FIRST, CALLSUBR, ENDCHAR],
  [n(10), n(10), RMOVETO, FIRST, CALLSUBR, ENDCHAR],
  [n(0), n(20), HSTEMHM, n(0), n(20), HINTMASK, HINT_MASK, n(10), n(10), RMOVETO, FIRST, CALLGSUBR, FIRST, CALLSUBR, ENDCHAR],
];
export const LOCAL_SUBRS = [[box(100, 100)], [box(50, 70)]];
export const GLOBAL_SUBRS = [box(30, 40)];

function cffTable(): number[] {
  const head = [1, 0, 4, 2, ...index([text('TestCff')])];
  const strings = [...index([text('Adobe'), text('Identity')]), ...index(GLOBAL_SUBRS)];
  const top = (charStrings: number, fdArray: number, fdSelect: number) => index([[
    ...int(391), ...int(392), ...int(0), 12, 30,
    ...int(charStrings), 17, ...int(fdArray), 12, 36, ...int(fdSelect), 12, 37,
  ]]);
  const fdSelect = [0, 0, 0, 1, 0];
  const charStrings = index(CHAR_STRINGS);
  const fdSelectAt = head.length + top(0, 0, 0).length + strings.length;
  const charStringsAt = fdSelectAt + fdSelect.length;
  let at = charStringsAt + charStrings.length;
  const privates: number[] = [];
  const fontDicts = LOCAL_SUBRS.map((subrs) => {
    const dict = [...int(6), 19];
    const fontDict = [...int(dict.length), ...int(at), 18];
    const bytes = [...dict, ...index(subrs)];
    privates.push(...bytes);
    at += bytes.length;
    return fontDict;
  });
  return [...head, ...top(charStringsAt, at, fdSelectAt), ...strings, ...fdSelect, ...charStrings, ...privates, ...index(fontDicts)];
}

/** An OpenType file of `cff`, with `chars` for its glyphs from the second on. */
export function openType(cff: ArrayLike<number> = cffTable(), chars = 'ABC'): Uint8Array {
  const count = chars.length + 1;
  const groups = Array.from(chars, (char, i) => [char.codePointAt(0)!, i + 1]).sort(([a], [b]) => a - b)
    .map(([code, gid]) => [...be(code, 4), ...be(code, 4), ...be(gid, 4)]);
  const os2 = [...be(3, 2), ...new Array<number>(94).fill(0)];
  const tables: Record<string, number[]> = {
    'CFF ': Array.from(cff),
    'OS/2': os2,
    cmap: [0, 0, 0, 1, 0, 3, 0, 10, ...be(12, 4), 0, 12, 0, 0, ...be(16 + 12 * groups.length, 4), ...be(0, 4), ...be(groups.length, 4), ...groups.flat()],
    head: [0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x5f, 0x0f, 0x3c, 0xf5, 0, 0, ...be(1000, 2), ...new Array<number>(34).fill(0)],
    hhea: [0, 1, 0, 0, ...be(800, 2), ...be(-200, 2), ...new Array<number>(26).fill(0), ...be(count, 2)],
    hmtx: Array.from({ length: count }, () => [...be(500, 2), 0, 0]).flat(),
    maxp: [0, 0, 0x50, 0, ...be(count, 2)],
    name: [0, 0, 0, 1, 0, 18, 0, 3, 0, 1, 4, 9, 0, 6, 0, 14, 0, 0, ...text('TestCff').flatMap((c) => [0, c])],
    post: [0, 3, 0, 0, ...new Array<number>(28).fill(0)],
  };
  const tags = Object.keys(tables);
  let at = 12 + 16 * tags.length;
  const directory: number[] = [];
  const body: number[] = [];
  for (const tag of tags) {
    const bytes = tables[tag];
    directory.push(...text(tag), 0, 0, 0, 0, ...be(at, 4), ...be(bytes.length, 4));
    const padded = [...bytes, ...new Array<number>(-bytes.length & 3).fill(0)];
    body.push(...padded);
    at += padded.length;
  }
  return Uint8Array.from([...text('OTTO'), ...be(tags.length, 2), 0, 0, 0, 0, 0, 0, ...directory, ...body]);
}
