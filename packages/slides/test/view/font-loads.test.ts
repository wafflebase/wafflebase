// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../src/view/canvas/test-canvas-env';
import { onFontsLoaded } from '../../src/view/font-loads';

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
