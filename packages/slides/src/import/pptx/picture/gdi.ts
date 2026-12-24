import { encodePngWithin, MAX_PIXELS, type Bitmap } from './bitmap';

/**
 * The drawing half of the EMF and WMF players: a GDI device context that writes
 * SVG. The players read records ([MS-EMF], [MS-WMF]) and call this. What it
 * cannot draw it counts in `unsupported`, so the import can say so.
 *
 * Coordinates arrive in logical units and are mapped to device pixels here, so
 * the SVG has no transforms but those of text, pictures and patterns.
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
  | { type: 'pen'; color: string; width: number; style: number; dashes?: number[] }
  | { type: 'brush'; color?: string; hatch?: number; bitmap?: Bitmap }
  | { type: 'font'; font: Font }
  | { type: 'other' };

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
  brush: GdiObject & { type: 'brush' };
  font: Font;
  textColor: string;
  backColor: string;
  opaque: boolean;
  textAlign: number;
  evenOdd: boolean;
  rop: number;
  miter: number;
  at: Point;
  clip?: { id: number; depth: number };
}

const n = (v: number): string => {
  if (!Number.isFinite(v)) throw new RangeError('coordinate out of range');
  return String(Math.round(v * 1000) / 1000);
};

/** A `COLORREF`: 0x00BBGGRR. */
export const colorOf = (ref: number): string =>
  `#${[ref, ref >> 8, ref >> 16].map((v) => (v & 0xff).toString(16).padStart(2, '0')).join('')}`;

/** Text safe inside an attribute or an element, without what XML cannot hold. */
const xml = (text: string): string =>
  text
    .replace(/[^\t\n\r\x20-\ud7ff\ue000-\ufffd]|[\ud800-\udbff][\udc00-\udfff]/g, (c) => (c.length === 2 ? c : ''))
    .replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** Ternary raster operations we can say in SVG. */
const ROP_BLEND = new Map<number, string>([
  [0xcc0020, ''], // SRCCOPY
  [0x40cc0020, ''],
  // Exact where either side is black or white, as in the mask pairs they serve.
  [0x8800c6, 'multiply'], // SRCAND
  [0xee0086, 'screen'], // SRCPAINT
  [0x660046, 'difference'], // SRCINVERT
]);

/** Make the pixels whose channels all are `value` transparent. */
function clearColor({ data }: Bitmap, value: number): void {
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] === value && data[i + 1] === value && data[i + 2] === value) data[i + 3] = 0;
  }
}

/** One transparent pixel. */
const EMPTY_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

function base64(bytes: Uint8Array): string {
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
  private readonly images: Bitmap[] = [];
  private readonly patterns = new WeakMap<GdiObject, number>();
  private written = 0;
  private points = 0;
  private clips = 0;
  private ids = 0;
  /** Pixels its bitmaps may still have, decoded or drawn. */
  readonly budget = { pixels: MAX_PIXELS };
  /** The path between BEGINPATH and what uses it; `open` until ENDPATH. */
  private path: string[] = [];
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
    const object = index >= 0x80000000 ? STOCK.get(index - 0x80000000) : this.objects.get(index);
    if (object?.type === 'pen') this.dc.pen = object;
    else if (object?.type === 'brush') this.dc.brush = object;
    else if (object?.type === 'font') this.dc.font = object.font;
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

  private write(markup: string): void {
    this.written += markup.length + 40;
    if (this.written > MAX_SVG_CHARS) throw new RangeError('drawing too large');
    const { clip } = this.dc;
    this.out.push(clip ? `<g clip-path="url(#c${clip.id})">${markup}</g>` : markup);
  }

  private define(kind: string, attrs: string, body: string): number {
    const id = ++this.ids;
    const markup = `<${kind} id="${kind === 'clipPath' ? 'c' : 'p'}${id}" ${attrs}>${body}</${kind}>`;
    this.written += markup.length;
    if (this.written > MAX_SVG_CHARS) throw new RangeError('drawing too large');
    this.defs.push(markup);
    return id;
  }

  private fillAttrs(): string {
    const { brush, evenOdd, backColor, opaque } = this.dc;
    const rule = evenOdd ? ' fill-rule="evenodd"' : '';
    if (brush.bitmap) {
      const { width, height } = brush.bitmap;
      let id = this.patterns.get(brush);
      if (id === undefined) {
        const size = `width="${width}" height="${height}"`;
        id = this.define('pattern', `${size} patternUnits="userSpaceOnUse"`, this.image(brush.bitmap, size));
        this.patterns.set(brush, id);
      }
      return ` fill="url(#p${id})"${rule}`;
    }
    if (!brush.color) return ' fill="none"';
    if (brush.hatch === undefined) return ` fill="${brush.color}"${rule}`;
    // HS_HORIZONTAL, VERTICAL, FDIAGONAL, BDIAGONAL, CROSS and DIAGCROSS, 8 px apart.
    const lines = ['M0 4H8', 'M4 0V8', 'M0 0L8 8', 'M8 0L0 8', 'M0 4H8M4 0V8', 'M0 0L8 8M8 0L0 8'][brush.hatch];
    const back = opaque ? `<path d="M0 0H8V8H0Z" fill="${backColor}"/>` : '';
    const id = this.define(
      'pattern',
      'width="8" height="8" patternUnits="userSpaceOnUse"',
      `${back}<path d="${lines ?? ''}" stroke="${brush.color}" fill="none"/>`,
    );
    return ` fill="url(#p${id})"${rule}`;
  }

  private strokeAttrs(): string {
    const { pen, miter } = this.dc;
    const style = pen.style & 0xf;
    if (style === 5) return '';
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
      ` stroke="${pen.color}" stroke-width="${n(width)}" stroke-linecap="${dashes ? 'butt' : cap}"` +
      ` stroke-linejoin="${join}"${join === 'miter' ? ` stroke-miterlimit="${n(Math.max(1, miter))}"` : ''}` +
      (dashes?.some((v) => v > 0) ? ` stroke-dasharray="${dashes.map(n).join(' ')}"` : '')
    );
  }

  /** Paint `d`, or add it to the open path. */
  private draw(d: string, fill: boolean, stroke: boolean): void {
    if (this.open) {
      this.path.push(d);
      return;
    }
    const { rop } = this.dc;
    if (rop === 11) return; // R2_NOP
    if (rop !== 13) this.unsupported++;
    const strokes = stroke ? this.strokeAttrs() : '';
    const fills = fill ? this.fillAttrs() : ' fill="none"';
    if (fills === ' fill="none"' && !strokes) return;
    this.write(`<path d="${d}"${fills}${strokes}/>`);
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
    this.path = [];
    this.open = true;
  }
  endPath(): void {
    this.open = false;
  }
  abortPath(): void {
    this.path = [];
    this.open = false;
  }
  closeFigure(): void {
    if (this.open && this.path.length > 0) this.path.push('Z');
  }
  paintPath(fill: boolean, stroke: boolean): void {
    const d = this.path.join('');
    this.abortPath();
    if (d) this.draw(d.startsWith('M') ? d : `M${this.map(this.dc.at)}${d}`, fill, stroke);
  }
  /** RGN_AND narrows the clip, RGN_COPY replaces it. */
  clipToPath(mode: number): void {
    const d = this.path.join('');
    this.abortPath();
    if (d) this.clip(d, mode, this.dc.evenOdd);
  }
  clipToRects(rects: readonly Rect[], mode: number, device = false): void {
    const d = rects
      .map(({ l, t, r, b }) =>
        device
          ? `M${n(l)} ${n(t)}H${n(r)}V${n(b)}H${n(l)}Z`
          : `${this.lines([[l, t], [r, t], [r, b], [l, b]])}Z`,
      )
      .join('');
    this.clip(d || 'M0 0Z', mode, false);
  }
  /** Clip away a rectangle: everything but it, by even-odd. */
  excludeRect({ l, t, r, b }: Rect): void {
    const far = 1e6;
    this.clip(
      `M${-far} ${-far}H${far}V${far}H${-far}Z${this.lines([[l, t], [r, t], [r, b], [l, b]])}Z`,
      1,
      true,
    );
  }
  offsetClip([x, y]: Point): void {
    if (this.dc.clip && (x || y)) this.unsupported++;
  }
  resetClip(): void {
    this.dc.clip = undefined;
  }
  private clip(d: string, mode: number, evenOdd: boolean): void {
    const outer = mode === 1 ? this.dc.clip : undefined;
    const depth = (outer?.depth ?? 0) + 1;
    if ((mode !== 1 && mode !== 5) || depth > MAX_CLIP_DEPTH || ++this.clips > MAX_CLIPS) {
      this.unsupported++;
      return;
    }
    const id = this.define(
      'clipPath',
      `clipPathUnits="userSpaceOnUse"${outer ? ` clip-path="url(#c${outer.id})"` : ''}`,
      `<path d="${d}"${evenOdd ? ' clip-rule="evenodd"' : ''}/>`,
    );
    this.dc.clip = { id, depth };
  }

  fillRects(rects: readonly Rect[], color?: string): void {
    const { brush, pen } = this.dc;
    if (color) this.dc.brush = { type: 'brush', color };
    this.dc.pen = STOCK.get(8) as State['pen'];
    for (const rect of rects) this.rect(rect);
    Object.assign(this.dc, { brush, pen });
  }

  /** A raster operation without a source: the brush, black or white. */
  pattern(rop: number, rect: Rect): void {
    if (rop === 0xf00021) this.fillRects([rect]);
    else if (rop === 0x42) this.fillRects([rect], '#000000');
    else if (rop === 0xff0062) this.fillRects([rect], '#ffffff');
    else if (rop !== 0xaa0029) this.unsupported++;
  }

  gradientRect({ l, t, r, b }: Rect, from: string, to: string, vertical: boolean): void {
    const id = this.define(
      'linearGradient',
      vertical ? 'x1="0" y1="0" x2="0" y2="1"' : '',
      `<stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/>`,
    );
    this.write(`<path d="${this.lines([[l, t], [r, t], [r, b], [l, b]])}Z" fill="url(#p${id})"/>`);
  }

  // --- pictures ---

  /** An `<image>` whose bytes `finish` puts in place. */
  private image(bitmap: Bitmap, attrs: string): string {
    this.budget.pixels -= bitmap.width * bitmap.height;
    if (this.budget.pixels < 0) throw new RangeError('too many pixels');
    const token = `\u0000${this.images.push(bitmap) - 1}\u0000`;
    return `<image ${attrs} preserveAspectRatio="none" href="${token}"/>`;
  }

  /** Draw a bitmap into a logical rectangle; a negative side mirrors it. */
  drawBitmap(bitmap: Bitmap, x: number, y: number, w: number, h: number, rop = 0xcc0020, opacity = 1): void {
    const blend = ROP_BLEND.get(rop >>> 0);
    if (blend === undefined) this.unsupported++;
    // White changes nothing under AND, nor black under OR and XOR. Say so with
    // alpha, since behind the drawing is no paper but the slide. A mask and its
    // picture then leave an icon without a white box.
    if (blend) clearColor(bitmap, blend === 'multiply' ? 255 : 0);
    const [a, b, c, d, e, f] = multiply(
      [w / bitmap.width, 0, 0, h / bitmap.height, x, y],
      this.matrix(),
    );
    const style = blend ? ` style="mix-blend-mode:${blend}"` : '';
    this.write(
      this.image(
        bitmap,
        `width="${bitmap.width}" height="${bitmap.height}" transform="matrix(${[a, b, c, d].map((v) => String(+v.toPrecision(8))).join(' ')} ${n(e)} ${n(f)})"` +
          `${opacity < 1 ? ` opacity="${n(opacity)}"` : ''}${style}`,
      ),
    );
  }

  // --- text ---

  /** `advances` are the logical widths of the characters, when the file has them. */
  text(content: string, at: Point, advances: readonly number[] | undefined): void {
    if (this.open) {
      this.unsupported++;
      return;
    }
    const { font, textAlign, textColor, world, opaque, backColor } = this.dc;
    // SYMBOL_CHARSET: the characters only mean something in that very font.
    if (font.charset === 2) this.unsupported++;
    const update = (textAlign & 1) !== 0;
    const origin = update ? this.dc.at : at;
    const [sx, sy] = this.scale();
    const em = Math.abs(font.height || 12) * (font.height > 0 ? EM_OF_LINE : 1) * sy;
    const widths = advances?.map((v) => v * sx);
    const total = widths?.reduce((sum, v) => sum + v, 0);
    const side = textAlign & 6;
    const shift = total === undefined ? 0 : side === 6 ? -total / 2 : side === 2 ? -total : 0;
    const vertical = textAlign & 24;
    const down = vertical === 24 ? 0 : vertical === 8 ? -DESCENT * em : ASCENT * em;
    const angle = (Math.atan2(world[1], world[0]) * 180) / Math.PI - font.escapement / 10;

    let markup = '';
    if (opaque && total !== undefined) {
      const top = down - ASCENT * em;
      markup += `<path d="M${n(shift)} ${n(top)}h${n(total)}v${n((ASCENT + DESCENT) * em)}h${n(-total)}Z" fill="${backColor}"/>`;
    }
    const anchor = total === undefined && side ? ` text-anchor="${side === 6 ? 'middle' : 'end'}"` : '';
    let x = shift;
    const xs = widths?.map((v) => n((x += v) - v)).join(' ') ?? n(shift);
    const decoration = [font.underline && 'underline', font.strikeOut && 'line-through'].filter(Boolean).join(' ');
    // A face starting with @ is the same turned for vertical text.
    const face = font.face.replace(/^@/, '').replace(/['\\]/g, '');
    markup +=
      `<text x="${xs}" y="${n(down)}" xml:space="preserve" fill="${textColor}" font-size="${n(em)}"` +
      ` font-family="${xml(face ? `'${face}', sans-serif` : 'sans-serif')}"` +
      `${font.weight >= 600 ? ' font-weight="bold"' : ''}${font.italic ? ' font-style="italic"' : ''}` +
      `${decoration && ` text-decoration="${decoration}"`}${anchor}>${xml(content)}</text>`;
    const [px, py] = this.map(origin).split(' ');
    this.write(`<g transform="translate(${px} ${py})${angle ? ` rotate(${n(angle)})` : ''}">${markup}</g>`);
    if (update && total !== undefined) this.dc.at = [origin[0] + total / (sx || 1), origin[1]];
  }

  /** The drawing, or `undefined` when nothing was drawn. */
  async finish(): Promise<string | undefined> {
    if (this.out.length === 0) return undefined;
    const { l, t, r, b } = this.box;
    const hrefs: string[] = [];
    let room = MAX_IMAGE_BYTES;
    for (const bitmap of this.images) {
      const png = await encodePngWithin(bitmap, room);
      if (!png) this.unsupported++;
      room -= png?.length ?? 0;
      hrefs.push(`data:image/png;base64,${png ? base64(png) : EMPTY_PNG}`);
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

/**
 * Proportions of a common text face (Arial), for files that place text by the
 * top or bottom of a line whose real metrics only the renderer knows.
 */
const ASCENT = 0.905;
const DESCENT = 0.212;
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
