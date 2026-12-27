import { isSymbolFont, readSymbolText } from '../symbol-fonts';
import { createBitmap, encodePngWithin, MAX_PIXELS, type Bitmap, type Picture } from './bitmap';
import { applyRop3, isExtreme, rop2OfRop3, rop2Passes } from './rop';

/**
 * The drawing half of the EMF and WMF players: a GDI device context that writes
 * SVG. The players read records ([MS-EMF], [MS-WMF]) and call this. What it
 * cannot draw it counts in `unsupported`, so the import can say so.
 *
 * Coordinates arrive in logical units and are mapped to device pixels here, so
 * the SVG has no transforms but those of text, pictures and patterns. EMF+ has
 * drawing state of its own and uses the parts below it: `write`, `define`,
 * `image` and the clips.
 */

/** A file is untrusted: what it may make us write. */
const MAX_SVG_CHARS = 7_000_000;
const MAX_POINTS = 1_000_000;
const MAX_CLIPS = 1000;
/** A clip refers to the one it narrows; renderers recurse into that. */
const MAX_CLIP_DEPTH = 32;
const MAX_SAVED = 256;
const MAX_OBJECTS = 65_536;
/** Bytes of all pictures inside one drawing, before base64. */
const MAX_IMAGE_BYTES = 4_500_000;

export type Point = readonly [x: number, y: number];
export type Matrix = readonly [a: number, b: number, c: number, d: number, e: number, f: number];
export interface Rect {
  l: number;
  t: number;
  r: number;
  b: number;
}

export type GdiObject =
  | { type: 'pen'; color: string; width: number; style: number; dashes?: number[]; brush?: Brush }
  | Brush
  | { type: 'font'; font: Font }
  | { type: 'region'; rects: Rect[] }
  | { type: 'other' };

export interface Brush {
  type: 'brush';
  color?: string;
  hatch?: number;
  bitmap?: Bitmap;
  /** Black and white of `bitmap` stand for the text and background colors. */
  mono?: boolean;
}

/** The area drawing is limited to. A `simple` outline fills the same by either rule. */
export interface Clip {
  id: number;
  depth: number;
  simple?: string;
}

export interface Font {
  /** Logical units: negative is the em, positive the whole line. */
  height: number;
  /** Tenths of a degree, counterclockwise. */
  escapement: number;
  weight: number;
  italic: boolean;
  underline: boolean;
  strikeOut: boolean;
  charset: number;
  face: string;
}

const DEFAULT_FONT: Font = {
  height: -12, escapement: 0, weight: 400, italic: false, underline: false, strikeOut: false, charset: 0, face: '',
};

const STOCK: ReadonlyMap<number, GdiObject> = new Map<number, GdiObject>([
  [0, { type: 'brush', color: '#ffffff' }],
  [1, { type: 'brush', color: '#c0c0c0' }],
  [2, { type: 'brush', color: '#808080' }],
  [3, { type: 'brush', color: '#404040' }],
  [4, { type: 'brush', color: '#000000' }],
  [5, { type: 'brush' }],
  [6, { type: 'pen', color: '#ffffff', width: 0, style: 0 }],
  [7, { type: 'pen', color: '#000000', width: 0, style: 0 }],
  [8, { type: 'pen', color: '#000000', width: 0, style: 5 }],
  ...[10, 11, 12, 13, 14, 16, 17].map((i) => [i, { type: 'font', font: DEFAULT_FONT }] as const),
]);

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** `first`, then `second`. */
export function multiply(first: Matrix, second: Matrix): Matrix {
  const [a, b, c, d, e, f] = first;
  const [A, B, C, D, E, F] = second;
  return [a * A + b * C, a * B + b * D, c * A + d * C, c * B + d * D, e * A + f * C + E, e * B + f * D + F];
}

interface State {
  mapMode: number;
  windowOrg: Point;
  windowExt: Point;
  viewportOrg: Point;
  viewportExt: Point;
  world: Matrix;
  pen: GdiObject & { type: 'pen' };
  brush: Brush;
  font: Font;
  textColor: string;
  backColor: string;
  opaque: boolean;
  textAlign: number;
  evenOdd: boolean;
  rop: number;
  miter: number;
  at: Point;
  /** Space added after every character, and after every space. */
  charExtra: number;
  wordExtra: number;
  /** Where patterns start, in device pixels. */
  brushOrg: Point;
  clip?: Clip;
  /** What a reset of the clip goes back to. */
  metaClip?: Clip;
}

export const n = (v: number): string => {
  if (!Number.isFinite(v)) throw new RangeError('coordinate out of range');
  return String(Math.round(v * 1000) / 1000);
};

/** A `COLORREF`: 0x00BBGGRR. */
export const colorOf = (ref: number): string =>
  `#${[ref, ref >> 8, ref >> 16].map((v) => (v & 0xff).toString(16).padStart(2, '0')).join('')}`;

/** Text safe inside an attribute or an element, without what XML cannot hold. */
export const xml = (text: string): string =>
  text
    .replace(/[^\t\n\r\x20-\ud7ff\ue000-\ufffd]|[\ud800-\udbff][\udc00-\udfff]/g, (c) => (c.length === 2 ? c : ''))
    .replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** Raster operations of a picture that SVG has a blend mode for, by their index. */
const ROP_BLEND = new Map<number, string>([
  [0xcc, ''], // SRCCOPY
  // Exact where either side is black or white, as in the mask pairs they serve.
  [0x88, 'multiply'], // SRCAND
  [0xee, 'screen'], // SRCPAINT
  [0x66, 'difference'], // SRCINVERT
]);

/** Far beyond any picture, for what is everywhere but in a clip. */
const FAR = 1e6;
export const EVERYWHERE = `M${-FAR} ${-FAR}H${FAR}V${FAR}H${-FAR}Z`;
/** How clips combine: the modes of a region, numbered as RGN_AND and so on. */
export const CLIP = { and: 1, or: 2, xor: 3, diff: 4, copy: 5 } as const;

/** Side of the largest bitmap a mesh of colors is drawn into. */
const MAX_MESH_SIDE = 512;

/** Make the pixels whose channels all are `value` transparent. */
function clearColor({ data }: Bitmap, value: number): void {
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] === value && data[i + 1] === value && data[i + 2] === value) data[i + 3] = 0;
  }
}

/** One transparent pixel. */
const EMPTY_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

export function base64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}

export class Gdi {
  unsupported = 0;
  private readonly objects = new Map<number, GdiObject>();
  private readonly saved: State[] = [];
  private readonly out: string[] = [];
  private readonly defs: string[] = [];
  private readonly images: Picture[] = [];
  private readonly patterns = new WeakMap<GdiObject, { key: string; id: number }>();
  private written = 0;
  private points = 0;
  private clips = 0;
  private ids = 0;
  /** Pixels its bitmaps may still have, decoded or drawn. */
  readonly budget = { pixels: MAX_PIXELS };
  /** The path between BEGINPATH and what uses it; `open` until ENDPATH. */
  private path: string[] = [];
  /** Text in the path: an element that takes its paint. */
  private pathText: Array<(paint: string) => string> = [];
  /** WIDENPATH was called: the path is the outline of its own stroke. */
  private widened = false;
  private open = false;
  private dc: State = {
    mapMode: 1,
    windowOrg: [0, 0],
    windowExt: [1, 1],
    viewportOrg: [0, 0],
    viewportExt: [1, 1],
    world: IDENTITY,
    pen: STOCK.get(7) as State['pen'],
    brush: STOCK.get(0) as State['brush'],
    font: DEFAULT_FONT,
    textColor: '#000000',
    backColor: '#ffffff',
    opaque: true,
    textAlign: 0,
    evenOdd: true,
    rop: 13,
    miter: 10,
    at: [0, 0],
    charExtra: 0,
    wordExtra: 0,
    brushOrg: [0, 0],
  };

  /** `box` is the picture, in device pixels, of which `perMm` make a millimeter. */
  constructor(private readonly box: Rect, private readonly perMm: Point) {}

  set(state: Partial<State>): void {
    Object.assign(this.dc, state);
  }
  get(): Readonly<State> {
    return this.dc;
  }

  // --- objects ---

  /** No lower index is free. */
  private free = 0;

  create(index: number, object: GdiObject): void {
    if (this.objects.size >= MAX_OBJECTS) throw new RangeError('too many objects');
    this.objects.set(index, object);
  }
  /** WMF gives an object the first index that is free. */
  add(object: GdiObject): void {
    while (this.objects.has(this.free)) this.free++;
    this.create(this.free, object);
  }
  remove(index: number): void {
    this.objects.delete(index);
    this.free = Math.min(this.free, index);
  }
  select(index: number): void {
    const object = this.object(index);
    if (object?.type === 'pen') this.dc.pen = object;
    else if (object?.type === 'brush') this.dc.brush = object;
    else if (object?.type === 'font') this.dc.font = object.font;
  }

  object(index: number): GdiObject | undefined {
    return index >= 0x80000000 ? STOCK.get(index - 0x80000000) : this.objects.get(index);
  }

  // --- state ---

  save(): void {
    if (this.saved.length >= MAX_SAVED) throw new RangeError('too many saved states');
    this.saved.push({ ...this.dc });
  }
  /** Negative counts back from now, positive names a level. */
  restore(level: number): void {
    const to = level < 0 ? this.saved.length + level : level - 1;
    if (to < 0 || to >= this.saved.length) return;
    this.dc = this.saved[to];
    this.saved.length = to;
  }

  // --- mapping ---

  private page(): Matrix {
    const { mapMode, windowOrg, windowExt, viewportOrg, viewportExt } = this.dc;
    let sx = 1;
    let sy = 1;
    if (mapMode === 7 || mapMode === 8) {
      sx = viewportExt[0] / (windowExt[0] || 1);
      sy = viewportExt[1] / (windowExt[1] || 1);
      if (mapMode === 7) {
        const s = Math.min(Math.abs(sx), Math.abs(sy));
        [sx, sy] = [Math.sign(sx) * s, Math.sign(sy) * s];
      }
    } else if (mapMode >= 2 && mapMode <= 6) {
      // 0.1 mm, 0.01 mm, 0.01 in, 0.001 in and 1/1440 in, all with y upwards.
      const mm = [0.1, 0.01, 0.254, 0.0254, 25.4 / 1440][mapMode - 2];
      [sx, sy] = [mm * this.perMm[0], -mm * this.perMm[1]];
    }
    return [sx, 0, 0, sy, viewportOrg[0] - windowOrg[0] * sx, viewportOrg[1] - windowOrg[1] * sy];
  }

  private matrix(): Matrix {
    return multiply(this.dc.world, this.page());
  }

  private map([x, y]: Point): string {
    if (++this.points > MAX_POINTS) throw new RangeError('too many points');
    const [a, b, c, d, e, f] = this.matrix();
    return `${n(x * a + y * c + e)} ${n(x * b + y * d + f)}`;
  }

  /** Device pixels per logical unit, across and down. */
  private scale(): Point {
    const [a, b, c, d] = this.matrix();
    return [Math.hypot(a, b), Math.hypot(c, d)];
  }

  // --- painting ---

  /** Nothing more can be drawn: playing on would only take time. */
  get full(): boolean {
    return this.written > MAX_SVG_CHARS;
  }

  private count(chars: number): void {
    this.written += chars;
    if (this.full) throw new RangeError('drawing too large');
  }

  /** Count pixels about to be decoded, drawn or colored. */
  private countPixels(pixels: number): void {
    this.budget.pixels -= pixels;
    if (this.budget.pixels < 0) throw new RangeError('too many pixels');
  }

  /** Add an element; `blend` mixes it with what is below. */
  write(markup: string, blend = ''): void {
    this.count(markup.length + 80);
    const { clip } = this.dc;
    // On one element: a clip around it would hide from it what it blends with.
    const attrs =
      (clip ? ` clip-path="url(#c${clip.id})"` : '') + (blend && ` style="mix-blend-mode:${blend}"`);
    this.out.push(attrs ? `<g${attrs}>${markup}</g>` : markup);
  }

  /** A number no other name in the drawing has. */
  name(): number {
    return ++this.ids;
  }

  define(kind: string, attrs: string, body: string): number {
    const id = ++this.ids;
    const markup = `<${kind} id="${kind === 'clipPath' ? 'c' : 'p'}${id}" ${attrs}>${body}</${kind}>`;
    this.count(markup.length);
    this.defs.push(markup);
    return id;
  }

  /** The value of `fill` or `stroke` for a brush, or `undefined` when it is hollow. */
  private paintOf(brush: Brush): string | undefined {
    const { backColor, textColor, opaque, brushOrg } = this.dc;
    if (!brush.bitmap && brush.hatch === undefined) return brush.color;
    const key = [brushOrg, brush.mono && textColor, (brush.mono || opaque) && backColor].join();
    const known = this.patterns.get(brush);
    if (known?.key === key) return `url(#p${known.id})`;
    const at = brushOrg[0] || brushOrg[1] ? `x="${n(brushOrg[0])}" y="${n(brushOrg[1])}" ` : '';
    let id: number;
    if (brush.bitmap) {
      if (brush.mono) this.countPixels(brush.bitmap.width * brush.bitmap.height);
      const bitmap = brush.mono ? twoColors(brush.bitmap, textColor, backColor) : brush.bitmap;
      const size = `width="${bitmap.width}" height="${bitmap.height}"`;
      id = this.define('pattern', `${at}${size} patternUnits="userSpaceOnUse"`, this.image(bitmap, size));
    } else {
      // HS_HORIZONTAL, VERTICAL, FDIAGONAL, BDIAGONAL, CROSS and DIAGCROSS, 8 px apart.
      const lines = ['M0 4H8', 'M4 0V8', 'M0 0L8 8', 'M8 0L0 8', 'M0 4H8M4 0V8', 'M0 0L8 8M8 0L0 8'][brush.hatch!];
      const back = opaque ? `<path d="M0 0H8V8H0Z" fill="${backColor}"/>` : '';
      id = this.define(
        'pattern',
        `${at}width="8" height="8" patternUnits="userSpaceOnUse"`,
        `${back}<path d="${lines ?? ''}" stroke="${brush.color}" fill="none"/>`,
      );
    }
    this.patterns.set(brush, { key, id });
    return `url(#p${id})`;
  }

  private strokeAttrs(paint: string): string {
    const { pen, miter } = this.dc;
    const style = pen.style & 0xf;
    const [sx, sy] = this.scale();
    // GDI draws no line thinner than a pixel.
    const width = Math.max(1, (pen.width * (sx + sy)) / 2);
    const dashes =
      pen.dashes?.map((v) => (v * (sx + sy)) / 2) ??
      new Map([[1, [3, 1]], [2, [1, 1]], [3, [3, 1, 1, 1]], [4, [3, 1, 1, 1, 1, 1]], [8, [1, 1]]])
        .get(style)
        ?.map((v) => v * width);
    const cap = new Map([[0x100, 'square'], [0x200, 'butt']]).get(pen.style & 0xf00) ?? 'round';
    const join = new Map([[0x1000, 'bevel'], [0x2000, 'miter']]).get(pen.style & 0xf000) ?? 'round';
    return (
      ` stroke="${paint}" stroke-width="${n(width)}" stroke-linecap="${dashes ? 'butt' : cap}"` +
      ` stroke-linejoin="${join}"${join === 'miter' ? ` stroke-miterlimit="${n(Math.max(1, miter))}"` : ''}` +
      (dashes?.some((v) => v > 0) ? ` stroke-dasharray="${dashes.map(n).join(' ')}"` : '')
    );
  }

  /** Paint `d`, or add it to the open path. */
  private draw(d: string, fill: boolean, stroke: boolean): void {
    if (this.open) this.path.push(d);
    else this.paint((attrs) => `<path d="${d}"${attrs}/>`, fill, stroke);
  }

  /** Paint an element with the brush and the pen, mixed as the drawing mode says. */
  private paint(element: (attrs: string) => string, fill: boolean, stroke: boolean): void {
    const { rop, pen, brush, evenOdd } = this.dc;
    if (rop === 11) return; // R2_NOP
    const area = fill ? this.paintOf(brush) : undefined;
    const line = stroke && (pen.style & 0xf) !== 5 ? (pen.brush ? this.paintOf(pen.brush) : pen.color) : undefined;
    const filled = (paint: string): string => ` fill="${paint}"${evenOdd ? ' fill-rule="evenodd"' : ''}`;
    const stroked = (paint: string): string => this.strokeAttrs(paint);
    if (rop === 13) {
      if (area || line) this.write(element((area ? filled(area) : ' fill="none"') + (line ? stroked(line) : '')));
      return;
    }
    // Each on its own, since both mix with what is there.
    if (area) this.paintMixed((paint) => element(filled(paint)), area, rop);
    if (line) this.paintMixed((paint) => element(` fill="none"${stroked(paint)}`), line, rop);
  }

  private paintMixed(element: (paint: string) => string, paint: string, rop: number): void {
    if (!paint.startsWith('#')) {
      this.unsupported++; // a pattern has no one color to mix
      this.write(element(paint));
      return;
    }
    if (!isExtreme(paint)) this.unsupported++;
    for (const { color, blend } of rop2Passes(rop, paint)) this.write(element(color), blend);
  }

  // --- figures ---

  moveTo(at: Point): void {
    this.dc.at = at;
    if (this.open) this.path.push(`M${this.map(at)}`);
  }

  private lines(points: readonly Point[]): string {
    return points.map((p, i) => `${i ? 'L' : 'M'}${this.map(p)}`).join('');
  }

  polyline(points: readonly Point[]): void {
    if (points.length > 1) this.draw(this.lines(points), false, true);
  }
  polygons(polygons: readonly (readonly Point[])[]): void {
    const d = polygons.filter((p) => p.length > 1).map((p) => `${this.lines(p)}Z`).join('');
    if (d) this.draw(d, true, true);
  }
  /** From the current position, which moves along. */
  polylineTo(points: readonly Point[]): void {
    this.continue(points.map((p) => `L${this.map(p)}`).join(''), points);
  }
  bezierTo(points: readonly Point[]): void {
    this.continue(this.curves(points), points);
  }
  private continue(d: string, points: readonly Point[]): void {
    if (!d) return;
    // An open path already stands at the current position.
    this.draw(this.open && this.path.length > 0 ? d : `M${this.map(this.dc.at)}${d}`, false, true);
    this.dc.at = points[points.length - 1];
  }
  bezier(points: readonly Point[]): void {
    if (points.length > 3) this.draw(`M${this.map(points[0])}${this.curves(points.slice(1))}`, false, true);
  }
  private curves(points: readonly Point[]): string {
    let d = '';
    for (let i = 0; i + 2 < points.length; i += 3) {
      d += `C${this.map(points[i])} ${this.map(points[i + 1])} ${this.map(points[i + 2])}`;
    }
    return d;
  }

  rect({ l, t, r, b }: Rect): void {
    this.draw(`${this.lines([[l, t], [r, t], [r, b], [l, b]])}Z`, true, true);
  }
  /** `w` x `h` is the ellipse its corners are cut from. */
  roundRect({ l, t, r, b }: Rect, w: number, h: number): void {
    const [x, y] = [Math.min(Math.abs(w), Math.abs(r - l)) / 2, Math.min(Math.abs(h), Math.abs(b - t)) / 2];
    const [sx, sy] = [r < l ? -x : x, b < t ? -y : y];
    const corner = (cx: number, cy: number, from: number): string =>
      this.arcCurves([cx, cy], [sx, sy], from, from + Math.PI / 2);
    this.draw(
      `M${this.map([l, t + sy])}${corner(l + sx, t + sy, Math.PI)}` +
        `L${this.map([r - sx, t])}${corner(r - sx, t + sy, -Math.PI / 2)}` +
        `L${this.map([r, b - sy])}${corner(r - sx, b - sy, 0)}` +
        `L${this.map([l + sx, b])}${corner(l + sx, b - sy, Math.PI / 2)}Z`,
      true,
      true,
    );
  }
  ellipse({ l, t, r, b }: Rect): void {
    const [rx, ry] = [(r - l) / 2, (b - t) / 2];
    const d = this.arcCurves([l + rx, t + ry], [rx, ry], 0, Math.PI * 2);
    this.draw(`M${this.map([r, t + ry])}${d}Z`, true, true);
  }

  private arcCurves([cx, cy]: Point, [rx, ry]: Point, from: number, to: number): string {
    const steps = Math.max(1, Math.ceil(Math.abs(to - from) / (Math.PI / 2) - 1e-9));
    const step = (to - from) / steps;
    const k = (4 / 3) * Math.tan(step / 4);
    const points: Point[] = [];
    for (let i = 0; i < steps; i++) {
      const [a, z] = [from + i * step, from + (i + 1) * step];
      points.push(
        [cx + rx * (Math.cos(a) - k * Math.sin(a)), cy + ry * (Math.sin(a) + k * Math.cos(a))],
        [cx + rx * (Math.cos(z) + k * Math.sin(z)), cy + ry * (Math.sin(z) - k * Math.cos(z))],
        [cx + rx * Math.cos(z), cy + ry * Math.sin(z)],
      );
    }
    return this.curves(points);
  }

  /**
   * The part of the ellipse in `box` between the rays to `start` and `end`,
   * counterclockwise on the device unless `clockwise`.
   */
  arc(box: Rect, start: Point, end: Point, kind: 'arc' | 'arcTo' | 'chord' | 'pie', clockwise = false): void {
    const [rx, ry] = [(box.r - box.l) / 2, (box.b - box.t) / 2];
    if (!rx || !ry) return;
    const center: Point = [box.l + rx, box.t + ry];
    const angle = ([x, y]: Point): number => Math.atan2((y - center[1]) / ry, (x - center[0]) / rx);
    const [a, b, c, d] = this.matrix();
    // Angles grow clockwise on a device with y downwards, unless the box or the mapping mirrors.
    const grows = clockwise === (a * d - b * c) * rx * ry > 0;
    const from = angle(start);
    let to = angle(end);
    if (grows && to <= from) to += Math.PI * 2;
    if (!grows && to >= from) to -= Math.PI * 2;
    const at = (v: number): Point => [center[0] + rx * Math.cos(v), center[1] + ry * Math.sin(v)];
    const curve = this.arcCurves(center, [rx, ry], from, to);
    if (kind === 'arcTo') {
      this.continue(`L${this.map(at(from))}${curve}`, [at(to)]);
    } else if (kind === 'arc') {
      this.draw(`M${this.map(at(from))}${curve}`, false, true);
    } else {
      const close = kind === 'pie' ? `L${this.map(center)}Z` : 'Z';
      this.draw(`M${this.map(at(from))}${curve}${close}`, true, true);
    }
  }

  /** ANGLEARC: a line to, then a piece of, a circle; degrees counterclockwise. */
  angleArc(center: Point, radius: number, start: number, sweep: number): void {
    const from = (-start * Math.PI) / 180;
    const to = from - (Math.max(-360, Math.min(360, sweep)) * Math.PI) / 180;
    const at = (v: number): Point => [center[0] + radius * Math.cos(v), center[1] + radius * Math.sin(v)];
    this.continue(`L${this.map(at(from))}${this.arcCurves(center, [radius, radius], from, to)}`, [at(to)]);
  }

  // --- paths and clips ---

  beginPath(): void {
    this.abortPath();
    this.open = true;
  }
  endPath(): void {
    this.open = false;
  }
  abortPath(): void {
    [this.path, this.pathText] = [[], []];
    this.widened = this.open = false;
  }
  closeFigure(): void {
    if (this.open && this.path.length > 0) this.path.push('Z');
  }
  widenPath(): void {
    if (!this.open) this.widened = true;
  }
  /** Take the path as its outline and its text. */
  private takePath(): { d: string; texts: Array<(paint: string) => string>; widened: boolean } {
    const d = this.path.join('');
    const taken = { d: d && !d.startsWith('M') ? `M${this.map(this.dc.at)}${d}` : d, texts: this.pathText, widened: this.widened };
    this.abortPath();
    return taken;
  }
  paintPath(fill: boolean, stroke: boolean): void {
    const { d, texts, widened } = this.takePath();
    const elements = [...(d ? [(paint: string) => `<path d="${d}"${paint}/>`] : []), ...texts];
    if (!widened) {
      for (const element of elements) this.paint(element, fill, stroke);
      return;
    }
    // Filling the outline of a stroke is stroking with the brush.
    if (stroke) this.unsupported++;
    const { pen, brush } = this.dc;
    this.dc.pen = { ...pen, brush };
    for (const element of elements) this.paint(element, false, brush.color !== undefined || !!brush.bitmap);
    this.dc.pen = pen;
  }

  /** Combine the clip with the path. */
  clipToPath(mode: number): void {
    const { d, texts, widened } = this.takePath();
    if (widened) this.unsupported++;
    if (!d && texts.length === 0) return;
    const { evenOdd } = this.dc;
    const body = (d && clipPathOf(d, evenOdd)) + texts.map((element) => element('')).join('');
    this.clip(body, mode, texts.length === 0 && (evenOdd || isOneFigure(d)) ? d : undefined);
  }
  clipToRects(rects: readonly Rect[], mode: number, device = false): void {
    this.clipToOutline(this.outlineOf(rects, device) || 'M0 0Z', mode);
  }
  private outlineOf(rects: readonly Rect[], device = false): string {
    return rects
      .map(({ l, t, r, b }) =>
        device
          ? `M${n(l)} ${n(t)}H${n(r)}V${n(b)}H${n(l)}Z`
          : `${this.lines([[l, t], [r, t], [r, b], [l, b]])}Z`,
      )
      .join('');
  }
  /** Clip to an outline in device pixels that fills the same by either rule. */
  clipToOutline(d: string, mode: number): void {
    this.clip(clipPathOf(d, true), mode, d);
  }
  excludeRect(rect: Rect): void {
    this.clipToRects([rect], CLIP.diff);
  }
  offsetClip([x, y]: Point): void {
    const [a, b, c, d] = this.matrix();
    this.moveClip(x * a + y * c, x * b + y * d);
  }
  /** Move the clip by device pixels. */
  moveClip(x: number, y: number): void {
    const own = this.dc.clip;
    if (!own || own === this.dc.metaClip || (!x && !y)) return;
    this.dc.clip = this.defineClip(this.inClip(own, ` transform="translate(${n(x)} ${n(y)})"`), own.depth + 1);
  }
  resetClip(): void {
    this.dc.clip = this.dc.metaClip;
  }
  /** What the clip is now, no later record gets out of. */
  keepClip(): void {
    this.dc.metaClip = this.dc.clip;
  }

  /** Everything inside `clip`, for use within another. */
  private inClip(clip: Clip, attrs = ''): string {
    return `<path d="${EVERYWHERE}" clip-path="url(#c${clip.id})"${attrs}/>`;
  }
  private defineClip(body: string, depth: number, outer?: Clip, simple?: string): Clip {
    if (depth > MAX_CLIP_DEPTH || ++this.clips > MAX_CLIPS) throw new RangeError('too many clips');
    const inside = outer ? ` clip-path="url(#c${outer.id})"` : '';
    return { id: this.define('clipPath', `clipPathUnits="userSpaceOnUse"${inside}`, body), depth, simple };
  }

  /** Combine the clip with `body`, whose outline is `simple` if one path says it all. */
  private clip(body: string, mode: number, simple?: string): void {
    const own = this.dc.clip;
    const kept = this.dc.metaClip;
    const make = (content: string, outer?: Clip, outline?: string): Clip =>
      this.defineClip(content, (outer?.depth ?? 0) + 1, outer, outer ? undefined : outline);
    /** All but the shape. */
    const without = (outer?: Clip): Clip => {
      if (simple === undefined) throw new RangeError('no outline to clip away');
      const d = EVERYWHERE + simple;
      return make(clipPathOf(d, true), outer, d);
    };
    switch (mode) {
      case CLIP.and: this.dc.clip = make(body, own, simple); return;
      case CLIP.copy: this.dc.clip = make(body, kept, simple); return;
      case CLIP.diff: this.dc.clip = without(own); return;
      // Without a clip the region is everything.
      case CLIP.or:
        if (own) this.dc.clip = this.defineClip(this.inClip(own) + body, own.depth + 1, kept);
        return;
      case CLIP.xor: {
        if (!own) this.dc.clip = without();
        else if (own.simple !== undefined && simple !== undefined) {
          const d = own.simple + simple;
          this.dc.clip = make(clipPathOf(d, true), kept, d);
        } else {
          const outside = without(own);
          const inside = make(body);
          // The part of the shape outside the clip needs the clip's outline.
          if (own.simple === undefined) throw new RangeError('no outline to clip away');
          const rest = make(clipPathOf(EVERYWHERE + own.simple, true), inside);
          this.dc.clip = this.defineClip(this.inClip(outside) + this.inClip(rest), Math.max(outside.depth, rest.depth) + 1, kept);
        }
        return;
      }
      default: this.unsupported++;
    }
  }

  fillRects(rects: readonly Rect[], color?: string): void {
    this.withPaint(color ? { type: 'brush', color } : this.dc.brush, this.dc.rop, () => {
      for (const rect of rects) this.rect(rect);
    });
  }
  /** Run `paint` with a brush, no pen, and a drawing mode. */
  private withPaint(brush: Brush, rop: number, paint: () => void): void {
    const { brush: ownBrush, pen, rop: ownRop } = this.dc;
    Object.assign(this.dc, { brush, rop, pen: STOCK.get(8) });
    try {
      paint();
    } finally {
      Object.assign(this.dc, { brush: ownBrush, pen, rop: ownRop });
    }
  }

  /** A border inside a region, `w` and `h` thick. */
  frameRects(rects: readonly Rect[], brush: Brush, w: number, h: number): void {
    // Where rectangles meet the region has no border, which we do not work out.
    if (rects.length > 1) this.unsupported++;
    const inner = rects.map(({ l, t, r, b }) => ({ l: l + w, t: t + h, r: r - w, b: b - h }));
    const d = this.outlineOf(rects) + this.outlineOf(inner.filter(({ l, t, r, b }) => l < r && t < b));
    const { evenOdd } = this.dc;
    this.dc.evenOdd = true;
    this.withPaint(brush, this.dc.rop, () => this.draw(d, true, false));
    this.dc.evenOdd = evenOdd;
  }
  invertRects(rects: readonly Rect[]): void {
    this.withPaint(STOCK.get(0) as Brush, 6, () => rects.forEach((rect) => this.rect(rect)));
  }

  /** A raster operation without a picture: the brush and what is there. */
  pattern(rop: number, rect: Rect): void {
    const code = (rop >>> 16) & 0xff;
    // Black and white need no brush, not even a hollow one.
    const brush = code >> 4 === (code & 15) ? (STOCK.get(4) as Brush) : this.dc.brush;
    this.withPaint(brush, rop2OfRop3(code), () => this.rect(rect));
  }

  gradientRect({ l, t, r, b }: Rect, from: string, to: string, vertical: boolean): void {
    const [x1, y1] = this.map([l, t]).split(' ');
    const [x2, y2] = this.map(vertical ? [l, b] : [r, t]).split(' ');
    const id = this.define(
      'linearGradient',
      `gradientUnits="userSpaceOnUse" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"`,
      `<stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/>`,
    );
    this.write(`<path d="${this.lines([[l, t], [r, t], [r, b], [l, b]])}Z" fill="url(#p${id})"/>`);
  }

  /** Triangles with a color at each corner, which SVG has no paint for, as a picture of them. */
  gradientTriangles(triangles: ReadonlyArray<ReadonlyArray<{ at: Point; color: string }>>): void {
    const corners = triangles.map((t) =>
      t.map(({ at, color }) => {
        const [x, y] = this.map(at).split(' ').map(Number);
        return { x, y, color: [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16)) };
      }),
    );
    const all = corners.flat();
    if (all.length === 0) return;
    const [l, t] = [Math.min(...all.map((p) => p.x)), Math.min(...all.map((p) => p.y))];
    const [w, h] = [Math.max(...all.map((p) => p.x)) - l, Math.max(...all.map((p) => p.y)) - t];
    if (!(w > 0 && h > 0)) return;
    const density = Math.min(1, MAX_MESH_SIDE / Math.max(w, h));
    const bitmap = createBitmap(Math.ceil(w * density), Math.ceil(h * density));
    for (const [p, q, r] of corners) this.shade(bitmap, [p, q, r].map((c) => ({ ...c, x: (c.x - l) * density, y: (c.y - t) * density })));
    const d = corners.map((c) => `M${c.map(({ x, y }) => `${n(x)} ${n(y)}`).join('L')}Z`).join('');
    const clip = this.define('clipPath', 'clipPathUnits="userSpaceOnUse"', `<path d="${d}"/>`);
    const box = `x="${n(l)}" y="${n(t)}" width="${n(bitmap.width / density)}" height="${n(bitmap.height / density)}"`;
    this.write(`<g clip-path="url(#c${clip})">${this.image(bitmap, box)}</g>`);
  }

  private shade({ width, height, data }: Bitmap, [p, q, r]: Array<{ x: number; y: number; color: number[] }>): void {
    const area = (q.x - p.x) * (r.y - p.y) - (r.x - p.x) * (q.y - p.y);
    if (!area) return;
    // A pixel further out, so the clip along the edge cuts through color.
    const from = (...v: number[]): number => Math.max(0, Math.floor(Math.min(...v)) - 1);
    const to = (max: number, ...v: number[]): number => Math.min(max, Math.ceil(Math.max(...v)) + 1);
    const [x0, x1] = [from(p.x, q.x, r.x), to(width, p.x, q.x, r.x)];
    const [y0, y1] = [from(p.y, q.y, r.y), to(height, p.y, q.y, r.y)];
    this.countPixels(Math.max(0, x1 - x0) * Math.max(0, y1 - y0));
    const reach = 1.5 * Math.max(Math.hypot(q.x - p.x, q.y - p.y), Math.hypot(r.x - p.x, r.y - p.y), Math.hypot(q.x - r.x, q.y - r.y)) / Math.abs(area);
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const [dx, dy] = [x + 0.5 - p.x, y + 0.5 - p.y];
        const v = (dx * (r.y - p.y) - dy * (r.x - p.x)) / area;
        const w = (dy * (q.x - p.x) - dx * (q.y - p.y)) / area;
        const u = 1 - v - w;
        if (Math.min(u, v, w) < -reach) continue;
        const i = (y * width + x) * 4;
        const inside = Math.min(u, v, w) >= 0;
        if (!inside && data[i + 3]) continue;
        for (let c = 0; c < 3; c++) data[i + c] = u * p.color[c] + v * q.color[c] + w * r.color[c];
        data[i + 3] = 255;
      }
    }
  }

  // --- pictures ---

  /** An `<image>` whose bytes `finish` puts in place. */
  image(picture: Picture, attrs: string): string {
    const part = 'part' in picture ? picture.part : undefined;
    this.countPixels(part ? part.fullWidth * part.fullHeight : picture.width * picture.height);
    const href = `preserveAspectRatio="none" href="\u0000${this.images.push(picture) - 1}\u0000"`;
    if (!part) return `<image ${attrs} ${href}/>`;
    return (
      `<svg ${attrs} viewBox="${n(part.x)} ${n(part.y)} ${n(picture.width)} ${n(picture.height)}" preserveAspectRatio="none">` +
      `<image width="${part.fullWidth}" height="${part.fullHeight}" ${href}/></svg>`
    );
  }

  /** Draw a picture into a logical rectangle; a negative side mirrors it. */
  drawBitmap(picture: Picture, x: number, y: number, w: number, h: number, rop = 0xcc0020, opacity = 1): void {
    this.drawBitmapIn(picture, [w / picture.width, 0, 0, h / picture.height, x, y], rop, opacity);
  }

  /** `place` takes pixels of the picture to logical units. */
  drawBitmapIn(picture: Picture, place: Matrix, rop = 0xcc0020, opacity = 1): void {
    const code = (rop >>> 16) & 0xff;
    const blend = ROP_BLEND.get(code);
    const [a, b, c, d, e, f] = multiply(place, this.matrix());
    const attrs =
      `width="${picture.width}" height="${picture.height}"${opacity < 1 ? ` opacity="${n(opacity)}"` : ''}`;
    const transform = `matrix(${[a, b, c, d].map((v) => String(+v.toPrecision(8))).join(' ')} ${n(e)} ${n(f)})`;
    const put = (layer: Picture, mode: string): void => {
      const image = this.image(layer, attrs);
      // `<svg>` takes no transform of its own everywhere.
      this.write(
        image.startsWith('<svg') ? `<g transform="${transform}">${image}</g>` : image.replace('<image', `<image transform="${transform}"`),
        mode,
      );
    };
    if ('bytes' in picture) {
      if (blend === undefined) this.unsupported++;
      put(picture, blend ?? '');
      return;
    }
    if (blend !== undefined) {
      // White changes nothing under AND, nor black under OR and XOR. Say so with
      // alpha, since behind the drawing is no paper but the slide. A mask and its
      // picture then leave an icon without a white box.
      if (blend) clearColor(picture, blend === 'multiply' ? 255 : 0);
      put(picture, blend);
      return;
    }
    const { brush } = this.dc;
    // Does it depend on the brush at all, and has that a single color?
    if ((code >> 4) !== (code & 15) && (!brush.color || brush.hatch !== undefined || brush.bitmap)) {
      this.unsupported++;
      put(picture, '');
      return;
    }
    if (picture.width * picture.height * 3 > this.budget.pixels) throw new RangeError('too many pixels');
    for (const { bitmap, mode } of applyRop3(picture, code, brush.color ?? '#000000')) put(bitmap, mode);
  }

  // --- text ---

  /**
   * `advances` are the logical widths of the characters, when the file has them,
   * and `drops` how far down each moves the rest.
   */
  text(
    raw: string,
    at: Point,
    advances: readonly number[] | undefined,
    { drops, rtl = false, box }: { drops?: readonly number[]; rtl?: boolean; box?: Rect } = {},
  ): void {
    const { font, textAlign, textColor, world, opaque, backColor, charExtra, wordExtra } = this.dc;
    let content = raw;
    let face = font.face.replace(/^@/, '').replace(/['\\]/g, '');
    if (isSymbolFont(face)) {
      const symbols = readSymbolText(raw, face);
      // The host draws this as a picture, where no web font reaches.
      if (!symbols.complete || symbols.rare) this.unsupported++;
      // One code each, so the widths still fit.
      [content, face] = [symbols.text, ''];
    } else if (font.charset === 2) this.unsupported++; // SYMBOL_CHARSET: only that very font has the pictures
    const update = (textAlign & 1) !== 0;
    const origin = update ? this.dc.at : at;
    // A world transform turns and slants text too. Without one it stays upright
    // whatever the page does, only its size follows.
    const turned = world.slice(0, 4).join() !== '1,0,0,1';
    const [sx, sy] = turned ? [1, 1] : this.scale();
    const em = Math.abs(font.height || 12) * (font.height > 0 ? EM_OF_LINE : 1) * sy;
    const extra = (c: string): number => charExtra + (c === ' ' ? wordExtra : 0);
    const widths = advances?.map((v) => v * sx);
    const total = widths?.reduce((sum, v) => sum + v, 0);
    const side = textAlign & 6;
    const shift = total === undefined ? 0 : side === 6 ? -total / 2 : side === 2 ? -total : 0;
    const vertical = textAlign & 24;
    const down = vertical === 24 ? 0 : vertical === 8 ? -DESCENT * em : ASCENT * em;
    const [px, py] = this.map(origin).split(' ');
    const [a, b, c, d] = this.matrix();
    const linear = turned ? ` matrix(${[a, b, c, d].map((v) => String(+v.toPrecision(8))).join(' ')} 0 0)` : '';
    // Counterclockwise in logical units, so clockwise where the page is mirrored.
    // A world transform mirrors the text along with it.
    const mirrored = !turned && a * d - b * c < 0;
    const angle = (mirrored ? font.escapement : -font.escapement) / 10;
    const transform = `transform="translate(${px} ${py})${linear}${angle ? ` rotate(${n(angle)})` : ''}"`;

    const anchor = total === undefined && side ? ` text-anchor="${side === 6 ? 'middle' : 'end'}"` : '';
    let x = shift;
    const xs = widths?.map((v) => n((x += v) - v)).join(' ') ?? n(shift);
    let y = down;
    const ys = drops?.some(Boolean) ? drops.map((v) => n((y -= v * sy) + v * sy)).join(' ') : n(down);
    const decoration = [font.underline && 'underline', font.strikeOut && 'line-through'].filter(Boolean).join(' ');
    const spacing =
      (!widths && charExtra ? ` letter-spacing="${n(charExtra * sx)}"` : '') +
      (!widths && wordExtra ? ` word-spacing="${n(wordExtra * sx)}"` : '');
    const element = (paint: string): string =>
      `<text ${transform} x="${xs}" y="${ys}" xml:space="preserve"${paint} font-size="${n(em)}"` +
      // A face starting with @ is the same turned for vertical text.
      ` font-family="${xml(face ? `'${face}', sans-serif` : 'sans-serif')}"` +
      `${font.weight >= 600 ? ' font-weight="bold"' : ''}${font.italic ? ' font-style="italic"' : ''}` +
      `${rtl ? ' direction="rtl"' : ''}${spacing}` +
      `${decoration && ` text-decoration="${decoration}"`}${anchor}>${xml(content)}</text>`;

    if (update && total !== undefined) this.dc.at = [origin[0] + total / (sx || 1), origin[1]];
    else if (update && Array.from(raw, extra).some(Boolean)) this.unsupported++;
    if (this.open) {
      this.count(raw.length * 20);
      this.pathText.push(element);
      return;
    }
    const markup = element(` fill="${textColor}"`);
    const { clip } = this.dc;
    // ETO_CLIPPED
    if (box) this.clipToRects([box], CLIP.and);
    if (opaque && total !== undefined) {
      const top = down - ASCENT * em;
      this.write(
        `<path ${transform} d="M${n(shift)} ${n(top)}h${n(total)}v${n((ASCENT + DESCENT) * em)}h${n(-total)}Z" fill="${backColor}"/>`,
      );
    }
    this.write(markup);
    this.dc.clip = clip;
  }

  /** The drawing, or `undefined` when nothing was drawn. */
  async finish(): Promise<string | undefined> {
    if (this.out.length === 0) return undefined;
    const { l, t, r, b } = this.box;
    const hrefs: string[] = [];
    let room = MAX_IMAGE_BYTES;
    for (const picture of this.images) {
      const file = 'bytes' in picture;
      const bytes = !file ? await encodePngWithin(picture, room) : picture.bytes.length <= room ? picture.bytes : undefined;
      if (!bytes) this.unsupported++;
      room -= bytes?.length ?? 0;
      hrefs.push(`data:${bytes && file ? picture.mime : 'image/png'};base64,${bytes ? base64(bytes) : EMPTY_PNG}`);
    }
    const body = `<defs>${this.defs.join('')}</defs>${this.out.join('')}`;
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" width="${n(r - l)}" height="${n(b - t)}"` +
      ` viewBox="${n(l)} ${n(t)} ${n(r - l)} ${n(b - t)}">` +
      // eslint-disable-next-line no-control-regex
      `${body.replace(/\u0000(\d+)\u0000/g, (_, i: string) => hrefs[Number(i)])}</svg>`
    );
  }
}

const clipPathOf = (d: string, evenOdd: boolean): string =>
  `<path d="${d}"${evenOdd ? ' clip-rule="evenodd"' : ''}/>`;

/** Whether an outline is one rectangle or triangle, which no rule fills differently. */
const isOneFigure = (d: string): boolean => /^M[^MC]*$/.test(d) && (d.match(/L/g)?.length ?? 0) <= 3;

/** A bitmap of black and white in two other colors. */
export function twoColors({ width, height, data }: Bitmap, black: string, white: string): Bitmap {
  const out = createBitmap(width, height);
  const colors = [black, white].map((c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)));
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b] = colors[data[i] > 127 ? 1 : 0];
    out.data[i] = r;
    out.data[i + 1] = g;
    out.data[i + 2] = b;
    out.data[i + 3] = 255;
  }
  return out;
}

/**
 * Proportions of a common text face (Arial), for files that place text by the
 * top or bottom of a line whose real metrics only the renderer knows.
 */
export const ASCENT = 0.905;
export const DESCENT = 0.212;
const EM_OF_LINE = 1 / (ASCENT + DESCENT);

/** `lfCharSet` → the code page 8-bit text is in. */
const CODE_PAGES = new Map<number, string>([
  [128, 'shift_jis'], [129, 'euc-kr'], [134, 'gbk'], [136, 'big5'], [161, 'windows-1253'],
  [162, 'windows-1254'], [163, 'windows-1258'], [177, 'windows-1255'], [178, 'windows-1256'],
  [186, 'windows-1257'], [204, 'windows-1251'], [222, 'windows-874'], [238, 'windows-1250'],
]);

/** 8-bit text and how many bytes each character took, which is how widths count. */
export function decodeAnsi(bytes: Uint8Array, charset: number): { text: string; sizes: number[] } {
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(CODE_PAGES.get(charset) ?? 'windows-1252');
  } catch {
    decoder = new TextDecoder();
  }
  const text = decoder.decode(bytes);
  const wide = text.length < bytes.length;
  return { text, sizes: Array.from(text, (c) => (wide && c.charCodeAt(0) > 0x7f ? 2 : 1)) };
}
