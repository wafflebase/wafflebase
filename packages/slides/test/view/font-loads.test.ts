// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../src/view/canvas/test-canvas-env';
import { onFontsLoaded } from '../../src/view/font-loads';
import { fontsReady, PixelCache } from '../../src/view/canvas/pixel-cache';
import { clearMeasureCache } from '@wafflebase/docs';

vi.mock('@wafflebase/docs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@wafflebase/docs')>();
  return { ...actual, clearMeasureCache: vi.fn(actual.clearMeasureCache) };
});

/** A font set that, like WebKit at times, settles `ready` but fires no `loadingdone`. */
class SilentFontSet extends EventTarget {
  status: 'loading' | 'loaded' = 'loaded';
  ready: Promise<unknown> = Promise.resolve();
  private settle = () => {};
  start(event = true): void {
    this.status = 'loading';
    this.ready = new Promise<void>((resolve) => { this.settle = resolve; });
    if (event) this.dispatchEvent(new Event('loading'));
  }
  finish(): void {
    this.status = 'loaded';
    this.settle();
  }
}

const tick = () => new Promise((r) => setTimeout(r, 0));
let fonts: SilentFontSet;

beforeEach(() => {
  fonts = new SilentFontSet();
  Object.defineProperty(document, 'fonts', { value: fonts, configurable: true });
});
afterEach(() => {
  delete (document as unknown as { fonts?: unknown }).fonts;
});

describe('onFontsLoaded', () => {
  it('repaints on loadingdone until removed', () => {
    const repaint = vi.fn();
    const off = onFontsLoaded(repaint);
    fonts.dispatchEvent(new Event('loadingdone'));
    off();
    fonts.dispatchEvent(new Event('loadingdone'));
    expect(repaint).toHaveBeenCalledTimes(1);
  });

  it('settles through `ready` for loads the first paint starts, without loadingdone', async () => {
    const repaint = vi.fn();
    const off = onFontsLoaded(repaint);
    // Same task as the subscription: the mount paints right after it.
    fonts.start(false);
    await tick();
    expect(repaint).not.toHaveBeenCalled();
    fonts.finish();
    await tick();
    expect(repaint).toHaveBeenCalledTimes(1);
    off();
  });

  it('settles through `ready` for a later load, each time', async () => {
    const repaint = vi.fn();
    const off = onFontsLoaded(repaint);
    await tick();
    for (let i = 1; i <= 2; i++) {
      fonts.start();
      fonts.finish();
      await tick();
      expect(repaint).toHaveBeenCalledTimes(i);
    }
    off();
  });

  it('drops cached widths and text bitmaps before a repaint through `ready`', async () => {
    const bitmaps = new PixelCache<number>((n) => n);
    // Kept in a fallback face: before the stylesheet lands nothing is loading.
    expect(fontsReady(bitmaps)).toBe(true);
    bitmaps.keep('word art', 1);
    vi.mocked(clearMeasureCache).mockClear();
    let stale: boolean | undefined;
    const off = onFontsLoaded(() => {
      stale = bitmaps.has('word art');
    });
    fonts.start();
    fonts.finish();
    await tick();
    expect(stale).toBe(false);
    expect(clearMeasureCache).toHaveBeenCalledTimes(1);
    off();
  });

  it('keeps following when the browser reuses one `ready` promise', async () => {
    const repaint = vi.fn();
    const off = onFontsLoaded(repaint);
    fonts.ready = Promise.resolve();
    for (let i = 1; i <= 2; i++) {
      fonts.status = 'loading';
      fonts.dispatchEvent(new Event('loading'));
      await tick();
      expect(repaint).toHaveBeenCalledTimes(i);
      fonts.status = 'loaded';
    }
    off();
  });

  it('stays idle when nothing loads, and after removal mid-load', async () => {
    const repaint = vi.fn();
    const off = onFontsLoaded(repaint);
    await tick();
    expect(repaint).not.toHaveBeenCalled();
    fonts.start();
    off();
    fonts.finish();
    await tick();
    expect(repaint).not.toHaveBeenCalled();
  });
});
