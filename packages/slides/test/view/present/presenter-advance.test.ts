// @vitest-environment jsdom
import '../../../src/view/canvas/test-canvas-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SlideAnimation, SlideTransition } from '../../../src/model/presentation';
import { MemSlidesStore } from '../../../src/store/memory';
import { startPresenter, type Presenter } from '../../../src/view/present/presenter';

let presenter: Presenter | undefined;

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'],
  });
  document.body.innerHTML = '';
  HTMLElement.prototype.requestFullscreen = vi.fn().mockResolvedValue(undefined);
});
afterEach(() => {
  presenter?.dispose();
  presenter = undefined;
  vi.useRealTimers();
});

/** Two slides; the first has `transition` and an animation for each start. */
function present(transition: Partial<SlideTransition>, starts: SlideAnimation['start'][] = []) {
  const store = new MemSlidesStore();
  const ids: string[] = [];
  store.batch(() => {
    ids.push(store.addSlide('blank'), store.addSlide('blank'));
    store.setSlideTransition(ids[0], { type: 'none', durationMs: 0, ...transition });
    const elementId = store.addElement(ids[0], {
      type: 'shape', frame: { x: 0, y: 0, w: 10, h: 10, rotation: 0 }, data: { kind: 'rect' },
    });
    starts.forEach((start, i) =>
      store.addAnimation(ids[0], {
        id: `a${i}`, elementId, category: 'entrance', effect: 'fadeIn', start, durationMs: 200,
      }),
    );
  });
  const container = document.createElement('div');
  document.body.appendChild(container);
  presenter = startPresenter({
    container, doc: store.read(), startSlideId: ids[0], onExit: vi.fn(), prefersReducedMotion: () => false,
  });
  const click = () => container.querySelector('canvas')!.dispatchEvent(new MouseEvent('click'));
  const key = (code: string, k: string) =>
    document.dispatchEvent(new KeyboardEvent('keydown', { code, key: k, bubbles: true }));
  const slide = () => ids.indexOf(presenter!.getCurrentSlideId() ?? '');
  return { store, click, key, slide };
}

describe('auto-advance', () => {
  it('leaves the slide when its time is up', () => {
    const { slide } = present({ advanceAfterMs: 1000 });
    vi.advanceTimersByTime(999);
    expect(slide()).toBe(0);
    vi.advanceTimersByTime(1);
    expect(slide()).toBe(1);
    vi.advanceTimersByTime(60_000);
    expect(slide()).toBe(1);
  });

  it('plays the steps left, one after the other, first', () => {
    const { slide } = present({ advanceAfterMs: 1000 }, ['onClick', 'onClick']);
    vi.advanceTimersByTime(1300);
    expect(slide()).toBe(0);
    vi.advanceTimersByTime(300);
    expect(slide()).toBe(1);
  });

  it('waits behind a black screen', () => {
    const { key, slide } = present({ advanceAfterMs: 1000 });
    key('KeyB', 'b');
    vi.advanceTimersByTime(5000);
    expect(slide()).toBe(0);
    key('KeyB', 'b');
    expect(slide()).toBe(1);
  });

  it('does not start over when a collaborator edits the deck', () => {
    const { store, slide } = present({ advanceAfterMs: 1000 });
    vi.advanceTimersByTime(700);
    presenter!.setDocument(store.read());
    vi.advanceTimersByTime(300);
    expect(slide()).toBe(1);
  });

  it('stops with the presentation', () => {
    present({ advanceAfterMs: 1000 });
    presenter!.dispose();
    expect(() => vi.advanceTimersByTime(5000)).not.toThrow();
  });
});

describe('advance on click', () => {
  it('keeps a click for the steps of a slide that does not advance on it', () => {
    const { click, key, slide } = present({ advanceOnClick: false }, ['onClick']);
    click();
    vi.advanceTimersByTime(300);
    click();
    expect(slide()).toBe(0);
    key('ArrowRight', 'ArrowRight');
    expect(slide()).toBe(1);
  });
});

describe('effects that wait for no click', () => {
  it('play when the slide is shown', () => {
    const { click, slide } = present({}, ['afterPrev']);
    vi.advanceTimersByTime(300);
    click();
    expect(slide()).toBe(1);
  });

  it('do not play again, nor undo a step, when a collaborator edits the deck', () => {
    const { store, click, slide } = present({}, ['afterPrev', 'onClick']);
    vi.advanceTimersByTime(300);
    click();
    vi.advanceTimersByTime(300);
    presenter!.setDocument(store.read());
    click();
    expect(slide()).toBe(1);
  });

  it('start over when the edit changes the steps', () => {
    const { store, click, slide } = present({}, ['onClick']);
    click();
    vi.advanceTimersByTime(300);
    const { id, animations } = store.read().slides[0];
    store.batch(() => store.addAnimation(id, { ...animations![0], id: 'late' }));
    presenter!.setDocument(store.read());
    click();
    vi.advanceTimersByTime(300);
    expect(slide()).toBe(0);
  });
});
