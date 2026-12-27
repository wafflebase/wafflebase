import type { DocumentLayout, LayoutBlock, LayoutLine, LayoutRun } from '@wafflebase/docs';
import type { Affine } from '../../../model/effects';
import type { TextWarp } from '../../../model/element';
import type { FrameSize, Point } from './builder';
import { drawTextWarp, textWarpAdjustments, type Pen } from './preset';

/**
 * WordArt: where laid-out text goes in a preset text warp (`<a:prstTxWarp>`).
 * Shared by the canvas and the server's SVG preview, so there is no DOM here;
 * the paths come from the ECMA-376 definitions.
 *
 * How text lies between the paths is ISO/IEC 29500-1 §20.1.9.19 for two of
 * them. For the others the standard says nothing, so this follows what docx4j
 * (Apache-2.0, `WordArtWarps.java` and `TextWarp.java`) measured of *Word*:
 *
 * - two paths: the ink of the whole block goes between them, across by arc
 *   length, down along the line that joins them;
 * - an even number: pairs of paths, a line of text to each;
 * - one, and the three of `textButton`: glyphs stand on the path, unbent. Here
 *   PowerPoint differs from Word, and this follows PowerPoint: see `followTrack`.
 */

/** A stored warp, checked. `undefined` ⇒ plain text. */
export function readTextWarp(value: unknown): TextWarp | undefined {
  const { preset, adjustments } = (value ?? {}) as Partial<TextWarp>;
  if (typeof preset !== 'string' || !textWarpAdjustments(preset)) return undefined;
  return { preset, ...(Array.isArray(adjustments) ? { adjustments } : {}) };
}

/** Warps with a single path per line, on which text goes on as far as it is long: it does not wrap at the box. */
const ON_A_PATH: ReadonlySet<string> = new Set(['textArchUp', 'textArchDown', 'textCircle', 'textButton']);
export const warpWraps = ({ preset }: TextWarp): boolean => !ON_A_PATH.has(preset);

/** What a run's glyphs cover, in the coordinates of its line; see docs' `runInk`. */
export type RunInk = { left: number; right: number; top: number; bottom: number };
export type InkOf = (run: LayoutRun, line: LayoutLine) => RunInk | undefined;

/** A triangle of the flat text, and where it goes. */
export type WarpTriangle = { from: [Point, Point, Point]; m: Affine };
/** One glyph, laid out alone at the origin, and where it goes. */
export type WarpGlyph = { layout: DocumentLayout; m: Affine; line: { x: number; width: number } };

export type WarpedText =
  | {
      kind: 'mesh';
      triangles: WarpTriangle[];
      /** What of the flat text the mesh covers. */
      source: { x: number; y: number; w: number; h: number };
      /** The first triangle past where the mesh turns over, and so comes to lie on itself. */
      fold?: number;
    }
  | { kind: 'glyphs'; glyphs: WarpGlyph[] };

/** Straight pieces per curve or arc. */
const CURVE_STEPS = 64;

/** A path as points, measured along its length. */
class Track {
  private readonly at0: number[] = [0];
  constructor(private readonly points: Point[]) {
    for (let i = 1; i < points.length; i++) {
      this.at0.push(this.at0[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y));
    }
  }

  get length(): number {
    return this.at0[this.at0.length - 1];
  }

  /** The point `u` (0..1) of the way along, and the direction there; straight on beyond the ends. */
  at(u: number): Point & { angle: number } {
    const { points, at0 } = this;
    if (points.length < 2) return { x: points[0]?.x ?? 0, y: points[0]?.y ?? 0, angle: 0 };
    const s = u * this.length;
    let [lo, hi] = [0, points.length - 2];
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (at0[mid] <= s) lo = mid;
      else hi = mid - 1;
    }
    // Past a piece without length, which has no direction.
    while (lo > 0 && at0[lo + 1] === at0[lo]) lo--;
    const [p, q] = [points[lo], points[lo + 1]];
    const t = (s - at0[lo]) / (at0[lo + 1] - at0[lo] || 1);
    return { x: p.x + t * (q.x - p.x), y: p.y + t * (q.y - p.y), angle: Math.atan2(q.y - p.y, q.x - p.x) };
  }
}

/** Collects what is drawn on it as points. */
class PointPen implements Pen {
  readonly points: Point[] = [];
  moveTo(x: number, y: number): void {
    this.points.push({ x, y });
  }
  lineTo(x: number, y: number): void {
    this.points.push({ x, y });
  }
  quadraticCurveTo(bx: number, by: number, x: number, y: number): void {
    const a = this.points[this.points.length - 1];
    this.bezierCurveTo(
      a.x + (2 * (bx - a.x)) / 3, a.y + (2 * (by - a.y)) / 3, x + (2 * (bx - x)) / 3, y + (2 * (by - y)) / 3, x, y,
    );
  }
  bezierCurveTo(bx: number, by: number, cx: number, cy: number, x: number, y: number): void {
    const a = this.points[this.points.length - 1];
    this.curve((t) => {
      const [i, j, k, l] = [(1 - t) ** 3, 3 * (1 - t) ** 2 * t, 3 * (1 - t) * t ** 2, t ** 3];
      return { x: i * a.x + j * bx + k * cx + l * x, y: i * a.y + j * by + k * cy + l * y };
    });
  }
  ellipse(cx: number, cy: number, rx: number, ry: number, _turn: number, from: number, to: number): void {
    this.curve((t) => {
      const a = from + t * (to - from);
      return { x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a) };
    });
  }
  closePath(): void {}
  private curve(at: (t: number) => Point): void {
    for (let i = 1; i <= CURVE_STEPS; i++) this.points.push(at(i / CURVE_STEPS));
  }
}

function warpTracks({ preset, adjustments }: TextWarp, size: FrameSize): Track[] {
  const pens: PointPen[] = [];
  drawTextWarp(preset, size, adjustments, () => {
    pens.push(new PointPen());
    return pens[pens.length - 1];
  });
  return pens.map((pen) => new Track(pen.points));
}

/** A line with ink, and that ink in the coordinates of the text box. */
type InkedLine = { block: LayoutBlock; line: LayoutLine; x: number; y: number; ink: RunInk };

function inkedLines(layout: DocumentLayout, origin: Point, inkOf: InkOf): InkedLine[] {
  return layout.blocks.flatMap((block) =>
    block.lines.flatMap((line) => {
      const inks = line.runs.map((run) => inkOf(run, line)).filter((ink) => ink !== undefined);
      if (inks.length === 0) return [];
      const x = origin.x + block.x + (line.x ?? 0);
      const y = origin.y + block.y + line.y;
      const ink = union(inks);
      return [{ block, line, x, y, ink: { left: x + ink.left, right: x + ink.right, top: y + ink.top, bottom: y + ink.bottom } }];
    }),
  );
}

const union = (inks: RunInk[]): RunInk => ({
  left: Math.min(...inks.map((i) => i.left)),
  right: Math.max(...inks.map((i) => i.right)),
  top: Math.min(...inks.map((i) => i.top)),
  bottom: Math.max(...inks.map((i) => i.bottom)),
});

/**
 * Lay `layout`, whose origin is at `origin` in a text box of `size`, into
 * `warp`. `mesh`: how fine one is. `undefined` when there is nothing to see
 * or nowhere to put it.
 */
export function warpText(
  warp: TextWarp,
  size: FrameSize,
  layout: DocumentLayout,
  origin: Point,
  inkOf: InkOf,
  mesh: { columns: number; rows: number },
): WarpedText | undefined {
  if (!(size.w > 0 && size.h > 0)) return undefined;
  const lines = inkedLines(layout, origin, inkOf);
  const tracks = warpTracks(warp, size);
  if (lines.length === 0 || tracks.length === 0) return undefined;
  if (tracks.length === 1) {
    return { kind: 'glyphs', glyphs: followTrack(lines, tracks[0], size, warp.preset === 'textCircle' ? 'circle' : 'arch') };
  }
  if (tracks.length % 2 === 1) {
    const glyphs = bands(lines, tracks.length).flatMap((band, i) => followTrack(band, tracks[i], size));
    return { kind: 'glyphs', glyphs };
  }
  return meshOf(bands(lines, tracks.length / 2), tracks, union(lines.map((l) => l.ink)), mesh);
}

/** Line i to band i. With more lines the first band takes the extra ones, with fewer the last stay empty. */
function bands(lines: InkedLine[], count: number): InkedLine[][] {
  const extra = Math.max(0, lines.length - count);
  return Array.from({ length: count }, (_, b) => (b === 0 ? lines.slice(0, extra + 1) : lines.slice(b + extra, b + extra + 1)));
}

/** How far around the ink the mesh goes on, in its height: for underlines, outlines and shadows. */
const MESH_MARGIN = 0.35;

function meshOf(groups: InkedLine[][], tracks: Track[], block: RunInk, { columns, rows }: { columns: number; rows: number }): WarpedText | undefined {
  const inks = groups.map((band) => (band.length > 0 ? union(band.map((l) => l.ink)) : undefined));
  const tallest = Math.max(...inks.map((ink) => (ink ? ink.bottom - ink.top : 0)));
  const width = block.right - block.left;
  if (!(width > 0 && tallest > 0)) return undefined;
  const margin = MESH_MARGIN * tallest;
  const triangles: WarpTriangle[] = [];
  let side = 0;
  let fold: number | undefined;
  inks.forEach((ink, b) => {
    if (!ink) return;
    const [top, bottom] = [tracks[2 * b], tracks[2 * b + 1]];
    // As tall as the tallest band's ink, centred on this one's.
    const y0 = (ink.top + ink.bottom - tallest) / 2;
    const place = ({ x, y }: Point): Point => {
      const [u, v] = [(x - block.left) / width, (y - y0) / tallest];
      const [t, d] = [top.at(u), bottom.at(u)];
      return { x: t.x + v * (d.x - t.x), y: t.y + v * (d.y - t.y) };
    };
    // Up to halfway to the lines of the bands next to it.
    const above = inks.slice(0, b).reverse().find(Boolean);
    const below = inks.slice(b + 1).find(Boolean);
    const from = Math.max(ink.top - margin, above ? (above.bottom + ink.top) / 2 : -Infinity);
    const to = Math.min(ink.bottom + margin, below ? (ink.bottom + below.top) / 2 : Infinity);
    const ys = [from, ...Array.from({ length: rows + 1 }, (_, i) => ink.top + ((ink.bottom - ink.top) * i) / rows), to];
    const xs = [
      block.left - margin,
      ...Array.from({ length: columns + 1 }, (_, i) => block.left + (width * i) / columns),
      block.right + margin,
    ];
    for (let i = 0; i + 1 < xs.length; i++) {
      for (let j = 0; j + 1 < ys.length; j++) {
        const [a, p, q, r] = [
          { x: xs[i], y: ys[j] }, { x: xs[i + 1], y: ys[j] }, { x: xs[i + 1], y: ys[j + 1] }, { x: xs[i], y: ys[j + 1] },
        ];
        for (const from of [[a, p, q], [a, q, r]] as Array<[Point, Point, Point]>) {
          const m = triangleMap(from, from.map(place) as [Point, Point, Point]);
          if (!m) continue;
          // The margins may turn over where nothing is painted.
          if (i > 0 && i + 2 < xs.length && j > 0 && j + 2 < ys.length) {
            side ||= Math.sign(m.a * m.d - m.b * m.c);
            if (side * (m.a * m.d - m.b * m.c) < 0) fold ??= triangles.length;
          }
          triangles.push({ from, m });
        }
      }
    }
  });
  const source = {
    x: block.left - margin, y: block.top - margin, w: width + 2 * margin, h: block.bottom - block.top + 2 * margin,
  };
  return { kind: 'mesh', triangles, source, ...(fold !== undefined && { fold }) };
}

/** The affine map taking one triangle to another; none onto a triangle without area. */
function triangleMap([a, b, c]: [Point, Point, Point], [p, q, r]: [Point, Point, Point]): Affine | undefined {
  const det = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
  const area = (q.x - p.x) * (r.y - p.y) - (r.x - p.x) * (q.y - p.y);
  if (!det || !(Math.abs(area) > 1e-6)) return undefined;
  const solve = (pa: number, pb: number, pc: number): [number, number, number] => {
    const kx = ((pb - pa) * (c.y - a.y) - (pc - pa) * (b.y - a.y)) / det;
    const ky = ((pc - pa) * (b.x - a.x) - (pb - pa) * (c.x - a.x)) / det;
    return [kx, ky, pa - kx * a.x - ky * a.y];
  };
  const [ma, mc, me] = solve(p.x, q.x, r.x);
  const [mb, md, mf] = solve(p.y, q.y, r.y);
  return { a: ma, b: mb, c: mc, d: md, e: me, f: mf };
}

/** How far under the path a baseline runs, in ems: measured in PowerPoint, on six paths and at two sizes. */
const PATH_ABOVE_BASELINE = 0.186;

/**
 * Glyphs on a path, whole and turned to it. In PowerPoint they keep their size
 * and the path is where the preset has it, so that text stands out of the box.
 * (Word draws the path in and shrinks the text with it.) Text longer than its
 * share of the curve shrinks to it, as docx4j measured of Word. On the arc of
 * an ellipse it may go on past the ends: around all of a `circle`, half of an
 * `arch`.
 */
function followTrack(lines: InkedLine[], track: Track, { w, h }: FrameSize, arc?: 'arch' | 'circle'): WarpGlyph[] {
  const texts = lines.map(({ block, line, y, ink }) => {
    const glyphs = lineGlyphs(line);
    // Spaces at the ends count as well.
    const lead = line.runs[0]?.x ?? 0;
    const last = line.runs[line.runs.length - 1];
    const size = line.maxFontSizePx ?? 0;
    const baseline = line.baseline ?? (line.height + size * 0.8) / 2;
    const { alignment } = block.block.style ?? {};
    return {
      block, line, glyphs, lead, size, baseline,
      width: last ? last.x + last.width - lead : 0,
      align: alignment === 'justify' ? 'center' : alignment,
      top: ink.top - y - baseline,
      bottom: ink.bottom - y - baseline,
    };
  });
  const widest = Math.max(0, ...texts.map((t) => t.width));
  if (!(track.length > 0 && widest > 0)) return [];
  const center = { x: w / 2, y: h / 2 };
  const reach = track.length;
  let curve = track;
  let room = curve.length;
  if (arc) {
    const [start, middle] = [track.at(0), track.at(0.5)];
    const turn = Math.atan2(middle.y - center.y, middle.x - center.x) - Math.atan2(start.y - center.y, start.x - center.x);
    curve = wholeEllipse(center, w / 2, h / 2, track);
    const half = Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn)));
    room = arc === 'circle' ? curve.length : Math.min(curve.length / 2, half * w);
  }
  const s = Math.min(1, room / widest);
  const total = curve.length;
  const middle = curve.at(0.5);
  // Lines stack away from the ellipse's middle: the last is the innermost, but where the glyphs' tops point there.
  const lastInner = (center.x - middle.x) * -Math.sin(middle.angle) + (center.y - middle.y) * Math.cos(middle.angle) > 0;
  const off = texts.map(() => 0);
  const own = texts.map((t) => PATH_ABOVE_BASELINE * t.size * s);
  if (lastInner) {
    for (let i = texts.length - 1; i >= 0; i--) {
      off[i] = i === texts.length - 1 ? own[i] : off[i + 1] - (texts[i].bottom - texts[i + 1].top) * s;
    }
  } else {
    for (let i = 0; i < texts.length; i++) {
      off[i] = i === 0 ? own[i] : off[i - 1] + (texts[i - 1].bottom - texts[i].top) * s;
    }
  }
  const startOf = (align: string | undefined, width: number): number =>
    align === 'center' ? (total - width) / 2 : align === 'right' ? (total + reach) / 2 - width : (total - reach) / 2;
  const normal = curve.at((startOf(texts[0].align, widest * s) + (widest * s) / 2) / total).angle;
  return texts.flatMap(({ block, line, glyphs, lead, width, align, baseline }, i) => {
    const start = startOf(align, width * s);
    const apart = off[i] - own[i];
    return glyphs.map(({ run, x, width: advance }): WarpGlyph => {
      const p = curve.at((start + (x - lead + advance / 2) * s) / total);
      const [cos, sin] = [s * Math.cos(p.angle), s * Math.sin(p.angle)];
      // The middle of the glyph's baseline goes there.
      const [gx, gy] = [advance / 2, baseline];
      return {
        layout: aloneAtOrigin(block, line, run),
        m: {
          a: cos, b: sin, c: -sin, d: cos,
          e: p.x - Math.sin(p.angle) * own[i] - Math.sin(normal) * apart - cos * gx + sin * gy,
          f: p.y + Math.cos(p.angle) * own[i] + Math.cos(normal) * apart - sin * gx - cos * gy,
        },
        line: { x: lead - x, width },
      };
    });
  });
}

/** The ellipse an arc is part of, run the arc's way, so that the arc's middle is halfway along. */
function wholeEllipse(c: Point, rx: number, ry: number, arc: Track): Track {
  const middle = arc.at(0.5);
  // The preset arcs lie evenly about an axis.
  const quarter = Math.PI / 2;
  const at = Math.round(Math.atan2((middle.y - c.y) / ry, (middle.x - c.x) / rx) / quarter) * quarter;
  const onward = Math.cos(middle.angle) * -Math.sin(at) + Math.sin(middle.angle) * Math.cos(at) >= 0 ? 1 : -1;
  const steps = 4 * CURVE_STEPS;
  return new Track(
    Array.from({ length: steps + 1 }, (_, i) => {
      const t = at + Math.PI + (onward * 2 * Math.PI * i) / steps;
      return { x: c.x + rx * Math.cos(t), y: c.y + ry * Math.sin(t) };
    }),
  );
}

/** The characters of a line that have ink, as runs. Right-to-left words join up, so they stay whole. */
function lineGlyphs(line: LayoutLine): Array<{ run: LayoutRun; x: number; width: number }> {
  return line.runs.flatMap((run) => {
    if (run.tab || run.inline.style.image || !run.text.trim()) return [];
    if (run.rtl || run.charOffsets.length !== run.text.length) return [{ run, x: run.x, width: run.width }];
    let index = 0;
    return characters(run.text).flatMap((text) => {
      const [from, to] = [index, index + text.length];
      index = to;
      if (!text.trim()) return [];
      const left = from > 0 ? run.charOffsets[from - 1] : 0;
      const width = run.charOffsets[to - 1] - left;
      const charOffsets = run.charOffsets.slice(from, to).map((offset) => offset - left);
      return [{ run: { ...run, text, width, charOffsets }, x: run.x + left, width }];
    });
  });
}

const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : undefined;
const characters = (text: string): string[] =>
  segmenter ? Array.from(segmenter.segment(text), (s) => s.segment) : [...text];

function aloneAtOrigin(block: LayoutBlock, line: LayoutLine, run: LayoutRun): DocumentLayout {
  const alone: LayoutBlock = {
    ...block,
    // Without the marker of a list, and in no need of alignment.
    block: { ...block.block, type: 'paragraph', style: { ...block.block.style, alignment: 'left' } },
    x: 0,
    y: 0,
    lines: [{ ...line, x: 0, y: 0, runs: [{ ...run, x: 0 }] }],
  };
  return { blocks: [alone], totalHeight: line.height } as DocumentLayout;
}
