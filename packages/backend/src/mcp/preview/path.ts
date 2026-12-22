import { PATH_BUILDERS } from '@wafflebase/slides';
import type { FreeformCommand } from '@wafflebase/slides';
import { n } from './svg';

/**
 * Shape outlines as SVG path data.
 *
 * The slides package draws its ~180 preset shapes with `PATH_BUILDERS`,
 * pure geometry functions that return a `Path2D`. Node has no `Path2D`, so
 * {@link shapePathData} lends the builders a recording stand-in for the
 * duration of one synchronous call and reads the commands back as SVG
 * path data — the same geometry the canvas paints, without a canvas.
 */
class RecordingPath {
  readonly parts: string[] = [];
  private cur: { x: number; y: number } | null = null;
  private start: { x: number; y: number } | null = null;

  moveTo(x: number, y: number): void {
    this.parts.push(`M${n(x)} ${n(y)}`);
    this.cur = { x, y };
    this.start = { x, y };
  }

  lineTo(x: number, y: number): void {
    if (!this.cur) return this.moveTo(x, y);
    this.parts.push(`L${n(x)} ${n(y)}`);
    this.cur = { x, y };
  }

  quadraticCurveTo(cx: number, cy: number, x: number, y: number): void {
    if (!this.cur) this.moveTo(cx, cy);
    this.parts.push(`Q${n(cx)} ${n(cy)} ${n(x)} ${n(y)}`);
    this.cur = { x, y };
  }

  bezierCurveTo(
    c1x: number,
    c1y: number,
    c2x: number,
    c2y: number,
    x: number,
    y: number,
  ): void {
    if (!this.cur) this.moveTo(c1x, c1y);
    this.parts.push(`C${n(c1x)} ${n(c1y)} ${n(c2x)} ${n(c2y)} ${n(x)} ${n(y)}`);
    this.cur = { x, y };
  }

  closePath(): void {
    this.parts.push('Z');
    if (this.start) this.cur = { ...this.start };
  }

  rect(x: number, y: number, w: number, h: number): void {
    this.moveTo(x, y);
    this.lineTo(x + w, y);
    this.lineTo(x + w, y + h);
    this.lineTo(x, y + h);
    this.closePath();
  }

  arc(
    x: number,
    y: number,
    r: number,
    a0: number,
    a1: number,
    ccw = false,
  ): void {
    this.ellipse(x, y, r, r, 0, a0, a1, ccw);
  }

  ellipse(
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    rot: number,
    a0: number,
    a1: number,
    ccw = false,
  ): void {
    const TAU = Math.PI * 2;
    let sweep = a1 - a0;
    if (!ccw) {
      if (sweep >= TAU) sweep = TAU;
      else if (sweep < 0) sweep = (sweep % TAU) + TAU;
    } else {
      if (sweep <= -TAU) sweep = -TAU;
      else if (sweep > 0) sweep = (sweep % TAU) - TAU;
    }
    const point = (a: number) => {
      const cos = Math.cos(rot);
      const sin = Math.sin(rot);
      const px = rx * Math.cos(a);
      const py = ry * Math.sin(a);
      return { x: cx + px * cos - py * sin, y: cy + px * sin + py * cos };
    };
    const p0 = point(a0);
    if (this.cur) this.lineTo(p0.x, p0.y);
    else this.moveTo(p0.x, p0.y);
    // SVG arcs cannot span a full turn: split into ≤ half-turn pieces.
    const steps = Math.max(1, Math.ceil(Math.abs(sweep) / Math.PI));
    const deg = (rot * 180) / Math.PI;
    for (let i = 1; i <= steps; i++) {
      const p = point(a0 + (sweep * i) / steps);
      const large = Math.abs(sweep / steps) > Math.PI ? 1 : 0;
      const dir = sweep > 0 ? 1 : 0;
      this.parts.push(
        `A${n(rx)} ${n(ry)} ${n(deg)} ${large} ${dir} ${n(p.x)} ${n(p.y)}`,
      );
      this.cur = p;
    }
  }

  addPath(other: unknown): void {
    if (other instanceof RecordingPath) this.parts.push(...other.parts);
  }

  get d(): string {
    return this.parts.join('');
  }
}

/**
 * SVG path data for a preset shape `kind` sized `w`×`h` (element-local,
 * top-left at 0,0), or undefined for an unknown kind or a builder that
 * fails without a real canvas.
 */
export function shapePathData(
  kind: string,
  w: number,
  h: number,
  adjustments?: number[],
): string | undefined {
  const builder = (
    PATH_BUILDERS as ReadonlyMap<
      string,
      (size: { w: number; h: number }, adj?: number[]) => unknown
    >
  ).get(kind);
  if (typeof builder !== 'function' || !(w > 0) || !(h > 0)) return undefined;
  const g = globalThis as Record<string, unknown>;
  const previous = g.Path2D;
  g.Path2D = RecordingPath;
  try {
    const path = builder({ w, h }, adjustments);
    return path instanceof RecordingPath && path.d ? path.d : undefined;
  } catch {
    return undefined;
  } finally {
    if (previous === undefined) delete g.Path2D;
    else g.Path2D = previous;
  }
}

/**
 * SVG path data for a freeform shape. Commands are stored normalized to
 * 0..1 of the frame (see `buildFreeformPath` in the slides package).
 */
export function freeformPathData(
  commands: FreeformCommand[],
  w: number,
  h: number,
): string {
  const p = new RecordingPath();
  for (const c of commands) {
    switch (c.c) {
      case 'M':
        p.moveTo(c.x * w, c.y * h);
        break;
      case 'L':
        p.lineTo(c.x * w, c.y * h);
        break;
      case 'Q':
        p.quadraticCurveTo(c.x1 * w, c.y1 * h, c.x * w, c.y * h);
        break;
      case 'C':
        p.bezierCurveTo(
          c.x1 * w,
          c.y1 * h,
          c.x2 * w,
          c.y2 * h,
          c.x * w,
          c.y * h,
        );
        break;
      case 'A':
        p.ellipse(
          c.cx * w,
          c.cy * h,
          c.rx * w,
          c.ry * h,
          0,
          c.start,
          c.start + c.sweep,
          c.sweep < 0,
        );
        break;
      case 'Z':
        p.closePath();
        break;
    }
  }
  return p.d;
}
