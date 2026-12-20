/** How long one viewer's opens of one listing count as a single view. */
export const VIEW_DEDUPE_WINDOW_MS = 30 * 60_000;
/**
 * Keys remembered at once. Past it the oldest are forgotten early, which can
 * only over-count a little — never grow memory with the number of distinct
 * addresses that ever hit a public route.
 */
export const VIEW_DEDUPE_MAX_KEYS = 50_000;

/**
 * "Has this viewer already been counted for this listing recently?"
 *
 * In memory, like the global `ThrottlerModule` bucket and the form submit
 * limiter: `viewCount` is a best-effort counter (an instance restart or a
 * second instance can let a repeat view through), and a ledger table would
 * make every anonymous page load a write that has to be swept.
 *
 * Unlike a throttle it never refuses anything — the page is served either way;
 * this only decides whether the counter moves.
 *
 * A `Map` iterates in insertion order and `take` inserts a key only when it
 * counts a view (a repeat inside the window leaves the entry untouched), so
 * the front of the map is always the oldest entry: expiry and the size cap
 * both trim from the front, and expiry stops at the first live key.
 */
export class TemplateViewDedupe {
  private readonly seen = new Map<string, number>();

  constructor(
    private readonly windowMs = VIEW_DEDUPE_WINDOW_MS,
    private readonly maxKeys = VIEW_DEDUPE_MAX_KEYS,
    private readonly now: () => number = Date.now,
  ) {}

  /** True — and remembered — when `viewer` has not viewed `listingId` within the window. */
  take(listingId: string, viewer: string): boolean {
    const now = this.now();
    this.expire(now);
    const key = `${listingId}\u0000${viewer}`;
    if (this.seen.has(key)) return false;
    while (this.seen.size >= this.maxKeys) {
      const oldest = this.seen.keys().next().value as string;
      this.seen.delete(oldest);
    }
    this.seen.set(key, now);
    return true;
  }

  private expire(now: number): void {
    for (const [key, at] of this.seen) {
      if (now - at < this.windowMs) return;
      this.seen.delete(key);
    }
  }
}
