// @vitest-environment jsdom
import '../../../src/view/canvas/test-canvas-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemSlidesStore } from '../../../src/store/memory';
import type { SlidesDocument } from '../../../src/model/presentation';
import { startPresenter } from '../../../src/view/present/presenter';

/**
 * Click-to-advance already worked under a finger. Every way BACK was a
 * key, so a deck presented from a tablet could only go forwards.
 */

function makeDoc(): { doc: SlidesDocument; ids: [string, string, string] } {
  const store = new MemSlidesStore();
  let aId = '';
  let bId = '';
  let cId = '';
  store.batch(() => {
    aId = store.addSlide('blank');
    bId = store.addSlide('blank');
    cId = store.addSlide('blank');
  });
  return { doc: store.read(), ids: [aId, bId, cId] };
}

/**
 * A container with a known width, so tap-zone maths is deterministic —
 * jsdom lays everything out at zero.
 */
function makeContainer(width = 900): HTMLElement {
  const el = document.createElement('div');
  document.body.appendChild(el);
  el.getBoundingClientRect = (): DOMRect => ({
    left: 0,
    top: 0,
    width,
    height: 600,
    right: width,
    bottom: 600,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
  return el;
}

const touch = (
  type: string,
  x: number,
  extra: PointerEventInit = {},
): PointerEvent =>
  new PointerEvent(type, {
    clientX: x,
    clientY: 300,
    pointerId: 1,
    pointerType: 'touch',
    isPrimary: true,
    bubbles: true,
    ...extra,
  });

/**
 * Drive one finger down → up. `timeStamp` is not settable on a
 * constructed PointerEvent in jsdom (it reads 0), which is what every
 * gesture here wants anyway: an instant, deliberate swipe.
 */
function gesture(el: HTMLElement, fromX: number, toX: number): void {
  el.dispatchEvent(touch('pointerdown', fromX));
  el.dispatchEvent(touch('pointerup', toX));
}

beforeEach(() => {
  document.body.innerHTML = '';
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  (HTMLElement.prototype as unknown as { requestFullscreen: () => Promise<void> })
    .requestFullscreen = vi.fn().mockResolvedValue(undefined);
});

describe('presenter touch navigation', () => {
  it('advances on a leftward swipe', () => {
    const { doc, ids } = makeDoc();
    const container = makeContainer();
    const presenter = startPresenter({
      container,
      doc,
      startSlideId: ids[0],
      onExit: vi.fn(),
    });
    try {
      gesture(container, 700, 200);
      expect(presenter.getCurrentSlideId()).toBe(ids[1]);
    } finally {
      presenter.dispose();
    }
  });

  it('goes back on a rightward swipe', () => {
    const { doc, ids } = makeDoc();
    const container = makeContainer();
    const presenter = startPresenter({
      container,
      doc,
      startSlideId: ids[2],
      onExit: vi.fn(),
    });
    try {
      gesture(container, 200, 700);
      expect(presenter.getCurrentSlideId()).toBe(ids[1]);
    } finally {
      presenter.dispose();
    }
  });

  it('ignores a swipe shorter than the threshold', () => {
    const { doc, ids } = makeDoc();
    const container = makeContainer();
    const presenter = startPresenter({
      container,
      doc,
      startSlideId: ids[1],
      onExit: vi.fn(),
    });
    try {
      // 20px is a slipped finger, not a swipe — and it is not a tap
      // either, so nothing should move.
      gesture(container, 500, 480);
      expect(presenter.getCurrentSlideId()).toBe(ids[1]);
    } finally {
      presenter.dispose();
    }
  });

  it('advances on a tap in the forward zone', () => {
    const { doc, ids } = makeDoc();
    const container = makeContainer();
    const presenter = startPresenter({
      container,
      doc,
      startSlideId: ids[0],
      onExit: vi.fn(),
    });
    try {
      gesture(container, 700, 700);
      expect(presenter.getCurrentSlideId()).toBe(ids[1]);
    } finally {
      presenter.dispose();
    }
  });

  it('goes back on a tap in the left third', () => {
    const { doc, ids } = makeDoc();
    const container = makeContainer();
    const presenter = startPresenter({
      container,
      doc,
      startSlideId: ids[2],
      onExit: vi.fn(),
    });
    try {
      gesture(container, 100, 100);
      expect(presenter.getCurrentSlideId()).toBe(ids[1]);
    } finally {
      presenter.dispose();
    }
  });

  it('does not double-advance when the synthetic click follows', () => {
    const { doc, ids } = makeDoc();
    const container = makeContainer();
    const presenter = startPresenter({
      container,
      doc,
      startSlideId: ids[0],
      onExit: vi.fn(),
    });
    try {
      gesture(container, 700, 700);
      // The browser emits this after every touch that was not
      // prevented; the canvas listener must not act on it as well.
      const canvas = container.querySelector('canvas')!;
      canvas.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(presenter.getCurrentSlideId()).toBe(ids[1]);
    } finally {
      presenter.dispose();
    }
  });

  it('leaves mouse click-to-advance working anywhere', () => {
    // The tap zones are touch-only: a mouse has arrow keys, and turning
    // the left third of the screen into "go back" would break the
    // long-standing click-anywhere behaviour.
    const { doc, ids } = makeDoc();
    const container = makeContainer();
    const presenter = startPresenter({
      container,
      doc,
      startSlideId: ids[1],
      onExit: vi.fn(),
    });
    try {
      const canvas = container.querySelector('canvas')!;
      canvas.dispatchEvent(
        new MouseEvent('click', { clientX: 50, bubbles: true }),
      );
      expect(presenter.getCurrentSlideId()).toBe(ids[2]);
    } finally {
      presenter.dispose();
    }
  });

  it('exits from the end screen on a tap', () => {
    const { doc, ids } = makeDoc();
    const container = makeContainer();
    const onExit = vi.fn();
    const presenter = startPresenter({
      container,
      doc,
      startSlideId: ids[2],
      onExit,
    });
    try {
      gesture(container, 700, 700); // last slide → end screen
      expect(presenter.isAtEndScreen()).toBe(true);
      gesture(container, 700, 700);
      expect(onExit).toHaveBeenCalled();
    } finally {
      presenter.dispose();
    }
  });

  it('ignores a second finger mid-gesture', () => {
    // A pinch is not navigation; letting the second finger overwrite
    // the anchor would turn the release into an arbitrary swipe.
    const { doc, ids } = makeDoc();
    const container = makeContainer();
    const presenter = startPresenter({
      container,
      doc,
      startSlideId: ids[1],
      onExit: vi.fn(),
    });
    try {
      container.dispatchEvent(touch('pointerdown', 700, { pointerId: 1 }));
      container.dispatchEvent(
        touch('pointerdown', 100, { pointerId: 2, isPrimary: false }),
      );
      container.dispatchEvent(
        touch('pointerup', 100, { pointerId: 2, isPrimary: false }),
      );
      expect(presenter.getCurrentSlideId()).toBe(ids[1]);
    } finally {
      presenter.dispose();
    }
  });
});

describe('presenter multi-touch', () => {
  it('does not navigate when a second finger joined the gesture', () => {
    // Ignoring the second finger is not enough: the anchor stays live,
    // so releasing it read as a tap and changed slide — turning a pinch
    // into navigation.
    const { doc, ids } = makeDoc();
    const container = makeContainer();
    const presenter = startPresenter({
      container,
      doc,
      startSlideId: ids[1],
      onExit: vi.fn(),
    });
    try {
      container.dispatchEvent(touch('pointerdown', 700, { pointerId: 1 }));
      container.dispatchEvent(
        touch('pointerdown', 200, { pointerId: 2, isPrimary: false }),
      );
      container.dispatchEvent(touch('pointerup', 700, { pointerId: 1 }));
      expect(presenter.getCurrentSlideId()).toBe(ids[1]);
    } finally {
      presenter.dispose();
    }
  });

  it('does not navigate when a finger of a pinch lifts and lands again', () => {
    const { doc, ids } = makeDoc();
    const container = makeContainer();
    const presenter = startPresenter({
      container,
      doc,
      startSlideId: ids[1],
      onExit: vi.fn(),
    });
    const second = { pointerId: 2, isPrimary: false };
    const third = { pointerId: 3, isPrimary: false };
    try {
      container.dispatchEvent(touch('pointerdown', 700, { pointerId: 1 }));
      container.dispatchEvent(touch('pointerdown', 200, second));
      container.dispatchEvent(touch('pointerup', 700, { pointerId: 1 }));
      container.dispatchEvent(touch('pointerdown', 700, third));
      container.dispatchEvent(touch('pointerup', 700, third));
      container.dispatchEvent(touch('pointerup', 200, second));
      expect(presenter.getCurrentSlideId()).toBe(ids[1]);
      // All up: the next tap is a tap.
      container.dispatchEvent(touch('pointerdown', 700, { pointerId: 4 }));
      container.dispatchEvent(touch('pointerup', 700, { pointerId: 4 }));
      expect(presenter.getCurrentSlideId()).toBe(ids[2]);
    } finally {
      presenter.dispose();
    }
  });

  it('does not navigate when the second finger is released first', () => {
    const { doc, ids } = makeDoc();
    const container = makeContainer();
    const presenter = startPresenter({
      container,
      doc,
      startSlideId: ids[1],
      onExit: vi.fn(),
    });
    try {
      container.dispatchEvent(touch('pointerdown', 700, { pointerId: 1 }));
      container.dispatchEvent(
        touch('pointerdown', 200, { pointerId: 2, isPrimary: false }),
      );
      container.dispatchEvent(
        touch('pointerup', 200, { pointerId: 2, isPrimary: false }),
      );
      container.dispatchEvent(touch('pointerup', 700, { pointerId: 1 }));
      expect(presenter.getCurrentSlideId()).toBe(ids[1]);
    } finally {
      presenter.dispose();
    }
  });

  it('navigates again on the next single-finger gesture', () => {
    const { doc, ids } = makeDoc();
    const container = makeContainer();
    const presenter = startPresenter({
      container,
      doc,
      startSlideId: ids[0],
      onExit: vi.fn(),
    });
    try {
      container.dispatchEvent(touch('pointerdown', 700, { pointerId: 1 }));
      container.dispatchEvent(
        touch('pointerdown', 200, { pointerId: 2, isPrimary: false }),
      );
      container.dispatchEvent(touch('pointerup', 700, { pointerId: 1 }));
      gesture(container, 700, 700);
      expect(presenter.getCurrentSlideId()).toBe(ids[1]);
    } finally {
      presenter.dispose();
    }
  });
});

describe('presenter touch controls', () => {
  const bar = (el: HTMLElement) => el.querySelector<HTMLElement>('[data-presenter-controls]');
  const shown = (el: HTMLElement) => bar(el)?.style.visibility === 'visible';
  const coarse = (matches: boolean) => {
    window.matchMedia = ((query: string) => ({
      matches: matches && query === '(pointer: coarse)',
    })) as never;
  };
  let presenter: ReturnType<typeof startPresenter> | null = null;
  function present(at = 0) {
    const { doc, ids } = makeDoc();
    const container = makeContainer();
    const onExit = vi.fn();
    presenter = startPresenter({ container, doc, startSlideId: ids[at], onExit });
    return { ids, container, onExit, presenter };
  }

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    presenter?.dispose();
    presenter = null;
    vi.useRealTimers();
    delete (window as { matchMedia?: unknown }).matchMedia;
  });

  it('shows Close and the slide number at the start, then leaves', () => {
    coarse(true);
    const { container, onExit } = present(1);
    expect(shown(container)).toBe(true);
    expect(bar(container)!.textContent).toContain('2 / 3');
    vi.advanceTimersByTime(3_100);
    expect(shown(container)).toBe(false);
    bar(container)!.querySelector('button')!.click();
    expect(onExit).toHaveBeenCalledOnce();
  });

  it('never shows for a mouse', () => {
    coarse(false);
    const { container } = present();
    container.querySelector('canvas')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(shown(container)).toBe(false);
  });

  it('a tap at the top edge shows it and does not change slide', () => {
    const { container, ids, presenter } = present();
    const tap = { clientY: 20 };
    container.dispatchEvent(touch('pointerdown', 700, tap));
    container.dispatchEvent(touch('pointerup', 700, tap));
    expect(shown(container)).toBe(true);
    expect(presenter.getCurrentSlideId()).toBe(ids[0]);
    container.dispatchEvent(touch('pointerdown', 700, tap));
    container.dispatchEvent(touch('pointerup', 700, tap));
    expect(shown(container)).toBe(false);
  });

  it('a swipe shows it with the new number', () => {
    const { container } = present();
    gesture(container, 700, 200);
    expect(shown(container)).toBe(true);
    expect(bar(container)!.textContent).toContain('2 / 3');
  });

  it('pressing Close does not reach the slide', () => {
    const { container, ids, presenter } = present();
    gesture(container, 700, 200);
    const close = bar(container)!.querySelector('button')!;
    close.dispatchEvent(touch('pointerdown', 700));
    close.dispatchEvent(touch('pointerup', 700));
    expect(presenter.getCurrentSlideId()).toBe(ids[1]);
  });

  it('a swipe down leaves the slideshow', () => {
    const { container, onExit } = present();
    container.dispatchEvent(touch('pointerdown', 450, { clientY: 200 }));
    container.dispatchEvent(touch('pointerup', 470, { clientY: 420 }));
    expect(onExit).toHaveBeenCalledOnce();
  });

  it('a short or sideways drag down does not', () => {
    const { container, onExit } = present();
    container.dispatchEvent(touch('pointerdown', 450, { clientY: 200 }));
    container.dispatchEvent(touch('pointerup', 450, { clientY: 240 }));
    expect(onExit).not.toHaveBeenCalled();
  });

  it('removes the bar on dispose', () => {
    coarse(true);
    const { container, presenter: running } = present();
    running.dispose();
    expect(bar(container)).toBeNull();
  });
});

describe('presenter pinch zoom', () => {
  let presenter: ReturnType<typeof startPresenter> | null = null;
  afterEach(() => {
    presenter?.dispose();
    presenter = null;
  });
  function pinch(container: HTMLElement, from: number, to: number) {
    const second = { pointerId: 2, isPrimary: false };
    container.dispatchEvent(touch('pointerdown', 450 - from / 2));
    container.dispatchEvent(touch('pointerdown', 450 + from / 2, second));
    container.dispatchEvent(touch('pointermove', 450 - to / 2));
    container.dispatchEvent(touch('pointermove', 450 + to / 2, second));
    container.dispatchEvent(touch('pointerup', 450 + to / 2, second));
    container.dispatchEvent(touch('pointerup', 450 - to / 2));
  }
  const scaleOf = (el: HTMLElement) =>
    Number(/scale\(([\d.]+)\)/.exec(el.querySelector('canvas')!.style.transform)?.[1] ?? 1);

  it('zooms, pans with one finger instead of swiping, and resets on the next slide', () => {
    const { doc, ids } = makeDoc();
    const container = makeContainer();
    presenter = startPresenter({ container, doc, startSlideId: ids[0], onExit: vi.fn() });
    pinch(container, 200, 500);
    expect(scaleOf(container)).toBeCloseTo(2.5);
    const before = container.querySelector('canvas')!.style.transform;
    container.dispatchEvent(touch('pointerdown', 700));
    container.dispatchEvent(touch('pointermove', 400));
    container.dispatchEvent(touch('pointerup', 400));
    expect(presenter.getCurrentSlideId()).toBe(ids[0]);
    expect(container.querySelector('canvas')!.style.transform).not.toBe(before);
    gesture(container, 700, 700);
    expect(presenter.getCurrentSlideId()).toBe(ids[1]);
    expect(scaleOf(container)).toBe(1);
  });

  it('pinching in past the fit goes back to it', () => {
    const { doc, ids } = makeDoc();
    const container = makeContainer();
    presenter = startPresenter({ container, doc, startSlideId: ids[0], onExit: vi.fn() });
    pinch(container, 200, 500);
    pinch(container, 500, 100);
    expect(scaleOf(container)).toBe(1);
  });
});
