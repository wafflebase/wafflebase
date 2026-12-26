import type { Axis } from '../core/types';
import {
  AxisIndex,
  formatAxisRemoval,
  formatAxisToken,
  isSparseWorksheet,
  outgrowsDenseAxis,
  parseAxisToken,
  parseNumberedAxisId,
} from './axis-index';
import {
  createWorksheetAxisId,
  type WorksheetGridShape,
} from './worksheet-record';

/**
 * Edits to an axis. On a sparse one, each stores only what it changes, so its cost
 * does not depend on how far down the sheet it lands.
 * See docs/design/sheets/sparse-axis.md.
 */

function orderOf(ws: WorksheetGridShape, axis: Axis): string[] {
  // Read back after assigning: on a Yorkie proxy `??=` answers the plain value
  // that was assigned, and edits to it are lost.
  if (isSparseWorksheet(ws)) {
    if (axis === 'row') {
      if (!ws.rowAxis) ws.rowAxis = [];
      return ws.rowAxis;
    }
    if (!ws.colAxis) ws.colAxis = [];
    return ws.colAxis;
  }
  if (axis === 'row') {
    if (!ws.rowOrder) ws.rowOrder = [];
    return ws.rowOrder as string[];
  }
  if (!ws.colOrder) ws.colOrder = [];
  return ws.colOrder as string[];
}

/**
 * The IDs of a dense axis for a sparse one, which lists each ID once. Where two
 * users moved one row, the dense order lists it twice and shows its cells at
 * the last place, so the earlier ones become new, blank rows.
 */
function distinctIds(ids: string[], prefix: 'r' | 'c'): string[] {
  const existing = new Set(ids);
  if (existing.size === ids.length) return ids;
  const last = new Map(ids.map((id, i) => [id, i]));
  return ids.map((id, i) => {
    if (last.get(id) === i) return id;
    const blank = createWorksheetAxisId(prefix, existing);
    existing.add(blank);
    return blank;
  });
}

/**
 * Makes a dense worksheet sparse. Every row and column keeps its ID, so nothing
 * that refers to a cell changes.
 *
 * The order moves to new fields and leaves a non-array behind. A client that
 * predates the format would append random IDs to an array and push every
 * numbered row down; this way its writes throw and change nothing.
 */
export function makeWorksheetSparse(ws: WorksheetGridShape): void {
  if (isSparseWorksheet(ws)) return;
  const idsOf = (axis: Axis) => Array.from(orderOf(ws, axis)) as string[];
  ws.rowAxis = distinctIds(idsOf('row'), 'r');
  ws.colAxis = distinctIds(idsOf('column'), 'c');
  ws.rowOrder = {};
  ws.colOrder = {};
  ws.axisVersion = 2;
}

/**
 * Makes sure the first `length` rows have IDs. A dense axis gets an entry for
 * each missing one, unless there are so many that the worksheet turns sparse.
 */
export function coverAxis(
  ws: WorksheetGridShape,
  axis: Axis,
  length: number,
): void {
  // A sparse axis already has an ID for every row and column.
  if (isSparseWorksheet(ws)) return;
  if (outgrowsDenseAxis(ws, axis, length)) {
    makeWorksheetSparse(ws);
    return;
  }
  listAxis(ws, axis, length);
}

/** Lists an ID for each of the first `length` rows of a dense axis. */
export function listAxis(
  ws: WorksheetGridShape,
  axis: Axis,
  length: number,
): void {
  if (isSparseWorksheet(ws)) return;
  const order = orderOf(ws, axis);
  if (order.length >= length) return;
  const prefix = axis === 'row' ? 'r' : 'c';
  const existing = new Set(order);
  while (order.length < length) {
    const id = createWorksheetAxisId(prefix, existing);
    existing.add(id);
    order.push(id);
  }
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
