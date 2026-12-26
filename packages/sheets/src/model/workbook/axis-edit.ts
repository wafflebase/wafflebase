import type { Axis } from '../core/types';
import {
  AxisIndex,
  formatAxisRemoval,
  formatAxisToken,
  isSparseWorksheet,
  parseAxisToken,
  parseNumberedAxisId,
} from './axis-index';
import type { WorksheetGridShape } from './worksheet-record';

/**
 * Edits to a sparse axis. Each one stores only what it changes, so its cost
 * does not depend on how far down the sheet it lands.
 * See docs/design/sheets/sparse-axis.md.
 */

function orderOf(ws: WorksheetGridShape, axis: Axis): string[] {
  // Read back after assigning: on a Yorkie proxy `??=` answers the plain value
  // that was assigned, and edits to it are lost.
  if (axis === 'row') {
    if (!ws.rowOrder) ws.rowOrder = [];
    return ws.rowOrder;
  }
  if (!ws.colOrder) ws.colOrder = [];
  return ws.colOrder;
}

/** Axis IDs that can be tested without listing them. */
export type AxisIdSet = Pick<ReadonlySet<string>, 'has' | 'size'>;

/** Array positions of the tokens whose ID is in `ids`, last first. */
function tokenPositions(order: string[], ids: AxisIdSet): number[] {
  const positions: number[] = [];
  (Array.from(order) as string[]).forEach((token, i) => {
    if (ids.has(parseAxisToken(token).id)) positions.push(i);
  });
  return positions.reverse();
}

/** Lists `ids` directly behind the row `previous`, or at the top without one. */
function listAfter(
  ws: WorksheetGridShape,
  axis: Axis,
  ids: ReadonlyArray<string>,
  previous: string | undefined,
): void {
  const order = orderOf(ws, axis);
  const tokens = (Array.from(order) as string[]).map(parseAxisToken);
  let at = 0;
  let after = 0;
  if (previous !== undefined) {
    const listed = tokens.findIndex((token) => token.id === previous);
    if (listed >= 0) {
      at = listed + 1;
      after = tokens[listed].after;
    } else {
      // A numbered row in its own slot: go ahead of whatever is already there.
      after = parseNumberedAxisId(axis, previous) ?? 0;
      at = tokens.findIndex((token) => token.after >= after);
      if (at < 0) at = tokens.length;
    }
  }
  order.splice(at, 0, ...ids.map((id) => formatAxisToken(id, after)));
}

/** Puts `ids` at the 1-based `index`, moving what is there down. */
export function insertAxisIds(
  ws: WorksheetGridShape,
  axis: Axis,
  index: number,
  ids: ReadonlyArray<string>,
): void {
  if (!isSparseWorksheet(ws)) {
    orderOf(ws, axis).splice(Math.max(0, index - 1), 0, ...ids);
    return;
  }
  const previous =
    index > 1 ? AxisIndex.from(ws, axis).idAt(index - 1) : undefined;
  listAfter(ws, axis, ids, previous);
}

/**
 * Deletes `count` rows from `index` and answers which IDs those were. `count`
 * may be the whole grid, so nothing here works row by row.
 */
export function removeSparseAxis(
  ws: WorksheetGridShape,
  axis: Axis,
  index: number,
  count: number,
): AxisIdSet {
  const first = Math.max(1, index);
  const size = Math.max(0, count);
  const before = AxisIndex.from(ws, axis);
  const removed: AxisIdSet = {
    size,
    has: (id) => {
      const at = before.indexOf(id);
      return at !== undefined && at >= first && at < first + size;
    },
  };
  if (size === 0) return removed;

  const order = orderOf(ws, axis);
  for (const at of tokenPositions(order, removed)) order.splice(at, 1);

  // A gap between spans is a row that is not being deleted, such as one that
  // was moved elsewhere. Entries are never merged with another user's: undoing
  // one deletion must not revive rows the other also deleted.
  for (const { from, to } of before.numberedSpans(first, size)) {
    order.push(formatAxisRemoval(from, to));
  }
  return removed;
}

/** Moves `count` rows from `src` so they sit ahead of the row at `dst`. */
export function moveSparseAxis(
  ws: WorksheetGridShape,
  axis: Axis,
  src: number,
  count: number,
  dst: number,
): void {
  if (count <= 0 || (dst >= src && dst <= src + count)) return;
  const index = AxisIndex.from(ws, axis);
  const ids = index.slice(src, count);
  const previous = dst > 1 ? index.idAt(dst - 1) : undefined;

  const order = orderOf(ws, axis);
  for (const at of tokenPositions(order, new Set(ids))) order.splice(at, 1);
  listAfter(ws, axis, ids, previous);
}
