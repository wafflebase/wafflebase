import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { Document } from '@yorkie-js/sdk';
import type { YorkieSlidesRoot } from '@/types/slides-document';
import type { SlidesPresence } from '@/types/users';

/**
 * The phone's thumbnail strip: a held thumbnail opens the slide menu
 * (duplicate / move / delete), since a finger has no right button and
 * iOS fires no `contextmenu` for a held button. A swipe along the strip
 * is a scroll and must not open it; the share-link viewer gets none.
 */

let mockDoc: Document<YorkieSlidesRoot, SlidesPresence> | undefined;

vi.mock('@yorkie-js/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@yorkie-js/react')>();
  return {
    ...actual,
    useDocument: () => ({
      doc: mockDoc,
      root: mockDoc?.getRoot(),
      presences: [],
      connection: 'connected',
      loading: false,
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
import { dismissContextMenu } from '@wafflebase/slides';

beforeEach(() => {
  mockDoc = new Document<YorkieSlidesRoot, SlidesPresence>('slides-mobile-strip');
  mockDoc.setActor('000000000000000000000001');
  vi.stubGlobal('requestAnimationFrame', () => 0);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  Element.prototype.scrollIntoView = () => {};
});

afterEach(() => {
  dismissContextMenu();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (Element.prototype as Partial<Element>).scrollIntoView;
});

const slideIds = (): string[] =>
  (mockDoc!.getRoot().slides ?? []).map((s) => s.id);
const menu = () => document.body.querySelector('.wfb-slides-context-menu');
const thumb = (n: number) => screen.getByRole('button', { name: `Slide ${n}` });

function mountWithSlides(mode: 'edit' | 'view', count: number) {
  let view = render(<MobileSlidesView mode="edit" />, { wrapper: MemoryRouter });
  for (let i = 1; i < count; i++) {
    fireEvent.click(screen.getByRole('button', { name: 'Add slide' }));
  }
  if (mode === 'view') {
    // Same document, remounted as the viewer.
    document.body.innerHTML = '';
    view = render(<MobileSlidesView mode="view" />, { wrapper: MemoryRouter });
  }
  vi.useFakeTimers();
  return view;
}

function hold(el: HTMLElement, moveTo?: { x: number; y: number }) {
  fireEvent.touchStart(el, { touches: [{ clientX: 20, clientY: 20 }] });
  if (moveTo) {
    fireEvent.touchMove(el, { touches: [{ clientX: moveTo.x, clientY: moveTo.y }] });
  }
  act(() => {
    vi.advanceTimersByTime(600);
  });
}

describe('MobileSlidesView thumbnail strip long-press', () => {
  it('a hold opens the slide menu at the finger', () => {
    mountWithSlides('edit', 3);
    hold(thumb(2));
    const labels = [...(menu()?.querySelectorAll('li') ?? [])].map((li) => li.textContent);
    expect(labels).toEqual(
      expect.arrayContaining(['Duplicate slide', 'Move left', 'Move right', 'Delete slide']),
    );
  });

  it('Move left reorders the held slide', () => {
    mountWithSlides('edit', 3);
    const before = slideIds();
    hold(thumb(2));
    const item = [...menu()!.querySelectorAll('li')].find((li) => li.textContent === 'Move left')!;
    act(() => {
      fireEvent.click(item);
    });
    expect(slideIds()).toEqual([before[1], before[0], before[2]]);
  });

  it('Delete rechecks the live deck: a peer emptying it leaves the last slide', () => {
    mountWithSlides('edit', 2);
    const [first] = slideIds();
    hold(thumb(1));
    // A peer deletes slide 2 while slide 1's menu is open: the menu was
    // built with Delete enabled, but the deck now has one slide.
    act(() => {
      mockDoc!.update((r) => {
        r.slides.splice(1, 1);
      });
    });
    const item = [...menu()!.querySelectorAll('li')].find((li) => li.textContent === 'Delete slide')!;
    act(() => {
      fireEvent.click(item);
    });
    expect(slideIds()).toEqual([first]);
  });

  it('Move left recomputes its target from the live deck', () => {
    mountWithSlides('edit', 3);
    const [, b, c] = slideIds();
    hold(thumb(3));
    // A peer deletes slide 1 while slide 3's menu is open: C is now at
    // index 1, so "Move left" must land it at 0, not at the stale 1.
    act(() => {
      mockDoc!.update((r) => {
        r.slides.splice(0, 1);
      });
    });
    const item = [...menu()!.querySelectorAll('li')].find((li) => li.textContent === 'Move left')!;
    act(() => {
      fireEvent.click(item);
    });
    expect(slideIds()).toEqual([c, b]);
  });

  it('the menu closes when the mount drops to view mode', () => {
    const { rerender } = mountWithSlides('edit', 2);
    hold(thumb(1));
    expect(menu()).not.toBeNull();
    act(() => {
      rerender(<MobileSlidesView mode="view" />);
    });
    expect(menu()).toBeNull();
  });

  it('a swipe along the strip is a scroll, not a hold', () => {
    mountWithSlides('edit', 3);
    hold(thumb(2), { x: 80, y: 20 });
    expect(menu()).toBeNull();
  });

  it('the share-link viewer gets no menu', () => {
    mountWithSlides('view', 2);
    hold(thumb(2));
    expect(menu()).toBeNull();
  });
});

describe('MobileSlidesView canvas host in view mode', () => {
  it('a held finger raises no browser image menu or selection', () => {
    mountWithSlides('view', 1);
    const canvas = screen.getByLabelText(/Slide 1 of 1/);
    const host = canvas.closest<HTMLElement>('[style*="user-select"]')!;
    const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    canvas.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(host.style.userSelect).toBe('none');
  });

  it('groups the strip by section, with a menu to add, rename and move', () => {
    mountWithSlides('edit', 3);
    const pick = (label: string) => {
      const item = [...menu()!.querySelectorAll('li')].find((li) => li.textContent === label)!;
      act(() => {
        fireEvent.click(item);
      });
    };
    hold(thumb(2));
    pick('Add section');
    const input = screen.getByRole('textbox', { name: 'Section name' });
    fireEvent.change(input, { target: { value: 'Body' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const label = screen.getByRole('button', { name: 'Body, 2 slides' });
    expect(screen.getByRole('button', { name: 'Default section, 1 slide' })).toBeTruthy();

    // Folding is local and hides the thumbnails.
    fireEvent.click(label);
    expect(screen.queryByRole('button', { name: 'Slide 2' })).toBeNull();
    fireEvent.click(label);

    // The first slide of a section steps into the one before, in place.
    const before = slideIds();
    hold(thumb(2));
    pick('Move left');
    expect(slideIds()).toEqual(before);
    expect(screen.getByRole('button', { name: 'Default section, 2 slides' })).toBeTruthy();

    hold(screen.getByRole('button', { name: 'Body, 1 slide' }));
    pick('Move section left');
    expect(slideIds()).toEqual([before[2], before[0], before[1]]);
    hold(screen.getByRole('button', { name: 'Body, 1 slide' }));
    pick('Remove section');
    expect(screen.queryByRole('button', { name: /^Body/ })).toBeNull();
  });
});
