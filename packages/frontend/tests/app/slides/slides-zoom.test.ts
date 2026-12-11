// @vitest-environment dom-free
import { describe, it, expect } from 'vitest';
import { FIT_ZOOM, ZOOM_RANGES, presetsFor } from '@/app/shared/zoom';
import {
  PHONE_SLIDES_MIN_ZOOM,
  TOUCH_CANVAS_MAX_AREA,
  createSlidesZoomController,
  slidesHostSize,
  slidesZoomRange,
} from '@/app/slides/slides-zoom';

// The generic controller is covered in `app/shared/zoom`; this pins the
// slides configuration of it.
describe('createSlidesZoomController', () => {
  it('opens at Fit, with Fit as the reset target', () => {
    const c = createSlidesZoomController();
    expect(c.get()).toBe(FIT_ZOOM);
    expect(c.supportsFit).toBe(true);
    expect(c.resetTo).toBe(FIT_ZOOM);
  });

  it('clamps to the slides range and lists its rungs', () => {
    const c = createSlidesZoomController();
    expect(c.range).toEqual(ZOOM_RANGES.slides);
    expect(c.presets).toEqual(presetsFor(ZOOM_RANGES.slides));
    c.set(10);
    expect(c.get()).toBe(4);
    c.set(0.1);
    expect(c.get()).toBe(0.25);
  });

  it('accepts a restored initial zoom while reset still goes to Fit', () => {
    const c = createSlidesZoomController(1.5);
    expect(c.get()).toBe(1.5);
    c.reset();
    expect(c.get()).toBe(FIT_ZOOM);
  });
});

describe('slidesHostSize', () => {
  const fit = { width: 860, height: 483.75 };

  it('at Fit, uses the fit box and reports its scale against the 1920 slide', () => {
    const s = slidesHostSize(fit, FIT_ZOOM, 1080, 1600);
    expect(s).toEqual({ w: 860, h: 484, fitScale: 860 / 1920 });
  });

  it('caps the fit box at the host ceiling, keeping the aspect', () => {
    const s = slidesHostSize({ width: 3200, height: 1800 }, FIT_ZOOM, 1080, 1600);
    expect(s).toEqual({ w: 1600, h: 900, fitScale: 1600 / 1920 });
  });

  // The dropdown labels Fit "Fit · N%" even while the deck sits at 150%.
  it('at N%, sizes the slide absolutely and still reports the fit scale', () => {
    const s = slidesHostSize(fit, 1.5, 1440, 1600);
    expect(s).toEqual({ w: 2880, h: 2160, fitScale: 860 / 1920 });
  });
});

describe('createSlidesZoomController with a range', () => {
  it('clamps to the range it is given', () => {
    const c = createSlidesZoomController(undefined, { min: 0.1, max: 0.82 });
    c.set(2);
    expect(c.get()).toBe(0.82);
    expect(c.presets).toEqual([0.1, 0.25, 0.5, 0.67, 0.75]);
  });
});

describe('slidesZoomRange', () => {
  it('is the plain slides range for a mouse', () => {
    expect(slidesZoomRange({ coarse: false, phone: false, dpr: 2 })).toEqual(
      ZOOM_RANGES.slides,
    );
  });

  // A phone's Fit sits near 20%, under the desktop floor.
  it('lowers the floor on a phone', () => {
    expect(slidesZoomRange({ coarse: true, phone: true, dpr: 1 }).min).toBe(
      PHONE_SLIDES_MIN_ZOOM,
    );
  });

  // iOS paints nothing into a canvas past ~16.7M px: on a touch device the
  // ceiling is the largest zoom whose 4:3 backing store still fits.
  it('caps the ceiling by the touch canvas budget', () => {
    const { max } = slidesZoomRange({ coarse: true, phone: true, dpr: 3 });
    expect(max).toBe(0.82);
    const w = 1920 * max;
    expect(w * (w * 3) / 4 * 9).toBeLessThanOrEqual(TOUCH_CANVAS_MAX_AREA);
    expect(slidesZoomRange({ coarse: true, phone: false, dpr: 2 }).max).toBe(1.23);
    expect(slidesZoomRange({ coarse: true, phone: false, dpr: 1 }).max).toBe(2.46);
  });
});
