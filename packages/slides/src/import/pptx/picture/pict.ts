import { createBitmap, encodedPicture, type Bitmap, type Picture } from './bitmap';
import { cropPicture, MAX_RECORDS, type Drawing } from './emf';
import { CLIP, Gdi, type Brush, type Matrix, type Point, type Rect } from './gdi';
import { pictStart } from './sniff';

/**
 * Plays a QuickDraw picture (Inside Macintosh: Imaging With QuickDraw, appendix
 * A), the metafile of the classic Mac, versions 1 and 2, into an SVG. The
 * drawing goes through the GDI writer: QuickDraw's verbs are its brush and pen.
 */

/** Rectangles all regions of a file may come to. */
const MAX_REGION_RECTS = 100_000;
const MAX_TEXT = 255;

/** The colors of QuickDraw's eight-color days. */
const OLD_COLORS = new Map([
  [33, '#000000'], [30, '#ffffff'], [205, '#ff0000'], [341, '#00ff00'],
  [409, '#0000ff'], [273, '#00ffff'], [137, '#ff00ff'], [69, '#ffff00'],
]);
/** Fonts by their resource number, where the picture does not name them. */
const FONTS = new Map([
  [2, 'New York'], [3, 'Geneva'], [4, 'Monaco'], [16, 'Palatino'],
  [20, 'Times'], [21, 'Helvetica'], [22, 'Courier'], [23, 'Symbol'],
]);

/** The bits of a pattern, or a picture of its own colors. */
type Pattern = Uint8Array | Bitmap | string;
const SOLID = new Uint8Array(8).fill(255);
const NONE: Brush = { type: 'brush' };
const NO_PEN = { type: 'pen', color: '#000000', width: 0, style: 5 } as const;

export async function playPict(file: Uint8Array): Promise<Drawing | undefined> {
  const start = pictStart(file);
  if (start === undefined) return undefined;
  const player = new PictPlayer(new DataView(file.buffer, file.byteOffset + start, file.length - start));
  player.play();
  const svg = await player.gdi?.finish();
  return svg === undefined ? undefined : { svg, unsupported: player.gdi.unsupported };
}

class PictPlayer {
  gdi: Gdi;
  private at = 0;
  private readonly wide: boolean;
  private readonly fonts = new Map(FONTS);
  private regionRects = 0;

  private fore = '#000000';
  private back = '#ffffff';
  private penSize: Point = [1, 1];
  private penMode = 8;
  private readonly patterns: { pen: Pattern; fill: Pattern; back: Pattern } = {
    pen: SOLID, fill: SOLID, back: new Uint8Array(8),
  };
  private oval: Point = [0, 0];
  private textAt: Point = [0, 0];
  private text = { font: 0, face: 0, size: 12, mode: 1, space: 0 };
  /** What a `same` operation draws again. */
  private last: Rect = { l: 0, t: 0, r: 0, b: 0 };

  constructor(private readonly data: DataView) {
    this.at = 2;
    let box = this.rect();
    this.wide = data.getUint16(10) === 0x11;
    this.at = this.wide ? 14 : 12;
    // An extended picture has a resolution of its own, and says the box in it.
    if (this.wide && data.byteLength >= 40 && data.getUint16(14) === 0x0c00 && data.getInt16(16) === -2) {
      this.at = 28;
      box = this.rect();
      this.at = 14;
    }
    if (!(box.r > box.l && box.b > box.t)) throw new RangeError('empty picture');
    this.gdi = new Gdi(box, [72 / 25.4, 72 / 25.4]);
  }

  private u8 = (): number => this.data.getUint8(this.at++);
  private i8 = (): number => this.data.getInt8(this.at++);
  private i16 = (): number => this.data.getInt16((this.at += 2) - 2);
  private u16 = (): number => this.data.getUint16((this.at += 2) - 2);
  private i32 = (): number => this.data.getInt32((this.at += 4) - 4);
  private u32 = (): number => this.data.getUint32((this.at += 4) - 4);
  private rect(): Rect {
    const [t, l, b, r] = [this.i16(), this.i16(), this.i16(), this.i16()];
    return { l, t, r, b };
  }
  /** Down comes before across. */
  private point(): Point {
    const y = this.i16();
    return [this.i16(), y];
  }
  private rgb(): string {
    return `#${[0, 0, 0].map(() => (this.u16() >> 8).toString(16).padStart(2, '0')).join('')}`;
  }
  private take(length: number): Uint8Array {
    if (length < 0 || this.at + length > this.data.byteLength) throw new RangeError('outside the picture');
    this.at += length;
    return new Uint8Array(this.data.buffer, this.data.byteOffset + this.at - length, length);
  }

  play(): void {
    const { data } = this;
    for (let count = 0; count < MAX_RECORDS && !this.gdi.full; count++) {
      if (this.wide) this.at += this.at % 2;
      if (this.at + (this.wide ? 2 : 1) > data.byteLength) return;
      const op = this.wide ? this.u16() : this.u8();
      if (op === 0xff) return;
      const length = this.lengthOf(op);
      const start = this.at;
      try {
        this.record(op);
      } catch {
        this.gdi.unsupported++;
        // Without its length there is no telling where the next one is.
        if (length === undefined) return;
      }
      if (length !== undefined) this.at = start + length;
    }
    this.gdi.unsupported++;
  }

  /** Bytes of the data of an operation, or `undefined` when only reading it tells. */
  private lengthOf(op: number): number | undefined {
    const { data, at } = this;
    const u16 = (skip = 0): number => (at + skip + 2 <= data.byteLength ? data.getUint16(at + skip) : 0);
    const u32 = (): number => (at + 4 <= data.byteLength ? data.getUint32(at) : 0);
    if (op >= 0x8000) return op < 0x8100 ? 0 : 4 + u32();
    if (op >= 0x100) return 2 * (op >> 8);
    if (op >= 0xd0) return 4 + u32();
    if (op >= 0xb0) return 0;
    if (op === 0xa0) return 2;
    if (op === 0xa1) return 4 + u16(2);
    if (op >= 0x90) return [0x90, 0x91, 0x98, 0x99, 0x9a, 0x9b].includes(op) ? undefined : 2 + u16();
    if (op >= 0x70) return op & 8 ? 0 : Math.max(2, u16());
    if (op >= 0x30) return op >= 0x60 ? (op & 8 ? 4 : 12) : op & 8 ? 0 : 8;
    if (op >= 0x2c || (op >= 0x24 && op < 0x28)) return 2 + u16();
    const text = (skip: number): number => skip + 1 + (at + skip < data.byteLength ? data.getUint8(at + skip) : 0);
    if (op >= 0x28) return text([4, 1, 1, 2][op - 0x28]);
    if (op === 1) return Math.max(2, u16());
    if (op >= 0x12 && op <= 0x14) return undefined;
    return [
      0, 0, 8, 2, 1, 2, 4, 4, 2, 8, 8, 4, 4, 2, 4, 4, 8, 1, 0, 0, 0, 2, 2, 0, 0, 0, 6, 6, 0, 6, 0, 6, 8, 4, 6, 2,
    ][op];
  }

  private record(op: number): void {
    const { gdi } = this;
    if (op >= 0x30 && op < 0x90) return this.shape(op);
    switch (op) {
      case 0x01: {
        const rects = this.region();
        return rects.length === 1 && Math.min(-rects[0].l, -rects[0].t, rects[0].r, rects[0].b) > 16_000
          ? gdi.resetClip()
          : gdi.clipToRects(rects, CLIP.copy);
      }
      case 0x02: this.patterns.back = this.take(8); return;
      case 0x03: this.text.font = this.u16(); return;
      case 0x04: this.text.face = this.u8(); return;
      case 0x05: this.text.mode = this.u16(); return;
      case 0x06: this.text.space = this.i32() / 65536; return;
      case 0x07: this.penSize = this.point(); return;
      case 0x08: this.penMode = this.u16(); return;
      case 0x09: this.patterns.pen = this.take(8); return;
      case 0x0a: this.patterns.fill = this.take(8); return;
      case 0x0b: this.oval = this.point(); return;
      case 0x0c: {
        const [x, y] = [this.i16(), this.i16()];
        const { windowOrg } = gdi.get();
        return gdi.set({ windowOrg: [windowOrg[0] + x, windowOrg[1] + y] });
      }
      case 0x0d: this.text.size = this.u16() || 12; return;
      case 0x0e: this.fore = OLD_COLORS.get(this.i32()) ?? '#000000'; return;
      case 0x0f: this.back = OLD_COLORS.get(this.i32()) ?? '#ffffff'; return;
      case 0x10: {
        const [a, b, c, d] = [this.i16(), this.i16(), this.i16(), this.i16()];
        if (a !== c || b !== d) gdi.unsupported++; // text stretched in a direction
        return;
      }
      case 0x12: this.patterns.back = this.pixelPattern(); return;
      case 0x13: this.patterns.pen = this.pixelPattern(); return;
      case 0x14: this.patterns.fill = this.pixelPattern(); return;
      case 0x1a: this.fore = this.rgb(); return;
      case 0x1b: this.back = this.rgb(); return;

      case 0x20: gdi.moveTo(this.point()); return this.lineTo(this.point());
      case 0x21: return this.lineTo(this.point());
      case 0x22: gdi.moveTo(this.point()); return this.lineBy();
      case 0x23: return this.lineBy();
      case 0x28: this.textAt = this.point(); return this.string();
      case 0x29: this.textAt = [this.textAt[0] + this.u8(), this.textAt[1]]; return this.string();
      case 0x2a: this.textAt = [this.textAt[0], this.textAt[1] + this.u8()]; return this.string();
      case 0x2b: this.textAt = [this.textAt[0] + this.u8(), this.textAt[1] + this.u8()]; return this.string();
      case 0x2c: {
        this.at += 2;
        const id = this.u16();
        if (this.fonts.size < 1000) this.fonts.set(id, macRoman(this.take(this.u8())));
        return;
      }
      case 0x90: case 0x91: case 0x98: case 0x99: case 0x9a: case 0x9b: return this.bits(op);
      case 0x8200: return this.quickTime();
      case 0x8201: throw new Error('unsupported QuickTime picture');
    }
    // What is left are notes, hints and reserved numbers.
  }

  // --- shapes ---

  private brush(pattern: Pattern): Brush {
    if (typeof pattern === 'string') return { type: 'brush', color: pattern };
    if ('data' in pattern) return { type: 'brush', bitmap: pattern };
    if (pattern.every((v) => v === 255)) return { type: 'brush', color: this.fore };
    if (pattern.every((v) => v === 0)) return { type: 'brush', color: this.back };
    return { type: 'brush', bitmap: paintBits(pattern, 1, 8, 8, [this.back, this.fore]) };
  }

  /** Draw with a pattern in the pen's mode, as brush and pen of GDI. */
  private paint(pattern: Pattern, stroke: boolean, draw: () => void, mode = this.penMode): void {
    const { gdi } = this;
    let brush = this.brush(pattern);
    let rop = 13;
    // The even modes from `copy`: or, xor and clear, where black means "do".
    if (mode === 10 && brush.color === '#000000') rop = 6;
    else if (mode === 11 && brush.color === '#000000') brush = { type: 'brush', color: this.back };
    else if (mode !== 8 && !(mode === 9 && brush.color)) gdi.unsupported++;
    const width = (this.penSize[0] + this.penSize[1]) / 2;
    if (stroke && width <= 0) return;
    // Square ends and mitered corners, since the pen is a rectangle.
    gdi.set(
      stroke
        ? { rop, brush: NONE, pen: { type: 'pen', color: '#000000', width, style: 0x2100, brush } }
        : { rop, brush, pen: NO_PEN },
    );
    draw();
  }

  private lineTo(to: Point): void {
    const { gdi } = this;
    const from = gdi.get().at;
    // The pen hangs below and to the right of its point.
    const [x, y] = [this.penSize[0] / 2, this.penSize[1] / 2];
    this.paint(this.patterns.pen, true, () =>
      gdi.polyline([[from[0] + x, from[1] + y], [to[0] + x, to[1] + y]]),
    );
    gdi.moveTo(to);
  }
  private lineBy(): void {
    const [x, y] = this.gdi.get().at;
    this.lineTo([x + this.i8(), y + this.i8()]);
  }

  /** The operations 0x30 to 0x8F: a verb in the low digit, a figure in the high. */
  private shape(op: number): void {
    const { gdi } = this;
    const [figure, verb, same] = [op >> 4, op & 7, (op & 8) !== 0];
    if (verb > 4 || (figure >= 7 && same)) return;
    let outline: ((inset: number) => void) | undefined;
    if (figure < 7) {
      if (!same) this.last = this.rect();
      const { l, t, r, b } = this.last;
      if (l >= r || t >= b) return;
      const box = (inset: number): Rect => ({
        l: l + inset * this.penSize[0], t: t + inset * this.penSize[1], r: r - inset * this.penSize[0], b: b - inset * this.penSize[1],
      });
      if (figure === 3) outline = (inset) => gdi.rect(box(inset));
      else if (figure === 4) outline = (inset) => gdi.roundRect(box(inset), this.oval[0], this.oval[1]);
      else if (figure === 5) outline = (inset) => gdi.ellipse(box(inset));
      else {
        const [start, sweep] = [this.i16(), this.i16()];
        if (!sweep) return;
        // Clockwise from the top, on the square the oval was squeezed from.
        const onEdge = (deg: number): Point => {
          const a = (deg * Math.PI) / 180;
          return [(l + r) / 2 + (Math.sin(a) * (r - l)) / 2, (t + b) / 2 - (Math.cos(a) * (b - t)) / 2];
        };
        const [from, to] = [onEdge(start), onEdge(start + sweep)];
        outline = (inset) =>
          Math.abs(sweep) >= 360
            ? gdi.ellipse(box(inset))
            : gdi.arc(box(inset), from, to, verb === 0 ? 'arc' : 'pie', sweep > 0);
      }
    } else if (figure === 7) {
      const count = Math.floor((this.u16() - 10) / 4);
      this.at += 8;
      if (count < 2) return;
      if (this.at + count * 4 > this.data.byteLength) throw new RangeError('outside the picture');
      const points = Array.from({ length: count }, () => this.point());
      const hang = this.penSize.map((v) => v / 2);
      outline = (inset) =>
        inset ? gdi.polyline(points.map(([x, y]) => [x + hang[0], y + hang[1]])) : gdi.polygons([points]);
    } else {
      const rects = this.region();
      if (verb === 0) {
        this.paint(this.patterns.pen, false, () =>
          gdi.frameRects(rects, gdi.get().brush, this.penSize[0], this.penSize[1]),
        );
        return;
      }
      outline = () => rects.forEach((rect) => gdi.rect(rect));
    }
    const draw = outline;
    if (verb === 0) this.paint(this.patterns.pen, true, () => draw(0.5));
    else if (verb === 1) this.paint(this.patterns.pen, false, () => draw(0));
    else if (verb === 2) this.paint(this.patterns.back, false, () => draw(0), 8);
    else if (verb === 3) this.paint('#000000', false, () => draw(0), 10);
    else this.paint(this.patterns.fill, false, () => draw(0), 8);
  }

  /** A region: its box, then for each line where being inside changes. */
  private region(): Rect[] {
    const start = this.at;
    const size = this.u16();
    const box = this.rect();
    const end = start + size;
    if (size <= 10) return [box];
    if (end > this.data.byteLength) throw new RangeError('outside the picture');
    const rects: Rect[] = [];
    let edges = new Set<number>();
    let above = 0;
    while (this.at + 2 <= end) {
      const y = this.i16();
      if (y === 0x7fff) break;
      const xs = [...edges].sort((a, b) => a - b);
      for (let i = 0; i + 1 < xs.length; i += 2) rects.push({ l: xs[i], t: above, r: xs[i + 1], b: y });
      if ((this.regionRects += xs.length) > MAX_REGION_RECTS) throw new RangeError('too many regions');
      edges = new Set(edges);
      while (this.at + 2 <= end) {
        const x = this.i16();
        if (x === 0x7fff) break;
        if (!edges.delete(x)) edges.add(x);
      }
      above = y;
    }
    this.at = end;
    return rects;
  }

  // --- text ---

  private string(): void {
    const { gdi, text } = this;
    const content = macRoman(this.take(Math.min(MAX_TEXT, this.u8())));
    gdi.set({
      textAlign: 24,
      opaque: text.mode === 0,
      // `bic` draws in the background color.
      textColor: text.mode === 3 ? this.back : this.fore,
      backColor: this.back,
      wordExtra: text.space,
      font: {
        height: -text.size, escapement: 0, weight: text.face & 1 ? 700 : 400,
        italic: (text.face & 2) !== 0, underline: (text.face & 4) !== 0, strikeOut: false,
        charset: 0, face: this.fonts.get(text.font) ?? '',
      },
    });
    gdi.text(content, this.textAt, undefined);
  }

  // --- pictures ---

  /** The header of a bitmap or pixel map, and with it the color table. */
  private pixelMap(direct: boolean): PixelMap {
    if (direct) this.at += 4;
    const flags = this.u16();
    const { l, t, r, b } = this.rect();
    const map: PixelMap = {
      rowBytes: flags & 0x3fff, x: l, y: t, width: r - l, height: b - t, packType: 0, depth: 1, parts: 1, colors: undefined,
    };
    if (flags & 0x8000 || direct) {
      this.at += 2;
      map.packType = this.u16();
      this.at += 14;
      map.depth = this.u16();
      map.parts = this.u16();
      this.at += 14;
      if (!direct) map.colors = this.colorTable();
    }
    if (map.width <= 0 || map.height <= 0 || map.rowBytes * 8 < map.width * Math.min(map.depth, 16)) {
      throw new RangeError('broken bitmap');
    }
    return map;
  }

  private colorTable(): string[] {
    this.at += 4;
    const [flags, count] = [this.u16(), this.u16() + 1];
    if (count > 256) throw new RangeError('color table too long');
    const colors: string[] = [];
    for (let i = 0; i < count; i++) {
      const value = this.u16();
      colors[flags & 0x8000 ? i : value & 255] = this.rgb();
    }
    return colors;
  }

  private pixels(map: PixelMap): Bitmap {
    const { rowBytes, width, height, depth, parts } = map;
    const packType = map.packType || (depth === 16 ? 3 : depth === 32 ? 4 : 0);
    this.gdi.budget.pixels -= width * height;
    if (this.gdi.budget.pixels < 0) throw new RangeError('too many pixels');
    const planar = depth === 32 && packType === 4;
    if (depth === 32 && (parts < 3 || parts > 4)) throw new Error('unsupported pixel map');
    const stride = planar ? width * parts : depth === 32 && packType === 2 ? width * 3 : rowBytes;
    if (rowBytes < 8 || (depth >= 16 && packType < 3)) {
      const plain = this.take(stride * height);
      return paintBits(plain, depth, width, height, map.colors ?? [this.back, this.fore], stride, packType === 2 ? 3 : 4);
    }
    // Every line has at least its length, so a short file cannot ask for much.
    if (this.at + height * (rowBytes > 250 ? 2 : 1) > this.data.byteLength) throw new RangeError('bitmap cut short');
    const all = new Uint8Array(stride * height);
    for (let y = 0; y < height; y++) {
      const packed = this.take(rowBytes > 250 ? this.u16() : this.u8());
      unpackBits(packed, all.subarray(y * stride, (y + 1) * stride), depth === 16 ? 2 : 1);
    }
    if (planar) return joinPlanes(all, width, height, parts);
    return paintBits(all, depth, width, height, map.colors ?? [this.back, this.fore], stride);
  }

  private pixelPattern(): Pattern {
    const type = this.u16();
    const plain = this.take(8);
    if (type === 2) return this.rgb();
    if (type !== 1) return plain;
    return this.pixels(this.pixelMap(false));
  }

  private bits(op: number): void {
    const { gdi } = this;
    const map = this.pixelMap(op >= 0x9a);
    const [from, to, mode] = [this.rect(), this.rect(), this.u16()];
    const mask = op & 1 ? this.region() : undefined;
    const bitmap = this.pixels(map);
    const [w, h] = [from.r - from.l, from.b - from.t];
    if (w <= 0 || h <= 0) return;
    const part = cropPicture(bitmap, from.l - map.x, from.t - map.y, w, h, false) as Bitmap;
    const { clip } = gdi.get();
    if (mask) gdi.clipToRects(mask, CLIP.and);
    // copy, or, and copy but for the background; 0x40 only asks for dithering.
    const plain = mode & ~0x40;
    if (plain === 36) clearPixels(part, this.back);
    else if (plain > 1) gdi.unsupported++;
    gdi.drawBitmap(part, to.l, to.t, to.r - to.l, to.b - to.t, plain === 1 ? 0x8800c6 : 0xcc0020);
    gdi.set({ clip });
  }

  /** A compressed picture, as those Mac programs kept photographs in. */
  private quickTime(): void {
    const start = this.at;
    const end = start + 4 + this.u32();
    this.at += 2;
    const m = Array.from({ length: 9 }, this.i32);
    const matteSize = this.u32();
    this.at += 8 + 2 + 8 + 4;
    const maskSize = this.u32();
    if (matteSize || maskSize) this.gdi.unsupported++;
    // The matte has a description of its own before it.
    if (matteSize) this.at += this.data.getUint32(this.at) + matteSize;
    this.at += maskSize;
    const image = this.at;
    this.at = image + this.u32();
    if (end > this.data.byteLength || this.at > end) throw new RangeError('outside the picture');
    const picture: Picture | undefined = encodedPicture(this.take(end - this.at));
    if (!picture) throw new Error('unsupported QuickTime picture');
    const fixed = (i: number): number => m[i] / 65536;
    const place: Matrix = [fixed(0), fixed(1), fixed(3), fixed(4), fixed(6), fixed(7)];
    this.gdi.drawBitmapIn(picture, place);
  }
}

interface PixelMap {
  rowBytes: number;
  x: number;
  y: number;
  width: number;
  height: number;
  packType: number;
  depth: number;
  parts: number;
  colors: string[] | undefined;
}

const macRoman = (bytes: Uint8Array): string => new TextDecoder('macintosh').decode(bytes);

const channels = (color: string): number[] => [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));

/** PackBits, whose units are bytes, or pixels of two. */
function unpackBits(bytes: Uint8Array, out: Uint8Array, unit: number): void {
  for (let i = 0, o = 0; i < bytes.length && o < out.length; ) {
    const count = (bytes[i++] << 24) >> 24;
    if (count >= 0) {
      const part = bytes.subarray(i, i + Math.min((count + 1) * unit, out.length - o));
      out.set(part, o);
      i += (count + 1) * unit;
      o += (count + 1) * unit;
    } else if (count > -128) {
      for (let k = 0; k < (1 - count) * unit && o < out.length; k++) out[o++] = bytes[i + (k % unit)] ?? 0;
      i += unit;
    }
  }
}

/** Pixels of 1 to 8 bits with a palette, of 5 bits a channel, or of `bytes` bytes. */
function paintBits(
  data: Uint8Array, depth: number, width: number, height: number, colors: string[],
  stride = Math.ceil((width * depth) / 8), bytes = 4,
): Bitmap {
  if (![1, 2, 4, 8, 16, 32].includes(depth)) throw new Error('unsupported pixel depth');
  const palette = Array.from({ length: 256 }, (_, i) => channels(colors[i] ?? '#000000'));
  const out = createBitmap(width, height);
  for (let y = 0, o = 0; y < height; y++) {
    for (let x = 0; x < width; x++, o += 4) {
      let rgb: number[];
      if (depth === 32) {
        const i = y * stride + x * bytes + (bytes - 3);
        rgb = [data[i], data[i + 1], data[i + 2]];
      } else if (depth === 16) {
        const v = (data[y * stride + x * 2] << 8) | data[y * stride + x * 2 + 1];
        rgb = [(v >> 10) & 31, (v >> 5) & 31, v & 31].map((c) => (c * 255) / 31);
      } else {
        const bit = x * depth;
        rgb = palette[(data[y * stride + (bit >> 3)] >> (8 - depth - (bit & 7))) & (2 ** depth - 1)];
      }
      out.data[o] = rgb[0];
      out.data[o + 1] = rgb[1];
      out.data[o + 2] = rgb[2];
      out.data[o + 3] = 255;
    }
  }
  return out;
}

/** Lines with all their reds first, then the greens and blues; a fourth part comes before. */
function joinPlanes(data: Uint8Array, width: number, height: number, parts: number): Bitmap {
  const out = createBitmap(width, height);
  for (let y = 0, o = 0; y < height; y++) {
    const row = (y * parts + parts - 3) * width;
    for (let x = 0; x < width; x++, o += 4) {
      for (let c = 0; c < 3; c++) out.data[o + c] = data[row + c * width + x];
      out.data[o + 3] = 255;
    }
  }
  return out;
}

function clearPixels({ data }: Bitmap, color: string): void {
  const [r, g, b] = channels(color);
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] === r && data[i + 1] === g && data[i + 2] === b) data[i + 3] = 0;
  }
}
