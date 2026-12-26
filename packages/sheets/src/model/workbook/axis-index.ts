import type { Axis } from '../core/types';
import type { WorksheetGridShape } from './worksheet-record';

/**
 * Row and column order, resolved. See docs/design/sheets/sparse-axis.md.
 *
 * A dense axis (every document without `axisVersion: 2`) lists an ID for each
 * row up to the furthest one used, and has no ID past that.
 *
 * A sparse axis lists only the rows that predate the sparse format and the
 * ones a user inserted or moved, plus which numbered rows were deleted. Every
 * other row has a numbered ID (`r_5`) that is computed, so every index
 * resolves.
 */

const AnchorSeparator = '@';
const RemovalPrefix = '-';
/**
 * Removals have at most 11 digits, anchors 12 and IDs 15. So a row numbered
 * past the furthest removal can still be an anchor, and its ID still parses.
 */
const StoredPosition = '[1-9]\\d{0,11}';
const AnchorPattern = new RegExp(`^${StoredPosition}$`);
const RemovalPattern = /^-([1-9]\d{0,10})-([1-9]\d{0,10})$/;

/**
 * How far past its last ID a dense axis may still grow. Each row up to the
 * target costs an entry, so a write further out makes the worksheet sparse.
 */
export const MaxAxisCoverage = 10000;

export function isSparseWorksheet(ws: WorksheetGridShape): boolean {
  return ws.axisVersion === 2;
}

/** The stored order of `axis`: IDs when dense, tokens when sparse. */
export function storedAxisOrder(
  ws: WorksheetGridShape,
  axis: Axis,
): string[] | undefined {
  if (isSparseWorksheet(ws)) return axis === 'row' ? ws.rowAxis : ws.colAxis;
  return (axis === 'row' ? ws.rowOrder : ws.colOrder) as string[] | undefined;
}

/** Whether covering `length` would take a dense axis past its growth limit. */
export function outgrowsDenseAxis(
  ws: WorksheetGridShape,
  axis: Axis,
  length: number,
): boolean {
  if (isSparseWorksheet(ws)) return false;
  const stored = storedAxisOrder(ws, axis)?.length ?? 0;
  return length - stored > MaxAxisCoverage;
}

export function numberedAxisId(axis: Axis, n: number): string {
  return `${axis === 'row' ? 'r' : 'c'}_${n}`;
}

/** The number in a numbered ID of `axis`, or undefined for any other ID. */
export function parseNumberedAxisId(
  axis: Axis,
  id: string,
): number | undefined {
  const match = /^([rc])_([1-9]\d{0,14})$/.exec(id);
  if (!match || match[1] !== (axis === 'row' ? 'r' : 'c')) return undefined;
  return Number(match[2]);
}

/**
 * Splits an axis token, `<id>` or `<id>@<k>`. `after` is the numbered row the
 * token sits behind, or 0 for the listed prefix at the top. A malformed anchor
 * reads as 0, so the row stays visible instead of vanishing.
 */
export function parseAxisToken(token: string): { id: string; after: number } {
  const at = token.indexOf(AnchorSeparator);
  if (at === -1) return { id: token, after: 0 };
  const anchor = token.slice(at + 1);
  return {
    id: token.slice(0, at),
    after: AnchorPattern.test(anchor) ? Number(anchor) : 0,
  };
}

export function formatAxisToken(id: string, after: number): string {
  return after > 0 ? `${id}${AnchorSeparator}${after}` : id;
}

type Span = { from: number; to: number };

/**
 * Parses a removal, `-<from>-<to>`: numbered rows that were deleted. Removals
 * live in the order itself because it always exists. In a record of their own,
 * two users deleting for the first time would each create it, and one would
 * replace the other.
 */
export function parseAxisRemoval(token: string): Span | undefined {
  const match = RemovalPattern.exec(token);
  if (!match) return undefined;
  const from = Number(match[1]);
  const to = Number(match[2]);
  return from <= to ? { from, to } : undefined;
}

export function formatAxisRemoval(from: number, to: number): string {
  return `${RemovalPrefix}${from}-${to}`;
}

function mergeSpans(spans: Span[]): Span[] {
  const sorted = [...spans].sort((a, b) => a.from - b.from);
  const merged: Span[] = [];
  for (const span of sorted) {
    const last = merged[merged.length - 1];
    if (last && span.from <= last.to + 1) {
      last.to = Math.max(last.to, span.to);
    } else {
      merged.push({ ...span });
    }
  }
  return merged;
}

/** A stretch of the axis: listed IDs, or consecutive numbered rows. */
type Segment =
  | { start: number; kind: 'listed'; ids: string[] }
  | { start: number; kind: 'numbered'; from: number; to: number };

/** The last entry whose `key` is at most `value`, or -1. `items` is sorted. */
function lastAtMost<T>(
  items: ReadonlyArray<T>,
  value: number,
  key: (item: T) => number,
): number {
  let low = 0;
  let high = items.length - 1;
  let found = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (key(items[mid]) <= value) {
      found = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return found;
}

/**
 * `AxisIndex` maps 1-based visual indexes to axis IDs and back. It is a
 * snapshot: build a new one after the axis changes.
 */
export class AxisIndex {
  private positions?: Map<string, number>;
  /** Last index of each ID a dense axis lists more than once. */
  private repeats?: Map<string, number>;

  private constructor(
    readonly axis: Axis,
    readonly sparse: boolean,
    /**
     * Dense: how many IDs exist. Sparse: the last index an edit to the order
     * has touched; IDs continue past it.
     */
    readonly length: number,
    private readonly ids: ReadonlyArray<string>,
    private readonly segments: ReadonlyArray<Segment>,
  ) {}

  /** An index over a plain list of IDs. */
  static dense(axis: Axis, ids: ReadonlyArray<string> = []): AxisIndex {
    return new AxisIndex(axis, false, ids.length, ids, []);
  }

  static from(ws: WorksheetGridShape, axis: Axis): AxisIndex {
    const order = storedAxisOrder(ws, axis) ?? [];
    // Copied: a Yorkie array is a proxy, and this index outlives the read.
    const tokens = Array.from(order) as string[];
    return isSparseWorksheet(ws)
      ? AxisIndex.sparse(axis, tokens)
      : AxisIndex.dense(axis, tokens);
  }

  private static sparse(
    axis: Axis,
    order: ReadonlyArray<string>,
  ): AxisIndex {
    const removed: Span[] = [];
    const tokens: string[] = [];
    for (const token of order) {
      if (!token.startsWith(RemovalPrefix)) {
        tokens.push(token);
        continue;
      }
      const span = parseAxisRemoval(token);
      if (span) removed.push(span);
    }
    const removedSpans = mergeSpans(removed);
    const isRemoved = (n: number) => {
      const i = lastAtMost(removedSpans, n, (span) => span.from);
      return i >= 0 && removedSpans[i].to >= n;
    };

    const groups = new Map<number, string[]>();
    const seen = new Set<string>();
    const moved: Span[] = [];
    for (const token of tokens) {
      const { id, after } = parseAxisToken(token);
      // Two users moving one row each list it. The first token wins.
      if (seen.has(id)) continue;
      seen.add(id);
      const n = parseNumberedAxisId(axis, id);
      if (n !== undefined) {
        // Removed by one user while another moved it: removal wins.
        if (isRemoved(n)) continue;
        moved.push({ from: n, to: n });
      }
      const group = groups.get(after);
      if (group) group.push(id);
      else groups.set(after, [id]);
    }

    const absent = mergeSpans([...removedSpans, ...moved]);
    const segments: Segment[] = [];
    let start = 1;
    let next = 1;
    let gap = 0;
    const addNumbered = (to: number) => {
      while (next <= to) {
        while (gap < absent.length && absent[gap].to < next) gap++;
        const hole = absent[gap];
        if (hole && hole.from <= next) {
          next = hole.to + 1;
          continue;
        }
        const end = Math.min(to, hole ? hole.from - 1 : Infinity);
        segments.push({ start, kind: 'numbered', from: next, to: end });
        // The endless tail. `next <= to` would never turn false.
        if (end === Infinity) return;
        start += end - next + 1;
        next = end + 1;
      }
    };
    const addListed = (ids: string[]) => {
      segments.push({ start, kind: 'listed', ids });
      start += ids.length;
    };

    const prefix = groups.get(0);
    if (prefix) addListed(prefix);
    const anchors = [...groups.keys()].filter((k) => k > 0);
    for (const k of anchors.sort((a, b) => a - b)) {
      addNumbered(k);
      addListed(groups.get(k)!);
    }
    if (absent.length > 0) addNumbered(absent[absent.length - 1].to);
    const length = start - 1;
    addNumbered(Infinity);
    return new AxisIndex(axis, true, length, [], segments);
  }

  /** Whether no index has an ID. A sparse axis is never empty. */
  get empty(): boolean {
    return !this.sparse && this.length === 0;
  }

  /** The ID at a 1-based index. Undefined only past a dense axis's end. */
  idAt(index: number): string | undefined {
    if (index < 1) return undefined;
    if (!this.sparse) return this.ids[index - 1];
    const segment =
      this.segments[lastAtMost(this.segments, index, (s) => s.start)];
    const offset = index - segment.start;
    return segment.kind === 'listed'
      ? segment.ids[offset]
      : numberedAxisId(this.axis, segment.from + offset);
  }

  /** The 1-based index of an ID, or undefined when it is not on the axis. */
  indexOf(id: string): number | undefined {
    const listed = this.listedPositions().get(id);
    if (listed !== undefined || !this.sparse) return listed;

    const n = parseNumberedAxisId(this.axis, id);
    if (n === undefined) return undefined;
    const numbered = this.numberedSegments();
    const segment = numbered[lastAtMost(numbered, n, (s) => s.from)];
    if (!segment || n > segment.to) return undefined;
    return segment.start + n - segment.from;
  }

  /**
   * Like `indexOf`, but the last position of an ID that a dense axis lists
   * twice (two users moved one row), which is where `getWorksheetEntries`
   * places its cells. A sparse axis lists every ID once.
   */
  lastIndexOf(id: string): number | undefined {
    const first = this.indexOf(id);
    return this.repeats?.get(id) ?? first;
  }

  has(id: string): boolean {
    return this.indexOf(id) !== undefined;
  }

  /** The IDs at `count` indexes from `index`; short past a dense end. */
  slice(index: number, count: number): string[] {
    const ids: string[] = [];
    for (let i = index; i < index + count; i++) {
      const id = this.idAt(i);
      if (id === undefined) break;
      ids.push(id);
    }
    return ids;
  }

  /**
   * The numbers of the numbered rows at `count` indexes from `index`, as sorted
   * spans. The work grows with the edits on the axis, not with `count`.
   */
  numberedSpans(index: number, count: number): Span[] {
    const last = index + count - 1;
    const spans: Span[] = [];
    this.segments.forEach((segment, i) => {
      const end = (this.segments[i + 1]?.start ?? Infinity) - 1;
      if (end < index || segment.start > last) return;
      const first = Math.max(index, segment.start) - segment.start;
      const final = Math.min(last, end) - segment.start;
      if (segment.kind === 'numbered') {
        spans.push({ from: segment.from + first, to: segment.from + final });
        return;
      }
      // A numbered row that was moved is listed.
      for (const id of segment.ids.slice(first, final + 1)) {
        const n = parseNumberedAxisId(this.axis, id);
        if (n !== undefined) spans.push({ from: n, to: n });
      }
    });
    return mergeSpans(spans);
  }

  /** IDs stored in the order itself, leaving out computed ones. */
  listedIds(): Iterable<string> {
    return this.listedPositions().keys();
  }

  private numbered?: Array<Extract<Segment, { kind: 'numbered' }>>;
  private numberedSegments() {
    return (this.numbered ??= this.segments.filter(
      (s): s is Extract<Segment, { kind: 'numbered' }> => s.kind === 'numbered',
    ));
  }

  /** Built on first use: painting only needs `idAt`. */
  private listedPositions(): Map<string, number> {
    if (this.positions) return this.positions;
    const positions = new Map<string, number>();
    const add = (id: string, index: number) => {
      // The first position wins, as `Array.indexOf` answers.
      if (!positions.has(id)) positions.set(id, index);
      else (this.repeats ??= new Map()).set(id, index);
    };
    this.ids.forEach((id, i) => add(id, i + 1));
    for (const segment of this.segments) {
      if (segment.kind !== 'listed') continue;
      segment.ids.forEach((id, i) => add(id, segment.start + i));
    }
    return (this.positions = positions);
  }

  /**
   * This axis as a sparse one. A dense order already is a valid listed prefix,
   * so every index keeps its ID and the ones past the end gain a numbered one.
   */
  toSparse(): AxisIndex {
    return this.sparse ? this : AxisIndex.sparse(this.axis, this.ids);
  }

  /** The first index of each stretch, for {@link diffAxisIndexes}. */
  segmentStarts(): number[] {
    return this.segments.flatMap((s) =>
      s.kind === 'listed' ? s.ids.map((_, i) => s.start + i) : [s.start],
    );
  }

  /** How far numbered rows sit from their number once all edits are past. */
  tailShift(): number {
    const last = this.segments[this.segments.length - 1];
    return last.kind === 'numbered' ? last.start - last.from : 0;
  }
}

/** Both axes of one worksheet, so a bulk read or write resolves them once. */
export type WorksheetAxes = { rows: AxisIndex; cols: AxisIndex };

export function worksheetAxes(ws: WorksheetGridShape): WorksheetAxes {
  return {
    rows: AxisIndex.from(ws, 'row'),
    cols: AxisIndex.from(ws, 'column'),
  };
}

/**
 * The axes to hand to a loop over a worksheet's cells, resolved once. Undefined
 * for a dense worksheet, where each cell reads its two IDs directly and copying
 * the whole order first would only add cost.
 */
export function sparseAxes(
  ws: WorksheetGridShape | undefined,
): WorksheetAxes | undefined {
  return ws && isSparseWorksheet(ws) ? worksheetAxes(ws) : undefined;
}

/**
 * The indexes of `after` that an insert, delete or move disturbed, or
 * undefined when both order everything alike. A pure delete answers the index
 * that closed the gap. A dense side is read as the sparse axis it would become.
 */
export function diffAxisIndexes(
  beforeAxis: AxisIndex,
  afterAxis: AxisIndex,
): { from: number; to: number } | undefined {
  const before = beforeAxis.toSparse();
  const after = afterAxis.toSparse();
  // Between breakpoints both sides count up together, so comparing at each
  // breakpoint compares everything.
  const heads = [...before.segmentStarts(), ...after.segmentStarts()].sort(
    (a, b) => a - b,
  );
  const from = heads.find((i) => before.idAt(i) !== after.idAt(i));
  if (from === undefined) return undefined;

  // Past every edit, a row sits `shift` lower than it did.
  const shift = after.tailShift() - before.tailShift();
  const tails = [
    ...before.segmentStarts().map((i) => i + shift),
    ...after.segmentStarts(),
  ].sort((a, b) => b - a);
  // The last breakpoint starts a stretch that agrees; the disturbed span ends
  // just before the earliest breakpoint from which everything agrees.
  let agreeFrom = Infinity;
  for (const i of tails) {
    if (i < 1 || before.idAt(i - shift) !== after.idAt(i)) break;
    agreeFrom = i;
  }
  const to = agreeFrom === Infinity ? from : agreeFrom - 1;
  return { from, to: Math.max(from, to) };
}
