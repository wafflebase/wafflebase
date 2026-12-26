/** Kept at most, and the pixels they may have in all: about 130 MB. */
const MAX_CACHED = 64;
const MAX_CACHED_PIXELS = 32e6;

/** Bitmaps that take milliseconds to make; the least recently used go first. */
export class PixelCache<T> {
  private readonly entries = new Map<string, T>();

  constructor(private readonly pixelsOf: (value: T) => number) {}

  has(key: string): boolean {
    return this.entries.has(key);
  }

  get(key: string): T | undefined {
    return this.entries.get(key);
  }

  /** Most recently used last. */
  keep(key: string, value: T): void {
    this.entries.delete(key);
    this.entries.set(key, value);
    let pixels = 0;
    for (const v of this.entries.values()) pixels += this.pixelsOf(v);
    for (const [old, v] of this.entries) {
      if (old === key || (this.entries.size <= MAX_CACHED && pixels <= MAX_CACHED_PIXELS)) break;
      pixels -= this.pixelsOf(v);
      this.entries.delete(old);
    }
  }

  clear(): void {
    this.entries.clear();
  }
}

type Clearable = Pick<PixelCache<unknown>, 'clear'>;

const watched = new Set<Clearable>();
let watching = false;

/** Empty every cache whose bitmaps hold text, as a late font calls for. */
export function clearFontBitmaps(): void {
  watched.forEach((c) => c.clear());
}

/**
 * Whether the page's fonts are in. A face that arrives late changes a text
 * without changing its key, so `cache` is emptied then.
 */
export function fontsReady(cache: Clearable): boolean {
  const fonts = typeof document === 'undefined' ? undefined : document.fonts;
  if (!fonts) return true;
  watched.add(cache);
  if (!watching) {
    watching = true;
    fonts.addEventListener?.('loadingdone', clearFontBitmaps);
  }
  return fonts.status !== 'loading';
}
