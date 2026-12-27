import type { Bitmap, Picture } from './bitmap';
import { decodeDib, decodeDibPicture } from './dib';
import { EmfPlusPlayer } from './emfplus';
import { CLIP, colorOf, decodeAnsi, Gdi, multiply, type Brush, type Font, type Matrix, type Point, type Rect } from './gdi';

/** Records played from one file. */
export const MAX_RECORDS = 200_000;

export interface Drawing {
  svg: string;
  /** Records that had no, or only a partial, effect. */
  unsupported: number;
}

/** Records without a mark of their own, or that only tune what we do not do. */
const SILENT = new Set([
  16, 21, 23, 48, 49, 50, 51, 52, 65, 98, 99, 100, 101, 104, 109, 110, 111, 112, 113, 119, 121, 122,
]);

/**
 * Play an enhanced metafile ([MS-EMF]) into an SVG. `undefined` when it draws
 * nothing we can. EMF+ records are played when there are no plain ones beside
 * them that say the same, or when those draw nothing.
 */
export async function playEmf(file: Uint8Array, nesting = 0): Promise<Drawing | undefined> {
  const seen = { dual: false };
  return (await playRecords(file, nesting, seen, false)) ?? (seen.dual ? playRecords(file, nesting, seen, true) : undefined);
}

async function playRecords(
  file: Uint8Array,
  nesting: number,
  seen: { dual: boolean },
  preferPlus: boolean,
): Promise<Drawing | undefined> {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const i32 = (at: number): number => view.getInt32(at, true);
  const [device, mm] = [[i32(72), i32(76)], [i32(80), i32(84)]];
  const perMm: Point = [device[0] / mm[0] || 96 / 25.4, device[1] / mm[1] || 96 / 25.4];
  // The frame, in 0.01 mm, is what the picture shows; the bounds may be less.
  const frame = [24, 28, 32, 36].map((at, i) => (i32(at) / 100) * perMm[i % 2]);
  const bounds = [8, 12, 16, 20].map(i32);
  const [l, t, r, b] = frame[2] > frame[0] && frame[3] > frame[1] ? frame : [bounds[0], bounds[1], bounds[2] + 1, bounds[3] + 1];
  if (!(r > l && b > t)) return undefined;

  const player = new EmfPlayer(new Gdi({ l, t, r, b }, perMm), nesting, seen, preferPlus);
  for (let at = 0, count = 0; at + 8 <= file.length; count++) {
    const size = view.getUint32(at + 4, true);
    if (count >= MAX_RECORDS || player.gdi.full) {
      player.gdi.unsupported++;
      break;
    }
    if (size < 8 || at + size > file.length) break;
    const type = view.getUint32(at, true);
    if (type === 14) break;
    try {
      const record = new DataView(file.buffer, file.byteOffset + at, size);
      if (type === 70) await player.comment(record);
      // Between the records of an EMF+ file these only repeat it, until it asks for them.
      else if (!player.plus || player.plus.plain) player.play(type, record);
    } catch {
      // A record that names bytes outside itself, or is over a limit.
      player.gdi.unsupported++;
    }
    at += size;
  }
  const svg = await player.gdi.finish();
  return svg ? { svg, unsupported: player.gdi.unsupported } : undefined;
}

class EmfPlayer {
  private record!: DataView;
  /** Plays the EMF+ records of a file that has only those. */
  plus?: EmfPlusPlayer;
  constructor(
    readonly gdi: Gdi,
    private readonly nesting: number,
    private readonly seen: { dual: boolean },
    private readonly preferPlus: boolean,
  ) {}

  private i32 = (at: number): number => this.record.getInt32(at, true);
  private u32 = (at: number): number => this.record.getUint32(at, true);
  private f32 = (at: number): number => this.record.getFloat32(at, true);
  private point = (at: number): Point => [this.i32(at), this.i32(at + 4)];
  private rect = (at: number): Rect => ({ l: this.i32(at), t: this.i32(at + 4), r: this.i32(at + 8), b: this.i32(at + 12) });
  private color = (at: number): string => colorOf(this.u32(at));
  private bytes(at: number, length: number): Uint8Array {
    if (at + length > this.record.byteLength) throw new RangeError('outside the record');
    return new Uint8Array(this.record.buffer, this.record.byteOffset + at, length);
  }

  private points(at: number, count: number, wide: boolean): Point[] {
    if (at + count * (wide ? 8 : 4) > this.record.byteLength) throw new RangeError('outside the record');
    return Array.from({ length: count }, (_, i) =>
      wide
        ? this.point(at + i * 8)
        : ([this.record.getInt16(at + i * 4, true), this.record.getInt16(at + i * 4 + 2, true)] as const),
    );
  }

  /** Counts, then the points of all figures. */
  private figures(wide: boolean): Point[][] {
    const [count, total] = [this.u32(24), this.u32(28)];
    const points = this.points(32 + count * 4, total, wide);
    let from = 0;
    return Array.from({ length: count }, (_, i) => points.slice(from, (from += this.u32(32 + i * 4))));
  }

  private matrix = (at: number): Matrix => {
    const [a, b, c, d, e, f] = [0, 4, 8, 12, 16, 20].map((o) => this.f32(at + o));
    return [a, b, c, d, e, f];
  };

  private font(at: number): Font {
    const face = new TextDecoder('utf-16le').decode(this.bytes(at + 28, Math.min(64, this.record.byteLength - at - 28) & ~1));
    return {
      height: this.i32(at),
      escapement: this.i32(at + 8),
      weight: this.i32(at + 16),
      italic: this.record.getUint8(at + 20) !== 0,
      underline: this.record.getUint8(at + 21) !== 0,
      strikeOut: this.record.getUint8(at + 22) !== 0,
      charset: this.record.getUint8(at + 23),
      face: face.split('\0')[0],
    };
  }

  /** The DIB whose header and pixel offsets and sizes stand at `at`. */
  private dib(at: number, alpha = false): Picture | undefined {
    const [header, headerSize, bits, bitsSize] = [0, 4, 8, 12].map((o) => this.u32(at + o));
    return headerSize
      ? decodeDibPicture(this.bytes(header, headerSize), this.bytes(bits, bitsSize), this.gdi.budget, alpha)
      : undefined;
  }
  private bitmap(at: number, mono = false): Bitmap | undefined {
    const [header, headerSize, bits, bitsSize] = [0, 4, 8, 12].map((o) => this.u32(at + o));
    return headerSize
      ? decodeDib(this.bytes(header, headerSize), this.bytes(bits, bitsSize), this.gdi.budget, false, mono)
      : undefined;
  }

  private region(at: number, size: number): Rect[] {
    if (size < 32) return [];
    const count = this.u32(at + 8);
    if (32 + count * 16 > size) throw new RangeError('outside the record');
    return Array.from({ length: count }, (_, i) => this.rect(at + 32 + i * 16));
  }

  private text(wide: boolean, at: number): void {
    const { gdi } = this;
    const reference = this.point(at);
    const [count, offset, options] = [this.u32(at + 8), this.u32(at + 12), this.u32(at + 16)];
    const dx = this.u32(at + 36);
    const box = this.rect(at + 20);
    if (options & 2) gdi.fillRects([box], gdi.get().backColor); // ETO_OPAQUE
    if (!count) return;
    if (options & 0x10) {
      gdi.unsupported++; // glyph numbers, not characters
      return;
    }
    const bytes = this.bytes(offset, count * (wide ? 2 : 1));
    const { text, sizes } = wide
      ? { text: new TextDecoder('utf-16le').decode(bytes), sizes: undefined }
      : decodeAnsi(bytes, gdi.get().font.charset);
    let advances: number[] | undefined;
    let drops: number[] | undefined;
    if (dx && dx + count * 4 <= this.record.byteLength) {
      const step = options & 0x2000 ? 8 : 4; // ETO_PDY has pairs
      const read = (from: number): number[] => {
        const all = Array.from({ length: count }, (_, i) =>
          from + i * step + 4 <= this.record.byteLength ? this.i32(from + i * step) : 0,
        );
        let i = 0;
        return sizes ? sizes.map((size) => (size === 2 ? all[i++] + all[i++] : all[i++])) : all;
      };
      advances = read(dx);
      if (step === 8) drops = read(dx + 4);
    }
    // ETO_CLIPPED and ETO_RTLREADING
    gdi.text(text, reference, advances, { drops, rtl: (options & 0x80) !== 0, box: options & 4 ? box : undefined });
  }

  play(type: number, record: DataView): void {
    this.record = record;
    const { gdi, i32, u32, point, rect, color } = this;
    const dc = gdi.get();
    switch (type) {
      case 1: // header
        return;
      case 2: case 85: return gdi.bezier(this.points(28, u32(24), type === 2));
      case 3: case 86: return gdi.polygons([this.points(28, u32(24), type === 3)]);
      case 4: case 87: return gdi.polyline(this.points(28, u32(24), type === 4));
      case 5: case 88: return gdi.bezierTo(this.points(28, u32(24), type === 5));
      case 6: case 89: return gdi.polylineTo(this.points(28, u32(24), type === 6));
      case 7: case 90: return this.figures(type === 7).forEach((figure) => gdi.polyline(figure));
      case 8: case 91: return gdi.polygons(this.figures(type === 8));
      case 13: return gdi.set({ brushOrg: point(8) });
      case 15: {
        const [x, y] = point(8);
        return gdi.fillRects([{ l: x, t: y, r: x + 1, b: y + 1 }], color(16));
      }
      case 28: return gdi.keepClip();
      case 9: return gdi.set({ windowExt: point(8) });
      case 10: return gdi.set({ windowOrg: point(8) });
      case 11: return gdi.set({ viewportExt: point(8) });
      case 12: return gdi.set({ viewportOrg: point(8) });
      case 17: return gdi.set({ mapMode: u32(8) });
      case 18: return gdi.set({ opaque: u32(8) === 2 });
      case 19: return gdi.set({ evenOdd: u32(8) !== 2 });
      case 20: return gdi.set({ rop: u32(8) });
      case 22: return gdi.set({ textAlign: u32(8) });
      case 24: return gdi.set({ textColor: color(8) });
      case 25: return gdi.set({ backColor: color(8) });
      case 27: return gdi.moveTo(point(8));
      case 29: return gdi.excludeRect(rect(8));
      case 30: return gdi.clipToRects([rect(8)], 1);
      case 31: case 32: {
        const [xn, xd, yn, yd] = [8, 12, 16, 20].map(i32);
        const key = type === 31 ? 'viewportExt' : 'windowExt';
        if (!xd || !yd) return;
        return gdi.set({ [key]: [(dc[key][0] * xn) / xd, (dc[key][1] * yn) / yd] });
      }
      case 33: return gdi.save();
      case 34: return gdi.restore(i32(8));
      case 35: return gdi.set({ world: this.matrix(8) });
      case 36: {
        const mode = u32(32);
        const matrix = this.matrix(8);
        const world: Matrix =
          mode === 1 ? [1, 0, 0, 1, 0, 0]
          : mode === 2 ? multiply(matrix, dc.world)
          : mode === 3 ? multiply(dc.world, matrix)
          : matrix;
        return gdi.set({ world });
      }
      case 37: return gdi.select(u32(8));
      case 38: return gdi.create(u32(8), { type: 'pen', style: u32(12), width: i32(16), color: color(24) });
      case 39: return gdi.create(u32(8), brushOf(u32(12), color(16), u32(20)));
      case 40: return gdi.remove(u32(8));
      case 41: return gdi.angleArc(point(8), u32(16), this.f32(20), this.f32(24));
      case 42: return gdi.ellipse(rect(8));
      case 43: return gdi.rect(rect(8));
      case 44: return gdi.roundRect(rect(8), i32(24), i32(28));
      case 45: case 46: case 47: case 55:
        return gdi.arc(
          rect(8), point(24), point(32),
          type === 45 ? 'arc' : type === 46 ? 'chord' : type === 47 ? 'pie' : 'arcTo',
          this.clockwise,
        );
      case 54: return gdi.polylineTo([point(8)]);
      case 56: case 92: return this.polyDraw(type === 56);
      case 57: this.clockwise = u32(8) === 2; return;
      case 58: return gdi.set({ miter: u32(8) });
      case 59: return gdi.beginPath();
      case 60: return gdi.endPath();
      case 61: return gdi.closeFigure();
      case 62: return gdi.paintPath(true, false);
      case 63: return gdi.paintPath(true, true);
      case 64: return gdi.paintPath(false, true);
      case 66: return gdi.widenPath();
      case 67: return gdi.clipToPath(u32(8));
      case 68: return gdi.abortPath();
      case 71: case 74: {
        const at = type === 71 ? 32 : 28;
        const before = dc.brush;
        if (type === 71) gdi.select(u32(28));
        gdi.fillRects(this.region(at, u32(24)));
        return gdi.set({ brush: before });
      }
      case 72: {
        const brush = gdi.object(u32(28));
        if (brush?.type === 'brush') gdi.frameRects(this.region(40, u32(24)), brush, i32(32), i32(36));
        return;
      }
      case 73: return gdi.invertRects(this.region(28, u32(24)));
      case 75: {
        const rects = this.region(16, u32(8));
        if (u32(8) === 0 && u32(12) === CLIP.copy) return gdi.resetClip();
        return gdi.clipToRects(rects, u32(12), true);
      }
      case 76: case 77: case 114: case 116: return this.blit(type);
      case 78: return this.maskBlit();
      case 79: return this.parallelogramBlit();
      case 80: {
        // SETDIBITSTODEVICE draws pixel for pixel; its size is the source's.
        const bitmap = this.dib(48);
        if (bitmap) gdi.drawBitmap(cropPicture(bitmap, i32(32), i32(36), i32(40), i32(44), true), i32(24), i32(28), i32(40), i32(44));
        return;
      }
      case 81: {
        const bitmap = this.dib(48);
        const [x, y, sx, sy, sw, sh] = [24, 28, 32, 36, 40, 44].map(i32);
        const [w, h] = [i32(72), i32(76)];
        if (bitmap) return gdi.drawBitmap(cropPicture(bitmap, sx, sy, sw, sh, true), x, y, w, h, u32(68));
        return this.gdi.pattern(u32(68), { l: x, t: y, r: x + w, b: y + h });
      }
      case 82: return gdi.create(u32(8), { type: 'font', font: this.font(12) });
      case 83: case 84: return this.text(type === 84, 36);
      case 96: case 97:
        for (let i = 0, n = Math.min(u32(36), 10_000); i < n; i++) this.text(type === 97, 40 + i * 40);
        return;
      case 93: case 94: {
        const mono = type === 93;
        return gdi.create(u32(8), { type: 'brush', bitmap: this.bitmap(16, mono), mono });
      }
      case 95: {
        const style = u32(28);
        const count = u32(48);
        const dashes = (style & 0xf) === 7 && count > 0 && count <= 16
          ? Array.from({ length: count }, (_, i) => u32(52 + i * 4))
          : undefined;
        // A cosmetic pen is a pixel wide, whatever its units.
        const width = style & 0xf0000 ? u32(32) : 0;
        const [brushStyle, hatch] = [u32(36), u32(44)];
        // BS_HATCHED, and BS_DIBPATTERN with its pattern after the pen.
        const brush: Brush | undefined =
          brushStyle === 2 ? brushOf(2, color(40), hatch)
          : brushStyle === 3 || brushStyle === 5 ? { type: 'brush', bitmap: this.bitmap(12) }
          : undefined;
        // A pen of BS_NULL draws nothing, as PS_NULL does.
        return gdi.create(u32(8), { type: 'pen', style: brushStyle === 1 ? 5 : style, width, color: color(40), dashes, brush });
      }
      case 108: return this.smallText();
      case 118: return this.gradient();
      case 26: return gdi.offsetClip(point(8));
      case 115: // SETLAYOUT: the only one that matters mirrors the page
        if (u32(8) & 1) gdi.unsupported++;
        return;
      case 120: return gdi.set({ wordExtra: u32(12) ? i32(8) / u32(12) : 0 });
    }
    if (!SILENT.has(type)) gdi.unsupported++;
  }

  private clockwise = false;

  /** An EMF+ comment repeats the picture for newer readers, or is all there is. */
  async comment(record: DataView): Promise<void> {
    if (record.byteLength < 20 || record.getUint32(12, true) !== 0x2b464d45) return;
    if (!this.plus) {
      // EmfPlusHeader, whose flag says whether plain records follow too.
      if (record.getUint16(16, true) !== 0x4001) return;
      if (record.getUint16(18, true) & 1) this.seen.dual = true;
      if (this.seen.dual && !this.preferPlus) return;
      this.plus = new EmfPlusPlayer(this.gdi, this.nesting);
    }
    const size = Math.min(record.getUint32(8, true) - 4, record.byteLength - 16);
    if (size > 0) await this.plus.play(new DataView(record.buffer, record.byteOffset + 16, size));
  }

  private polyDraw(wide: boolean): void {
    const count = this.u32(24);
    const points = this.points(28, count, wide);
    const types = this.bytes(28 + count * (wide ? 8 : 4), count);
    for (let i = 0; i < count; i++) {
      const kind = types[i] & 6;
      if (kind === 6) this.gdi.moveTo(points[i]);
      else if (kind === 2) this.gdi.polylineTo([points[i]]);
      else if (kind === 4 && i + 2 < count) {
        this.gdi.bezierTo(points.slice(i, i + 3));
        i += 2;
      }
      if (types[i] & 1) this.gdi.closeFigure();
    }
  }

  /** The part of the picture a record names, through its own transform. */
  private source(bitmap: Picture, at: number, sw: number, sh: number): Picture {
    const [a, b, c, d, e, f] = this.matrix(at + 8);
    if (b || c) this.gdi.unsupported++;
    const [x, y] = [this.i32(at), this.i32(at + 4)];
    return cropPicture(bitmap, Math.round(x * a + e), Math.round(y * d + f), Math.round(sw * a), Math.round(sh * d), false);
  }

  /** BITBLT, STRETCHBLT, ALPHABLEND and TRANSPARENTBLT, whose records differ only at the end. */
  private blit(type: number): void {
    const [x, y, w, h] = [24, 28, 32, 36].map(this.i32);
    const rop = this.u32(40);
    const blend = type === 114;
    const bitmap = this.dib(84, blend && rop >>> 24 === 1);
    if (!bitmap) return this.gdi.pattern(rop, { l: x, t: y, r: x + w, b: y + h });
    const [sw, sh] = type === 76 ? [w, h] : [this.i32(100), this.i32(104)];
    const source = this.source(bitmap, 44, sw, sh);
    if (type === 116) {
      if ('data' in source) clearPixels(source, rop);
      else this.gdi.unsupported++;
      return this.gdi.drawBitmap(source, x, y, w, h);
    }
    if (!blend) return this.gdi.drawBitmap(source, x, y, w, h, rop);
    if (rop >>> 24 === 1 && 'data' in source) unmultiply(source);
    this.gdi.drawBitmap(source, x, y, w, h, undefined, ((rop >>> 16) & 0xff) / 255);
  }

  /** Two raster operations, for where a mask is 1 and where it is 0. */
  private maskBlit(): void {
    const { i32, u32, gdi } = this;
    const [x, y, w, h] = [24, 28, 32, 36].map(i32);
    const rop4 = u32(40);
    const [inside, outside] = [rop4 & 0xffffff, (rop4 >>> 24) << 16];
    const bitmap = this.dib(84);
    const mask = this.bitmap(112, true);
    if (!mask) {
      if (bitmap) gdi.drawBitmap(this.source(bitmap, 44, w, h), x, y, w, h, inside);
      else gdi.pattern(inside, { l: x, t: y, r: x + w, b: y + h });
      return;
    }
    const shape = crop(mask, i32(100), i32(104), w, h, false);
    const source = bitmap ? this.source(bitmap, 44, w, h) : shape;
    if (!('data' in source)) throw new Error('a mask needs pixels');
    for (const [rop, bit] of [[inside, 255], [outside, 0]] as const) {
      if ((rop >>> 16 & 0xff) !== 0xaa) gdi.drawBitmap(masked(source, shape, bit), x, y, w, h, rop);
    }
  }

  /** PLGBLT: a picture whose corners go to three points. */
  private parallelogramBlit(): void {
    const { i32, point, gdi } = this;
    const bitmap = this.dib(96);
    if (!bitmap) return;
    const [sw, sh] = [i32(56), i32(60)];
    let source = this.source(bitmap, 48, sw, sh);
    const mask = this.bitmap(124, true);
    if (mask && 'data' in source) source = masked(source, crop(mask, i32(112), i32(116), sw, sh, false), 255);
    else if (mask) gdi.unsupported++;
    const [o, x, y] = [24, 32, 40].map(point);
    const { width, height } = source;
    gdi.drawBitmapIn(source, [
      (x[0] - o[0]) / width, (x[1] - o[1]) / width, (y[0] - o[0]) / height, (y[1] - o[1]) / height, o[0], o[1],
    ]);
  }

  private smallText(): void {
    const [x, y, count, options] = [this.i32(8), this.i32(12), this.u32(16), this.u32(20)];
    const at = options & 0x100 ? 36 : 52; // ETO_NO_RECT
    const wide = !(options & 0x200); // ETO_SMALL_CHARS
    if (options & 0x10) {
      this.gdi.unsupported++;
      return;
    }
    const bytes = this.bytes(at, count * (wide ? 2 : 1));
    const text = wide ? new TextDecoder('utf-16le').decode(bytes) : new TextDecoder('windows-1252').decode(bytes);
    this.gdi.text(text, [x, y], undefined);
  }

  private gradient(): void {
    const [vertices, count, mode] = [this.u32(24), this.u32(28), this.u32(32)];
    const corner = (i: number): { at: Point; color: string } => {
      if (i >= vertices) throw new RangeError('vertex out of range');
      const at = 36 + i * 16;
      const channel = (o: number): number => this.record.getUint16(at + o, true) >> 8;
      return { at: this.point(at), color: colorOf(channel(8) | (channel(10) << 8) | (channel(12) << 16)) };
    };
    const rects = 36 + vertices * 16;
    if (mode === 2) {
      if (rects + count * 12 > this.record.byteLength) throw new RangeError('outside the record');
      return this.gdi.gradientTriangles(
        Array.from({ length: count }, (_, i) => [0, 4, 8].map((o) => corner(this.u32(rects + i * 12 + o)))),
      );
    }
    if (rects + count * 8 > this.record.byteLength) throw new RangeError('outside the record');
    for (let i = 0; i < count; i++) {
      const [a, b] = [corner(this.u32(rects + i * 8)), corner(this.u32(rects + i * 8 + 4))];
      this.gdi.gradientRect({ l: a.at[0], t: a.at[1], r: b.at[0], b: b.at[1] }, a.color, b.color, mode === 1);
    }
  }
}

export function brushOf(style: number, color: string, hatch: number): Brush {
  if (style === 1) return { type: 'brush' };
  return style === 2 ? { type: 'brush', color, hatch } : { type: 'brush', color };
}

/**
 * The part of a bitmap a record names. `fromBottom` for the records that
 * count its rows as a DIB stores them.
 */
export function crop(bitmap: Bitmap, x: number, y: number, w: number, h: number, fromBottom: boolean): Bitmap {
  const width = Math.min(Math.abs(w), bitmap.width);
  const height = Math.min(Math.abs(h), bitmap.height);
  if (!width || !height || (width === bitmap.width && height === bitmap.height)) return bitmap;
  const left = Math.max(0, Math.min(x, bitmap.width - width));
  const start = fromBottom ? bitmap.height - y - height : y;
  const top = Math.max(0, Math.min(start, bitmap.height - height));
  const data = new Uint8ClampedArray(width * height * 4);
  for (let row = 0; row < height; row++) {
    const from = ((top + row) * bitmap.width + left) * 4;
    data.set(bitmap.data.subarray(from, from + width * 4), row * width * 4);
  }
  return { width, height, data };
}

/** {@link crop}, or for a picture that is not decoded a note of the part to show. */
export function cropPicture(picture: Picture, x: number, y: number, w: number, h: number, fromBottom: boolean): Picture {
  if ('data' in picture) return crop(picture, x, y, w, h, fromBottom);
  const { width: fullWidth, height: fullHeight } = picture;
  const [width, height] = [Math.min(Math.abs(w), fullWidth), Math.min(Math.abs(h), fullHeight)];
  if (!width || !height || (width === fullWidth && height === fullHeight)) return picture;
  const left = Math.max(0, Math.min(x, fullWidth - width));
  const top = Math.max(0, Math.min(fromBottom ? fullHeight - y - height : y, fullHeight - height));
  return { ...picture, width, height, part: { x: left, y: top, fullWidth, fullHeight } };
}

/** Make the pixels of the color `ref` transparent. */
function clearPixels({ data }: Bitmap, ref: number): void {
  const [r, g, b] = [ref & 0xff, (ref >> 8) & 0xff, (ref >> 16) & 0xff];
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] === r && data[i + 1] === g && data[i + 2] === b) data[i + 3] = 0;
  }
}

/** The pixels of `source` where `mask`, stretched over it, has the value `bit`. */
function masked(source: Bitmap, mask: Bitmap, bit: number): Bitmap {
  const { width, height } = source;
  const data = source.data.slice();
  for (let y = 0, i = 3; y < height; y++) {
    const row = Math.floor((y * mask.height) / height) * mask.width;
    for (let x = 0; x < width; x++, i += 4) {
      if (mask.data[(row + Math.floor((x * mask.width) / width)) * 4] !== bit) data[i] = 0;
    }
  }
  return { width, height, data };
}

function unmultiply({ data }: Bitmap): void {
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    for (let c = 0; a > 0 && a < 255 && c < 3; c++) data[i + c] = (data[i + c] * 255) / a;
  }
}
