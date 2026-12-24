import type { Rect } from '@wafflebase/core/geometry';
import type { CellStyle } from './element';
import type { ThreeD } from './three-d';
import { isSolid, type SolidOutline } from './three-d-bake';

/** The cells of a table that share a bevel and a fill: one light map does for them. */
export type SolidCells = { threeD: ThreeD; fill: NonNullable<CellStyle['fill']>; boxes: Rect[] };

/** Note a cell among `all`; `false` when its settings show nothing or there are too many kinds. */
export function addSolidCell(
  all: Map<string, SolidCells>, threeD: ThreeD, fill: SolidCells['fill'], box: Rect,
): boolean {
  if (!isSolid(threeD)) return false;
  const key = JSON.stringify([threeD, fill]);
  const cells = all.get(key);
  if (cells) cells.boxes.push(box);
  else if (all.size < MAX_KINDS) all.set(key, { threeD, fill, boxes: [box] });
  return !!cells || all.has(key);
}

/** Each kind takes a light map of the whole table. */
const MAX_KINDS = 12;

export const solidCellsOutline = ({ boxes }: SolidCells): SolidOutline => ({
  loops: boxes.map(({ x, y, w, h }) => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }]),
});
