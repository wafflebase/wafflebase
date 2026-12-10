import { describe, it, expect } from 'vitest';
import { FIT_ZOOM, ZOOM_RANGES, presetsFor } from '@/app/shared/zoom';
import { createSlidesZoomController, slidesHostSize } from '@/app/slides/slides-zoom';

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
