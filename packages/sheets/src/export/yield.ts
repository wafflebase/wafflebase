/**
 * Resolve on the next macrotask so the browser can paint between stretches of
 * export work. See docs/design/export-progress.md.
 */
export function yieldToPaint(): Promise<void> {
  if (typeof MessageChannel === 'undefined') {
    return new Promise((resolve) => setTimeout(resolve, 0));
  }
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(0);
  });
}

export type ExportProgress = (
  done: number,
  total: number,
  phase: string,
) => void;

/** How long an export may hold the thread before it lets the page paint. */
const SliceMS = 16;

/**
 * Paces an export over its cells: reports `(0, total)` first, then yields and
 * reports whenever a slice of work is used up. A sheet has far more cells than
 * a deck has slides, so yielding per unit would cost more than the work.
 */
export class ExportPacer {
  private done = 0;
  private sliceStart = performance.now();

  constructor(
    private readonly total: number,
    private readonly onProgress?: ExportProgress,
  ) {
    onProgress?.(0, total, 'cells');
  }

  /** Count finished cells. Await the result only when there is one. */
  advance(cells: number): Promise<void> | undefined {
    this.done = Math.min(this.total, this.done + cells);
    if (performance.now() - this.sliceStart < SliceMS) return undefined;
    this.onProgress?.(this.done, this.total, 'cells');
    return yieldToPaint().then(() => {
      this.sliceStart = performance.now();
    });
  }

  finish(): void {
    this.onProgress?.(this.total, this.total, 'cells');
  }
}
