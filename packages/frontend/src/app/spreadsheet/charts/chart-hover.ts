import type { ChartHit } from "@wafflebase/slides";
import type { ChartScene } from "./chart-scene";

/** How far from a dot of a scatter chart the pointer still means it, in px. */
const DOT_REACH = 24;

/**
 * The values the pointer at `(x, y)` is about: a slice of a pie, the nearest
 * dot of a scatter chart, else every series of the nearest category.
 */
export function findHover(
  hits: readonly ChartHit[],
  { x, y }: { x: number; y: number },
  scene: Pick<ChartScene, "type" | "horizontal">,
): ChartHit[] {
  if (scene.type === "pie") {
    const hit = hits.find(({ slice }) => slice && isInSlice(slice, x, y));
    return hit ? [hit] : [];
  }
  const plot = hits[0]?.plot;
  if (
    !plot ||
    x < plot.x ||
    x > plot.x + plot.w ||
    y < plot.y ||
    y > plot.y + plot.h
  ) {
    return [];
  }

  const distance = (hit: ChartHit) =>
    scene.type === "scatter"
      ? Math.hypot(hit.x - x, hit.y - y)
      : Math.abs(scene.horizontal ? hit.y - y : hit.x - x);
  let nearest = hits[0];
  for (const hit of hits) {
    if (distance(hit) < distance(nearest)) nearest = hit;
  }
  if (scene.type === "scatter") {
    return distance(nearest) <= DOT_REACH ? [nearest] : [];
  }

  // An area is drawn twice, as a surface and as its edge.
  const bySeries = new Map<number, ChartHit>();
  for (const hit of hits) {
    if (hit.point === nearest.point) bySeries.set(hit.series, hit);
  }
  return [...bySeries.values()].sort((a, b) => a.series - b.series);
}

function isInSlice(
  slice: NonNullable<ChartHit["slice"]>,
  x: number,
  y: number,
): boolean {
  const [dx, dy] = [x - slice.cx, y - slice.cy];
  const r = Math.hypot(dx, dy);
  if (r < slice.inner || r > slice.outer) return false;
  const turn = Math.PI * 2;
  const from = (((Math.atan2(dy, dx) - slice.start) % turn) + turn) % turn;
  return from <= slice.sweep;
}
