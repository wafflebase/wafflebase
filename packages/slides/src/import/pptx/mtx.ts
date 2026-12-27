/**
 * MicroType Express, how PowerPoint packs the fonts it embeds
 * (https://www.w3.org/Submission/MTX/). Three LZCOMP streams hold a TrueType
 * file with a compact `glyf` table, the values its glyph programs push, and the
 * programs themselves.
 */

/** Longest file or stream we unpack. A stream states its length in 24 bits. */
const MAX_BYTES = 32 * 1024 * 1024;
/** Preloaded history: every pair of a byte below 32 and one below 96, and four of each byte. */
const PRELOAD = 2 * 32 * 96 + 4 * 256;

/** The TrueType file in `data`, or `null` when it is broken. Untrusted. */
export function unpackMtx(data: Uint8Array): Uint8Array | null {
  try {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const u24 = (at: number): number => (view.getUint16(at) << 8) | view.getUint8(at + 2);
    // Byte 1 has the compressor's window, which only saves it memory.
    const bounds = [10, u24(4), u24(7), data.length];
    if (bounds.some((b, i) => i > 0 && b < bounds[i - 1])) return null;
    const version = view.getUint8(0);
    const [tables, pushed, code] = [0, 1, 2].map((i) =>
      bounds[i] === bounds[i + 1] ? new Uint8Array(0) : unpackLz(data.subarray(bounds[i], bounds[i + 1]), version),
    );
    const rebuild = (lenient: boolean) => rebuildFont(tables, new Reader(pushed), new Reader(code), lenient);
    // As the format says first: only a font that does not add up is read leniently.
    return orNull(() => rebuild(false)) ?? rebuild(true);
  } catch {
    // It reads outside itself, or is over a limit.
    return null;
  }
}

function orNull<T>(read: () => T | null): T | null {
  try {
    return read();
  } catch {
    return null;
  }
}

// --- LZCOMP ---

class BitReader {
  private at = 0;
  constructor(private readonly bytes: Uint8Array) {}
  bit(): number {
    const byte = this.at >> 3;
    if (byte >= this.bytes.length) throw new RangeError('font cut short');
    return (this.bytes[byte] >> (7 - (this.at++ & 7))) & 1;
  }
  bits(count: number): number {
    let v = 0;
    for (let i = 0; i < count; i++) v = v * 2 + this.bit();
    return v;
  }
}

/** An adaptive Huffman code: the more a symbol was used, the shorter it is. */
class Huffman {
  private readonly up: Int32Array;
  private readonly left: Int32Array;
  private readonly right: Int32Array;
  /** The symbol of a leaf, or -1. */
  private readonly symbol: Int32Array;
  private readonly weight: Uint32Array;

  constructor(private readonly input: BitReader, range: number) {
    const nodes = range * 2;
    [this.up, this.left, this.right, this.symbol] = [0, 0, 0, 0].map(() => new Int32Array(nodes).fill(-1));
    this.weight = new Uint32Array(nodes).fill(1);
    // Node 1 is the root, and nodes stand in order of falling weight.
    for (let i = nodes - 1; i > 0; i--) {
      this.up[i] = i >> 1;
      if (i >= range) this.symbol[i] = i - range;
      else {
        [this.left[i], this.right[i]] = [i * 2, i * 2 + 1];
        this.weight[i] = this.weight[i * 2] + this.weight[i * 2 + 1];
      }
    }
    // What the compressor expects to be used, told in advance.
    if (range > 256 && range < 512) {
      this.use(this.leaf(256));
      this.use(this.leaf(257));
      for (let i = 0; i < 12; i++) this.use(this.leaf(range - 3));
      for (let i = 0; i < 6; i++) this.use(this.leaf(range - 2));
    } else {
      for (let pass = 0; pass < 2; pass++) for (let i = 0; i < range; i++) this.use(this.leaf(i));
    }
  }

  private leaf(symbol: number): number {
    return this.symbol.indexOf(symbol);
  }

  read(): number {
    let node = 1;
    while (this.symbol[node] < 0) node = this.input.bit() ? this.right[node] : this.left[node];
    const symbol = this.symbol[node];
    this.use(node);
    return symbol;
  }

  private use(node: number): void {
    const { weight } = this;
    let a = node;
    for (; a !== 1; a = this.up[a]) {
      const own = weight[a];
      let b = a;
      while (b > 1 && weight[b - 1] === own) b--;
      if (b > 1 && b !== a) {
        this.swap(a, b);
        a = b;
      }
      weight[a] = own + 1;
    }
    weight[1]++;
  }

  private swap(a: number, b: number): void {
    for (const list of [this.left, this.right, this.symbol]) [list[a], list[b]] = [list[b], list[a]];
    for (const node of [a, b]) {
      if (this.symbol[node] < 0) this.up[this.left[node]] = this.up[this.right[node]] = node;
    }
  }
}

function unpackLz(bytes: Uint8Array, version: number): Uint8Array {
  const input = new BitReader(bytes);
  const runs = version !== 1 && input.bit() === 1;
  const distances = new Huffman(input, 8);
  const lengths = new Huffman(input, 8);
  const size = input.bits(24);
  let ranges = 1;
  while (8 ** ranges < size) ranges++;
  const dup = 256 + 8 * ranges;
  const symbols = new Huffman(input, dup + 3);

  const out = new Uint8Array(PRELOAD + size);
  let at = 0;
  for (let k = 0; k < 32; k++) for (let j = 0; j < 96; j++) [out[at++], out[at++]] = [k, j];
  for (let j = 0; j < 256; j++, at += 4) out.fill(j, at, at + 4);

  while (at < out.length) {
    const symbol = symbols.read();
    if (symbol < 256) out[at++] = symbol;
    else if (symbol >= dup) {
      out[at] = out[at - 2 * (symbol - dup + 1)];
      at++;
    } else {
      // Two bits of the length at a time, and one that says there are more.
      let group = (symbol - 256) & 7;
      let length = group & 3;
      while (group & 4) {
        group = lengths.read();
        length = length * 4 + (group & 3);
        if (length > size) throw new RangeError('copy too long');
      }
      let distance = 0;
      for (let i = (symbol - 256) >> 3; i >= 0; i--) distance = distance * 8 + distances.read();
      distance++;
      length += distance >= 512 ? 3 : 2;
      const from = at - distance - length + 1;
      if (from < 0 || at + length > out.length) throw new RangeError('copy outside the font');
      for (let i = 0; i < length; i++) out[at++] = out[from + i];
    }
  }
  const unpacked = out.subarray(PRELOAD);
  return runs ? unpackRuns(unpacked) : unpacked;
}

/** The first byte marks runs: a count and a byte follow it, or 0 for itself. */
function unpackRuns(bytes: Uint8Array): Uint8Array {
  const mark = bytes[0];
  const write = (put: (value: number, count: number) => void): void => {
    for (let i = 1; i < bytes.length; i++) {
      if (bytes[i] !== mark) put(bytes[i], 1);
      else if (bytes[++i]) put(bytes[i + 1], bytes[i++]);
      else put(mark, 1);
    }
  };
  let size = 0;
  write((_, count) => (size += count));
  if (size > MAX_BYTES) throw new RangeError('font too large');
  const out = new Uint8Array(size);
  let at = 0;
  write((value, count) => out.fill(value, at, (at += count)));
  return out;
}

// --- the compact font ---

/** Big-endian values in order. Throws at the end. */
class Reader {
  at = 0;
  private readonly view: DataView;
  constructor(readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  get done(): boolean {
    return this.at === this.bytes.length;
  }
  u8 = (): number => this.view.getUint8(this.at++);
  u16 = (): number => this.view.getUint16((this.at += 2) - 2);
  i16 = (): number => this.view.getInt16((this.at += 2) - 2);
  u32 = (): number => this.view.getUint32((this.at += 4) - 4);
  take(count: number): Uint8Array {
    if (this.at + count > this.bytes.length) throw new RangeError('font cut short');
    return this.bytes.subarray(this.at, (this.at += count));
  }
  /** `255USHORT` */
  small = (): number => {
    const code = this.u8();
    return code < 253 ? code : code === 253 ? this.u16() : code === 254 ? 506 + this.u8() : 253 + this.u8();
  };
  /** `255SHORT` */
  signed = (): number => {
    let code = this.u8();
    const sign = code === 250 ? -1 : 1;
    if (sign < 0) code = this.u8();
    if (code < 250) return sign * code;
    if (code === 253) return sign * this.i16();
    if (code >= 254) return sign * ((code === 254 ? 500 : 250) + this.u8());
    throw new RangeError('unexpected code');
  };
}

class Writer {
  private bytes = new Uint8Array(1 << 16);
  length = 0;
  private room(count: number): void {
    const wanted = this.length + count;
    if (wanted > MAX_BYTES) throw new RangeError('font too large');
    if (wanted <= this.bytes.length) return;
    const grown = new Uint8Array(Math.max(wanted, this.bytes.length * 2));
    grown.set(this.bytes);
    this.bytes = grown;
  }
  u8(...values: number[]): void {
    this.room(values.length);
    for (const v of values) this.bytes[this.length++] = v;
  }
  u16(...values: number[]): void {
    for (const v of values) this.u8((v >> 8) & 255, v & 255);
  }
  put(bytes: Uint8Array): void {
    this.room(bytes.length);
    this.bytes.set(bytes, this.length);
    this.length += bytes.length;
  }
  pad(to: number): void {
    while (this.length % to) this.u8(0);
  }
  result(): Uint8Array {
    return this.bytes.slice(0, this.length);
  }
}

const HEAD_ADJUSTMENT = 8;
const HEAD_LOCA_FORMAT = 50;
/** Screen metrics no browser reads, in forms of their own; the signature no longer fits. */
const LEFT_OUT = new Set(['hdmx', 'VDMX', 'DSIG', 'loca']);

function rebuildFont(bytes: Uint8Array, pushed: Reader, code: Reader, lenient: boolean): Uint8Array | null {
  const file = new Reader(bytes);
  const magic = file.u32();
  const count = file.u16();
  file.at = 12;
  const tables = new Map<string, Uint8Array>();
  let glyphsAt = 0;
  for (let i = 0; i < count; i++) {
    const tag = String.fromCharCode(...file.take(4));
    file.at += 4;
    const [offset, length] = [file.u32(), file.u32()];
    if (tables.has(tag)) return null;
    if (tag === 'glyf') glyphsAt = offset;
    else if (LEFT_OUT.has(tag)) continue;
    // A compact table is not as long as the directory says.
    else if (tag !== 'cvt ' && offset + length > bytes.length) return null;
    tables.set(tag, bytes.subarray(offset, offset + length));
  }
  const cvt = tables.get('cvt ');
  if (cvt) tables.set('cvt ', unpackCvt(new Reader(bytes.subarray(cvt.byteOffset - bytes.byteOffset))));
  const head = tables.get('head')?.slice();
  const maxp = tables.get('maxp');
  if (!head || head.length < 54 || !maxp) return null;

  if (glyphsAt) {
    const glyphs = new Reader(bytes);
    glyphs.at = glyphsAt;
    const [glyf, loca] = [new Writer(), new Writer()];
    const total = new Reader(maxp.subarray(4)).u16();
    for (let i = 0; i <= total; i++) {
      loca.u16(glyf.length >>> 16, glyf.length);
      if (i < total) unpackGlyph(glyphs, pushed, code, glyf, lenient);
      glyf.pad(4);
    }
    // Every program found its bytes and none is left, so we read it right.
    if (!pushed.done || !code.done) return null;
    tables.set('glyf', glyf.result());
    tables.set('loca', loca.result());
    head[HEAD_LOCA_FORMAT] = 0;
    head[HEAD_LOCA_FORMAT + 1] = 1;
  }
  head.fill(0, HEAD_ADJUSTMENT, HEAD_ADJUSTMENT + 4);
  tables.set('head', head);
  return writeFont(magic, tables);
}

function writeFont(magic: number, tables: Map<string, Uint8Array>): Uint8Array {
  const entries = [...tables].sort(([a], [b]) => (a < b ? -1 : 1));
  const start = 12 + entries.length * 16;
  const size = entries.reduce((sum, [, t]) => sum + ((t.length + 3) & ~3), start);
  if (size > MAX_BYTES) throw new RangeError('font too large');
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  const sum = (from: number, to: number): number => {
    let n = 0;
    for (let i = from; i < to; i += 4) n = (n + view.getUint32(i)) >>> 0;
    return n;
  };
  const selector = Math.floor(Math.log2(entries.length));
  view.setUint32(0, magic);
  [entries.length, 16 << selector, selector, entries.length * 16 - (16 << selector)].forEach((v, i) =>
    view.setUint16(4 + i * 2, v),
  );
  let at = start;
  let headAt = 0;
  entries.forEach(([tag, bytes], i) => {
    const record = 12 + i * 16;
    out.set(bytes, at);
    const end = at + ((bytes.length + 3) & ~3);
    for (let c = 0; c < 4; c++) out[record + c] = tag.charCodeAt(c);
    [sum(at, end), at, bytes.length].forEach((v, k) => view.setUint32(record + 4 + k * 4, v));
    if (tag === 'head') headAt = at;
    at = end;
  });
  view.setUint32(headAt + HEAD_ADJUSTMENT, (0xb1b0afba - sum(0, size)) >>> 0);
  return out;
}

/** Each value as its difference from the one before. */
function unpackCvt(cvt: Reader): Uint8Array {
  const out = new Writer();
  let value = 0;
  for (let i = cvt.u16(); i > 0; i--) {
    const code = cvt.u8();
    value +=
      code < 238 ? code
      : code === 238 ? cvt.i16()
      : code < 248 ? -((code - 239) * 238 + cvt.u8())
      : (code - 247) * 238 + cvt.u8();
    out.u16(value);
  }
  return out.result();
}

const BOXED = 0x7fff;
const COMPOSITE = { words: 0x1, scale: 0x8, more: 0x20, xyScale: 0x40, twoByTwo: 0x80, program: 0x100 } as const;

function unpackGlyph(glyphs: Reader, pushed: Reader, code: Reader, out: Writer, lenient: boolean): void {
  let contours = glyphs.i16();
  if (contours === 0) return;
  if (contours < 0) {
    out.u16(contours);
    out.put(glyphs.take(8));
    let flags: number = COMPOSITE.more;
    while (flags & COMPOSITE.more) {
      flags = glyphs.u16();
      out.u16(flags);
      const { words, scale, xyScale, twoByTwo } = COMPOSITE;
      const turn = flags & scale ? 2 : flags & xyScale ? 4 : flags & twoByTwo ? 8 : 0;
      out.put(glyphs.take(2 + (flags & words ? 4 : 2) + turn));
    }
    if (flags & COMPOSITE.program) {
      if (lenient && startsGlyph(glyphs)) out.u16(0);
      else writeProgram(glyphs, pushed, code, out);
    }
    return;
  }
  const boxed = contours === BOXED;
  if (boxed) contours = glyphs.i16();
  if (contours < 0) throw new RangeError('broken glyph');
  const box = boxed ? [glyphs.i16(), glyphs.i16(), glyphs.i16(), glyphs.i16()] : undefined;
  const ends: number[] = [];
  for (let i = 0; i < contours; i++) ends.push((ends[i - 1] ?? 0) + glyphs.small());
  const count = contours ? ends[contours - 1] + 1 : 0;
  if (count > 0xffff) throw new RangeError('broken glyph');
  const flags = glyphs.take(count);
  const points = Array.from(flags, (flag) => readStep(glyphs, flag & 0x7f));
  // The compact glyph has its program last, TrueType has it before the points.
  const program = new Writer();
  writeProgram(glyphs, pushed, code, program);

  let [x, y] = [0, 0];
  const bounds = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [dx, dy] of points) {
    [x, y] = [x + dx, y + dy];
    [bounds[0], bounds[1]] = [Math.min(bounds[0], x), Math.min(bounds[1], y)];
    [bounds[2], bounds[3]] = [Math.max(bounds[2], x), Math.max(bounds[3], y)];
  }
  out.u16(contours, ...(box ?? (count ? bounds : [0, 0, 0, 0])), ...ends);
  out.put(program.result());
  // Bit 0 is a point on the curve; 1 and 2 a short step, 4 and 5 its sign or none.
  points.forEach(([dx, dy], i) => {
    const bits = (d: number, short: number, same: number): number =>
      d === 0 ? same : Math.abs(d) < 256 ? short | (d > 0 ? same : 0) : 0;
    out.u8((flags[i] & 0x80 ? 0 : 1) | bits(dx, 2, 16) | bits(dy, 4, 32));
  });
  for (const axis of [0, 1]) {
    for (const point of points) {
      const d = point[axis];
      if (Math.abs(d) >= 256) out.u16(d);
      else if (d !== 0) out.u8(Math.abs(d));
    }
  }
}

/**
 * Most contours that tell a glyph from a program. A guess: a program that pushes
 * nothing starts with a 0 too, but nearly always has more code than this. A
 * wrong one leaves values or code over, which refuses the font.
 */
const FEW_CONTOURS = 8;

/**
 * Whether a glyph comes next where a composite's program should be. A font may
 * flag a program its glyph does not have, and the compressor then stores none.
 */
function startsGlyph(glyphs: Reader): boolean {
  const contours = glyphs.i16();
  glyphs.at -= 2;
  return contours === -1 || contours === BOXED || (contours >= 0 && contours <= FEW_CONTOURS);
}

/** The step to the next point, whose form `kind` numbers (5.11). */
function readStep(glyphs: Reader, kind: number): readonly [dx: number, dy: number] {
  const x = kind & 1 ? 1 : -1;
  const y = kind & 2 ? 1 : -1;
  if (kind < 10) return [0, x * (glyphs.u8() + 256 * (kind >> 1))];
  if (kind < 20) return [x * (glyphs.u8() + 256 * ((kind - 10) >> 1)), 0];
  if (kind < 84) {
    const [byte, k] = [glyphs.u8(), kind - 20];
    return [x * (1 + 16 * (k >> 4) + (byte >> 4)), y * (1 + 16 * ((k >> 2) & 3) + (byte & 15))];
  }
  if (kind < 120) {
    const k = kind - 84;
    return [x * (1 + 256 * Math.floor(k / 12) + glyphs.u8()), y * (1 + 256 * ((k % 12) >> 2) + glyphs.u8())];
  }
  if (kind < 124) {
    const [a, b, c] = glyphs.take(3);
    return [x * ((a << 4) | (b >> 4)), y * (((b & 15) << 8) | c)];
  }
  return [x * glyphs.u16(), y * glyphs.u16()];
}

/** Instructions: their length, one push of all the values, and the code after it. */
function writeProgram(glyphs: Reader, pushed: Reader, code: Reader, out: Writer): void {
  const [values, size] = [glyphs.small(), glyphs.small()];
  const push = new Writer();
  for (const { run, wide } of pushRuns(readPushed(pushed, values))) {
    // PUSHB / PUSHW for up to 8 values, NPUSHB / NPUSHW for more.
    if (run.length <= 8) push.u8((wide ? 0xb8 : 0xb0) + run.length - 1);
    else push.u8(wide ? 0x41 : 0x40, run.length);
    if (wide) push.u16(...run);
    else push.u8(...run);
  }
  out.u16(push.length + size);
  out.put(push.result());
  out.put(code.take(size));
}

/** Runs of at most 255 values that all fit a byte, or do not. */
function* pushRuns(values: number[]): Generator<{ run: number[]; wide: boolean }> {
  const wide = (v: number): boolean => v < 0 || v > 255;
  for (let i = 0; i < values.length; ) {
    let end = i + 1;
    while (end < values.length && end - i < 255 && wide(values[end]) === wide(values[i])) end++;
    yield { run: values.slice(i, end), wide: wide(values[i]) };
    i = end;
  }
}

const HOP3 = 251;
const HOP4 = 252;

function readPushed(input: Reader, count: number): number[] {
  const out: number[] = [];
  while (out.length < count) {
    const code = input.bytes[input.at];
    if (code !== HOP3 && code !== HOP4) {
      out.push(input.signed());
      continue;
    }
    // The value before the last stands between the next ones as well.
    input.at++;
    const again = out[out.length - 2];
    if (again === undefined) throw new RangeError('broken push data');
    out.push(again, input.signed(), again);
    if (code === HOP4) out.push(input.signed(), again);
  }
  if (out.length > count) throw new RangeError('broken push data');
  return out;
}
