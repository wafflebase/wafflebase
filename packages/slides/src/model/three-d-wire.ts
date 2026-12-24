import type { Points } from './distance-field';
import type { ThreeD } from './three-d';
import { projection, type Mirror, type SolidOutline } from './three-d-bake';

type Point = { x: number; y: number };

/** The material that shows a shape's edges as black hairlines, and nothing else. */
export const isWire = (threeD: ThreeD | undefined): boolean =>
  threeD?.shape?.material === 'legacyWireframe';

/**
 * How far an outline turns between two lines that join front and back. The
 * example image of ECMA-376 has about eight of them to a quarter turn.
 */
const FACET = Math.PI / 16;
/** More joining lines than these are left out. */
const MAX_JOINS = 2_000;

/**
 * The edges of a solid as open lines on the screen, from the corner of its box:
 * the outline at the front and the back, and lines between where it turns.
 * Bevels are left out.
 */
export function wireLines(
  outline: SolidOutline,
  { scene, shape }: ThreeD,
  size: { w: number; h: number },
  pxPerInch: number,
  mirror?: Mirror,
): Points[] {
  if (!('loops' in outline)) return [];
  const camera = projection(scene, size, pxPerInch, mirror);
  const front = shape?.z ?? 0;
  const back = front - (shape?.depth ?? 0);
  const ring = (loop: Points, z: number) => [...loop, loop[0]].map((p) => camera.project(p.x, p.y, z));
  const rings = outline.loops.map((loop) => ring(loop, front));
  if (back === front) return rings;
  const joins = outline.loops.flatMap(corners).slice(0, MAX_JOINS);
  return [
    ...rings,
    ...outline.loops.map((loop) => ring(loop, back)),
    ...joins.map((p) => [camera.project(p.x, p.y, front), camera.project(p.x, p.y, back)]),
  ];
}

/** Where a closed line has turned by {@link FACET} since the last such point. */
function corners(loop: Points): Point[] {
  const points = loop.filter((p, i) => {
    const before = loop[(i + loop.length - 1) % loop.length];
    return Math.hypot(p.x - before.x, p.y - before.y) > 1e-6;
  });
  const heading = (i: number) => {
    const [a, b] = [points[i % points.length], points[(i + 1) % points.length]];
    return Math.atan2(b.y - a.y, b.x - a.x);
  };
  let turned = 0;
  return points.filter((_, i) => {
    const d = heading(i) - heading(i + points.length - 1);
    turned += Math.abs(Math.atan2(Math.sin(d), Math.cos(d)));
    // A hair less, for the sums of an arc's small turns.
    if (turned < FACET - 1e-3) return false;
    turned = 0;
    return true;
  });
}
