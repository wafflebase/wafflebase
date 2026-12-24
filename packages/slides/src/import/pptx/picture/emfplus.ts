import { patternBitmap } from '../../../model/paint';
import { concat, createBitmap, encodedPicture, type Bitmap, type Picture } from './bitmap';
import { decodeBmp } from './dib';
import { cropPicture, MAX_RECORDS, playEmf } from './emf';
import { ASCENT, CLIP, DESCENT, EVERYWHERE, multiply, n, xml, type Clip, type Gdi, type Matrix, type Point, type Rect } from './gdi';
import { sniffForeign } from './sniff';
import { decodeTiff } from './tiff';
import { playWmf } from './wmf';

/**
 * Plays EMF+ records ([MS-EMFPLUS]), the newer half of an enhanced metafile,
 * through the SVG writer of the plain ones. Shapes stay in the coordinates of
 * the file under one `transform`, since brushes and pens live there as well.
 */

const MAX_POINTS = 1_000_000;
const MAX_OBJECT_BYTES = 64 * 1024 * 1024;
const MAX_SAVED = 256;
const MAX_REGION_DEPTH = 24;
/** A picture may hold a metafile, which may hold a picture. */
const MAX_NESTING = 2;

interface Paint {
  /** `#rrggbb` or `url(#…)`. */
  value: string;
  opacity: number;
}
type Stop = { at: number; argb: number };
type Brush =
  | { kind: 'solid'; argb: number }
  | { kind: 'hatch'; preset: string | undefined; fore: number; back: number }
  | { kind: 'texture'; image: PlusImage; wrap: number; transform: Matrix }
  | { kind: 'linear'; box: number[]; stops: Stop[]; wrap: number; transform: Matrix }
  | { kind: 'radial'; box: Rect; center: Point; stops: Stop[]; transform: Matrix; exact: boolean };
interface Pen {
  brush: Brush;
  width: number;
  unit: number;
  attrs: string;
  dashes?: number[];
  dashOffset: number;
  /** Something of it is not drawn: arrows, parallel lines, a line inside its edge. */
  partial: boolean;
}
/** Figures as SVG commands on points, to be written through any transform. */
type Path = Array<{ command: 'M' | 'L' | 'C' | 'Z'; points: Point[] }>;
type Region =
  | { op: 'and' | 'or' | 'xor' | 'exclude' | 'complement'; left: Region; right: Region }
  | { op: 'path'; path: Path }
  | { op: 'empty' | 'everything' };
type PlusImage = Picture | { svg: string; width: number; height: number };
type PlusObject =
  | { type: 'brush'; brush: Brush }
  | { type: 'pen'; pen: Pen }
  | { type: 'path'; path: Path; winding: boolean }
  | { type: 'region'; region: Region }
  | { type: 'image'; image: PlusImage }
  | { type: 'font'; size: number; unit: number; style: number; face: string }
  | { type: 'format'; flags: number; align: number; line: number };

interface State {
  world: Matrix;
  page: Matrix;
  base: Matrix;
  clip?: Clip;
}

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
const OBJECT_TYPES = ['', 'brush', 'pen', 'path', 'region', 'image', 'font', 'format'] as const;

/** `HatchStyle` (2.1.1.13) → the preset pattern of DrawingML with the same name. */
const HATCHES = (
  'horz vert dnDiag upDiag cross diagCross pct5 pct10 pct20 pct25 pct30 pct40 pct50 pct60 pct70 pct75 pct80 pct90 ' +
  'ltDnDiag ltUpDiag dkDnDiag dkUpDiag wdDnDiag wdUpDiag ltVert ltHorz narVert narHorz dkVert dkHorz dashDnDiag ' +
  'dashUpDiag dashHorz dashVert smConfetti lgConfetti zigZag wave diagBrick horzBrick weave plaid divot dotGrid ' +
  'dotDmnd shingle trellis sphere smGrid smCheck lgCheck openDmnd solidDmnd'
).split(' ');

/** Records that tune how finely another renderer draws, or say nothing. */
const SILENT = new Set([0x4001, 0x4002, 0x4003, 0x401d, 0x401e, 0x401f, 0x4020, 0x4021, 0x4022, 0x4023, 0x4024]);

const rgbOf = (argb: number): string => `#${(argb & 0xffffff).toString(16).padStart(6, '0')}`;
const alphaOf = (argb: number): number => (argb >>> 24) / 255;
const matrixAttr = (m: Matrix): string =>
  `matrix(${m.map((v) => {
    if (!Number.isFinite(v)) throw new RangeError('transform out of range');
    return String(+v.toPrecision(8));
  }).join(' ')})`;

/** Little-endian values in order. Throws at the end. */
class Reader {
  at = 0;
  constructor(readonly view: DataView) {}
  get left(): number {
    return this.view.byteLength - this.at;
  }
  u8 = (): number => this.view.getUint8(this.at++);
  i16 = (): number => this.view.getInt16((this.at += 2) - 2, true);
  u16 = (): number => this.view.getUint16((this.at += 2) - 2, true);
  i32 = (): number => this.view.getInt32((this.at += 4) - 4, true);
  u32 = (): number => this.view.getUint32((this.at += 4) - 4, true);
  f32 = (): number => this.view.getFloat32((this.at += 4) - 4, true);
  floats(count: number): number[] {
    this.need(count, 4);
    return Array.from({ length: count }, this.f32);
  }
  colors(count: number): number[] {
    this.need(count, 4);
    return Array.from({ length: count }, this.u32);
  }
  matrix = (): Matrix => this.floats(6) as unknown as Matrix;
  need(count: number, size: number): void {
    if (count * size > this.left) throw new RangeError('outside the record');
  }
  take(length: number): Uint8Array {
    this.need(length, 1);
    this.at += length;
    return new Uint8Array(this.view.buffer, this.view.byteOffset + this.at - length, length);
  }
  sub(length: number): Reader {
    const bytes = this.take(length);
    return new Reader(new DataView(bytes.buffer, bytes.byteOffset, length));
  }
  text(chars: number): string {
    return new TextDecoder('utf-16le').decode(this.take(chars * 2));
  }
}

export class EmfPlusPlayer {
  /** Whether the plain records now in the file are part of the picture (GetDC). */
  plain = false;
  private readonly objects = new Map<number, PlusObject>();
  private readonly saved = new Map<number, State>();
  private pending?: { id: number; type: number; size: number; parts: Uint8Array[]; length: number };
  private state: State = { world: IDENTITY, page: IDENTITY, base: IDENTITY };
  private dpi: Point = [96, 96];
  private points = 0;
  private records = 0;

  constructor(private readonly gdi: Gdi, private readonly nesting = 0) {}

  /** Play the records of one comment. */
  async play(view: DataView): Promise<void> {
    for (let at = 0; at + 12 <= view.byteLength; ) {
      if (++this.records > MAX_RECORDS || this.gdi.full) {
        this.gdi.unsupported++;
        return;
      }
      const [type, flags] = [view.getUint16(at, true), view.getUint16(at + 2, true)];
      const [size, length] = [view.getUint32(at + 4, true), view.getUint32(at + 8, true)];
      if (size < 12 || at + size > view.byteLength || length > size - 12) break;
      const data = new Reader(new DataView(view.buffer, view.byteOffset + at + 12, length));
      at += size;
      this.plain = type === 0x4004;
      // Its clip is its own: the plain records have another.
      const { clip, metaClip } = this.gdi.get();
      this.gdi.set({ clip: this.state.clip, metaClip: undefined });
      try {
        if (type === 0x4008) await this.object(flags, data);
        else this.record(type, flags, data);
      } catch {
        this.gdi.unsupported++;
      } finally {
        this.state.clip = this.gdi.get().clip;
        this.gdi.set({ clip, metaClip });
      }
    }
  }

  // --- objects ---

  private async object(flags: number, data: Reader): Promise<void> {
    const [id, type] = [flags & 0xff, (flags >> 8) & 0x7f];
    if (flags & 0x8000) {
      // In pieces, each after the size of the whole.
      const size = data.u32();
      if (this.pending?.id !== id || this.pending.type !== type) this.pending = { id, type, size, parts: [], length: 0 };
      const { pending } = this;
      if (size > MAX_OBJECT_BYTES) throw new RangeError('object too large');
      const part = data.take(Math.min(data.left, pending.size - pending.length));
      pending.parts.push(part);
      pending.length += part.length;
      if (pending.length < pending.size) return;
      const whole = concat(pending.parts);
      data = new Reader(new DataView(whole.buffer, whole.byteOffset, whole.length));
    }
    this.pending = undefined;
    this.objects.delete(id);
    const read = await this.readObject(type, data);
    if (read) this.objects.set(id, read);
  }

  private async readObject(type: number, data: Reader): Promise<PlusObject | undefined> {
    switch (OBJECT_TYPES[type]) {
      case 'brush': return { type: 'brush', brush: await this.readBrush(data) };
      case 'pen': return { type: 'pen', pen: await this.readPen(data) };
      case 'path': return { type: 'path', ...this.readPath(data) };
      case 'region':
        data.at += 8;
        return { type: 'region', region: this.readRegion(data, 0) };
      case 'image': return { type: 'image', image: await this.readImage(data) };
      case 'font': {
        data.at += 4;
        const [size, unit, style] = [data.f32(), data.u32(), data.i32()];
        data.at += 4;
        return { type: 'font', size, unit, style, face: data.text(data.u32()) };
      }
      case 'format': {
        data.at += 4;
        const flags = data.u32();
        data.at += 4;
        return { type: 'format', flags, align: data.u32(), line: data.u32() };
      }
      default: return undefined; // image attributes and custom caps tune others
    }
  }

  private async readBrush(data: Reader): Promise<Brush> {
    data.at += 4;
    const kind = data.u32();
    if (kind === 0) return { kind: 'solid', argb: data.u32() };
    if (kind === 1) return { kind: 'hatch', preset: HATCHES[data.u32()], fore: data.u32(), back: data.u32() };
    const [flags, wrap] = [data.u32(), data.i32()];
    if (kind === 2) {
      const transform = flags & 2 ? data.matrix() : IDENTITY;
      return { kind: 'texture', wrap, transform, image: await this.readImage(data) };
    }
    if (kind === 4) {
      const box = data.floats(4);
      const [from, to] = data.colors(4);
      const transform = flags & 2 ? data.matrix() : IDENTITY;
      return { kind: 'linear', wrap, box, transform, stops: readStops(data, flags, from, to) };
    }
    if (kind !== 3) throw new Error('unknown brush');
    const middle = data.u32();
    const center: Point = [data.f32(), data.f32()];
    const around = data.colors(data.u32());
    let edge: Point[];
    let round = false;
    if (flags & 1) {
      const { path } = this.readPath(data.sub(data.i32()));
      edge = path.flatMap((p) => p.points);
      round = path.some((p) => p.command === 'C');
    } else edge = this.readPoints(data, data.u32(), 0);
    const transform = flags & 2 ? data.matrix() : IDENTITY;
    // From the edge to the middle, where SVG counts from the middle.
    const stops = readStops(data, flags, around[0] ?? 0, middle).map(({ at, argb }) => ({ at: 1 - at, argb })).reverse();
    // Only a gradient to an ellipse of one color is what SVG has.
    const exact = round && around.every((c) => c === around[0]) && data.left === 0;
    return { kind: 'radial', box: boundsOf(edge), center, stops, transform, exact };
  }

  private async readPen(data: Reader): Promise<Pen> {
    data.at += 8;
    const [flags, unit, width] = [data.u32(), data.u32(), data.f32()];
    const optional = <T>(bit: number, read: () => T, absent: T): T => (flags & bit ? read() : absent);
    const transform = optional(1, data.matrix, IDENTITY);
    const [start, end, join] = [2, 4, 8].map((bit) => optional(bit, data.i32, 0));
    const miter = optional(0x10, data.f32, 10);
    const style = optional(0x20, data.i32, 0);
    optional(0x40, data.i32, 0);
    const dashOffset = optional(0x80, data.f32, 0);
    const own = optional(0x100, () => data.floats(data.u32()), undefined);
    const inset = optional(0x200, data.i32, 0);
    const compound = optional(0x400, () => data.floats(data.u32()), undefined);
    for (const bit of [0x800, 0x1000]) optional(bit, () => data.take(data.u32()), undefined);
    const cap = ['butt', 'square', 'round'][start] ?? 'butt';
    const line = ['miter', 'bevel', 'round', 'miter'][join] ?? 'miter';
    return {
      brush: await this.readBrush(data),
      width,
      unit,
      dashes: own ?? [undefined, [3, 1], [1, 1], [3, 1, 1, 1], [3, 1, 1, 1, 1, 1]][style],
      dashOffset,
      attrs: ` stroke-linecap="${cap}" stroke-linejoin="${line}" stroke-miterlimit="${n(Math.max(1, miter))}"`,
      partial: start > 2 || end !== start || inset !== 0 || !!compound?.length || transform.slice(0, 4).join() !== '1,0,0,1',
    };
  }

  /** `flags`: 0x4000 has 16-bit numbers, 0x800 the steps between points. */
  private readPoints(data: Reader, count: number, flags: number): Point[] {
    if ((this.points += count) > MAX_POINTS) throw new RangeError('too many points');
    data.need(count, flags & 0x800 ? 2 : flags & 0x4000 ? 4 : 8);
    if (flags & 0x800) {
      let [x, y] = [0, 0];
      const step = (): number => {
        const v = data.u8();
        // 7 bits, or 15 with the high byte first.
        return v & 0x80 ? ((((v & 0x7f) << 8) | data.u8()) << 17) >> 17 : (v << 25) >> 25;
      };
      return Array.from({ length: count }, () => [(x += step()), (y += step())] as const);
    }
    const read = flags & 0x4000 ? data.i16 : data.f32;
    return Array.from({ length: count }, () => [read(), read()] as const);
  }

  private readPath(data: Reader): { path: Path; winding: boolean } {
    data.at += 4;
    const [count, flags] = [data.u32(), data.u32()];
    if (flags & 0x1000) throw new Error('unsupported run-length path');
    const points = this.readPoints(data, count, flags);
    const types = data.take(count);
    const path: Path = [];
    for (let i = 0; i < count; i++) {
      const kind = types[i] & 0xf;
      if (kind === 3) {
        if (i + 2 >= count) throw new RangeError('broken path');
        path.push({ command: 'C', points: points.slice(i, i + 3) });
        i += 2;
      } else path.push({ command: kind === 0 ? 'M' : 'L', points: [points[i]] });
      if (types[i] & 0x80) path.push({ command: 'Z', points: [] });
    }
    return { path, winding: (flags & 0x2000) !== 0 };
  }

  private readRegion(data: Reader, depth: number): Region {
    if (depth > MAX_REGION_DEPTH) throw new RangeError('region too deep');
    const type = data.u32();
    const ops = ['', 'and', 'or', 'xor', 'exclude', 'complement'] as const;
    if (type > 0 && type < 6) {
      const left = this.readRegion(data, depth + 1);
      return { op: ops[type] as 'and', left, right: this.readRegion(data, depth + 1) };
    }
    if (type === 0x10000000) return { op: 'path', path: rectPath(data.floats(4)) };
    if (type === 0x10000001) return { op: 'path', path: this.readPath(data.sub(data.i32())).path };
    if (type === 0x10000002) return { op: 'empty' };
    if (type === 0x10000003) return { op: 'everything' };
    throw new Error('unknown region');
  }

  private async readImage(data: Reader): Promise<PlusImage> {
    data.at += 4;
    const type = data.u32();
    if (type === 1) {
      const [width, height, stride, format, packed] = [data.i32(), data.i32(), data.i32(), data.u32(), data.u32()];
      if (packed !== 1) return readPixels(data, width, height, stride, format, this.gdi.budget);
      const file = data.take(data.left);
      return encodedPicture(file) ?? (await foreignPicture(file));
    }
    if (type !== 2 || this.nesting >= MAX_NESTING) throw new Error('unsupported image');
    data.at += 4;
    const file = data.take(data.u32());
    const format = sniffForeign(file);
    const drawing =
      format === 'emf' ? await playEmf(file, this.nesting + 1)
      : format === 'wmf' ? await playWmf(file)
      : undefined;
    if (!drawing) throw new Error('unsupported metafile');
    this.gdi.unsupported += drawing.unsupported;
    const [width, height] = ['width', 'height'].map((k) => Number(new RegExp(` ${k}="([^"]+)"`).exec(drawing.svg)![1]));
    return { svg: drawing.svg, width, height };
  }

  private get(id: number, type: 'brush'): { brush: Brush };
  private get(id: number, type: 'pen'): { pen: Pen };
  private get<T extends PlusObject['type']>(id: number, type: T): Extract<PlusObject, { type: T }>;
  private get(id: number, type: string): unknown {
    const object = this.objects.get(id & 0xff);
    if (object?.type !== type) throw new Error(`no ${type} ${id}`);
    return object;
  }

  // --- records ---

  private record(type: number, flags: number, data: Reader): void {
    const { state } = this;
    const small = (flags & 0x4000) !== 0;
    const rect = (): number[] => (small ? [data.i16(), data.i16(), data.i16(), data.i16()] : data.floats(4));
    const points = (count: number): Point[] => this.readPoints(data, count, flags & 0x4800);
    /** A color in place of the number of a brush. */
    const brush = (): Brush => {
      const id = data.u32();
      return flags & 0x8000 ? { kind: 'solid', argb: id } : this.get(id, 'brush').brush;
    };
    const pen = (id = flags): Pen => this.get(id, 'pen').pen;
    const transform = (m: Matrix): void => {
      // The flag puts it after what is there.
      state.world = flags & 0x2000 ? multiply(state.world, m) : multiply(m, state.world);
    };
    switch (type) {
      case 0x4001:
        data.at += 8;
        this.dpi = [data.u32() || 96, data.u32() || 96];
        return;
      case 0x4004: return;
      case 0x4009: {
        const color = data.u32();
        if (color >>> 24) this.gdi.write(`<path d="${EVERYWHERE}" fill="${rgbOf(color)}" fill-opacity="${n(alphaOf(color))}"/>`);
        return;
      }
      case 0x400a: {
        const paint = brush();
        const count = data.u32();
        data.need(count, small ? 8 : 16);
        for (let i = 0; i < count; i++) this.fill(rectPath(rect()), paint);
        return;
      }
      case 0x400b: {
        const count = data.u32();
        data.need(count, small ? 8 : 16);
        for (let i = 0; i < count; i++) this.stroke(rectPath(rect()), pen());
        return;
      }
      case 0x400c: {
        const paint = brush();
        return this.fill(linesPath(points(data.u32()), true), paint);
      }
      case 0x400d: return this.stroke(linesPath(points(data.u32()), (flags & 0x2000) !== 0), pen());
      case 0x400e: {
        const paint = brush();
        return this.fill(arcPath(rect(), 0, 360, 'closed'), paint);
      }
      case 0x400f: return this.stroke(arcPath(rect(), 0, 360, 'closed'), pen());
      case 0x4010: {
        const paint = brush();
        const [start, sweep] = [data.f32(), data.f32()];
        return this.fill(arcPath(rect(), start, sweep, 'pie'), paint);
      }
      case 0x4011: case 0x4012: {
        const [start, sweep] = [data.f32(), data.f32()];
        return this.stroke(arcPath(rect(), start, sweep, type === 0x4011 ? 'pie' : 'open'), pen());
      }
      case 0x4013: {
        const paint = brush();
        const { region } = this.get(flags, 'region');
        const { clip } = this.gdi.get();
        this.clipToRegion(region, CLIP.and);
        this.fill([], paint, false, true);
        return this.gdi.set({ clip });
      }
      case 0x4014: {
        const paint = brush();
        const { path, winding } = this.get(flags, 'path');
        return this.fill(path, paint, winding);
      }
      case 0x4015: return this.stroke(this.get(flags, 'path').path, pen(data.u32()));
      case 0x4016: {
        const paint = brush();
        const tension = data.f32();
        return this.fill(curvePath(points(data.u32()), tension, true), paint, (flags & 0x2000) !== 0);
      }
      case 0x4017: {
        const tension = data.f32();
        return this.stroke(curvePath(points(data.u32()), tension, true), pen());
      }
      case 0x4018: {
        const [tension, from, count] = [data.f32(), data.u32(), data.u32()];
        return this.stroke(curvePath(points(data.u32()), tension, false, from, count), pen());
      }
      case 0x4019: {
        const all = points(data.u32());
        const path: Path = all.length ? [{ command: 'M', points: [all[0]] }] : [];
        for (let i = 1; i + 2 < all.length; i += 3) path.push({ command: 'C', points: all.slice(i, i + 3) });
        return this.stroke(path, pen());
      }
      case 0x401a: case 0x401b: {
        data.at += 8;
        const source = data.floats(4);
        let corners: Point[];
        if (type === 0x401a) {
          const [x, y, w, h] = rect();
          corners = [[x, y], [x + w, y], [x, y + h]];
        } else corners = points(data.u32()).slice(0, 3);
        if (corners.length < 3) throw new RangeError('broken image record');
        return this.drawImage(this.get(flags, 'image').image, source, corners);
      }
      case 0x401c: return this.drawString(brush(), flags, data);
      case 0x4036: return this.drawCharacters(brush(), flags, data);
      case 0x4025: case 0x4028: return this.save(data.u32());
      case 0x4026: case 0x4029: {
        const id = data.u32();
        const saved = this.saved.get(id);
        if (!saved) return;
        this.saved.delete(id);
        this.state = saved;
        return this.gdi.set({ clip: saved.clip });
      }
      case 0x4027: {
        const [to, from] = [data.floats(4), data.floats(4)];
        this.save(data.u32());
        const [sx, sy] = [to[2] / (from[2] || 1), to[3] / (from[3] || 1)];
        const unit = this.pageMatrix(flags & 0xff, 1);
        const fit: Matrix = [sx * unit[0], 0, 0, sy * unit[3], to[0] - from[0] * sx * unit[0], to[1] - from[1] * sy * unit[3]];
        this.state = { ...this.state, world: IDENTITY, page: IDENTITY, base: multiply(fit, this.matrix()) };
        return;
      }
      case 0x402a: state.world = data.matrix(); return;
      case 0x402b: state.world = IDENTITY; return;
      case 0x402c: return transform(data.matrix());
      case 0x402d: return transform([1, 0, 0, 1, data.f32(), data.f32()]);
      case 0x402e: return transform([data.f32(), 0, 0, data.f32(), 0, 0]);
      case 0x402f: {
        const angle = (data.f32() * Math.PI) / 180;
        const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
        return transform([cos, sin, -sin, cos, 0, 0]);
      }
      case 0x4030: state.page = this.pageMatrix(flags & 0xff, data.f32()); return;
      case 0x4031: return this.gdi.resetClip();
      case 0x4032: return this.clipToRegion({ op: 'path', path: rectPath(data.floats(4)) }, combineMode(flags));
      case 0x4033: return this.clipToRegion({ op: 'path', path: this.get(flags, 'path').path }, combineMode(flags));
      case 0x4034: return this.clipToRegion(this.get(flags, 'region').region, combineMode(flags));
      case 0x4035: {
        const [a, b, c, d] = this.matrix();
        const [x, y] = [data.f32(), data.f32()];
        return this.gdi.moveClip(x * a + y * c, x * b + y * d);
      }
    }
    if (!SILENT.has(type)) this.gdi.unsupported++;
  }

  private save(id: number): void {
    if (this.saved.size >= MAX_SAVED) throw new RangeError('too many saved states');
    this.saved.set(id, { ...this.state, clip: this.gdi.get().clip });
  }

  /** Units (2.1.1.33) to device pixels: world, display, pixel, point, inch, 1/300 inch, mm. */
  private pageMatrix(unit: number, scale: number): Matrix {
    const perInch = [0, 0, 0, 72, 1, 300, 25.4][unit];
    const [x, y] = perInch ? this.dpi.map((v) => v / perInch) : [1, 1];
    return [x * scale, 0, 0, y * scale, 0, 0];
  }

  private matrix(): Matrix {
    return multiply(multiply(this.state.world, this.state.page), this.state.base);
  }

  // --- drawing ---

  private fill(path: Path, brush: Brush, winding = false, everything = false): void {
    const { value, opacity } = this.paint(brush);
    // Under a clip, so any shape that covers it will do.
    const d = everything ? '' : outline(path, IDENTITY);
    if (!d && !everything) return;
    const matrix = this.matrix();
    const shape = everything ? `d="${outlineOfBox(invert(matrix))}"` : `d="${d}"`;
    this.gdi.write(
      `<path transform="${matrixAttr(matrix)}" ${shape} fill="${value}"` +
        `${opacity < 1 ? ` fill-opacity="${n(opacity)}"` : ''}${winding ? '' : ' fill-rule="evenodd"'}/>`,
    );
  }

  private stroke(path: Path, pen: Pen): void {
    const d = outline(path, IDENTITY);
    if (!d) return;
    if (pen.partial) this.gdi.unsupported++;
    const matrix = this.matrix();
    const scale = Math.sqrt(Math.abs(matrix[0] * matrix[3] - matrix[1] * matrix[2])) || 1;
    // A width in other units than the drawing's is not scaled with it.
    const width = Math.max(pen.unit === 0 ? pen.width : (pen.width * this.pageMatrix(pen.unit, 1)[0]) / scale, 1 / scale);
    const { value, opacity } = this.paint(pen.brush);
    const dashes = pen.dashes?.some((v) => v > 0) && pen.dashes.length <= 64 && pen.dashes.every((v) => v >= 0);
    this.gdi.write(
      `<path transform="${matrixAttr(matrix)}" d="${d}" fill="none" stroke="${value}" stroke-width="${precise(width)}"` +
        `${opacity < 1 ? ` stroke-opacity="${n(opacity)}"` : ''}${pen.attrs}` +
        (dashes
          ? ` stroke-dasharray="${pen.dashes!.map((v) => precise(v * width)).join(' ')}" stroke-dashoffset="${precise(pen.dashOffset * width)}"`
          : '') +
        '/>',
    );
  }

  private paint(brush: Brush): Paint {
    if (brush.kind === 'solid') return { value: rgbOf(brush.argb), opacity: alphaOf(brush.argb) };
    const { gdi } = this;
    const url = (id: number): Paint => ({ value: `url(#p${id})`, opacity: 1 });
    const stops = (list: Stop[]): string =>
      list
        .map(({ at, argb }) => `<stop offset="${n(at)}" stop-color="${rgbOf(argb)}" stop-opacity="${n(alphaOf(argb))}"/>`)
        .join('');
    const spread = (wrap: number): string => ['repeat', 'reflect', 'repeat', 'reflect'][wrap] ?? 'pad';
    switch (brush.kind) {
      case 'hatch': {
        const rows = brush.preset && patternBitmap(brush.preset);
        if (!rows) {
          gdi.unsupported++;
          return { value: rgbOf(brush.fore), opacity: alphaOf(brush.fore) };
        }
        let d = '';
        rows.forEach((row, y) => {
          for (let x = 0; x < 8; x++) if ((row >> (7 - x)) & 1) d += `M${x} ${y}h1v1h-1Z`;
        });
        // A hatch keeps to the pixels of the device, whatever the transform.
        const cell = (color: number, shape: string): string =>
          `<path d="${shape}" fill="${rgbOf(color)}" fill-opacity="${n(alphaOf(color))}" shape-rendering="crispEdges"/>`;
        return url(
          gdi.define(
            'pattern',
            `width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="${matrixAttr(invert(this.matrix()))}"`,
            cell(brush.back, 'M0 0H8V8H0Z') + cell(brush.fore, d),
          ),
        );
      }
      case 'linear': {
        const [x, y, w, h] = brush.box;
        const middle = precise(y + h / 2);
        return url(
          gdi.define(
            'linearGradient',
            `gradientUnits="userSpaceOnUse" x1="${precise(x)}" y1="${middle}" x2="${precise(x + w)}" y2="${middle}"` +
              ` gradientTransform="${matrixAttr(brush.transform)}" spreadMethod="${spread(brush.wrap)}"`,
            stops(brush.stops),
          ),
        );
      }
      case 'radial': {
        if (!brush.exact) gdi.unsupported++;
        const { l, t, r, b } = brush.box;
        const [rx, ry] = [(r - l) / 2 || 1, (b - t) / 2 || 1];
        const to = multiply([rx, 0, 0, ry, l + rx, t + ry], brush.transform);
        const [fx, fy] = [(brush.center[0] - l - rx) / rx, (brush.center[1] - t - ry) / ry];
        return url(
          gdi.define(
            'radialGradient',
            `gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1" fx="${precise(fx)}" fy="${precise(fy)}" gradientTransform="${matrixAttr(to)}"`,
            stops(brush.stops),
          ),
        );
      }
      case 'texture': {
        const { image, wrap, transform } = brush;
        // Tiles that mirror each other, or a single one.
        if (wrap !== 0) gdi.unsupported++;
        const size = `width="${image.width}" height="${image.height}"`;
        return url(
          gdi.define('pattern', `${size} patternUnits="userSpaceOnUse" patternTransform="${matrixAttr(transform)}"`, this.markup(image, size)),
        );
      }
    }
  }

  private markup(image: PlusImage, attrs: string): string {
    if (!('svg' in image)) return this.gdi.image(image, attrs);
    // Names of its own, or they would hide ours. Quotes in text are escaped.
    const prefix = `n${this.gdi.name()}`;
    return image.svg
      .replace(/ id="([cp]|n)/g, ` id="${prefix}$1`)
      .replace(/="url\(#/g, `="url(#${prefix}`)
      .replace(/^<svg [^>]*?viewBox/, `<svg ${attrs} preserveAspectRatio="none" viewBox`);
  }

  private drawImage(image: PlusImage, [sx, sy, sw, sh]: number[], [o, x, y]: Point[]): void {
    if (!sw || !sh) return;
    // The corners are those of the part, which need not lie on whole pixels.
    const part = 'svg' in image ? image : cropPicture(image, Math.round(sx), Math.round(sy), Math.round(sw), Math.round(sh), false);
    const [w, h] = 'svg' in image ? [sw, sh] : [part.width, part.height];
    let place: Matrix = [(x[0] - o[0]) / w, (x[1] - o[1]) / w, (y[0] - o[0]) / h, (y[1] - o[1]) / h, o[0], o[1]];
    if ('svg' in image) place = multiply([1, 0, 0, 1, -sx, -sy], place);
    this.gdi.write(
      `<g transform="${matrixAttr(multiply(place, this.matrix()))}">${this.markup(part, `width="${part.width}" height="${part.height}"`)}</g>`,
    );
  }

  private font(id: number): { em: number; attrs: string } {
    const { size, unit, style, face } = this.get(id, 'font');
    const scale = this.state.page[0] || 1;
    const em = unit === 0 ? size : (size * this.pageMatrix(unit, 1)[0]) / scale;
    const line = [style & 4 && 'underline', style & 8 && 'line-through'].filter(Boolean).join(' ');
    return {
      em,
      attrs:
        ` xml:space="preserve" font-size="${precise(em)}" font-family="${xml(`'${face.replace(/['\\\0]/g, '')}', sans-serif`)}"` +
        `${style & 1 ? ' font-weight="bold"' : ''}${style & 2 ? ' font-style="italic"' : ''}${line && ` text-decoration="${line}"`}`,
    };
  }

  private drawString(brush: Brush, flags: number, data: Reader): void {
    const [formatId, length] = [data.u32(), data.u32()];
    const [x, y, w, h] = data.floats(4);
    const text = data.text(length);
    const { em, attrs } = this.font(flags);
    const known = this.objects.get(formatId & 0xff);
    const format = known?.type === 'format' ? known : { flags: 0, align: 0, line: 0 };
    const lines = text.split(/\r\n?|\n/);
    const pitch = (ASCENT + DESCENT) * em;
    // Vertical text, and lines the box would break: an average letter is half an em.
    const long = w > 0 && !(format.flags & 0x1000) && lines.some((l) => l.length * em * 0.5 > w * 1.25);
    if (format.flags & 2 || long) this.gdi.unsupported++;
    const { value, opacity } = this.paint(brush);
    const at = x + [0, w / 2, w][format.align];
    const top = y + [0, (h - pitch * lines.length) / 2, h - pitch * lines.length][format.line];
    const anchor = ['start', 'middle', 'end'][format.align];
    const spans = lines.map(
      (line, i) =>
        `<text x="${precise(at)}" y="${precise(top + i * pitch + ASCENT * em)}" fill="${value}"` +
        `${opacity < 1 ? ` fill-opacity="${n(opacity)}"` : ''} text-anchor="${anchor}"${format.flags & 1 ? ' direction="rtl"' : ''}${attrs}>${xml(line)}</text>`,
    );
    this.gdi.write(`<g transform="${matrixAttr(this.matrix())}">${spans.join('')}</g>`);
  }

  /** DrawDriverString: characters, each at a place of its own on the baseline. */
  private drawCharacters(brush: Brush, flags: number, data: Reader): void {
    const [options, hasMatrix, count] = [data.u32(), data.u32(), data.u32()];
    if (!(options & 1) || options & 2) throw new Error('glyph numbers, not characters');
    const text = data.text(count);
    data.at += (count % 2) * 2;
    const points = this.readPoints(data, options & 4 ? Math.min(1, count) : count, 0);
    const own = hasMatrix ? data.matrix() : IDENTITY;
    if (points.length === 0) return;
    const { attrs } = this.font(flags);
    const { value, opacity } = this.paint(brush);
    const [xs, ys] = [0, 1].map((axis) => points.map((p) => precise(p[axis])).join(' '));
    this.gdi.write(
      `<text transform="${matrixAttr(multiply(own, this.matrix()))}" x="${xs}" y="${ys}" fill="${value}"` +
        `${opacity < 1 ? ` fill-opacity="${n(opacity)}"` : ''}${attrs}>${xml(text)}</text>`,
    );
  }

  // --- clips ---

  private clipToRegion(region: Region, mode: number | undefined): void {
    const { gdi } = this;
    const d = (path: Path): string => outline(path, this.matrix()) || 'M0 0Z';
    if (mode === undefined) throw new Error('unsupported way to combine clips');
    switch (region.op) {
      case 'path': return gdi.clipToOutline(d(region.path), mode);
      case 'empty': return gdi.clipToOutline('M0 0Z', mode);
      case 'everything':
        if (mode === CLIP.copy) return gdi.resetClip();
        return mode === CLIP.and ? undefined : gdi.clipToOutline(EVERYWHERE, mode);
    }
    // A tree is worked out from the clip it starts with, which must be free.
    const { clip } = gdi.get();
    if (clip && mode !== CLIP.copy && !(mode === CLIP.and && (region.op === 'and' || region.op === 'exclude'))) {
      throw new Error('unsupported region');
    }
    if (mode === CLIP.copy) gdi.resetClip();
    this.clipToRegion(region.left, clip && mode === CLIP.and ? CLIP.and : CLIP.copy);
    const next = { and: CLIP.and, or: CLIP.or, xor: CLIP.xor, exclude: CLIP.diff, complement: undefined }[region.op];
    this.clipToRegion(region.right, next);
  }
}

const precise = (v: number): string => {
  if (!Number.isFinite(v)) throw new RangeError('coordinate out of range');
  return String(+v.toPrecision(8));
};

/** Replace, intersect, union, xor and exclude; complement has no plain twin. */
const combineMode = (flags: number): number | undefined =>
  [CLIP.copy, CLIP.and, CLIP.or, CLIP.xor, CLIP.diff][(flags >> 8) & 0xf];

function outline(path: Path, [a, b, c, d, e, f]: Matrix): string {
  return path
    .map(({ command, points }) =>
      command + points.map(([x, y]) => `${precise(x * a + y * c + e)} ${precise(x * b + y * d + f)}`).join(' '),
    )
    .join('');
}

/** A box around everything, in the coordinates `m` leads to. */
function outlineOfBox(m: Matrix): string {
  const far = 1e5;
  return outline(linesPath([[-far, -far], [far, -far], [far, far], [-far, far]], true), m);
}

const linesPath = (points: readonly Point[], close: boolean): Path => [
  ...points.map((p, i) => ({ command: i ? ('L' as const) : ('M' as const), points: [p] })),
  ...(close && points.length ? [{ command: 'Z' as const, points: [] }] : []),
];

const rectPath = ([x, y, w, h]: number[]): Path => linesPath([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], true);

/** Degrees clockwise; GDI+ measures them on the circle the ellipse was squeezed from. */
function arcPath([x, y, w, h]: number[], start: number, sweep: number, kind: 'open' | 'pie' | 'closed'): Path {
  const [rx, ry] = [w / 2, h / 2];
  const center: Point = [x + rx, y + ry];
  const turn = Math.max(-360, Math.min(360, sweep));
  const onEllipse = (deg: number): number => {
    const a = (deg * Math.PI) / 180;
    const whole = Math.round(a / (2 * Math.PI)) * 2 * Math.PI;
    return Math.atan2(Math.sin(a) * rx, Math.cos(a) * ry) + whole;
  };
  const from = onEllipse(start);
  const to = Math.abs(turn) === 360 ? from + Math.sign(turn) * 2 * Math.PI : onEllipse(start + turn);
  const steps = Math.max(1, Math.ceil(Math.abs(to - from) / (Math.PI / 2) - 1e-9));
  const step = (to - from) / steps;
  const k = (4 / 3) * Math.tan(step / 4);
  const at = (a: number, dx = 0, dy = 0): Point => [
    center[0] + rx * (Math.cos(a) + dx),
    center[1] + ry * (Math.sin(a) + dy),
  ];
  const path: Path = kind === 'pie'
    ? [{ command: 'M', points: [center] }, { command: 'L', points: [at(from)] }]
    : [{ command: 'M', points: [at(from)] }];
  for (let i = 0; i < steps; i++) {
    const [a, z] = [from + i * step, from + (i + 1) * step];
    path.push({
      command: 'C',
      points: [at(a, -k * Math.sin(a), k * Math.cos(a)), at(z, k * Math.sin(z), -k * Math.cos(z)), at(z)],
    });
  }
  if (kind !== 'open') path.push({ command: 'Z', points: [] });
  return path;
}

/** A cardinal spline through the points; `from` and `count` pick segments of it. */
function curvePath(points: readonly Point[], tension: number, closed: boolean, from = 0, count = Infinity): Path {
  const total = points.length;
  if (total < 2) return [];
  const at = (i: number): Point => (closed ? points[(i + total) % total] : points[Math.max(0, Math.min(total - 1, i))]);
  const slope = (i: number): Point => [0, 1].map((k) => (tension * (at(i + 1)[k] - at(i - 1)[k])) / 3) as unknown as Point;
  const end = Math.min(closed ? total : total - 1, from + count);
  if (from >= end) return [];
  const path: Path = [{ command: 'M', points: [at(from)] }];
  for (let i = from; i < end; i++) {
    const [p, q, a, b] = [at(i), at(i + 1), slope(i), slope(i + 1)];
    path.push({ command: 'C', points: [[p[0] + a[0], p[1] + a[1]], [q[0] - b[0], q[1] - b[1]], q] });
  }
  if (closed) path.push({ command: 'Z', points: [] });
  return path;
}

function invert([a, b, c, d, e, f]: Matrix): Matrix {
  const det = a * d - b * c;
  if (!det || !Number.isFinite(det)) throw new RangeError('transform cannot be undone');
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

function boundsOf(points: readonly Point[]): Rect {
  let [l, t, r, b] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of points) [l, t, r, b] = [Math.min(l, x), Math.min(t, y), Math.max(r, x), Math.max(b, y)];
  if (l > r) throw new RangeError('no outline');
  return { l, t, r, b };
}

/** Colors at positions, or shares of the second color, or just the two. */
function readStops(data: Reader, flags: number, from: number, to: number): Stop[] {
  const both = [{ at: 0, argb: from }, { at: 1, argb: to }];
  if (flags & 4) {
    const count = data.u32();
    const at = data.floats(count);
    const colors = data.colors(count);
    return count ? at.map((v, i) => ({ at: v, argb: colors[i] })) : both;
  }
  if (!(flags & 8)) return both;
  const count = data.u32();
  const at = data.floats(count);
  return data.floats(count).map((share, i) => ({
    at: at[i],
    argb: [24, 16, 8, 0].reduce((color, shift) => {
      const [a, b] = [(from >>> shift) & 255, (to >>> shift) & 255];
      return color | (Math.max(0, Math.min(255, Math.round(a + (b - a) * share))) << shift);
    }, 0) >>> 0,
  }));
}

/** Pixel formats (2.1.1.25) by what stands in a pixel. */
const INDEXED = new Map([[0x30101, 1], [0x30402, 4], [0x30803, 8]]);
const FORMATS = new Map<number, 'rgb24' | 'rgb32' | 'argb' | 'pargb' | '555' | '565' | '1555'>([
  [0x21808, 'rgb24'], [0x22009, 'rgb32'], [0x26200a, 'argb'], [0xe200b, 'pargb'],
  [0x21005, '555'], [0x21006, '565'], [0x61007, '1555'],
]);

function readPixels(
  data: Reader, width: number, height: number, stride: number, format: number, budget: { pixels: number },
): Bitmap {
  const depth = INDEXED.get(format);
  const kind = FORMATS.get(format);
  if (!depth && !kind) throw new Error('unsupported pixel format');
  let palette: number[] = [];
  if (depth) {
    data.at += 4;
    palette = data.colors(data.u32());
  }
  const bits = depth ?? (kind === 'rgb24' ? 24 : kind === '555' || kind === '565' || kind === '1555' ? 16 : 32);
  if (width <= 0 || height <= 0 || stride < (width * bits) / 8) throw new RangeError('broken bitmap');
  const bytes = data.take(stride * height);
  budget.pixels -= width * height;
  if (budget.pixels < 0) throw new RangeError('too many pixels');
  const out = createBitmap(width, height);
  const scale = (v: number, max: number): number => (v * 255) / max;
  for (let y = 0, o = 0; y < height; y++) {
    for (let x = 0; x < width; x++, o += 4) {
      const i = y * stride + ((x * bits) >> 3);
      let [r, g, b, a] = [bytes[i + 2], bytes[i + 1], bytes[i], 255];
      if (depth) {
        const color = palette[(bytes[i] >> (8 - depth - ((x * depth) & 7))) & (2 ** depth - 1)] ?? 0;
        [r, g, b, a] = [(color >> 16) & 255, (color >> 8) & 255, color & 255, color >>> 24];
      } else if (bits === 16) {
        const v = bytes[i] | (bytes[i + 1] << 8);
        if (kind === '565') [r, g, b] = [scale(v >> 11, 31), scale((v >> 5) & 63, 63), scale(v & 31, 31)];
        else [r, g, b] = [scale((v >> 10) & 31, 31), scale((v >> 5) & 31, 31), scale(v & 31, 31)];
        if (kind === '1555' && !(v & 0x8000)) a = 0;
      } else if (kind === 'argb' || kind === 'pargb') {
        a = bytes[i + 3];
        if (kind === 'pargb' && a) [r, g, b] = [scale(r, a), scale(g, a), scale(b, a)];
      }
      out.data.set([r, g, b, a], o);
    }
  }
  return out;
}

/** A TIFF or BMP file inside the picture. */
async function foreignPicture(file: Uint8Array): Promise<Picture> {
  const format = sniffForeign(file);
  if (format === 'bmp') return decodeBmp(file);
  if (format === 'tiff') {
    const picture = await decodeTiff(file);
    if ('data' in picture) return picture;
    if (picture.pieces.length === 1) return picture.pieces[0].picture;
  }
  throw new Error('unsupported image');
}
