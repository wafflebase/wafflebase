/**
 * Paint a metafile display list onto a Canvas 2D context. The only
 * transform is `viewBox` → `[0, width] × [0, height]`, applied to points by
 * hand so text stays upright even when the viewBox is flipped.
 */
import type { Clip, DisplayList, FillStyle, Path, RasterImage, StrokeStyle } from './display-list.js';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type AnyCanvas = OffscreenCanvas | HTMLCanvasElement;

export interface PaintOptions {
  /** Output pixels per CSS pixel: a cosmetic (width-0) pen is this wide. */
  pixelScale: number;
  /** Scratch canvases for bitmaps and hatch tiles. */
  createCanvas: (width: number, height: number) => AnyCanvas;
}

const SERIF = /바탕|명조|궁서|batang|myeongjo|gungsuh|times|serif|georgia|garamond/i;
const MONO = /courier|consol|mono|fixed/i;

function cssFamily(face: string): string {
  const generic = SERIF.test(face) ? 'serif' : MONO.test(face) ? 'monospace' : 'sans-serif';
  if (!face) return generic;
  return `"${face.replace(/["\\]/g, '')}", ${generic}`;
}

export function paintDisplayList(ctx: Ctx, list: DisplayList, width: number, height: number, opts: PaintOptions): void {
  const { left, top, right, bottom } = list.viewBox;
  const sx = width / (right - left);
  const sy = height / (bottom - top);
  if (!Number.isFinite(sx) || !Number.isFinite(sy) || sx === 0 || sy === 0) return;
  const X = (x: number) => (x - left) * sx;
  const Y = (y: number) => (y - top) * sy;
  const lineScale = Math.sqrt(Math.abs(sx * sy));
  const minLine = Math.max(1, opts.pixelScale);
  const bitmaps = new Map<RasterImage, AnyCanvas | null>();
  const hatches = new Map<string, CanvasPattern | null>();

  const trace = (path: Path) => {
    for (const op of path) {
      switch (op[0]) {
        case 'M':
          ctx.moveTo(X(op[1]), Y(op[2]));
          break;
        case 'L':
          ctx.lineTo(X(op[1]), Y(op[2]));
          break;
        case 'C':
          ctx.bezierCurveTo(X(op[1]), Y(op[2]), X(op[3]), Y(op[4]), X(op[5]), Y(op[6]));
          break;
        case 'Z':
          ctx.closePath();
          break;
      }
    }
  };

  const applyClip = (clip: Clip | undefined): boolean => {
    if (!clip?.length) return false;
    ctx.save();
    for (const path of clip) {
      ctx.beginPath();
      trace(path);
      ctx.clip('nonzero');
    }
    return true;
  };

  const hatchPattern = (fill: FillStyle): CanvasPattern | null => {
    const key = `${fill.color}|${fill.hatch}|${fill.hatchBackground ?? ''}`;
    if (hatches.has(key)) return hatches.get(key)!;
    let pattern: CanvasPattern | null = null;
    const n = Math.max(8, Math.round(8 * opts.pixelScale));
    const tile = opts.createCanvas(n, n);
    const t = tile.getContext('2d') as Ctx | null;
    if (t) {
      if (fill.hatchBackground) {
        t.fillStyle = fill.hatchBackground;
        t.fillRect(0, 0, n, n);
      }
      t.strokeStyle = fill.color;
      t.lineWidth = Math.max(1, opts.pixelScale * 0.75);
      t.beginPath();
      const h = fill.hatch ?? 0;
      if (h === 0 || h === 4) {
        t.moveTo(0, n / 2);
        t.lineTo(n, n / 2);
      }
      if (h === 1 || h === 4) {
        t.moveTo(n / 2, 0);
        t.lineTo(n / 2, n);
      }
      if (h === 2 || h === 5) {
        t.moveTo(0, 0);
        t.lineTo(n, n);
      }
      if (h === 3 || h === 5) {
        t.moveTo(n, 0);
        t.lineTo(0, n);
      }
      t.stroke();
      pattern = ctx.createPattern(tile as CanvasImageSource, 'repeat');
    }
    hatches.set(key, pattern);
    return pattern;
  };

  const strokeWith = (s: StrokeStyle) => {
    const w = s.cosmetic ? minLine : Math.max(s.width * lineScale, minLine);
    ctx.lineWidth = w;
    ctx.strokeStyle = s.color;
    ctx.lineCap = s.cap;
    ctx.lineJoin = s.join;
    // Dashes are in multiples of the line width actually drawn (a cosmetic
    // pen is clamped to at least 1px, so pixelScale alone would undershoot).
    ctx.setLineDash(s.dash ? s.dash.map((d) => d * w) : []);
    ctx.stroke();
  };

  const bitmap = (img: RasterImage): AnyCanvas | null => {
    if (bitmaps.has(img)) return bitmaps.get(img)!;
    let c: AnyCanvas | null = null;
    const t = opts.createCanvas(img.width, img.height);
    const tctx = t.getContext('2d') as Ctx | null;
    if (tctx) {
      const data = tctx.createImageData(img.width, img.height);
      data.data.set(img.data);
      tctx.putImageData(data, 0, 0);
      c = t;
    }
    bitmaps.set(img, c);
    return c;
  };

  for (const cmd of list.commands) {
    const clipped = applyClip(cmd.clip);
    try {
      if (cmd.kind === 'path') {
        ctx.beginPath();
        trace(cmd.path);
        if (cmd.fill) {
          const pattern = cmd.fill.hatch !== undefined ? hatchPattern(cmd.fill) : null;
          ctx.fillStyle = pattern ?? cmd.fill.color;
          ctx.fill(cmd.fill.rule);
        }
        if (cmd.stroke) strokeWith(cmd.stroke);
      } else if (cmd.kind === 'text') {
        const size = cmd.font.size * Math.abs(sy);
        if (!(size >= 0.5) || size > 4096) continue;
        ctx.font = `${cmd.font.italic ? 'italic ' : ''}${cmd.font.weight} ${size.toFixed(2)}px ${cssFamily(cmd.font.family)}`;
        ctx.fillStyle = cmd.color;
        ctx.textBaseline = cmd.baseline;
        // Rotate by the page angle as it appears after the (possibly flipped) viewBox map.
        const angle = Math.atan2(Math.sin(cmd.angle) * sy, Math.cos(cmd.angle) * sx);
        const runs = cmd.glyphs ?? [{ text: cmd.text, x: cmd.x, y: cmd.y }];
        ctx.textAlign = cmd.glyphs ? 'left' : cmd.align;
        for (const g of runs) {
          ctx.save();
          ctx.translate(X(g.x), Y(g.y));
          if (angle) ctx.rotate(angle);
          ctx.fillText(g.text, 0, 0);
          if (cmd.font.underline || cmd.font.strikeout) {
            const w = ctx.measureText(g.text).width;
            const x0 = ctx.textAlign === 'center' ? -w / 2 : ctx.textAlign === 'right' ? -w : 0;
            const base = cmd.baseline === 'top' ? size * 0.85 : cmd.baseline === 'bottom' ? -size * 0.2 : 0;
            const th = Math.max(1, size / 16);
            if (cmd.font.underline) ctx.fillRect(x0, base + size * 0.1, w, th);
            if (cmd.font.strikeout) ctx.fillRect(x0, base - size * 0.3, w, th);
          }
          ctx.restore();
        }
      } else {
        const src = bitmap(cmd.image);
        if (!src) continue;
        const ox = X(cmd.origin[0]);
        const oy = Y(cmd.origin[1]);
        const ex = cmd.ex[0] * sx;
        const ey = cmd.ex[1] * sy;
        const fx = cmd.ey[0] * sx;
        const fy = cmd.ey[1] * sy;
        ctx.save();
        ctx.globalCompositeOperation = cmd.composite;
        ctx.setTransform(ex / cmd.sw, ey / cmd.sw, fx / cmd.sh, fy / cmd.sh, ox, oy);
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(src as CanvasImageSource, cmd.sx, cmd.sy, cmd.sw, cmd.sh, 0, 0, cmd.sw, cmd.sh);
        ctx.restore();
      }
    } finally {
      if (clipped) ctx.restore();
    }
  }
}
