/**
 * Notes up to this many characters render their preview synchronously on every
 * change: that costs a few milliseconds, and a preview in step with the typing
 * reads best. Rendering time grows with the note (about 120ms at 8,000 lines),
 * so above it the render is taken out of the keystroke. Decided by length
 * rather than by measured time so the same note always behaves the same.
 */
export const PREVIEW_SYNC_MAX_CHARS = 30_000;

/**
 * How long a large note must be quiet before its preview renders. Longer than
 * the gap between keystrokes, so a burst of typing is never interrupted by a
 * render, yet short enough that a pause shows the result.
 */
export const PREVIEW_RENDER_DELAY_MS = 150;

/**
 * The longest a change waits for that quiet. Without a limit, continuous
 * typing or a busy peer would keep the preview frozen for as long as it lasts.
 */
export const PREVIEW_RENDER_MAX_WAIT_MS = 1_000;

/** Coalesces render requests: a trailing delay, capped by a maximum wait. */
export class PreviewScheduler {
  private delayTimer: ReturnType<typeof setTimeout> | undefined;
  private maxWaitTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly run: () => void) {}

  /** Request a run, postponing one already pending. */
  schedule(): void {
    clearTimeout(this.delayTimer);
    this.delayTimer = setTimeout(this.flush, PREVIEW_RENDER_DELAY_MS);
    this.maxWaitTimer ??= setTimeout(this.flush, PREVIEW_RENDER_MAX_WAIT_MS);
  }

  /** Run now if a run is pending; otherwise do nothing. */
  readonly flush = (): void => {
    if (this.maxWaitTimer === undefined) return;
    this.cancel();
    this.run();
  };

  /** Drop the pending run, if any. */
  cancel(): void {
    clearTimeout(this.delayTimer);
    clearTimeout(this.maxWaitTimer);
    this.delayTimer = undefined;
    this.maxWaitTimer = undefined;
  }
}
