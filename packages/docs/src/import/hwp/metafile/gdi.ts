/**
 * The GDI playback core shared by the WMF and EMF players: device-context
 * state (SaveDC/RestoreDC), the logical → page mapping (window/viewport,
 * map modes, the EMF world transform), selected pen/brush/font, path
 * brackets, clipping, and emission of display-list commands. Semantics
 * follow [MS-WMF] / [MS-EMF] as implemented by rhwp (MIT)
 * `emf/converter/device_context.rs` and `wmf/converter/svg/device_context.rs`.
 */
import type {
  Clip,
  Composite,
  DisplayCommand,
  FillStyle,
  Path,
  PathOp,
  RasterImage,
  StrokeStyle,
  TextCommand,
  TextGlyph,
  ViewBox,
} from './display-list.js';
import { MetafileLimitError } from './reader.js';

export interface MetafileLimits {
  /** Records read before playback stops. */
  maxRecords: number;
  /** Object-table slots (WMF) / live handles (EMF). */
  maxObjects: number;
  /** Points summed over every polyline / polygon / bezier. */
  maxPoints: number;
  /** Display-list commands. */
  maxCommands: number;
  /** Pixels in one DIB. */
  maxImagePixels: number;
  /** Pixels summed over every decoded DIB. */
  maxTotalImagePixels: number;
  /** SaveDC nesting. */
  maxSaveDepth: number;
}

export const DEFAULT_METAFILE_LIMITS: MetafileLimits = {
  maxRecords: 200_000,
  maxObjects: 65_536,
  maxPoints: 2_000_000,
  maxCommands: 200_000,
  maxImagePixels: 16 * 1024 * 1024,
  maxTotalImagePixels: 48 * 1024 * 1024,
  maxSaveDepth: 1024,
};

export interface Pen {
  style: number;
  /** Logical units; 0 = cosmetic one-pixel pen. */
  width: number;
  color: number;
  cosmetic: boolean;
  /** PS_USERSTYLE dash lengths, logical units. */
  userDash?: number[];
}

export interface Brush {
  style: number;
  color: number;
  hatch: number;
}

export interface Font {
  height: number;
  escapement: number;
  weight: number;
  italic: boolean;
  underline: boolean;
  strikeout: boolean;
  charset: number;
  face: string;
}

export type GdiObject =
  | { type: 'pen'; pen: Pen }
  | { type: 'brush'; brush: Brush }
  | { type: 'font'; font: Font }
  | { type: 'other' };

type Affine = readonly [number, number, number, number, number, number];
const IDENTITY: Affine = [1, 0, 0, 1, 0, 0];

interface DC {
  pen: Pen;
  brush: Brush;
  font: Font;
  textColor: number;
  bkColor: number;
  bkMode: number;
  textAlign: number;
  polyFillMode: number;
  arcClockwise: boolean;
  mapMode: number;
  windowOrg: [number, number];
  windowExt: [number, number];
  windowExtSet: boolean;
  viewportOrg: [number, number];
  viewportExt: [number, number];
  viewportExtSet: boolean;
  world: Affine;
  pos: [number, number];
  clip?: Clip;
}

export const PS_NULL = 5;
const BS_NULL = 1;
const BS_HATCHED = 2;
const TRANSPARENT = 1;
const OPAQUE = 2;

export const DEFAULT_PEN: Pen = { style: 0, width: 0, color: 0, cosmetic: true };
export const NULL_PEN: Pen = { style: PS_NULL, width: 0, color: 0, cosmetic: true };
export const DEFAULT_BRUSH: Brush = { style: 0, color: 0xffffff, hatch: 0 };
export const NULL_BRUSH: Brush = { style: BS_NULL, color: 0, hatch: 0 };
export const DEFAULT_FONT: Font = {
  height: 0,
  escapement: 0,
  weight: 400,
  italic: false,
  underline: false,
  strikeout: false,
  charset: 1,
  face: '',
};

/** EMF stock objects (index = handle & 0x7fffffff). */
export function stockObject(index: number): GdiObject | undefined {
  const gray = (v: number) => v | (v << 8) | (v << 16);
  switch (index) {
    case 0:
      return { type: 'brush', brush: { style: 0, color: 0xffffff, hatch: 0 } };
    case 1:
      return { type: 'brush', brush: { style: 0, color: gray(0xc0), hatch: 0 } };
    case 2:
      return { type: 'brush', brush: { style: 0, color: gray(0x80), hatch: 0 } };
    case 3:
      return { type: 'brush', brush: { style: 0, color: gray(0x40), hatch: 0 } };
    case 4:
      return { type: 'brush', brush: { style: 0, color: 0, hatch: 0 } };
    case 5:
      return { type: 'brush', brush: NULL_BRUSH };
    case 6:
      return { type: 'pen', pen: { style: 0, width: 0, color: 0xffffff, cosmetic: true } };
    case 7:
      return { type: 'pen', pen: DEFAULT_PEN };
    case 8:
      return { type: 'pen', pen: NULL_PEN };
    case 10:
    case 11:
    case 12:
    case 13:
    case 14:
    case 16:
    case 17:
      return { type: 'font', font: DEFAULT_FONT };
    case 18:
      return { type: 'brush', brush: DEFAULT_BRUSH };
    case 19:
      return { type: 'pen', pen: DEFAULT_PEN };
    default:
      return undefined;
  }
}

export function colorHex(colorref: number): string {
  const r = colorref & 0xff;
  const g = (colorref >>> 8) & 0xff;
  const b = (colorref >>> 16) & 0xff;
  return '#' + ((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1);
}

// --- text decoding -------------------------------------------------------

const decoders = new Map<string, TextDecoder | null>();
function decoder(label: string, fatal = false): TextDecoder | null {
  const key = `${label}|${fatal}`;
  if (!decoders.has(key)) {
    let d: TextDecoder | null = null;
    try {
      d = new TextDecoder(label, { fatal });
    } catch {
      d = null;
    }
    decoders.set(key, d);
  }
  return decoders.get(key)!;
}

/** The multi-byte encoding a font charset implies, if any. */
export function charsetEncoding(charset: number): string | undefined {
  switch (charset) {
    case 129: // HANGUL_CHARSET
    case 1: // DEFAULT_CHARSET — Hangul files come from a Korean locale
      return 'euc-kr';
    case 128:
      return 'shift_jis';
    case 134:
      return 'gbk';
    case 136:
      return 'big5';
    default:
      return undefined;
  }
}

function latin1(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return s;
}

/** Decode 8-bit GDI text (CP949 for Hangul fonts, else Latin-1). */
export function decodeAnsi(bytes: Uint8Array, charset: number): string {
  const nul = bytes.indexOf(0);
  const b = nul >= 0 ? bytes.subarray(0, nul) : bytes;
  const encoding = charsetEncoding(charset);
  if (encoding && b.some((x) => x >= 0x80)) {
    // DEFAULT_CHARSET text may still be plain Latin-1: only trust CP949 when it decodes cleanly.
    const strict = decoder(encoding, charset === 1);
    if (strict) {
      try {
        return strict.decode(b);
      } catch {
        /* fall through */
      }
    }
  }
  return latin1(b);
}

/** Split DBCS text into per-character byte runs (for dx arrays, one entry per byte). */
export function splitAnsiChars(bytes: Uint8Array, charset: number): Uint8Array[] {
  const encoding = charsetEncoding(charset);
  const out: Uint8Array[] = [];
  for (let i = 0; i < bytes.length; ) {
    const b = bytes[i];
    const lead =
      encoding === 'shift_jis'
        ? (b >= 0x81 && b <= 0x9f) || (b >= 0xe0 && b <= 0xfc)
        : encoding !== undefined && b >= 0x81 && b <= 0xfe;
    const n = lead && i + 1 < bytes.length ? 2 : 1;
    out.push(bytes.subarray(i, i + n));
    i += n;
  }
  return out;
}

export function decodeUtf16(bytes: Uint8Array): string {
  const d = decoder('utf-16le');
  let s = d ? d.decode(bytes) : '';
  const nul = s.indexOf('\0');
  if (nul >= 0) s = s.slice(0, nul);
  return s;
}

// --- the player ----------------------------------------------------------

const KAPPA = 0.5522847498;

function defaultDC(): DC {
  return {
    pen: DEFAULT_PEN,
    brush: DEFAULT_BRUSH,
    font: DEFAULT_FONT,
    textColor: 0,
    bkColor: 0xffffff,
    bkMode: OPAQUE,
    textAlign: 0,
    polyFillMode: 1,
    arcClockwise: false,
    mapMode: 1,
    windowOrg: [0, 0],
    windowExt: [1, 1],
    windowExtSet: false,
    viewportOrg: [0, 0],
    viewportExt: [1, 1],
    viewportExtSet: false,
    world: IDENTITY,
    pos: [0, 0],
  };
}

function cloneDC(dc: DC): DC {
  return {
    ...dc,
    windowOrg: [...dc.windowOrg],
    windowExt: [...dc.windowExt],
    viewportOrg: [...dc.viewportOrg],
    viewportExt: [...dc.viewportExt],
    pos: [...dc.pos],
  };
}

export interface ImageBlit {
  image: RasterImage;
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  /** Destination in logical units. */
  dx: number;
  dy: number;
  dw: number;
  dh: number;
  rop: number;
}

export interface TextRun {
  x: number;
  y: number;
  /** One entry per run (character), already decoded. */
  chars: string[];
  /** Logical advance per char (optional). */
  dx?: number[];
  /** Vertical advance per char (ETO_PDY). */
  dy?: number[];
  options: number;
  rect?: [number, number, number, number];
}

const ETO_OPAQUE = 0x0002;
const ETO_CLIPPED = 0x0004;
const TA_UPDATECP = 0x0001;

export class GdiPlayer {
  dc: DC = defaultDC();
  private stack: DC[] = [];
  readonly commands: DisplayCommand[] = [];
  private points = 0;
  private imagePixels = 0;
  private mapVersion = 0;
  private cachedMatrix: { version: number; m: Affine } | undefined;
  private cachedStroke: { pen: Pen; version: number; style: StrokeStyle | undefined } | undefined;
  private cachedFill: { key: string; style: FillStyle | undefined } | undefined;
  /** Path bracket (EMF BEGINPATH … ENDPATH). */
  private pathActive = false;
  private path: Path = [];
  private minX = Infinity;
  private minY = Infinity;
  private maxX = -Infinity;
  private maxY = -Infinity;

  constructor(
    readonly format: 'wmf' | 'emf',
    readonly limits: MetafileLimits,
    /** Device pixels per millimetre, for the fixed map modes. */
    private readonly pxPerMm: readonly [number, number] = [96 / 25.4, 96 / 25.4],
  ) {}

  // --- state ---------------------------------------------------------

  touchMapping(): void {
    this.mapVersion++;
  }

  save(): void {
    if (this.stack.length >= this.limits.maxSaveDepth) throw new MetafileLimitError('SaveDC depth');
    this.stack.push(cloneDC(this.dc));
  }

  /** GDI RestoreDC: negative = relative to the top, positive = absolute depth. */
  restore(n: number): void {
    let target: number;
    if (n < 0) target = this.stack.length + n;
    else if (n > 0) target = n - 1;
    else return;
    if (target < 0 || target >= this.stack.length) return;
    this.dc = this.stack[target];
    this.stack.length = target;
    this.touchMapping();
  }

  setWindowOrg(x: number, y: number): void {
    this.dc.windowOrg = [x, y];
    this.touchMapping();
  }
  setWindowExt(x: number, y: number): void {
    if (x === 0 || y === 0) return;
    this.dc.windowExt = [x, y];
    this.dc.windowExtSet = true;
    this.touchMapping();
  }
  setViewportOrg(x: number, y: number): void {
    this.dc.viewportOrg = [x, y];
    this.touchMapping();
  }
  setViewportExt(x: number, y: number): void {
    if (x === 0 || y === 0) return;
    this.dc.viewportExt = [x, y];
    this.dc.viewportExtSet = true;
    this.touchMapping();
  }
  setMapMode(mode: number): void {
    if (mode >= 1 && mode <= 8) {
      this.dc.mapMode = mode;
      this.touchMapping();
    }
  }
  setWorld(m: Affine): void {
    if (!m.every(Number.isFinite)) return;
    this.dc.world = m;
    this.touchMapping();
  }
  /** EMR_MODIFYWORLDTRANSFORM ([MS-EMF] 2.1.24). */
  modifyWorld(m: Affine, mode: number): void {
    if (mode === 1) this.setWorld(IDENTITY);
    else if (mode === 2) this.setWorld(multiply(m, this.dc.world));
    else if (mode === 3) this.setWorld(multiply(this.dc.world, m));
    else if (mode === 4) this.setWorld(m);
  }

  /** Logical → page affine (x' = a·x + c·y + e, y' = b·x + d·y + f). */
  matrix(): Affine {
    if (this.cachedMatrix?.version === this.mapVersion) return this.cachedMatrix.m;
    const dc = this.dc;
    let sx = 1;
    let sy = 1;
    const mode = this.format === 'wmf' ? (dc.mapMode === 7 ? 7 : 8) : dc.mapMode;
    if (mode === 7 || mode === 8) {
      // WMF players treat the window as anisotropic whatever the map mode.
      sx = dc.viewportExtSet ? dc.viewportExt[0] / dc.windowExt[0] : Math.sign(dc.windowExt[0]) || 1;
      sy = dc.viewportExtSet ? dc.viewportExt[1] / dc.windowExt[1] : Math.sign(dc.windowExt[1]) || 1;
      if (mode === 7) {
        const s = Math.min(Math.abs(sx), Math.abs(sy));
        sx = Math.sign(sx) * s;
        sy = Math.sign(sy) * s;
      }
    } else if (mode >= 2 && mode <= 6) {
      const mm = [0.1, 0.01, 0.254, 0.0254, 25.4 / 1440][mode - 2];
      sx = mm * this.pxPerMm[0];
      sy = -mm * this.pxPerMm[1];
    }
    const [m11, m12, m21, m22, dx, dy] = dc.world;
    const [wox, woy] = dc.windowOrg;
    const [vox, voy] = dc.viewportOrg;
    const m: Affine = [m11 * sx, m12 * sy, m21 * sx, m22 * sy, (dx - wox) * sx + vox, (dy - woy) * sy + voy];
    const safe: Affine = m.every(Number.isFinite) ? m : IDENTITY;
    this.cachedMatrix = { version: this.mapVersion, m: safe };
    return safe;
  }

  toPage(x: number, y: number): [number, number] {
    const [a, b, c, d, e, f] = this.matrix();
    const px = a * x + c * y + e;
    const py = b * x + d * y + f;
    if (px < this.minX) this.minX = px;
    if (px > this.maxX) this.maxX = px;
    if (py < this.minY) this.minY = py;
    if (py > this.maxY) this.maxY = py;
    return [px, py];
  }

  /** Window rectangle in page space (WMF picture frame). */
  windowViewBox(): ViewBox | undefined {
    const dc = this.dc;
    if (!dc.windowExtSet) return undefined;
    const [a, b, c, d, e, f] = this.matrix();
    const map = (x: number, y: number) => [a * x + c * y + e, b * x + d * y + f];
    const [x0, y0] = map(dc.windowOrg[0], dc.windowOrg[1]);
    const [x1, y1] = map(dc.windowOrg[0] + dc.windowExt[0], dc.windowOrg[1] + dc.windowExt[1]);
    return { left: Math.min(x0, x1), top: Math.min(y0, y1), right: Math.max(x0, x1), bottom: Math.max(y0, y1) };
  }

  contentBounds(): ViewBox | undefined {
    if (!(this.maxX >= this.minX && this.maxY >= this.minY)) return undefined;
    return { left: this.minX, top: this.minY, right: this.maxX, bottom: this.maxY };
  }

  private lineScale(): number {
    const [a, b, c, d] = this.matrix();
    return Math.sqrt(Math.abs(a * d - b * c));
  }

  countPoints(n: number): void {
    this.points += n;
    if (this.points > this.limits.maxPoints) throw new MetafileLimitError('points');
  }

  countImage(pixels: number): boolean {
    if (this.imagePixels + pixels > this.limits.maxTotalImagePixels) return false;
    this.imagePixels += pixels;
    return true;
  }

  private push(cmd: DisplayCommand): void {
    if (this.commands.length >= this.limits.maxCommands) throw new MetafileLimitError('commands');
    this.commands.push(cmd);
  }

  // --- selected objects ---------------------------------------------

  select(obj: GdiObject | undefined): void {
    if (!obj) return;
    if (obj.type === 'pen') this.dc.pen = obj.pen;
    else if (obj.type === 'brush') this.dc.brush = obj.brush;
    else if (obj.type === 'font') this.dc.font = obj.font;
  }

  private stroke(): StrokeStyle | undefined {
    const pen = this.dc.pen;
    const c = this.cachedStroke;
    if (c && c.pen === pen && c.version === this.mapVersion) return c.style;
    let style: StrokeStyle | undefined;
    const kind = pen.style & 0x0f;
    if (kind !== PS_NULL) {
      const cosmetic = pen.cosmetic || pen.width <= 0;
      const width = cosmetic ? 0 : pen.width * this.lineScale();
      const capBits = pen.style & 0x0f00;
      const joinBits = pen.style & 0xf000;
      style = {
        color: colorHex(pen.color),
        width,
        cosmetic,
        cap: cosmetic ? 'butt' : capBits === 0x100 ? 'square' : capBits === 0x200 ? 'butt' : 'round',
        join: cosmetic ? 'miter' : joinBits === 0x1000 ? 'bevel' : joinBits === 0x2000 ? 'miter' : 'round',
      };
      const dash = dashFor(kind, pen);
      if (dash) style.dash = dash;
    }
    this.cachedStroke = { pen, version: this.mapVersion, style };
    return style;
  }

  private fill(): FillStyle | undefined {
    const { brush, polyFillMode, bkMode, bkColor } = this.dc;
    if (brush.style === BS_NULL) return undefined;
    const key = `${brush.style}|${brush.color}|${brush.hatch}|${polyFillMode}|${bkMode}|${bkColor}`;
    if (this.cachedFill?.key === key) return this.cachedFill.style;
    const style: FillStyle = {
      color: colorHex(brush.color),
      rule: polyFillMode === 2 ? 'nonzero' : 'evenodd',
    };
    if (brush.style === BS_HATCHED && brush.hatch >= 0 && brush.hatch <= 5) {
      style.hatch = brush.hatch;
      if (bkMode === OPAQUE) style.hatchBackground = colorHex(bkColor);
    }
    this.cachedFill = { key, style };
    return style;
  }

  // --- path construction -------------------------------------------

  private polyPath(points: readonly number[], close: boolean): Path {
    this.countPoints(points.length / 2);
    const path: Path = [];
    for (let i = 0; i + 1 < points.length; i += 2) {
      const [x, y] = this.toPage(points[i], points[i + 1]);
      path.push(i === 0 ? ['M', x, y] : ['L', x, y]);
    }
    if (close && path.length) path.push(['Z']);
    return path;
  }

  private rectPath(l: number, t: number, r: number, b: number): Path {
    return this.polyPath([l, t, r, t, r, b, l, b], true);
  }

  private ellipsePath(l: number, t: number, r: number, b: number): Path {
    const cx = (l + r) / 2;
    const cy = (t + b) / 2;
    const rx = Math.abs(r - l) / 2;
    const ry = Math.abs(b - t) / 2;
    const kx = rx * KAPPA;
    const ky = ry * KAPPA;
    const P = (x: number, y: number) => this.toPage(x, y);
    const C = (x1: number, y1: number, x2: number, y2: number, x: number, y: number): PathOp => [
      'C',
      ...P(x1, y1),
      ...P(x2, y2),
      ...P(x, y),
    ];
    this.countPoints(13);
    return [
      ['M', ...P(cx + rx, cy)],
      C(cx + rx, cy + ky, cx + kx, cy + ry, cx, cy + ry),
      C(cx - kx, cy + ry, cx - rx, cy + ky, cx - rx, cy),
      C(cx - rx, cy - ky, cx - kx, cy - ry, cx, cy - ry),
      C(cx + kx, cy - ry, cx + rx, cy - ky, cx + rx, cy),
      ['Z'],
    ];
  }

  private roundRectPath(l: number, t: number, r: number, b: number, w: number, h: number): Path {
    const x0 = Math.min(l, r);
    const x1 = Math.max(l, r);
    const y0 = Math.min(t, b);
    const y1 = Math.max(t, b);
    const rx = Math.min(Math.abs(w) / 2, (x1 - x0) / 2);
    const ry = Math.min(Math.abs(h) / 2, (y1 - y0) / 2);
    if (rx <= 0 || ry <= 0) return this.rectPath(x0, y0, x1, y1);
    const kx = rx * (1 - KAPPA);
    const ky = ry * (1 - KAPPA);
    const P = (x: number, y: number) => this.toPage(x, y);
    this.countPoints(17);
    return [
      ['M', ...P(x0 + rx, y0)],
      ['L', ...P(x1 - rx, y0)],
      ['C', ...P(x1 - kx, y0), ...P(x1, y0 + ky), ...P(x1, y0 + ry)],
      ['L', ...P(x1, y1 - ry)],
      ['C', ...P(x1, y1 - ky), ...P(x1 - kx, y1), ...P(x1 - rx, y1)],
      ['L', ...P(x0 + rx, y1)],
      ['C', ...P(x0 + kx, y1), ...P(x0, y1 - ky), ...P(x0, y1 - ry)],
      ['L', ...P(x0, y0 + ry)],
      ['C', ...P(x0, y0 + ky), ...P(x0 + kx, y0), ...P(x0 + rx, y0)],
      ['Z'],
    ];
  }

  /**
   * Arc points on the ellipse inscribed in (l,t,r,b) from the radial through
   * (xs,ys) to the radial through (xe,ye), in the DC's arc direction
   * (counter-clockwise on the page by default).
   */
  private arcPoints(l: number, t: number, r: number, b: number, xs: number, ys: number, xe: number, ye: number): number[] {
    const cx = (l + r) / 2;
    const cy = (t + b) / 2;
    const rx = Math.abs(r - l) / 2 || 1e-9;
    const ry = Math.abs(b - t) / 2 || 1e-9;
    const a1 = Math.atan2((ys - cy) / ry, (xs - cx) / rx);
    const a2 = Math.atan2((ye - cy) / ry, (xe - cx) / rx);
    const [a, bb, c, d] = this.matrix();
    // Counter-clockwise on a y-down page is decreasing angle in a y-down logical space.
    const flipped = a * d - bb * c < 0;
    const decreasing = this.dc.arcClockwise === flipped;
    let sweep = a2 - a1;
    if (decreasing) {
      while (sweep >= 0) sweep -= 2 * Math.PI;
    } else {
      while (sweep <= 0) sweep += 2 * Math.PI;
    }
    const n = Math.max(2, Math.min(96, Math.ceil(Math.abs(sweep) / (Math.PI / 24))));
    const pts: number[] = [];
    for (let i = 0; i <= n; i++) {
      const ang = a1 + (sweep * i) / n;
      pts.push(cx + rx * Math.cos(ang), cy + ry * Math.sin(ang));
    }
    return pts;
  }

  // --- emission ------------------------------------------------------

  private emit(path: Path, fill: boolean, stroke: boolean): void {
    if (!path.length) return;
    if (this.pathActive) {
      this.path.push(...path);
      return;
    }
    const f = fill ? this.fill() : undefined;
    const s = stroke ? this.stroke() : undefined;
    if (!f && !s) return;
    const cmd: DisplayCommand = { kind: 'path', path };
    if (f) cmd.fill = f;
    if (s) cmd.stroke = s;
    if (this.dc.clip) cmd.clip = this.dc.clip;
    this.push(cmd);
  }

  polygon(points: readonly number[]): void {
    if (points.length < 4) return;
    this.emit(this.polyPath(points, true), true, true);
  }

  polyPolygon(polys: readonly (readonly number[])[]): void {
    const path: Path = [];
    for (const p of polys) if (p.length >= 4) path.push(...this.polyPath(p, true));
    this.emit(path, true, true);
  }

  polyline(points: readonly number[]): void {
    if (points.length < 4) return;
    this.emit(this.polyPath(points, false), false, true);
  }

  polyPolyline(polys: readonly (readonly number[])[]): void {
    const path: Path = [];
    for (const p of polys) if (p.length >= 4) path.push(...this.polyPath(p, false));
    this.emit(path, false, true);
  }

  rectangle(l: number, t: number, r: number, b: number): void {
    this.emit(this.rectPath(l, t, r, b), true, true);
  }

  roundRect(l: number, t: number, r: number, b: number, w: number, h: number): void {
    this.emit(this.roundRectPath(l, t, r, b, w, h), true, true);
  }

  ellipse(l: number, t: number, r: number, b: number): void {
    this.emit(this.ellipsePath(l, t, r, b), true, true);
  }

  arc(kind: 'arc' | 'pie' | 'chord', l: number, t: number, r: number, b: number, xs: number, ys: number, xe: number, ye: number): void {
    const pts = this.arcPoints(l, t, r, b, xs, ys, xe, ye);
    if (kind === 'pie') pts.unshift((l + r) / 2, (t + b) / 2);
    this.emit(this.polyPath(pts, kind !== 'arc'), kind !== 'arc', true);
  }

  /** EMR_ARCTO: a line to the arc start, the arc, current position at its end. */
  arcTo(l: number, t: number, r: number, b: number, xs: number, ys: number, xe: number, ye: number): void {
    const pts = this.arcPoints(l, t, r, b, xs, ys, xe, ye);
    this.polylineTo(pts);
  }

  moveTo(x: number, y: number): void {
    this.dc.pos = [x, y];
    if (this.pathActive) this.path.push(['M', ...this.toPage(x, y)]);
  }

  lineTo(x: number, y: number): void {
    this.polylineTo([x, y]);
  }

  /** Lines from the current position through `points`; moves the position. */
  polylineTo(points: readonly number[]): void {
    if (points.length < 2) return;
    this.countPoints(points.length / 2 + 1);
    const ops: PathOp[] = [];
    for (let i = 0; i + 1 < points.length; i += 2) ops.push(['L', ...this.toPage(points[i], points[i + 1])]);
    this.extendFromCurrent(ops);
    this.dc.pos = [points[points.length - 2], points[points.length - 1]];
  }

  /** Cubic beziers from the current position (3 points each); moves the position. */
  polyBezierTo(points: readonly number[]): void {
    const n = Math.floor(points.length / 6) * 6;
    if (n === 0) return;
    this.countPoints(n / 2 + 1);
    const ops: PathOp[] = [];
    for (let i = 0; i < n; i += 6) {
      ops.push([
        'C',
        ...this.toPage(points[i], points[i + 1]),
        ...this.toPage(points[i + 2], points[i + 3]),
        ...this.toPage(points[i + 4], points[i + 5]),
      ]);
    }
    this.extendFromCurrent(ops);
    this.dc.pos = [points[n - 2], points[n - 1]];
  }

  /** A start point followed by bezier triples (POLYBEZIER). */
  polyBezier(points: readonly number[]): void {
    if (points.length < 8) return;
    const saved = this.dc.pos;
    const wasActive = this.pathActive;
    if (wasActive) {
      this.path.push(['M', ...this.toPage(points[0], points[1])]);
      this.dc.pos = [points[0], points[1]];
      this.polyBezierTo(points.slice(2));
    } else {
      const start: [number, number] = this.toPage(points[0], points[1]);
      const n = Math.floor((points.length - 2) / 6) * 6;
      this.countPoints(n / 2 + 1);
      const path: Path = [['M', ...start]];
      for (let i = 2; i < 2 + n; i += 6) {
        path.push([
          'C',
          ...this.toPage(points[i], points[i + 1]),
          ...this.toPage(points[i + 2], points[i + 3]),
          ...this.toPage(points[i + 4], points[i + 5]),
        ]);
      }
      this.emit(path, false, true);
    }
    this.dc.pos = saved;
  }

  private extendFromCurrent(ops: PathOp[]): void {
    const start = this.toPage(this.dc.pos[0], this.dc.pos[1]);
    if (this.pathActive) {
      const last = this.path[this.path.length - 1];
      if (!last || last[0] === 'Z') this.path.push(['M', ...start]);
      this.path.push(...ops);
      return;
    }
    const stroke = this.stroke();
    if (!stroke) return;
    // Merge runs of LINETO into one stroked path.
    const prev = this.commands[this.commands.length - 1];
    if (
      prev &&
      prev.kind === 'path' &&
      !prev.fill &&
      prev.stroke === stroke &&
      prev.clip === this.dc.clip &&
      prev.path.length < 4096
    ) {
      const end = prev.path[prev.path.length - 1];
      if (end[0] !== 'Z' && end[end.length - 2] === start[0] && end[end.length - 1] === start[1]) {
        prev.path.push(...ops);
        return;
      }
    }
    this.emit([['M', ...start], ...ops], false, true);
  }

  // --- path brackets (EMF) -------------------------------------------

  beginPath(): void {
    this.pathActive = true;
    this.path = [];
  }
  endPath(): void {
    this.pathActive = false;
  }
  abortPath(): void {
    this.pathActive = false;
    this.path = [];
  }
  closeFigure(): void {
    if (this.pathActive && this.path.length) this.path.push(['Z']);
  }
  /** FILLPATH / STROKEPATH / STROKEANDFILLPATH. */
  drawPath(fill: boolean, stroke: boolean): void {
    const path = this.path;
    this.pathActive = false;
    this.path = [];
    if (fill) {
      // Filling closes every open figure.
      const closed: Path = [];
      for (let i = 0; i < path.length; i++) {
        const op = path[i];
        if (op[0] === 'M' && closed.length && closed[closed.length - 1][0] !== 'Z') closed.push(['Z']);
        closed.push(op);
      }
      if (closed.length && closed[closed.length - 1][0] !== 'Z') closed.push(['Z']);
      this.emit(closed, true, stroke);
    } else {
      this.emit(path, false, stroke);
    }
  }

  // --- clipping --------------------------------------------------------

  intersectClipRect(l: number, t: number, r: number, b: number): void {
    const rect = this.rectPath(l, t, r, b);
    this.dc.clip = [...(this.dc.clip ?? []), rect];
  }

  excludeClipRect(l: number, t: number, r: number, b: number): void {
    // Outer square clockwise, the rect counter-clockwise: a nonzero hole.
    const big = 1e7;
    const pts = [l, t, l, b, r, b, r, t];
    const hole = this.polyPath(pts, true);
    const outer: Path = [['M', -big, -big], ['L', big, -big], ['L', big, big], ['L', -big, big], ['Z']];
    this.dc.clip = [...(this.dc.clip ?? []), [...outer, ...hole]];
  }

  /** Page-space rectangles (EMF region data): RGN_AND / RGN_COPY. */
  selectClipRects(rects: readonly (readonly [number, number, number, number])[], mode: number): void {
    if (mode === 5 && rects.length === 0) {
      this.dc.clip = undefined;
      return;
    }
    const path: Path = [];
    for (const [l, t, r, b] of rects) path.push(['M', l, t], ['L', r, t], ['L', r, b], ['L', l, b], ['Z']);
    if (mode === 5) this.dc.clip = [path];
    else if (mode === 1) this.dc.clip = [...(this.dc.clip ?? []), path];
  }

  selectClipPath(mode: number): void {
    const path = this.path;
    this.pathActive = false;
    this.path = [];
    if (!path.length) return;
    if (mode === 5) this.dc.clip = [path];
    else if (mode === 1) this.dc.clip = [...(this.dc.clip ?? []), path];
  }

  // --- text ------------------------------------------------------------

  text(run: TextRun): void {
    const { font } = this.dc;
    let [rx, ry] = [run.x, run.y];
    if (this.dc.textAlign & TA_UPDATECP) [rx, ry] = this.dc.pos;
    const [a, b, c, d] = this.matrix();
    const flipped = a * d - b * c < 0;

    if (run.options & ETO_OPAQUE && run.rect) {
      const [l, t, r, bt] = run.rect;
      const cmd: DisplayCommand = {
        kind: 'path',
        path: this.rectPath(l, t, r, bt),
        fill: { color: colorHex(this.dc.bkColor), rule: 'nonzero' },
      };
      if (this.dc.clip) cmd.clip = this.dc.clip;
      this.push(cmd);
    }
    const text = run.chars.join('');
    if (!text.trim()) return;

    const em = font.height < 0 ? -font.height : font.height > 0 ? font.height * 0.88 : 0;
    // Em size on the page: the length of the logical y unit after mapping.
    const ySpan = Math.hypot(c, d);
    const size = em > 0 ? em * ySpan : 12;
    // Baseline direction: escapement is counter-clockwise as seen on the page.
    const esc = (font.escapement / 10) * (Math.PI / 180);
    const dirX = Math.cos(esc);
    const dirY = -Math.sin(esc) * (flipped ? -1 : 1);
    const angle = Math.atan2(b * dirX + d * dirY, a * dirX + c * dirY);

    const align = this.dc.textAlign & 0x06;
    const valign = this.dc.textAlign & 0x18;
    const [px, py] = this.toPage(rx, ry);
    const cmd: TextCommand = {
      kind: 'text',
      x: px,
      y: py,
      text,
      font: {
        family: font.face,
        size,
        weight: font.weight > 0 ? Math.max(100, Math.min(900, font.weight)) : 400,
        italic: font.italic,
        underline: font.underline,
        strikeout: font.strikeout,
      },
      color: colorHex(this.dc.textColor),
      align: align === 6 ? 'center' : align === 2 ? 'right' : 'left',
      baseline: valign === 24 ? 'alphabetic' : valign === 8 ? 'bottom' : 'top',
      angle,
    };

    let advance = 0;
    if (run.dx && run.dx.length >= run.chars.length && run.chars.length > 1) {
      const total = run.dx.slice(0, run.chars.length).reduce((s, v) => s + v, 0);
      const shift = cmd.align === 'center' ? total / 2 : cmd.align === 'right' ? total : 0;
      const glyphs: TextGlyph[] = [];
      let along = -shift;
      let across = 0;
      for (let i = 0; i < run.chars.length; i++) {
        // Across-baseline offset (ETO_PDY) runs perpendicular, down the page.
        const lx = rx + dirX * along - dirY * across;
        const ly = ry + dirY * along + dirX * across;
        const [gx, gy] = this.toPage(lx, ly);
        if (run.chars[i].trim()) glyphs.push({ text: run.chars[i], x: gx, y: gy });
        along += run.dx[i];
        across += run.dy?.[i] ?? 0;
      }
      cmd.glyphs = glyphs;
      cmd.align = 'left';
      advance = total;
    }
    let clip = this.dc.clip;
    if (run.options & ETO_CLIPPED && run.rect) {
      const [l, t, r, bt] = run.rect;
      clip = [...(clip ?? []), this.rectPath(l, t, r, bt)];
    }
    if (clip) cmd.clip = clip;
    this.push(cmd);
    if (this.dc.textAlign & TA_UPDATECP && advance) {
      this.dc.pos = [rx + dirX * advance, ry + dirY * advance];
    }
  }

  // --- bitmaps ---------------------------------------------------------

  blit(b: ImageBlit): void {
    const { image } = b;
    let { sx, sy, sw, sh } = b;
    if (sw < 0) {
      sx += sw;
      sw = -sw;
    }
    if (sh < 0) {
      sy += sh;
      sh = -sh;
    }
    const x0 = Math.max(0, sx);
    const y0 = Math.max(0, sy);
    const x1 = Math.min(image.width, sx + sw);
    const y1 = Math.min(image.height, sy + sh);
    if (x1 <= x0 || y1 <= y0 || b.dw === 0 || b.dh === 0) return;
    // Shrink the destination with the clamped source.
    const fx = b.dw / sw;
    const fy = b.dh / sh;
    const dx = b.dx + (x0 - sx) * fx;
    const dy = b.dy + (y0 - sy) * fy;
    const dw = (x1 - x0) * fx;
    const dh = (y1 - y0) * fy;
    const origin = this.toPage(dx, dy);
    const right = this.toPage(dx + dw, dy);
    const down = this.toPage(dx, dy + dh);
    this.toPage(dx + dw, dy + dh);
    const cmd: DisplayCommand = {
      kind: 'image',
      image,
      sx: x0,
      sy: y0,
      sw: x1 - x0,
      sh: y1 - y0,
      origin,
      ex: [right[0] - origin[0], right[1] - origin[1]],
      ey: [down[0] - origin[0], down[1] - origin[1]],
      composite: compositeFor(b.rop),
    };
    if (this.dc.clip) cmd.clip = this.dc.clip;
    this.push(cmd);
  }

  /** PATBLT and source-less BITBLT: fill a rectangle by raster op. */
  patBlt(x: number, y: number, w: number, h: number, rop: number): void {
    let color: string | undefined;
    // PATINVERT (0x005a0049) comes in XOR pairs around a fill (a pattern
    // mask trick) and cancels out; only PATCOPY paints the brush.
    if (rop === 0x00f00021) {
      const f = this.fill();
      if (!f) return;
      const cmd: DisplayCommand = { kind: 'path', path: this.rectPath(x, y, x + w, y + h), fill: f };
      if (this.dc.clip) cmd.clip = this.dc.clip;
      this.push(cmd);
      return;
    }
    if (rop === 0x00000042) color = '#000000';
    else if (rop === 0x00ff0062) color = '#ffffff';
    if (!color) return;
    const cmd: DisplayCommand = {
      kind: 'path',
      path: this.rectPath(x, y, x + w, y + h),
      fill: { color, rule: 'nonzero' },
    };
    if (this.dc.clip) cmd.clip = this.dc.clip;
    this.push(cmd);
  }

  setPixel(x: number, y: number, color: number): void {
    const [px, py] = this.toPage(x, y);
    const s = Math.max(this.lineScale(), 1e-6);
    this.push({
      kind: 'path',
      path: [['M', px, py], ['L', px + s, py], ['L', px + s, py + s], ['L', px, py + s], ['Z']],
      fill: { color: colorHex(color), rule: 'nonzero' },
    });
  }

  get bkModeTransparent(): boolean {
    return this.dc.bkMode === TRANSPARENT;
  }
}

function multiply(m: Affine, n: Affine): Affine {
  // Row-vector convention: p · m · n.
  return [
    m[0] * n[0] + m[1] * n[2],
    m[0] * n[1] + m[1] * n[3],
    m[2] * n[0] + m[3] * n[2],
    m[2] * n[1] + m[3] * n[3],
    m[4] * n[0] + m[5] * n[2] + n[4],
    m[4] * n[1] + m[5] * n[3] + n[5],
  ];
}

function dashFor(kind: number, pen: Pen): number[] | undefined {
  switch (kind) {
    // GDI's cosmetic patterns, in pen widths.
    case 1:
      return [18, 6];
    case 2:
      return [3, 3];
    case 3:
      return [9, 6, 3, 6];
    case 4:
      return [9, 3, 3, 3, 3, 3];
    case 7: {
      const w = Math.max(pen.width, 1);
      const d = (pen.userDash ?? []).filter((v) => v > 0).map((v) => v / w);
      return d.length ? d : undefined;
    }
    default:
      return undefined;
  }
}

function compositeFor(rop: number): Composite {
  switch (rop) {
    case 0x008800c6: // SRCAND
      return 'multiply';
    case 0x00ee0086: // SRCPAINT
      return 'lighten';
    case 0x00660046: // SRCINVERT
      return 'difference';
    default:
      return 'source-over';
  }
}
