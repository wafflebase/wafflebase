import {
  arrowheadGeometry,
  type ArrowheadEndpoint,
  type ArrowheadGeometry,
} from '../../model/arrowhead';
import type { ArrowheadPair, ArrowheadStyle } from '../../model/connector';

export type { ArrowheadEndpoint };

type LineEnds = { start?: ArrowheadEndpoint; end?: ArrowheadEndpoint };

/** The line's own paint, a gradient included. */
export type ArrowheadFill = CanvasRenderingContext2D['fillStyle'];

/**
 * Draws the head `style` names at `ep`, pointing along `ep.angle`; see
 * {@link arrowheadGeometry}. An unknown kind draws nothing.
 */
export function drawArrowhead(
  ctx: CanvasRenderingContext2D,
  ep: ArrowheadEndpoint,
  style: ArrowheadStyle,
  paint: ArrowheadFill,
  lineWidth = 1,
): void {
  const head = arrowheadGeometry(ep, style, lineWidth);
  if (head) paintHead(ctx, head, paint, lineWidth);
}

/**
 * Paint a line through `drawLine`, then the heads at its ends. The line is
 * kept out of the area each head reserves.
 */
export function drawLineWithHeads(
  ctx: CanvasRenderingContext2D,
  ends: LineEnds | LineEnds[],
  styles: ArrowheadPair,
  lineWidth: number,
  paint: () => ArrowheadFill,
  drawLine: () => void,
): void {
  const heads = [ends]
    .flat()
    .flatMap((line) =>
      (['start', 'end'] as const).map(
        (side) => line[side] && arrowheadGeometry(line[side], styles[side], lineWidth),
      ),
    )
    .filter((h): h is ArrowheadGeometry => !!h);
  const cuts = heads.filter((h) => h.cut);
  if (cuts.length > 0) ctx.save();
  for (const { cut } of cuts) {
    ctx.beginPath();
    ctx.rect(-FAR, -FAR, 2 * FAR, 2 * FAR);
    trace(ctx, cut!, true);
    ctx.clip('evenodd');
  }
  drawLine();
  if (cuts.length > 0) ctx.restore();
  for (const head of heads) paintHead(ctx, head, paint(), lineWidth);
}

/** Beyond any slide or board coordinate. */
const FAR = 1e6;

function paintHead(
  ctx: CanvasRenderingContext2D,
  { points, open, closed }: ArrowheadGeometry,
  paint: ArrowheadFill,
  lineWidth: number,
): void {
  ctx.beginPath();
  trace(ctx, points, closed);
  if (!open) {
    ctx.fillStyle = paint;
    ctx.fill();
    return;
  }
  const { lineWidth: before } = ctx;
  ctx.strokeStyle = paint;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
  ctx.lineWidth = before;
}

function trace(ctx: CanvasRenderingContext2D, points: ArrowheadGeometry['points'], closed: boolean): void {
  points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  if (closed) ctx.closePath();
}
