// @vitest-environment jsdom
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import type { ImageElement } from '../../../src/model/element';
import { asCtx, createCtxSpy, type CtxSpy } from '../../../src/view/canvas/ctx-spy';
import { drawImage } from '../../../src/view/canvas/image-renderer';
import { clearImageCacheForTests } from '../../../src/view/canvas/image-cache';

// jsdom's `<img>` never fires `onload` for a real network URL in the
// test environment, so we replace the global `Image` constructor with
// a fake that auto-completes on the next microtask. Tests can then
// `await` a microtask, drop back to drawImage, and observe the
// painted-path call to `ctx.drawImage`.
class FakeImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  complete = false;
  naturalWidth = 100;
  naturalHeight = 80;
  private _src = '';
  get src(): string { return this._src; }
  set src(value: string) {
    this._src = value;
    queueMicrotask(() => {
      this.complete = true;
      this.onload?.();
    });
  }
}

beforeEach(() => {
  vi.stubGlobal('Image', FakeImage);
});

afterEach(() => {
  vi.unstubAllGlobals();
  clearImageCacheForTests();
});

const size = { w: 200, h: 100 };
const data = (overrides: Partial<ImageElement['data']> = {}): ImageElement['data'] => ({
  src: 'https://example.com/a.png',
  ...overrides,
});

const flushMicrotasks = (): Promise<void> =>
  new Promise((resolve) => queueMicrotask(() => resolve()));

describe('drawImage', () => {
  it('cuts the bitmap to its clip outline and leaves the ctx unclipped', async () => {
    vi.stubGlobal('Path2D', class { moveTo(): void {} ellipse(): void {} closePath(): void {} });
    const ctx = createCtxSpy();
    const clipped = data({ clip: { kind: 'ellipse' } });
    drawImage(asCtx(ctx), size, clipped, () => undefined);
    await flushMicrotasks();
    expect(drawImage(asCtx(ctx), size, clipped, () => undefined)).toBe(true);
    const [save, clip, draw, restore] = [ctx.save, ctx.clip, ctx.drawImage, ctx.restore].map(
      (f) => f.mock.invocationCallOrder[0],
    );
    expect(save).toBeLessThan(clip);
    expect(clip).toBeLessThan(draw);
    expect(draw).toBeLessThan(restore);
  });

  it('returns false and skips drawImage on first call (cache miss kicks off load)', () => {
    const ctx = createCtxSpy();
    const drawn = drawImage(asCtx(ctx), size, data(), () => undefined);
    expect(drawn).toBe(false);
    expect(ctx.drawImage).not.toHaveBeenCalled();
  });

  it('draws the image at (0,0,size.w,size.h) once it is loaded', async () => {
    const ctx = createCtxSpy();
    const onLoad = vi.fn();

    // First call schedules the load; the cache entry's onload fires on
    // the next microtask thanks to the FakeImage stub.
    drawImage(asCtx(ctx), size, data(), onLoad);
    await flushMicrotasks();
    expect(onLoad).toHaveBeenCalledTimes(1);

    // Second call should now hit the loaded entry and paint.
    const drawn = drawImage(asCtx(ctx), size, data(), () => undefined);
    expect(drawn).toBe(true);
    expect(ctx.drawImage).toHaveBeenCalledTimes(1);
    // Uncropped 4-arg form: image, dx, dy, dw, dh.
    const [img, dx, dy, dw, dh] = (ctx.drawImage as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(img).toBeInstanceOf(FakeImage);
    expect(dx).toBe(0);
    expect(dy).toBe(0);
    expect(dw).toBe(200);
    expect(dh).toBe(100);
  });

  it('paints a failure placeholder (with alt) when the image errors', async () => {
    // Make the FakeImage fail on load instead of succeeding. We override
    // the auto-complete behaviour by replacing src setter to fire onerror.
    class FailingImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      complete = false;
      naturalWidth = 0;
      naturalHeight = 0;
      private _src = '';
      get src(): string { return this._src; }
      set src(value: string) {
        this._src = value;
        queueMicrotask(() => {
          this.complete = true;
          this.onerror?.();
        });
      }
    }
    vi.stubGlobal('Image', FailingImage);

    const ctx = createCtxSpy();
    const onLoad = vi.fn();
    drawImage(asCtx(ctx), size, data({ alt: 'cat photo' }), onLoad);
    await flushMicrotasks();
    // onLoad fires on failure too so the renderer repaints with the
    // placeholder rather than leaving a stale blank rect.
    expect(onLoad).toHaveBeenCalledTimes(1);

    const drawn = drawImage(asCtx(ctx), size, data({ alt: 'cat photo' }), () => undefined);
    expect(drawn).toBe(true);
    // Placeholder uses fillRect for the body and strokeRect for the
    // dashed border. ctx.drawImage MUST NOT have been called.
    expect(ctx.drawImage).not.toHaveBeenCalled();
    expect(ctx.fillRect).toHaveBeenCalledWith(0, 0, 200, 100);
    expect(ctx.strokeRect).toHaveBeenCalled();
    // Alt text + the hint header are both painted.
    const fillTextCalls = (ctx.fillText as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0]);
    expect(fillTextCalls).toContain('Image unavailable');
    expect(fillTextCalls).toContain('cat photo');
  });

  it('wraps drawImage with save/restore + globalAlpha when opacity < 1', async () => {
    const ctx = createCtxSpy();
    drawImage(asCtx(ctx), size, data({ opacity: 0.19 }), () => undefined);
    await flushMicrotasks();

    drawImage(asCtx(ctx), size, data({ opacity: 0.19 }), () => undefined);
    expect(ctx.save).toHaveBeenCalledTimes(1);
    expect(ctx.restore).toHaveBeenCalledTimes(1);
    expect(ctx.drawImage).toHaveBeenCalledTimes(1);
    // globalAlpha must have been set before drawImage was invoked.
    const drawImageInvocationOrder = (ctx.drawImage as ReturnType<typeof vi.fn>).mock.invocationCallOrder[0];
    const saveInvocationOrder = (ctx.save as ReturnType<typeof vi.fn>).mock.invocationCallOrder[0];
    const restoreInvocationOrder = (ctx.restore as ReturnType<typeof vi.fn>).mock.invocationCallOrder[0];
    expect(saveInvocationOrder).toBeLessThan(drawImageInvocationOrder);
    expect(drawImageInvocationOrder).toBeLessThan(restoreInvocationOrder);
  });

  it('does NOT touch save/restore or globalAlpha when opacity is undefined', async () => {
    const ctx = createCtxSpy();
    drawImage(asCtx(ctx), size, data(), () => undefined);
    await flushMicrotasks();

    drawImage(asCtx(ctx), size, data(), () => undefined);
    expect(ctx.drawImage).toHaveBeenCalledTimes(1);
    expect(ctx.save).not.toHaveBeenCalled();
    expect(ctx.restore).not.toHaveBeenCalled();
    expect(ctx.globalAlpha).toBe(1);
  });

  it('does NOT touch save/restore when opacity is 1 (no-op)', async () => {
    const ctx = createCtxSpy();
    drawImage(asCtx(ctx), size, data({ opacity: 1 }), () => undefined);
    await flushMicrotasks();

    drawImage(asCtx(ctx), size, data({ opacity: 1 }), () => undefined);
    expect(ctx.drawImage).toHaveBeenCalledTimes(1);
    expect(ctx.save).not.toHaveBeenCalled();
    expect(ctx.restore).not.toHaveBeenCalled();
  });

  it('multiplies opacity into the existing globalAlpha rather than replacing it', async () => {
    const ctx = createCtxSpy();
    drawImage(asCtx(ctx), size, data({ opacity: 0.5 }), () => undefined);
    await flushMicrotasks();

    // Capture globalAlpha at the moment drawImage is actually called.
    let alphaAtPaint = -1;
    (ctx.drawImage as ReturnType<typeof vi.fn>).mockImplementation(() => {
      alphaAtPaint = ctx.globalAlpha;
    });

    // Pre-existing ghost-layer alpha — the renderer must compose, not clobber.
    ctx.globalAlpha = 0.5;
    drawImage(asCtx(ctx), size, data({ opacity: 0.5 }), () => undefined);
    expect(alphaAtPaint).toBeCloseTo(0.25, 5);
  });

  it('passes the crop rectangle (in source pixels) to ctx.drawImage', async () => {
    const ctx = createCtxSpy();
    drawImage(asCtx(ctx), size, data(), () => undefined);
    await flushMicrotasks();

    // Now paint with a crop. naturalWidth=100, naturalHeight=80 from
    // the FakeImage stub, so a (0.1, 0.1, 0.8, 0.8) crop translates to
    // source rect (10, 8, 80, 64).
    drawImage(asCtx(ctx), size, data({
      crop: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 },
      alt: 'demo',
    }), () => undefined);
    expect(ctx.drawImage).toHaveBeenCalledTimes(1);
    // 9-arg form: image, sx, sy, sw, sh, dx, dy, dw, dh.
    const args = (ctx.drawImage as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(args[1]).toBe(10);   // sx
    expect(args[2]).toBe(8);    // sy
    expect(args[3]).toBe(80);   // sw
    expect(args[4]).toBe(64);   // sh
    expect(args[5]).toBe(0);    // dx
    expect(args[6]).toBe(0);    // dy
    expect(args[7]).toBe(200);  // dw
    expect(args[8]).toBe(100);  // dh
  });

  // FakeImage natural size is 100 x 80 (AR 1.25).
  describe('fit mode', () => {
    // Load the image into the cache once, then return a fresh spy whose
    // next drawImage call hits the loaded entry and paints.
    const paintLoaded = async (
      frame: { w: number; h: number },
      overrides: Partial<ImageElement['data']>,
    ): Promise<CtxSpy> => {
      const warm = createCtxSpy();
      drawImage(asCtx(warm), frame, data(overrides), () => undefined);
      await flushMicrotasks();
      const ctx = createCtxSpy();
      const drawn = drawImage(asCtx(ctx), frame, data(overrides), () => undefined);
      expect(drawn).toBe(true);
      expect(ctx.drawImage).toHaveBeenCalledTimes(1);
      return ctx;
    };

    it("'contain' preserves aspect ratio and letterboxes centered (downscale)", async () => {
      // Frame 50x50, natural 100x80 → scale min(0.5, 0.625, 1) = 0.5.
      const ctx = await paintLoaded({ w: 50, h: 50 }, { fit: 'contain' });
      const [, dx, dy, dw, dh] = (ctx.drawImage as ReturnType<typeof vi.fn>).mock.calls[0];
      expect(dw).toBe(50);          // 100 * 0.5
      expect(dh).toBe(40);          // 80 * 0.5
      expect(dw / dh).toBeCloseTo(100 / 80, 6); // AR preserved
      expect(dx).toBe(0);           // (50 - 50) / 2
      expect(dy).toBe(5);           // (50 - 40) / 2, centered
    });

    it("'contain' never upscales: larger frame draws at natural size, centered", async () => {
      // Frame 200x160 is bigger than natural 100x80 → scale clamped to 1.
      const ctx = await paintLoaded({ w: 200, h: 160 }, { fit: 'contain' });
      const [, dx, dy, dw, dh] = (ctx.drawImage as ReturnType<typeof vi.fn>).mock.calls[0];
      expect(dw).toBe(100);         // natural width, not upscaled
      expect(dh).toBe(80);          // natural height
      expect(dx).toBe(50);          // (200 - 100) / 2
      expect(dy).toBe(40);          // (160 - 80) / 2
    });

    it("'cover' fills the frame via a center-cropped source rect", async () => {
      // Frame 200x100 (AR 2.0), natural 100x80 (AR 1.25) < frame AR →
      // crop top/bottom: sw=100, sh=100/2=50, sy=(80-50)/2=15.
      const ctx = await paintLoaded({ w: 200, h: 100 }, { fit: 'cover' });
      const args = (ctx.drawImage as ReturnType<typeof vi.fn>).mock.calls[0];
      // 9-arg form: image, sx, sy, sw, sh, dx, dy, dw, dh.
      expect(args.length).toBe(9);
      expect(args[1]).toBe(0);      // sx
      expect(args[2]).toBe(15);     // sy, centered vertical crop
      expect(args[3]).toBe(100);    // sw
      expect(args[4]).toBe(50);     // sh
      expect(args[3] / args[4]).toBeCloseTo(200 / 100, 6); // source AR = frame AR
      expect(args[5]).toBe(0);      // dx — fills frame
      expect(args[6]).toBe(0);      // dy
      expect(args[7]).toBe(200);    // dw
      expect(args[8]).toBe(100);    // dh
    });

    it("absent fit behaves exactly like 'fill' (stretch to frame)", async () => {
      const ctx = await paintLoaded({ w: 200, h: 100 }, {});
      const args = (ctx.drawImage as ReturnType<typeof vi.fn>).mock.calls[0];
      expect(args.length).toBe(5);  // 4-arg stretch form
      expect(args[1]).toBe(0);
      expect(args[2]).toBe(0);
      expect(args[3]).toBe(200);
      expect(args[4]).toBe(100);
    });

    it("crop takes precedence over fit (crop rect still drawn)", async () => {
      const ctx = await paintLoaded(
        { w: 200, h: 100 },
        { fit: 'contain', crop: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 } },
      );
      const args = (ctx.drawImage as ReturnType<typeof vi.fn>).mock.calls[0];
      // 9-arg crop form, destination stretched to the full frame.
      expect(args.length).toBe(9);
      expect(args[1]).toBe(10);     // sx = 0.1 * 100
      expect(args[2]).toBe(8);      // sy = 0.1 * 80
      expect(args[7]).toBe(200);    // dw = frame width (stretched)
      expect(args[8]).toBe(100);    // dh = frame height
    });
  });
});
