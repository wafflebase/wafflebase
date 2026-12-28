import type { RangeStylePatch } from './range-styles';

/** Patches taller than this are scanned rather than listed under every row. */
const MaxListedRows = 64;

type SizedPatch = RangeStylePatch & { order: number };

/**
 * The font sizes range styles set, looked up by cell. Fitting row heights asks
 * for every filled cell above the viewport on every render, so it cannot scan
 * all the patches per cell the way painting the visible cells does.
 */
export class RangeFontSizes {
  private readonly byRow = new Map<number, SizedPatch[]>();
  private readonly tall: SizedPatch[] = [];

  constructor(patches: readonly RangeStylePatch[]) {
    patches.forEach((patch, order) => {
      if (patch.style.fs === undefined) return;
      const sized = { ...patch, order };
      const [start, end] = patch.range;
      if (end.r - start.r >= MaxListedRows) {
        this.tall.push(sized);
        return;
      }
      for (let r = start.r; r <= end.r; r++) {
        const row = this.byRow.get(r);
        if (row) row.push(sized);
        else this.byRow.set(r, [sized]);
      }
    });
  }

  get empty(): boolean {
    return this.byRow.size === 0 && this.tall.length === 0;
  }

  /** The size the last matching patch sets, as `resolveRangeStyleAt` has it. */
  at(row: number, col: number): number | undefined {
    const listed = lastMatch(this.byRow.get(row), row, col);
    const tall = lastMatch(this.tall, row, col);
    const last =
      listed && tall ? (listed.order > tall.order ? listed : tall) : (listed ?? tall);
    return last?.style.fs;
  }
}

function lastMatch(
  patches: readonly SizedPatch[] | undefined,
  row: number,
  col: number,
): SizedPatch | undefined {
  if (!patches) return undefined;
  for (let i = patches.length - 1; i >= 0; i--) {
    const [start, end] = patches[i].range;
    if (row >= start.r && row <= end.r && col >= start.c && col <= end.c) {
      return patches[i];
    }
  }
  return undefined;
}
