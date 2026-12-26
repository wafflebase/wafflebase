import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { Document } from '@yorkie-js/sdk';
import type { YorkieSlidesRoot } from '@/types/slides-document';
import type { SlidesPresence } from '@/types/users';
import { FIT_ZOOM } from '@/app/shared/zoom/zoom-controller';

/**
 * The phone deck zooms: a two-finger pinch in view and edit mode, a
 * double-tap in view mode (Fit ↔ 200%, clamped to the device ceiling),
 * an on-canvas Fit chip while zoomed, and a readout. Same Yorkie / editor
 * doubles as `mobile-slides-view-send-to-chat`.
 */

let mockDoc: Document<YorkieSlidesRoot, SlidesPresence> | undefined;
let mockLoading = false;

vi.mock('@yorkie-js/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@yorkie-js/react')>();
  return {
    ...actual,
    useDocument: () => ({
      doc: mockDoc,
      root: mockDoc?.getRoot(),
      presences: [],
      connection: 'connected',
      loading: mockLoading,
      error: undefined,
    }),
  };
});

vi.mock('@wafflebase/slides', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@wafflebase/slides')>();
  const noop = () => {};
  const off = () => noop;
  return {
    ...actual,
    initializeEditor: () => ({
      setHostSize: noop,
      setSlideOffset: noop,
      setCurrentSlide: noop,
      markDirty: noop,
      render: noop,
      getCurrentSlideId: () => null,
      getSelection: () => [],
      isTextEditing: () => false,
      onSelectionChange: off,
      onTextEditingChange: off,
      onCurrentSlideChange: off,
      detach: noop,
    }),
    renderThumbnail: noop,
  };
});

import { MobileSlidesView } from './mobile-slides-view';
import { createSlidesZoomController } from './slides-zoom';
import { ensureSlidesRoot, YorkieSlidesStore } from './yorkie-slides-store';

beforeEach(() => {
  mockLoading = false;
  mockDoc = new Document<YorkieSlidesRoot, SlidesPresence>('slides-zoom');
  mockDoc.setActor('000000000000000000000001');
  ensureSlidesRoot(mockDoc);
  const store = new YorkieSlidesStore(mockDoc);
  store.batch(() => {
    store.addSlide('title-slide');
  });
  vi.stubGlobal('requestAnimationFrame', () => 0);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  Element.prototype.scrollIntoView = () => {};
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (Element.prototype as Partial<Element>).scrollIntoView;
});

const wrapper = ({ children }: { children: ReactNode }) => (
  <MemoryRouter>{children}</MemoryRouter>
);

function surface(): HTMLElement {
  const el = document.querySelector<HTMLElement>('[data-zoom-surface]');
  expect(el).not.toBeNull();
  return el!;
}

type Pt = [number, number];
function touch(el: Element, type: string, pts: Pt[]) {
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(e, 'touches', {
    value: pts.map(([clientX, clientY]) => ({ clientX, clientY })),
  });
  act(() => {
    el.dispatchEvent(e);
  });
  return e;
}

function tap(el: Element, x: number, y: number) {
  const init = { bubbles: true, pointerId: 1, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y };
  act(() => {
    el.dispatchEvent(new PointerEvent('pointerdown', init));
    el.dispatchEvent(new PointerEvent('pointerup', init));
  });
}

describe.each(['view', 'edit'] as const)('MobileSlidesView zoom (%s)', (mode) => {
  it('pinches the deck with two fingers', () => {
    const c = createSlidesZoomController();
    c.setFitScale(0.2);
    render(<MobileSlidesView mode={mode} zoomController={c} />, { wrapper });
    const el = surface();
    touch(el, 'touchstart', [[100, 100], [200, 100]]);
    const move = touch(el, 'touchmove', [[50, 100], [250, 100]]);
    expect(move.defaultPrevented).toBe(true);
    expect(c.get()).toBeCloseTo(0.4);
    expect(c.getSource()).toBe('pinch');
  });

  it('shows a Fit chip while zoomed, and a readout', async () => {
    const c = createSlidesZoomController();
    render(<MobileSlidesView mode={mode} zoomController={c} />, { wrapper });
    expect(screen.queryByRole('button', { name: 'Zoom to fit' })).toBeNull();
    act(() => c.set(0.5, 'pinch'));
    expect(screen.getByRole('status')).toHaveTextContent('50%');
    await userEvent.click(screen.getByRole('button', { name: 'Zoom to fit' }));
    expect(c.get()).toBe(FIT_ZOOM);
  });
});

describe('MobileSlidesView zoom touch-action', () => {
  // The pinch must reach us: the browser keeps a one-finger scroll in view
  // mode (vertical at Fit, both axes while zoomed), and nothing in edit
  // mode, where one finger belongs to the editor.
  it('leaves pinch to the page script in both modes', () => {
    const c = createSlidesZoomController();
    const { unmount } = render(<MobileSlidesView mode="view" zoomController={c} />, { wrapper });
    expect(surface().style.touchAction).toBe('pan-y');
    act(() => c.set(0.5, 'menu'));
    expect(surface().style.touchAction).toBe('pan-x pan-y');
    unmount();

    render(<MobileSlidesView mode="edit" zoomController={createSlidesZoomController()} />, { wrapper });
    expect(surface().style.touchAction).toBe('none');
  });
});

describe('MobileSlidesView double-tap', () => {
  it('toggles Fit and 200% in view mode, clamped to the device ceiling', () => {
    const c = createSlidesZoomController(undefined, { min: 0.1, max: 0.82 });
    render(<MobileSlidesView mode="view" zoomController={c} />, { wrapper });
    const el = surface();
    tap(el, 100, 100);
    tap(el, 102, 101);
    expect(c.get()).toBe(0.82);
    tap(el, 100, 100);
    tap(el, 100, 100);
    expect(c.get()).toBe(FIT_ZOOM);
  });

  it('is not a zoom gesture in edit mode, where a tap belongs to the editor', () => {
    const c = createSlidesZoomController();
    render(<MobileSlidesView mode="edit" zoomController={c} />, { wrapper });
    const el = surface();
    tap(el, 100, 100);
    tap(el, 100, 100);
    expect(c.get()).toBe(FIT_ZOOM);
  });
});

describe('MobileSlidesView zoom after the deck loads', () => {
  // On a real route the first render is the loader (Yorkie still
  // attaching), so the slide host does not exist yet. The gestures must
  // attach once it does, not only when mode or controller change.
  it('pinches once the loader gives way to the deck', () => {
    mockLoading = true;
    const c = createSlidesZoomController();
    c.setFitScale(0.2);
    const view = render(<MobileSlidesView mode="view" zoomController={c} />, { wrapper });
    expect(document.querySelector('[data-zoom-surface]')).toBeNull();
    mockLoading = false;
    view.rerender(<MobileSlidesView mode="view" zoomController={c} />);
    const el = surface();
    touch(el, 'touchstart', [[100, 100], [200, 100]]);
    touch(el, 'touchmove', [[50, 100], [250, 100]]);
    expect(c.get()).toBeCloseTo(0.4);
  });
});

describe('MobileSlidesView zoom shortcuts', () => {
  // A desktop window narrower than the phone breakpoint, or a tablet with
  // a keyboard in split view, gets this layout: Mod+= must zoom the deck,
  // never the page.
  function press(key: string, code: string) {
    const e = new KeyboardEvent('keydown', { key, code, ctrlKey: true, bubbles: true, cancelable: true });
    act(() => {
      document.body.dispatchEvent(e);
    });
    return e;
  }

  it('zooms the deck with Mod+= / Mod+0', () => {
    const c = createSlidesZoomController();
    c.setFitScale(0.2);
    render(<MobileSlidesView mode="view" zoomController={c} />, { wrapper });
    expect(press('=', 'Equal').defaultPrevented).toBe(true);
    expect(c.get()).toBe(0.25);
    press('0', 'Digit0');
    expect(c.get()).toBe(FIT_ZOOM);
  });

  it('leaves the keys alone while a presentation owns the screen', () => {
    const c = createSlidesZoomController();
    c.setFitScale(0.2);
    render(<MobileSlidesView mode="edit" zoomController={c} presenting />, { wrapper });
    expect(press('=', 'Equal').defaultPrevented).toBe(false);
    expect(c.get()).toBe(FIT_ZOOM);
  });
});
