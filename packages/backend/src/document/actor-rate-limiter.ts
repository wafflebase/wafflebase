/**
 * A fixed-window counter per actor, held in this process. It stands in for
 * the `UserThrottlerGuard` the `POST /notifications/comment` route has, which
 * cannot apply to a webhook: Yorkie is the caller, and the user is only known
 * once the body is read.
 *
 * Like that guard's in-memory store, the count is per replica, so N replicas
 * admit up to N times the limit. That bounds a flood rather than metering it.
 */
export class ActorRateLimiter {
  private readonly windows = new Map<
    number,
    { start: number; count: number }
  >();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** Count one event for `actorId`; `false` when it is over the limit. */
  take(actorId: number): boolean {
    const now = this.now();
    this.sweep(now);
    const window = this.windows.get(actorId);
    if (!window || now - window.start >= this.windowMs) {
      this.windows.set(actorId, { start: now, count: 1 });
      return true;
    }
    if (window.count >= this.limit) return false;
    window.count += 1;
    return true;
  }

  /**
   * Give back a slot {@link take} counted, for an event that will be
   * redelivered: the redelivery takes it again, so one event never counts
   * twice. A window that has already rolled over is left alone.
   */
  refund(actorId: number): void {
    const window = this.windows.get(actorId);
    if (!window || this.now() - window.start >= this.windowMs) return;
    if (window.count > 0) window.count -= 1;
  }

  /**
   * Drop expired windows once the map has grown, so a stream of one-off
   * actors cannot grow it without bound. Amortised: the scan runs only past
   * a size where it is rare.
   */
  private sweep(now: number): void {
    if (this.windows.size < 1024) return;
    for (const [id, window] of this.windows) {
      if (now - window.start >= this.windowMs) this.windows.delete(id);
    }
  }
}
