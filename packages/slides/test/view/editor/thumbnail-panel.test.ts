// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import '../../../src/view/canvas/test-canvas-env';

import { MemSlidesStore } from '../../../src/store/memory';
import { clearImageCacheForTests } from '../../../src/view/canvas/image-cache';
import { initialize } from '../../../src/view/editor/editor';
import { mountThumbnailPanel } from '../../../src/view/editor/thumbnail-panel';
import type { Block } from '@wafflebase/docs';
import { isMac } from '@wafflebase/core/keymap';

/** The platform modifier as a real browser reports it. */
const MOD = isMac ? { metaKey: true } : { ctrlKey: true };

beforeEach(() => { document.body.innerHTML = ''; });

function makeFixture() {
  const canvas = document.createElement('canvas');
  canvas.width = 960; canvas.height = 540;
  const overlay = document.createElement('div');
  const panel = document.createElement('div');
  document.body.appendChild(canvas);
  document.body.appendChild(overlay);
  document.body.appendChild(panel);
  const store = new MemSlidesStore();
  store.batch(() => { store.addSlide('blank'); store.addSlide('title'); });
  const editor = initialize({ canvas, overlay, store, hostWidth: 960, hostHeight: 540, dpr: 1 });
  return { canvas, overlay, panel, store, editor };
}

describe('mountThumbnailPanel', () => {
  it('renders one thumbnail per slide', () => {
    const { panel, store, editor } = makeFixture();
    mountThumbnailPanel(panel, store, editor);
    expect(panel.querySelectorAll('[data-slide-id]')).toHaveLength(2);
  });

  it('clicking a thumbnail switches the current slide', () => {
    const { panel, store, editor } = makeFixture();
    mountThumbnailPanel(panel, store, editor);
    const slideIds = store.read().slides.map((s) => s.id);
    const second = panel.querySelector<HTMLDivElement>(`[data-slide-id="${slideIds[1]}"]`)!;
    second.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    expect(editor.getCurrentSlideId()).toBe(slideIds[1]);
  });

  it('dims a slide the slideshow skips and says so', () => {
    const { panel, store, editor } = makeFixture();
    const doc = store.read();
    doc.slides[1].hidden = true;
    vi.spyOn(store, 'read').mockReturnValue(doc);
    mountThumbnailPanel(panel, store, editor);
    const [shown, hidden] = [...panel.querySelectorAll<HTMLElement>('[data-slide-id]')];
    expect(shown.querySelector('canvas')!.style.opacity).toBe('');
    expect(hidden.querySelector('canvas')!.style.opacity).toBe('0.4');
    expect(hidden.outerHTML).toContain('(hidden)');
  });

  it('highlights the current slide', () => {
    const { panel, store, editor } = makeFixture();
    mountThumbnailPanel(panel, store, editor);
    const firstId = store.read().slides[0].id;
    const first = panel.querySelector<HTMLDivElement>(`[data-slide-id="${firstId}"]`)!;
    expect(first.classList.contains('current')).toBe(true);
  });

  it('rings the current frame without changing any box size', () => {
    // The current slide's frame is a 1px border plus a 2px outer ring
    // (box-shadow, so it takes no layout). Every frame reserves the
    // ring's room as a margin, so switching slides moves no pixels.
    const { panel, store, editor } = makeFixture();
    mountThumbnailPanel(panel, store, editor);
    const ids = store.read().slides.map((s) => s.id);
    const frameFor = (id: string) =>
      panel.querySelector<HTMLDivElement>(
        `[data-slide-id="${id}"] .wfb-slides-thumb-frame`,
      )!;
    const box = (f: HTMLElement) =>
      [f.style.width, f.style.height, f.style.margin, f.style.borderWidth];

    const before = ids.map((id) => box(frameFor(id)));
    expect(frameFor(ids[0]).style.margin).toBe('2px');
    expect(frameFor(ids[1]).style.margin).toBe('2px');
    expect(frameFor(ids[0]).style.boxShadow).toMatch(/ 2px var\(--primary/);
    expect(frameFor(ids[0]).style.boxShadow).toContain('var(--primary');
    expect(frameFor(ids[1]).style.boxShadow).toBe('none');

    panel
      .querySelector<HTMLElement>(`[data-slide-id="${ids[1]}"]`)!
      .dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));

    expect(frameFor(ids[0]).style.boxShadow).toBe('none');
    expect(frameFor(ids[1]).style.boxShadow).toMatch(/ 2px var\(--primary/);
    expect(frameFor(ids[1]).style.borderColor).toContain('var(--primary');
    expect(ids.map((id) => box(frameFor(id)))).toEqual(before);
  });

  it('updates when a new slide is added (refresh handle)', () => {
    const { panel, store, editor } = makeFixture();
    const handle = mountThumbnailPanel(panel, store, editor);
    store.batch(() => store.addSlide('blank'));
    handle.refresh();
    expect(panel.querySelectorAll('[data-slide-id]')).toHaveLength(3);
  });

  it('shift-click toggles slide multi-selection without switching current slide', () => {
    const { panel, store, editor } = makeFixture();
    const handle = mountThumbnailPanel(panel, store, editor);
    const slideIds = store.read().slides.map((s) => s.id);
    const initial = editor.getCurrentSlideId();
    const second = panel.querySelector<HTMLDivElement>(`[data-slide-id="${slideIds[1]}"]`)!;
    second.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, shiftKey: true }));
    // Shift-click does not change the current slide.
    expect(editor.getCurrentSlideId()).toBe(initial);
    expect(handle.getSelectedSlideIds()).toEqual([slideIds[1]]);
    // Shift-click again removes from selection.
    second.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, shiftKey: true }));
    expect(handle.getSelectedSlideIds()).toEqual([]);
  });

  it('dispose detaches editor current-slide subscription', () => {
    const { panel, store, editor } = makeFixture();
    const handle = mountThumbnailPanel(panel, store, editor);
    expect(() => handle.dispose()).not.toThrow();
  });
});

describe('mountThumbnailPanel — readOnly', () => {
  it('marks every thumbnail non-draggable', () => {
    const { panel, store, editor } = makeFixture();
    mountThumbnailPanel(panel, store, editor, { readOnly: true });
    const items = panel.querySelectorAll<HTMLDivElement>('[data-slide-id]');
    expect(items.length).toBeGreaterThan(0);
    for (const el of items) expect(el.draggable).toBe(false);
  });

  it('right-click does not mount the bulk-action context menu', () => {
    const { panel, store, editor } = makeFixture();
    const slideIds = store.read().slides.map((s) => s.id);
    mountThumbnailPanel(panel, store, editor, { readOnly: true });
    const second = panel.querySelector<HTMLDivElement>(
      `[data-slide-id="${slideIds[1]}"]`,
    )!;
    second.dispatchEvent(new MouseEvent('contextmenu', {
      bubbles: true, cancelable: true, clientX: 10, clientY: 10,
    }));
    // Direct evidence the contextmenu listener was skipped: no menu
    // DOM was appended to document.body. The non-readOnly path would
    // have mounted `.wfb-slides-context-menu` here.
    expect(
      document.body.querySelector('.wfb-slides-context-menu'),
    ).toBeNull();
  });

  it('click still navigates between slides (read-only keeps navigation interactive)', () => {
    const { panel, store, editor } = makeFixture();
    mountThumbnailPanel(panel, store, editor, { readOnly: true });
    const slideIds = store.read().slides.map((s) => s.id);
    const second = panel.querySelector<HTMLDivElement>(
      `[data-slide-id="${slideIds[1]}"]`,
    )!;
    second.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    expect(editor.getCurrentSlideId()).toBe(slideIds[1]);
  });
});

describe('mountThumbnailPanel — scroll preservation across re-render', () => {
  it('restores parent scrollTop after innerHTML wipe (simulated browser clamp)', () => {
    const { panel, store, editor } = makeFixture();
    // Wrap the panel in a scrollable host so findScrollParent (overflowY=auto)
    // picks it up. Mirrors the slides-view layout.
    panel.remove();
    const scrollable = document.createElement('div');
    scrollable.style.overflowY = 'auto';
    scrollable.appendChild(panel);
    document.body.appendChild(scrollable);
    mountThumbnailPanel(panel, store, editor);

    // jsdom doesn't compute layout, so scrollTop isn't clamped automatically.
    // Simulate the real-browser clamp synchronously: the moment innerHTML is
    // wiped, slam scrollTop to 0 — what Chrome does when scrollHeight briefly
    // drops below the current scroll offset. The panel must capture scrollTop
    // BEFORE the wipe and restore it AFTER appending children.
    let scrollTopVal = 250;
    Object.defineProperty(scrollable, 'scrollTop', {
      get: () => scrollTopVal,
      set: (v: number) => { scrollTopVal = v; },
      configurable: true,
    });
    const innerHTMLDesc = Object.getOwnPropertyDescriptor(
      Element.prototype,
      'innerHTML',
    )!;
    Object.defineProperty(panel, 'innerHTML', {
      get() { return innerHTMLDesc.get!.call(this); },
      set(value: string) {
        innerHTMLDesc.set!.call(this, value);
        if (value === '') scrollTopVal = 0; // simulated clamp
      },
      configurable: true,
    });

    // Click a different thumbnail — triggers render().
    const slideIds = store.read().slides.map((s) => s.id);
    const second = panel.querySelector<HTMLDivElement>(
      `[data-slide-id="${slideIds[1]}"]`,
    )!;
    second.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));

    expect(scrollable.scrollTop).toBe(250);
  });
});

describe('mountThumbnailPanel — arrow key navigation', () => {
  function keydown(target: HTMLElement, key: string) {
    target.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
    );
  }

  it('ArrowDown advances to the next slide', () => {
    const { panel, store, editor } = makeFixture();
    mountThumbnailPanel(panel, store, editor);
    const slideIds = store.read().slides.map((s) => s.id);
    expect(editor.getCurrentSlideId()).toBe(slideIds[0]);
    keydown(panel, 'ArrowDown');
    expect(editor.getCurrentSlideId()).toBe(slideIds[1]);
  });

  it('ArrowUp reverses to the previous slide', () => {
    const { panel, store, editor } = makeFixture();
    mountThumbnailPanel(panel, store, editor);
    const slideIds = store.read().slides.map((s) => s.id);
    editor.setCurrentSlide(slideIds[1]);
    keydown(panel, 'ArrowUp');
    expect(editor.getCurrentSlideId()).toBe(slideIds[0]);
  });

  it('navigates past a slide whose collaborator-written id breaks a CSS selector', () => {
    // Slide ids are CRDT content; nothing validates one arriving from a
    // peer. The scroll-into-view lookup must not parse it as a selector.
    const seed = new MemSlidesStore();
    seed.batch(() => { seed.addSlide('blank'); seed.addSlide('blank'); });
    const doc = seed.read();
    doc.slides[1] = { ...doc.slides[1], id: 'x"] , [y' };
    const { canvas, overlay, panel } = makeFixture();
    const store = new MemSlidesStore(doc);
    const editor = initialize({ canvas, overlay, store, hostWidth: 960, hostHeight: 540, dpr: 1 });
    mountThumbnailPanel(panel, store, editor);
    const scrolled = vi.fn();
    const target = panel.querySelectorAll<HTMLElement>('[data-slide-id]')[1];
    target.scrollIntoView = scrolled;
    expect(() => keydown(panel, 'ArrowDown')).not.toThrow();
    expect(editor.getCurrentSlideId()).toBe('x"] , [y');
    expect(scrolled).toHaveBeenCalledTimes(1);
  });

  it('ArrowUp on the first slide is a no-op', () => {
    const { panel, store, editor } = makeFixture();
    mountThumbnailPanel(panel, store, editor);
    const slideIds = store.read().slides.map((s) => s.id);
    expect(editor.getCurrentSlideId()).toBe(slideIds[0]);
    keydown(panel, 'ArrowUp');
    expect(editor.getCurrentSlideId()).toBe(slideIds[0]);
  });

  it('ArrowDown on the last slide is a no-op', () => {
    const { panel, store, editor } = makeFixture();
    mountThumbnailPanel(panel, store, editor);
    const slideIds = store.read().slides.map((s) => s.id);
    editor.setCurrentSlide(slideIds[slideIds.length - 1]);
    keydown(panel, 'ArrowDown');
    expect(editor.getCurrentSlideId()).toBe(slideIds[slideIds.length - 1]);
  });

  it('panel handler is a no-op for a chord it does not own (Alt+Arrow)', () => {
    // Alt+Arrow belongs to the canvas rules (rotate) and the browser
    // (Back / Forward). The panel must leave it alone.
    const { panel, store, editor } = makeFixture();
    mountThumbnailPanel(panel, store, editor);
    const slideIds = store.read().slides.map((s) => s.id);
    const event = new KeyboardEvent('keydown', {
      key: 'ArrowDown',
      altKey: true,
      bubbles: true,
      cancelable: true,
    });
    panel.dispatchEvent(event);
    expect(editor.getCurrentSlideId()).toBe(slideIds[0]);
    expect(event.defaultPrevented).toBe(false);
  });

  it('panel handler defers to the canvas nudge rule when an element is selected', () => {
    // Clicking a thumbnail focuses the panel; clicking a canvas element
    // afterwards leaves focus on the panel (the canvas isn't focusable).
    // ArrowUp/Down would then steal the user's element-nudge — we must
    // bail when getSelection() is non-empty so the document-level rule
    // can run.
    const { panel, store, editor } = makeFixture();
    mountThumbnailPanel(panel, store, editor);
    const slideIds = store.read().slides.map((s) => s.id);
    // Add an element so we have something to "select".
    let elementId = '';
    store.batch(() => {
      elementId = store.addElement(slideIds[0], {
        type: 'shape',
        frame: { x: 100, y: 100, w: 200, h: 100, rotation: 0 },
        data: { kind: 'rect', fill: { kind: 'srgb' as const, value: '#abc' } },
      });
    });
    editor.setSelection([elementId]);
    // Dispatch on `panel` (target=panel). The panel listener fires
    // first (and must bail); the bubble to `document` reaches the
    // editor's keyRules where the canvas-nudge rule matches.
    const event = new KeyboardEvent('keydown', {
      key: 'ArrowDown',
      bubbles: true,
      cancelable: true,
    });
    panel.dispatchEvent(event);

    // Panel handler bailed → current slide unchanged, selection
    // preserved. The element-nudge rule consumed the event downstream.
    expect(editor.getCurrentSlideId()).toBe(slideIds[0]);
    expect(editor.getSelection()).toEqual([elementId]);
    const movedY = store.read().slides[0].elements[0].frame.y;
    expect(movedY).toBeGreaterThan(100);
  });

  it('ArrowDown calls preventDefault on a successful move (blocks default page scroll)', () => {
    const { panel, store, editor } = makeFixture();
    mountThumbnailPanel(panel, store, editor);
    const event = new KeyboardEvent('keydown', {
      key: 'ArrowDown',
      bubbles: true,
      cancelable: true,
    });
    panel.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it('clicking a thumbnail focuses the panel so subsequent arrow keys route here', () => {
    const { panel, store, editor } = makeFixture();
    mountThumbnailPanel(panel, store, editor);
    const slideIds = store.read().slides.map((s) => s.id);
    const second = panel.querySelector<HTMLDivElement>(
      `[data-slide-id="${slideIds[1]}"]`,
    )!;
    second.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    expect(document.activeElement).toBe(panel);
  });

  it('panel is keyboard-focusable (tabIndex=0)', () => {
    const { panel, store, editor } = makeFixture();
    mountThumbnailPanel(panel, store, editor);
    expect(panel.tabIndex).toBe(0);
  });

  // Google Slides' filmstrip keys, beyond plain arrows.
  function fourSlides() {
    const fixture = makeFixture();
    fixture.store.batch(() => {
      fixture.store.addSlide('blank');
      fixture.store.addSlide('blank');
    });
    mountThumbnailPanel(fixture.panel, fixture.store, fixture.editor);
    const ids = fixture.store.read().slides.map((s) => s.id);
    return { ...fixture, ids };
  }
  function chord(target: HTMLElement, key: string, init: KeyboardEventInit = {}) {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(event);
    return event;
  }

  it('Home / End jump to the first / last slide', () => {
    const { panel, editor, ids } = fourSlides();
    chord(panel, 'End');
    expect(editor.getCurrentSlideId()).toBe(ids[3]);
    chord(panel, 'Home');
    expect(editor.getCurrentSlideId()).toBe(ids[0]);
  });

  it('Shift+ArrowDown extends the slide selection from its anchor', () => {
    const { panel, editor, ids } = fourSlides();
    chord(panel, 'ArrowDown', { shiftKey: true });
    chord(panel, 'ArrowDown', { shiftKey: true });
    expect(editor.getCurrentSlideId()).toBe(ids[2]);
    const selected = [...panel.querySelectorAll('[aria-selected="true"]')]
      .map((el) => el.getAttribute('data-slide-id'));
    expect(selected).toEqual([ids[0], ids[1], ids[2]]);
    // Reversing shrinks the range back toward the anchor.
    chord(panel, 'ArrowUp', { shiftKey: true });
    const shrunk = [...panel.querySelectorAll('[aria-selected="true"]')]
      .map((el) => el.getAttribute('data-slide-id'));
    expect(shrunk).toEqual([ids[0], ids[1]]);
  });

  it('Mod+ArrowDown / Mod+ArrowUp move the current slide one step', () => {
    const { panel, store, ids } = fourSlides();
    chord(panel, 'ArrowDown', MOD);
    expect(store.read().slides.map((s) => s.id)).toEqual([ids[1], ids[0], ids[2], ids[3]]);
    chord(panel, 'ArrowUp', MOD);
    expect(store.read().slides.map((s) => s.id)).toEqual(ids);
  });

  it('Mod+Shift+ArrowDown moves the current slide to the end', () => {
    const { panel, store, ids } = fourSlides();
    const event = chord(panel, 'ArrowDown', { ...MOD, shiftKey: true });
    expect(event.defaultPrevented).toBe(true);
    expect(store.read().slides.map((s) => s.id)).toEqual([ids[1], ids[2], ids[3], ids[0]]);
  });

  it('Delete removes the current slide, and never the last one', () => {
    const { panel, store, editor, ids } = fourSlides();
    chord(panel, 'Delete');
    expect(store.read().slides.map((s) => s.id)).toEqual([ids[1], ids[2], ids[3]]);
    expect(editor.getCurrentSlideId()).toBe(ids[1]);
    chord(panel, 'Backspace');
    chord(panel, 'Backspace');
    chord(panel, 'Backspace');
    expect(store.read().slides).toHaveLength(1);
  });

  it('a canvas click hands Delete and Mod+Arrow back to the canvas', () => {
    // Click thumbnail → click canvas (shape, then Esc clears the
    // selection) → Backspace. Focus never left the filmstrip, but the
    // user's last pointer was on the canvas: the slide must survive.
    const { panel, store, ids } = fourSlides();
    const thumb = panel.querySelector<HTMLDivElement>(`[data-slide-id="${ids[0]}"]`)!;
    thumb.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    const canvas = document.createElement('canvas');
    document.body.appendChild(canvas);
    canvas.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    expect(chord(panel, 'Backspace').defaultPrevented).toBe(false);
    chord(panel, 'Delete');
    chord(panel, 'ArrowDown', MOD);
    expect(store.read().slides.map((s) => s.id)).toEqual(ids);
    // Clicking a thumbnail again re-arms the filmstrip keys.
    thumb.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    chord(panel, 'Delete');
    expect(store.read().slides.map((s) => s.id)).toEqual([ids[1], ids[2], ids[3]]);
    canvas.remove();
  });

  it('filmstrip keyboard navigation re-arms Delete after a canvas click', () => {
    const { panel, store, ids } = fourSlides();
    const canvas = document.createElement('canvas');
    document.body.appendChild(canvas);
    canvas.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    chord(panel, 'ArrowDown');
    chord(panel, 'Delete');
    expect(store.read().slides.map((s) => s.id)).toEqual([ids[0], ids[2], ids[3]]);
    canvas.remove();
  });

  it('read-only panels navigate but do not move or delete', () => {
    const fixture = makeFixture();
    mountThumbnailPanel(fixture.panel, fixture.store, fixture.editor, { readOnly: true });
    const ids = fixture.store.read().slides.map((s) => s.id);
    chord(fixture.panel, 'Delete');
    chord(fixture.panel, 'ArrowDown', MOD);
    expect(fixture.store.read().slides.map((s) => s.id)).toEqual(ids);
    chord(fixture.panel, 'End');
    expect(fixture.editor.getCurrentSlideId()).toBe(ids[1]);
  });
});

describe('mountThumbnailPanel — responsive sizing + DPR', () => {
  // The bordered thumb box. Its row also holds the 28px slide-number
  // gutter (22px column + 6px gap) and a 2px ring margin on each side of
  // the frame, all of which come out of the panel width (32px total).
  const frameOf = (panel: HTMLElement): HTMLDivElement =>
    panel.querySelector<HTMLDivElement>('[data-slide-id] .wfb-slides-thumb-frame')!;

  it('thumbnail outer box scales to the container width with 16:9 inner', () => {
    const { panel, store, editor } = makeFixture();
    // jsdom does not compute layout, so we pin clientWidth directly.
    Object.defineProperty(panel, 'clientWidth', { value: 240, configurable: true });
    mountThumbnailPanel(panel, store, editor);
    const frame = frameOf(panel);
    // outerW = 240 - 32 = 208; innerW = 206, innerH = round(206 / (16/9))
    // = 116, outerH = 116 + 2 = 118.
    expect(frame.style.width).toBe('208px');
    expect(frame.style.height).toBe('118px');
  });

  it('row (gutter + thumb) clamps to MIN_ROW_W (80px) on a very narrow panel', () => {
    const { panel, store, editor } = makeFixture();
    Object.defineProperty(panel, 'clientWidth', { value: 40, configurable: true });
    mountThumbnailPanel(panel, store, editor);
    // 80 - 32 = 48: the floor bounds the row, not the thumb alone.
    expect(frameOf(panel).style.width).toBe('48px');
  });

  it('the row never outgrows a panel narrower than gutter + 80px', () => {
    // Regression: the floor used to apply to the thumb after the gutter
    // came out, so a 100px panel got a 28 + 80 = 108px row.
    const { panel, store, editor } = makeFixture();
    Object.defineProperty(panel, 'clientWidth', { value: 100, configurable: true });
    mountThumbnailPanel(panel, store, editor);
    expect(frameOf(panel).style.width).toBe('68px');
  });

  it('thumbnail outer box clamps to MAX_THUMB_W (320px) on a very wide panel', () => {
    const { panel, store, editor } = makeFixture();
    Object.defineProperty(panel, 'clientWidth', { value: 800, configurable: true });
    mountThumbnailPanel(panel, store, editor);
    expect(frameOf(panel).style.width).toBe('320px');
  });

  it('inner canvas box is exactly 16:9 so the slide fills it (no letterbox gap)', () => {
    const { panel, store, editor } = makeFixture();
    Object.defineProperty(panel, 'clientWidth', { value: 240, configurable: true });
    mountThumbnailPanel(panel, store, editor);
    const canvas = panel.querySelector<HTMLCanvasElement>('[data-slide-id] canvas')!;
    // innerW / innerH must round-trip to 16:9 within 1 pixel.
    const innerW = Number.parseInt(canvas.style.width, 10);
    const innerH = Number.parseInt(canvas.style.height, 10);
    expect(innerW).toBe(206);
    expect(innerH).toBe(Math.round(206 / (16 / 9)));
  });

  it('canvas backing store is sized at devicePixelRatio for crisp Retina paint', () => {
    const originalDpr = window.devicePixelRatio;
    Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true });
    try {
      const { panel, store, editor } = makeFixture();
      Object.defineProperty(panel, 'clientWidth', { value: 200, configurable: true });
      mountThumbnailPanel(panel, store, editor);
      const canvas = panel.querySelector<HTMLCanvasElement>('[data-slide-id] canvas')!;
      // 28px number gutter + 2px ring margin and 1px border on each side
      // → innerW = 200 - 32 - 2 = 166. Backing store is innerW/H × dpr.
      const innerW = 166;
      const innerH = Math.round(innerW / (16 / 9));
      expect(canvas.width).toBe(innerW * 2);
      expect(canvas.height).toBe(innerH * 2);
      expect(canvas.style.width).toBe(`${innerW}px`);
    } finally {
      Object.defineProperty(window, 'devicePixelRatio', { value: originalDpr, configurable: true });
    }
  });

  it('refresh() re-renders at the container\'s current width', () => {
    const { panel, store, editor } = makeFixture();
    Object.defineProperty(panel, 'clientWidth', { value: 160, configurable: true });
    const handle = mountThumbnailPanel(panel, store, editor);
    expect(frameOf(panel).style.width).toBe('128px');
    Object.defineProperty(panel, 'clientWidth', { value: 280, configurable: true });
    handle.refresh();
    expect(frameOf(panel).style.width).toBe('248px');
  });

  it('falls back to a sensible default size when the container has no measured width', () => {
    // jsdom default: clientWidth === 0. Falls back to FALLBACK_THUMB_W (192)
    // for the thumb itself — there is no measured width to take a gutter from.
    const { panel, store, editor } = makeFixture();
    mountThumbnailPanel(panel, store, editor);
    const frame = frameOf(panel);
    expect(frame.style.width).toBe('192px');
    // innerW = 190, innerH = round(190 / (16/9)) = 107, outerH = 109.
    expect(frame.style.height).toBe('109px');
  });

  it('does not render an in-panel "+ Add slide" button (moved to toolbar)', () => {
    const { panel, store, editor } = makeFixture();
    mountThumbnailPanel(panel, store, editor);
    expect(panel.querySelector('[data-add-slide-insert]')).toBeNull();
    expect(panel.querySelector('[data-add-slide-dropdown]')).toBeNull();
    // No <button> children at all should remain in the panel after the
    // refactor — the only interactive elements are the slide thumbs.
    expect(panel.querySelectorAll('button')).toHaveLength(0);
  });
});

describe('mountThumbnailPanel — right-click context menu', () => {
  function rightClick(target: HTMLElement) {
    target.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, clientX: 10, clientY: 10 }),
    );
  }
  function menuLabels(): string[] {
    return Array.from(
      document.body.querySelectorAll('.wfb-slides-context-menu li'),
    )
      .map((li) => li.textContent ?? '')
      .filter((s) => s.length > 0);
  }

  it('right-click opens the menu with single-slide labels', () => {
    const { panel, store, editor } = makeFixture();
    mountThumbnailPanel(panel, store, editor);
    const firstId = store.read().slides[0].id;
    const item = panel.querySelector<HTMLDivElement>(`[data-slide-id="${firstId}"]`)!;
    rightClick(item);
    const labels = menuLabels();
    expect(labels).toContain('New slide');
    expect(labels).toContain('Duplicate slide');
    expect(labels).toContain('Delete slide');
    expect(labels).toContain('Change layout…');
  });

  it('right-click on a slide outside the multi-selection collapses it to that slide', () => {
    const { panel, store, editor } = makeFixture();
    const handle = mountThumbnailPanel(panel, store, editor);
    const ids = store.read().slides.map((s) => s.id);
    // Shift-click the second slide into the multi-selection.
    const second = panel.querySelector<HTMLDivElement>(`[data-slide-id="${ids[1]}"]`)!;
    second.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, shiftKey: true }));
    expect(handle.getSelectedSlideIds()).toEqual([ids[1]]);
    // Right-click on the first slide (NOT in the multi-selection) →
    // selection collapses to just the first slide.
    const first = panel.querySelector<HTMLDivElement>(`[data-slide-id="${ids[0]}"]`)!;
    rightClick(first);
    expect(handle.getSelectedSlideIds()).toEqual([ids[0]]);
    // Menu uses single-slide labels.
    expect(menuLabels()).toContain('Delete slide');
  });

  it('right-click on a slide already in the multi-selection keeps the set and switches labels to plural', () => {
    const { panel, store, editor } = makeFixture();
    const handle = mountThumbnailPanel(panel, store, editor);
    const ids = store.read().slides.map((s) => s.id);
    // Shift-click both slides to multi-select.
    const first = panel.querySelector<HTMLDivElement>(`[data-slide-id="${ids[0]}"]`)!;
    const second = panel.querySelector<HTMLDivElement>(`[data-slide-id="${ids[1]}"]`)!;
    first.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, shiftKey: true }));
    second.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, shiftKey: true }));
    expect(handle.getSelectedSlideIds()).toHaveLength(2);
    // Right-click second (in the set) — selection stays.
    rightClick(panel.querySelector<HTMLDivElement>(`[data-slide-id="${ids[1]}"]`)!);
    expect(handle.getSelectedSlideIds()).toHaveLength(2);
    expect(menuLabels()).toContain('Delete 2 slides');
    expect(menuLabels()).toContain('Duplicate 2 slides');
  });

  it('clicking "New slide" inserts a slide after the right-clicked one and switches current', () => {
    const { panel, store, editor } = makeFixture();
    mountThumbnailPanel(panel, store, editor);
    const firstId = store.read().slides[0].id;
    rightClick(panel.querySelector<HTMLDivElement>(`[data-slide-id="${firstId}"]`)!);
    const newSlideItem = Array.from(
      document.body.querySelectorAll<HTMLLIElement>('.wfb-slides-context-menu li'),
    ).find((li) => li.textContent === 'New slide')!;
    newSlideItem.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const slides = store.read().slides;
    expect(slides).toHaveLength(3);
    // Inserted at index 1 (after the right-clicked first slide).
    expect(slides[0].id).toBe(firstId);
    expect(editor.getCurrentSlideId()).toBe(slides[1].id);
  });

  it('clicking "Duplicate slide" inserts a copy and switches current to it', () => {
    const { panel, store, editor } = makeFixture();
    mountThumbnailPanel(panel, store, editor);
    const firstId = store.read().slides[0].id;
    rightClick(panel.querySelector<HTMLDivElement>(`[data-slide-id="${firstId}"]`)!);
    const dupItem = Array.from(
      document.body.querySelectorAll<HTMLLIElement>('.wfb-slides-context-menu li'),
    ).find((li) => li.textContent === 'Duplicate slide')!;
    dupItem.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const slides = store.read().slides;
    expect(slides).toHaveLength(3);
    // The duplicate sits immediately after the source.
    expect(slides[0].id).toBe(firstId);
    expect(editor.getCurrentSlideId()).toBe(slides[1].id);
  });

  it('clicking "Delete slide" removes it and switches current to a survivor when current was deleted', () => {
    const { panel, store, editor } = makeFixture();
    mountThumbnailPanel(panel, store, editor);
    const ids = store.read().slides.map((s) => s.id);
    expect(editor.getCurrentSlideId()).toBe(ids[0]);
    rightClick(panel.querySelector<HTMLDivElement>(`[data-slide-id="${ids[0]}"]`)!);
    const delItem = Array.from(
      document.body.querySelectorAll<HTMLLIElement>('.wfb-slides-context-menu li'),
    ).find((li) => li.textContent === 'Delete slide')!;
    delItem.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(store.read().slides.map((s) => s.id)).toEqual([ids[1]]);
    expect(editor.getCurrentSlideId()).toBe(ids[1]);
  });

  it('"Delete slide" is disabled when only one slide remains in the deck', () => {
    // Single-slide fixture (the real fixture has two; trim one first).
    const { panel, store, editor } = makeFixture();
    const firstId = store.read().slides[0].id;
    const secondId = store.read().slides[1].id;
    store.batch(() => store.removeSlide(secondId));
    mountThumbnailPanel(panel, store, editor);
    rightClick(panel.querySelector<HTMLDivElement>(`[data-slide-id="${firstId}"]`)!);
    const delItem = Array.from(
      document.body.querySelectorAll<HTMLLIElement>('.wfb-slides-context-menu li'),
    ).find((li) => li.textContent === 'Delete slide')!;
    expect(delItem.style.opacity).toBe('0.5');
  });

  it('"Change layout…" is disabled with multi-selection', () => {
    const { panel, store, editor } = makeFixture();
    const handle = mountThumbnailPanel(panel, store, editor);
    const ids = store.read().slides.map((s) => s.id);
    const first = panel.querySelector<HTMLDivElement>(`[data-slide-id="${ids[0]}"]`)!;
    const second = panel.querySelector<HTMLDivElement>(`[data-slide-id="${ids[1]}"]`)!;
    first.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, shiftKey: true }));
    second.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, shiftKey: true }));
    expect(handle.getSelectedSlideIds()).toHaveLength(2);
    rightClick(second);
    const changeItem = Array.from(
      document.body.querySelectorAll<HTMLLIElement>('.wfb-slides-context-menu li'),
    ).find((li) => li.textContent === 'Change layout…')!;
    expect(changeItem.style.opacity).toBe('0.5');
  });
});

// Lazy paint via IntersectionObserver. jsdom doesn't ship the global, so
// the panel's default path is the "paint everything" fallback. To exercise
// the lazy branch we stub a controllable IO that captures observed
// elements and lets the test drive `isIntersecting` per-id.
describe('mountThumbnailPanel — IntersectionObserver lazy paint', () => {
  type MockEntry = { isIntersecting: boolean; target: Element };
  type MockCallback = (entries: MockEntry[]) => void;
  let activeCb: MockCallback | null = null;
  let observed: Element[] = [];

  class MockIntersectionObserver {
    constructor(cb: MockCallback) { activeCb = cb; }
    observe(el: Element): void { observed.push(el); }
    unobserve(el: Element): void {
      observed = observed.filter((o) => o !== el);
    }
    disconnect(): void { observed = []; activeCb = null; }
    takeRecords(): MockEntry[] { return []; }
  }

  beforeEach(() => {
    activeCb = null;
    observed = [];
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('does not paint a thumb until the observer reports it as intersecting', () => {
    const { panel, store, editor } = makeFixture();
    // Two slides; observe both via the mock.
    mountThumbnailPanel(panel, store, editor);
    const slideIds = store.read().slides.map((s) => s.id);

    // Both items were observed but neither painted yet — the mock's
    // constructor capture means we control all paint timing.
    expect(observed).toHaveLength(2);
    const canvasFor = (id: string): HTMLCanvasElement =>
      panel.querySelector<HTMLCanvasElement>(
        `[data-slide-id="${id}"] canvas`,
      )!;
    expect(canvasFor(slideIds[0]).dataset.paintCount).toBeUndefined();
    expect(canvasFor(slideIds[1]).dataset.paintCount).toBeUndefined();

    // Fire intersection for slide 0 only.
    const item0 = panel.querySelector<HTMLElement>(
      `[data-slide-id="${slideIds[0]}"]`,
    )!;
    activeCb!([{ isIntersecting: true, target: item0 }]);
    expect(canvasFor(slideIds[0]).dataset.paintCount).toBe('1');
    expect(canvasFor(slideIds[1]).dataset.paintCount).toBeUndefined();

    // Now reveal slide 1 — only it paints, slide 0 stays at one paint.
    const item1 = panel.querySelector<HTMLElement>(
      `[data-slide-id="${slideIds[1]}"]`,
    )!;
    activeCb!([{ isIntersecting: true, target: item1 }]);
    expect(canvasFor(slideIds[0]).dataset.paintCount).toBe('1');
    expect(canvasFor(slideIds[1]).dataset.paintCount).toBe('1');
  });

  it('does not repaint a thumb that has already been painted once', () => {
    const { panel, store, editor } = makeFixture();
    mountThumbnailPanel(panel, store, editor);
    const slideId = store.read().slides[0].id;
    const item = panel.querySelector<HTMLElement>(
      `[data-slide-id="${slideId}"]`,
    )!;
    const canvas = panel.querySelector<HTMLCanvasElement>(
      `[data-slide-id="${slideId}"] canvas`,
    )!;
    activeCb!([{ isIntersecting: true, target: item }]);
    expect(canvas.dataset.paintCount).toBe('1');
    // Scrolling the thumb out and back in (the observer would fire two
    // more entries) must not redo the paint — the bitmap is still valid.
    activeCb!([{ isIntersecting: false, target: item }]);
    activeCb!([{ isIntersecting: true, target: item }]);
    expect(canvas.dataset.paintCount).toBe('1');
  });

  it('dispose disconnects the observer and clears the observed list', () => {
    const { panel, store, editor } = makeFixture();
    const handle = mountThumbnailPanel(panel, store, editor);
    expect(observed.length).toBeGreaterThan(0);
    handle.dispose();
    expect(observed).toHaveLength(0);
  });

  it('refreshContent repaints painted thumbs without rebuilding DOM (no flicker on content edit)', () => {
    // refreshContent routes through ThumbnailScheduler so a burst of
    // store.onChange events coalesces into one paint per thumb. Use
    // fake timers to assert the scheduled paint deterministically.
    vi.useFakeTimers();
    try {
      const { panel, store, editor } = makeFixture();
      const handle = mountThumbnailPanel(panel, store, editor);
      const slideIds = store.read().slides.map((s) => s.id);

      // Paint slide 0; leave slide 1 unpainted (offscreen).
      const item0 = panel.querySelector<HTMLElement>(
        `[data-slide-id="${slideIds[0]}"]`,
      )!;
      activeCb!([{ isIntersecting: true, target: item0 }]);
      const canvas0 = panel.querySelector<HTMLCanvasElement>(
        `[data-slide-id="${slideIds[0]}"] canvas`,
      )!;
      const canvas1 = panel.querySelector<HTMLCanvasElement>(
        `[data-slide-id="${slideIds[1]}"] canvas`,
      )!;
      expect(canvas0.dataset.paintCount).toBe('1');
      expect(canvas1.dataset.paintCount).toBeUndefined();

      // Simulate a content edit on slide 0.
      store.batch(() => {
        store.updateSlideBackground(slideIds[0], {
          fill: { kind: 'srgb', value: '#abcdef' },
        });
      });
      handle.refreshContent();
      // Scheduler is debouncing — no repaint yet.
      expect(canvas0.dataset.paintCount).toBe('1');
      vi.advanceTimersByTime(200);

      // Slide 0 was painted → repainted once more. Slide 1 was unpainted
      // → stays unpainted (will pick up the new content when scrolled
      // into view). Crucially, the DOM elements are the SAME nodes (no
      // wipe + rebuild), so there's no blank-frame flicker.
      expect(canvas0.dataset.paintCount).toBe('2');
      expect(canvas1.dataset.paintCount).toBeUndefined();
      expect(
        panel.querySelector<HTMLElement>(`[data-slide-id="${slideIds[0]}"] canvas`),
      ).toBe(canvas0);
      expect(
        panel.querySelector<HTMLElement>(`[data-slide-id="${slideIds[1]}"] canvas`),
      ).toBe(canvas1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('refreshContent falls back to structural render() when slide order diverges (remote reorder)', () => {
    const { panel, store, editor } = makeFixture();
    const handle = mountThumbnailPanel(panel, store, editor);
    const before = store.read().slides.map((s) => s.id);
    expect(before).toHaveLength(2);

    // Simulate a remote reorder: same slide ids, swapped positions.
    store.batch(() => {
      store.moveSlide(before[1], 0);
    });
    // refreshContent must detect the order divergence and rebuild.
    handle.refreshContent();
    const after = Array.from(
      panel.querySelectorAll<HTMLElement>('[data-slide-id]'),
    ).map((el) => el.dataset.slideId!);
    expect(after).toEqual([before[1], before[0]]);
  });

  it('refreshContent is a safe no-op after dispose', () => {
    const { panel, store, editor } = makeFixture();
    const handle = mountThumbnailPanel(panel, store, editor);
    handle.dispose();
    // After dispose, state is cleared. refreshContent must not throw.
    expect(() => handle.refreshContent()).not.toThrow();
  });

  it('switching the current slide updates the highlight without repainting canvases', () => {
    const { panel, store, editor } = makeFixture();
    mountThumbnailPanel(panel, store, editor);
    const slideIds = store.read().slides.map((s) => s.id);

    // Paint both thumbs by firing intersection for each.
    for (const id of slideIds) {
      const item = panel.querySelector<HTMLElement>(`[data-slide-id="${id}"]`)!;
      activeCb!([{ isIntersecting: true, target: item }]);
    }
    const canvasFor = (id: string): HTMLCanvasElement =>
      panel.querySelector<HTMLCanvasElement>(
        `[data-slide-id="${id}"] canvas`,
      )!;
    expect(canvasFor(slideIds[0]).dataset.paintCount).toBe('1');
    expect(canvasFor(slideIds[1]).dataset.paintCount).toBe('1');

    // Click the second thumb to switch current.
    panel
      .querySelector<HTMLElement>(`[data-slide-id="${slideIds[1]}"]`)!
      .dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));

    // Highlight has moved.
    expect(
      panel.querySelector<HTMLElement>(`[data-slide-id="${slideIds[0]}"]`)!.classList.contains('current'),
    ).toBe(false);
    expect(
      panel.querySelector<HTMLElement>(`[data-slide-id="${slideIds[1]}"]`)!.classList.contains('current'),
    ).toBe(true);
    // But paint counts haven't budged — the canvases were left intact.
    expect(canvasFor(slideIds[0]).dataset.paintCount).toBe('1');
    expect(canvasFor(slideIds[1]).dataset.paintCount).toBe('1');
  });
});

// Async-image background flow: a slide whose background image is still
// loading when the first paint happens. The renderer's onAssetLoad fires
// once the image cache resolves — the panel must coalesce that signal
// via ThumbnailScheduler into a second paint of the same canvas.
describe('mountThumbnailPanel — async image-background repaint', () => {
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
      // queueMicrotask flips complete + fires onload on the next
      // microtask, mirroring the slide-renderer.test pattern.
      queueMicrotask(() => {
        this.complete = true;
        this.onload?.();
      });
    }
  }

  type MockEntry = { isIntersecting: boolean; target: Element };
  type MockCallback = (entries: MockEntry[]) => void;
  let activeCb: MockCallback | null = null;
  let observed: Element[] = [];

  class MockIntersectionObserver {
    constructor(cb: MockCallback) { activeCb = cb; }
    observe(el: Element): void { observed.push(el); }
    unobserve(el: Element): void {
      observed = observed.filter((o) => o !== el);
    }
    disconnect(): void { observed = []; activeCb = null; }
    takeRecords(): MockEntry[] { return []; }
  }

  beforeEach(() => {
    activeCb = null;
    observed = [];
    vi.useFakeTimers();
    vi.stubGlobal('Image', FakeImage);
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    clearImageCacheForTests();
  });

  it('repaints a thumb after its background image finishes loading', async () => {
    const { panel, store, editor } = makeFixture();
    // Re-create the deck so the first slide has a background image.
    const blank = store.read().slides[0].id;
    const second = store.read().slides[1].id;
    store.batch(() => {
      store.removeSlide(blank);
      store.removeSlide(second);
      const id = store.addSlide('blank');
      store.updateSlideBackground(id, {
        fill: { kind: 'srgb', value: '#fff' },
        image: { src: 'panel-bg.png' },
      });
    });
    mountThumbnailPanel(panel, store, editor);
    const slideId = store.read().slides[0].id;
    const item = panel.querySelector<HTMLElement>(
      `[data-slide-id="${slideId}"]`,
    )!;
    const canvas = panel.querySelector<HTMLCanvasElement>(
      `[data-slide-id="${slideId}"] canvas`,
    )!;
    // First paint: image-cache still resolving → drawImage no-op,
    // onAssetLoad subscribed.
    activeCb!([{ isIntersecting: true, target: item }]);
    expect(canvas.dataset.paintCount).toBe('1');

    // Let the FakeImage onload fire. Microtasks run synchronously under
    // vi.useFakeTimers without needing advanceTimersByTime.
    await Promise.resolve();
    // The scheduler is debouncing now — no repaint yet.
    expect(canvas.dataset.paintCount).toBe('1');

    // Advance past the scheduler debounce window — repaint fires.
    vi.advanceTimersByTime(200);
    expect(canvas.dataset.paintCount).toBe('2');
  });

  it('does not repaint after dispose, even if an image load is still in flight', async () => {
    const { panel, store, editor } = makeFixture();
    const blank = store.read().slides[0].id;
    const second = store.read().slides[1].id;
    store.batch(() => {
      store.removeSlide(blank);
      store.removeSlide(second);
      const id = store.addSlide('blank');
      store.updateSlideBackground(id, {
        fill: { kind: 'srgb', value: '#fff' },
        image: { src: 'panel-bg-2.png' },
      });
    });
    const handle = mountThumbnailPanel(panel, store, editor);
    const slideId = store.read().slides[0].id;
    const item = panel.querySelector<HTMLElement>(
      `[data-slide-id="${slideId}"]`,
    )!;
    const canvas = panel.querySelector<HTMLCanvasElement>(
      `[data-slide-id="${slideId}"] canvas`,
    )!;
    activeCb!([{ isIntersecting: true, target: item }]);
    expect(canvas.dataset.paintCount).toBe('1');
    handle.dispose();
    await Promise.resolve();
    vi.advanceTimersByTime(500);
    // No second paint — scheduler bails out on the `disposed` flag.
    expect(canvas.dataset.paintCount).toBe('1');
  });
});

// Chunked DOM construction for big decks. The first chunk runs
// synchronously inside mount(); the rest are deferred via rAF so the
// main thread doesn't block while building hundreds of items.
describe('mountThumbnailPanel — chunked render for large decks', () => {
  // Stubbed rAF queue so the test drives chunk-by-chunk progress
  // deterministically. jsdom does ship a rAF that defers via timers,
  // but capturing the callback directly lets us assert "exactly one
  // chunk has been built so far" without time-advancing heuristics.
  let rafQueue: Array<{ id: number; cb: () => void }> = [];
  let nextRafId = 1;
  const flushOneRAF = (): void => {
    const next = rafQueue.shift();
    if (next) next.cb();
  };

  beforeEach(() => {
    rafQueue = [];
    nextRafId = 1;
    vi.stubGlobal('requestAnimationFrame', (cb: () => void) => {
      const id = nextRafId++;
      rafQueue.push({ id, cb });
      return id;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      rafQueue = rafQueue.filter((e) => e.id !== id);
    });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  const makeBigDeck = (n: number): ReturnType<typeof makeFixture> => {
    const fx = makeFixture();
    fx.store.batch(() => {
      for (let i = 0; i < n - 2; i++) fx.store.addSlide('blank');
    });
    return fx;
  };

  it('builds only the first chunk synchronously; remaining slides land via rAF', () => {
    const { panel, store, editor } = makeBigDeck(35);
    mountThumbnailPanel(panel, store, editor);
    // First chunk only — 20 by RENDER_CHUNK_SIZE.
    expect(panel.querySelectorAll('[data-slide-id]')).toHaveLength(20);
    expect(rafQueue).toHaveLength(1);

    // Second chunk lands.
    flushOneRAF();
    expect(panel.querySelectorAll('[data-slide-id]').length).toBe(35);
    // Build is done — no more pending chunks.
    expect(rafQueue).toHaveLength(0);
  });

  it('points aria-activedescendant at a current slide built in a later chunk', () => {
    const { panel, store, editor } = makeBigDeck(35);
    const lateId = store.read().slides[30].id;
    editor.setCurrentSlide(lateId);
    mountThumbnailPanel(panel, store, editor);
    expect(panel.hasAttribute('aria-activedescendant')).toBe(false);
    flushOneRAF();
    const late = panel.querySelector<HTMLElement>(`[data-slide-id="${lateId}"]`)!;
    expect(late.getAttribute('aria-label')).toBe('Slide 31 of 35');
    expect(panel.getAttribute('aria-activedescendant')).toBe(late.id);
  });

  it('a follow-up render() during chunking discards items the stale generation would have appended', () => {
    // Mount 60 slides → first chunk builds 20, 40 pending. Then remove
    // 20 slides from the deck and call refresh(). If the stale token's
    // pending chunks leaked through, the DOM would end up with > 40
    // items (or duplicates / removed-slide ids). Token-guarded code
    // bails them out, leaving exactly the new generation's 40.
    const { panel, store, editor } = makeBigDeck(60);
    const handle = mountThumbnailPanel(panel, store, editor);
    expect(panel.querySelectorAll('[data-slide-id]').length).toBe(20);
    expect(rafQueue.length).toBeGreaterThan(0);
    const beforeIds = store.read().slides.map((s) => s.id);

    // Shrink the deck before any further chunks land.
    store.batch(() => {
      for (let i = 0; i < 20; i++) store.removeSlide(beforeIds[i]);
    });
    handle.refresh();
    // The new render's first chunk built; old chunks still queued (and
    // freshly queued for the new generation).
    while (rafQueue.length) flushOneRAF();

    const ids = Array.from(
      panel.querySelectorAll<HTMLElement>('[data-slide-id]'),
    ).map((el) => el.dataset.slideId!);
    const remaining = store.read().slides.map((s) => s.id);
    // The DOM exactly matches the post-shrink store — no stale items.
    expect(ids).toEqual(remaining);
    // And contains none of the removed slide ids.
    const removed = beforeIds.slice(0, 20);
    for (const id of removed) expect(ids).not.toContain(id);
  });

  it('dispose during chunking cancels pending chunks without painting more items', () => {
    const { panel, store, editor } = makeBigDeck(40);
    const handle = mountThumbnailPanel(panel, store, editor);
    expect(panel.querySelectorAll('[data-slide-id]').length).toBe(20);
    handle.dispose();
    // Even if a stale rAF entry escaped cancelAnimationFrame (e.g. via
    // a polyfill quirk), the token + disposed guard inside buildChunk
    // keeps it from appending more.
    while (rafQueue.length) flushOneRAF();
    // The DOM is left as-is by dispose (per the existing handle
    // contract that says "DOM is left in place"), so the partial 20
    // items remain — but nothing further was appended.
    expect(panel.querySelectorAll('[data-slide-id]').length).toBe(20);
  });
});

describe('mountThumbnailPanel — listbox semantics', () => {
  const options = (panel: HTMLElement): HTMLElement[] =>
    [...panel.querySelectorAll<HTMLElement>('[data-slide-id]')];
  const titleBlocks = (text: string): Block[] => [{
    id: 'b1',
    type: 'paragraph',
    inlines: [{ text, style: {} }],
    style: {},
  } as Block];
  /** Append a 'title-slide' layout slide (seeds a title placeholder). */
  const addTitleSlide = (store: MemSlidesStore): string => {
    let id = '';
    store.batch(() => { id = store.addSlide('title-slide'); });
    return id;
  };
  /** Id of the title placeholder the 'title-slide' layout seeds. */
  const titleElementId = (store: MemSlidesStore, slideIndex: number): string =>
    store.read().slides[slideIndex].elements.find(
      (el) => el.placeholderRef?.type === 'title',
    )!.id;

  it('is a labelled, multi-select listbox of options', () => {
    const { panel, store, editor } = makeFixture();
    mountThumbnailPanel(panel, store, editor);
    expect(panel.getAttribute('role')).toBe('listbox');
    expect(panel.getAttribute('aria-label')).toBe('Slides');
    expect(panel.getAttribute('aria-multiselectable')).toBe('true');
    for (const item of options(panel)) {
      expect(item.getAttribute('role')).toBe('option');
    }
  });

  it('a read-only panel is a single-select listbox (no shift-click set)', () => {
    const { panel, store, editor } = makeFixture();
    mountThumbnailPanel(panel, store, editor, { readOnly: true });
    expect(panel.getAttribute('role')).toBe('listbox');
    expect(panel.hasAttribute('aria-multiselectable')).toBe(false);
  });

  it('names each option "Slide n of N" and shows the number beside the thumb', () => {
    const { panel, store, editor } = makeFixture();
    mountThumbnailPanel(panel, store, editor);
    const items = options(panel);
    expect(items.map((i) => i.getAttribute('aria-label'))).toEqual([
      'Slide 1 of 2',
      'Slide 2 of 2',
    ]);
    const numbers = items.map(
      (i) => i.querySelector('.wfb-slides-thumb-number')!,
    );
    expect(numbers.map((n) => n.textContent)).toEqual(['1', '2']);
    // The visible number is decoration for sighted users; the name says it.
    expect(numbers.every((n) => n.getAttribute('aria-hidden') === 'true')).toBe(true);
  });

  it('appends the title placeholder text to the name', () => {
    const { panel, store, editor } = makeFixture();
    const slideId = addTitleSlide(store);
    store.batch(() =>
      store.updateElementData(slideId, titleElementId(store, 2), {
        blocks: titleBlocks('  Quarterly   results '),
      }),
    );
    mountThumbnailPanel(panel, store, editor);
    expect(options(panel)[2].getAttribute('aria-label')).toBe(
      'Slide 3 of 3: Quarterly results',
    );
  });

  it('renames an option when its title changes (refreshContent, e.g. remote edit)', () => {
    const { panel, store, editor } = makeFixture();
    const slideId = addTitleSlide(store);
    const handle = mountThumbnailPanel(panel, store, editor);
    const before = options(panel)[2];
    expect(before.getAttribute('aria-label')).toBe('Slide 3 of 3');
    store.batch(() =>
      store.updateElementData(slideId, titleElementId(store, 2), {
        blocks: titleBlocks('Roadmap'),
      }),
    );
    handle.refreshContent();
    // Same element (no structural rebuild), new name.
    expect(options(panel)[2]).toBe(before);
    expect(before.getAttribute('aria-label')).toBe('Slide 3 of 3: Roadmap');
  });

  it('aria-selected and aria-activedescendant follow the current slide', () => {
    const { panel, store, editor } = makeFixture();
    mountThumbnailPanel(panel, store, editor);
    const [first, second] = options(panel);
    expect(first.getAttribute('aria-selected')).toBe('true');
    expect(second.getAttribute('aria-selected')).toBe('false');
    expect(panel.getAttribute('aria-activedescendant')).toBe(first.id);

    second.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    expect(first.getAttribute('aria-selected')).toBe('false');
    expect(second.getAttribute('aria-selected')).toBe('true');
    expect(panel.getAttribute('aria-activedescendant')).toBe(second.id);

    panel.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }),
    );
    expect(first.getAttribute('aria-selected')).toBe('true');
    expect(panel.getAttribute('aria-activedescendant')).toBe(first.id);
  });

  it('keeps ARIA in sync when the host has no 2D canvas context', () => {
    const { panel, store, editor } = makeFixture();
    const spy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(null);
    try {
      mountThumbnailPanel(panel, store, editor);
    } finally {
      spy.mockRestore();
    }
    const [first, second] = options(panel);
    // Nothing painted, but the options are still live listbox rows.
    expect(first.querySelector('canvas')!.dataset.paintCount).toBeUndefined();
    expect(panel.getAttribute('aria-activedescendant')).toBe(first.id);
    second.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    expect(first.getAttribute('aria-selected')).toBe('false');
    expect(second.getAttribute('aria-selected')).toBe('true');
    expect(panel.getAttribute('aria-activedescendant')).toBe(second.id);
  });

  it('shift-click adds the slide to the selected set', () => {
    const { panel, store, editor } = makeFixture();
    mountThumbnailPanel(panel, store, editor);
    const [first, second] = options(panel);
    second.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, shiftKey: true }),
    );
    // Current (first) stays selected; the shift-clicked one joins it.
    expect(first.getAttribute('aria-selected')).toBe('true');
    expect(second.getAttribute('aria-selected')).toBe('true');
    second.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, shiftKey: true }),
    );
    expect(second.getAttribute('aria-selected')).toBe('false');
  });

  it('renumbers names and visible numbers after a reorder', () => {
    const { panel, store, editor } = makeFixture();
    const handle = mountThumbnailPanel(panel, store, editor);
    const [firstId, secondId] = store.read().slides.map((s) => s.id);
    store.batch(() => store.moveSlide(secondId, 0));
    // Remote reorder path: order diverges → structural render.
    handle.refreshContent();
    const items = options(panel);
    expect(items.map((i) => i.dataset.slideId)).toEqual([secondId, firstId]);
    expect(items.map((i) => i.getAttribute('aria-label'))).toEqual([
      'Slide 1 of 2',
      'Slide 2 of 2',
    ]);
    expect(
      items.map((i) => i.querySelector('.wfb-slides-thumb-number')!.textContent),
    ).toEqual(['1', '2']);
    // The current slide moved to position 2 and is still the selected one.
    expect(items[1].getAttribute('aria-selected')).toBe('true');
    expect(panel.getAttribute('aria-activedescendant')).toBe(items[1].id);
  });

  it('updates N in every name when a slide is added', () => {
    const { panel, store, editor } = makeFixture();
    const handle = mountThumbnailPanel(panel, store, editor);
    store.batch(() => store.addSlide('blank'));
    handle.refresh();
    expect(options(panel).map((i) => i.getAttribute('aria-label'))).toEqual([
      'Slide 1 of 3',
      'Slide 2 of 3',
      'Slide 3 of 3',
    ]);
  });

  it('keeps editor shortcuts live while the listbox holds focus', () => {
    // isEditableTarget skips listbox targets; the filmstrip is exempt so
    // Delete after a thumbnail click still removes the canvas selection.
    const { panel, store, editor } = makeFixture();
    mountThumbnailPanel(panel, store, editor);
    const slideId = store.read().slides[0].id;
    let elementId = '';
    store.batch(() => {
      elementId = store.addElement(slideId, {
        type: 'shape',
        frame: { x: 100, y: 100, w: 200, h: 100, rotation: 0 },
        data: { kind: 'rect' },
      });
    });
    editor.setSelection([elementId]);
    panel.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true }),
    );
    expect(
      store.read().slides[0].elements.some((el) => el.id === elementId),
    ).toBe(false);
  });
});
