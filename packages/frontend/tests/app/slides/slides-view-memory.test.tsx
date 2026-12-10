import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Document } from '@yorkie-js/sdk';
import type { YorkieSlidesRoot } from '@/types/slides-document';
import type { SlidesPresence } from '@/types/users';

/**
 * Crossing the phone/desktop breakpoint (a foldable folding) swaps
 * `MobileSlidesView` for `SlidesView` or back, remounting the editor. The
 * route shell keeps a `SlidesMemory` above the swap so the incoming
 * view reopens on the slide (and selection) the outgoing one left, and the
 * outgoing one commits an in-progress text edit before it detaches.
 * Same doubles as `slides-view-anchor.test.tsx`, with an editor that keeps
 * its current slide / selection / text-edit state.
 */

let mockDoc: Document<YorkieSlidesRoot, SlidesPresence> | undefined;

interface FakeEditor {
  current: string | undefined;
  selection: string[];
  textEditing: boolean;
  /** Make the commit throw, like a write against a torn-down doc. */
  commitThrows?: boolean;
  log: string[];
}
let editors: FakeEditor[];

vi.mock('@/components/theme-provider', () => ({
  useTheme: () => ({ resolvedTheme: 'light' }),
}));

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
    usePresences: () => [],
  };
});

vi.mock('@wafflebase/slides', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@wafflebase/slides')>();
  const noop = () => {};
  const off = () => noop;
  return {
    ...actual,
    initializeEditor: (opts: { store: { read(): { slides: { id: string }[] } } }) => {
      const state: FakeEditor = {
        // Like the real editor: a fresh mount opens on the first slide.
        current: opts.store.read().slides[0]?.id,
        selection: [],
        textEditing: false,
        log: [],
      };
      editors.push(state);
      const slideListeners = new Set<() => void>();
      return {
        setRulerScroll: noop,
        setHostSize: noop,
        setSlideOffset: noop,
        markDirty: noop,
        render: noop,
        setPeers: noop,
        getCellSelection: () => null,
        getCurrentSlideId: () => state.current,
        setCurrentSlide: (id: string) => {
          if (state.current === id) return;
          state.current = id;
          state.selection = [];
          for (const cb of slideListeners) cb();
        },
        getSelection: () => state.selection,
        setSelection: (ids: readonly string[]) => {
          state.selection = [...ids];
        },
        isTextEditing: () => state.textEditing,
        exitTextEditing: () => {
          if (state.commitThrows) throw new Error('commit failed');
          state.log.push('commit');
          state.textEditing = false;
        },
        cancelTextEditing: () => {
          if (!state.textEditing) return;
          state.log.push('cancel');
          state.textEditing = false;
        },
        onSelectionChange: off,
        onCurrentSlideChange: (cb: () => void) => {
          slideListeners.add(cb);
          return () => slideListeners.delete(cb);
        },
        onCellSelectionChange: off,
        // Like the real editor: detach() flushes a still-open text box
        // into the store (the docs text box commits on detach while
        // focused), so only a cancel keeps an edit out of it.
        detach: () => {
          if (state.textEditing) {
            state.log.push('flush');
            state.textEditing = false;
          }
          state.log.push('detach');
        },
      };
    },
    mountThumbnailPanel: () => ({
      refresh: noop,
      refreshContent: noop,
      dispose: noop,
    }),
    mountNotesPanel: () => ({ dispose: noop }),
    renderThumbnail: noop,
  };
});

import { encodeAnchor } from '@/components/chat/document-link';
import { MobileSlidesView } from '@/app/slides/mobile-slides-view';
import { SlidesView } from '@/app/slides/slides-view';
import {
  createSlidesMemory,
  SlidesMemoryContext,
  useRestoreRemount,
  useSlidesMemory,
  type SlidesMemory,
} from '@/app/slides/slides-view-memory';
import { ensureSlidesRoot, YorkieSlidesStore } from '@/app/slides/yorkie-slides-store';

let slideIds: string[];
let elementOnThird: string;

beforeEach(() => {
  mockDoc = new Document<YorkieSlidesRoot, SlidesPresence>('slides-memory');
  mockDoc.setActor('000000000000000000000001');
  ensureSlidesRoot(mockDoc);
  const store = new YorkieSlidesStore(mockDoc);
  store.batch(() => {
    store.addSlide('title-slide');
    store.addSlide('title-slide');
    store.addSlide('title-slide');
  });
  const slides = store.read().slides;
  slideIds = slides.map((s) => s.id);
  elementOnThird = slides[2].elements[0].id;
  editors = [];
  vi.stubGlobal('requestAnimationFrame', () => 0);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  Element.prototype.scrollIntoView = () => {};
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete (Element.prototype as Partial<Element>).scrollIntoView;
});

/** Stands in for `SlidesLayout`: memory above, the `useIsMobile()` swap below. */
function Shell({
  memory,
  isMobile,
  mobileMode = 'edit',
  readOnly = false,
}: {
  memory: SlidesMemory;
  isMobile: boolean;
  mobileMode?: 'edit' | 'view';
  readOnly?: boolean;
}) {
  return (
    <MemoryRouter>
      <SlidesMemoryContext.Provider value={memory}>
        {isMobile ? (
          <MobileSlidesView mode={mobileMode} />
        ) : (
          <SlidesView readOnly={readOnly} />
        )}
      </SlidesMemoryContext.Provider>
    </MemoryRouter>
  );
}

const currentThumb = () =>
  screen
    .getAllByRole('button', { name: /^Slide \d+$/ })
    .find((b) => b.getAttribute('aria-current') === 'true')
    ?.getAttribute('aria-label');

describe('slides layout swap across the phone breakpoint', () => {
  it('keeps the current slide and selection from desktop to phone', async () => {
    const memory = createSlidesMemory();
    const { rerender } = render(<Shell memory={memory} isMobile={false} />);
    await waitFor(() => expect(editors).toHaveLength(1));
    // The user moves to slide 3 and selects an element on it.
    editors[0].current = slideIds[2];
    editors[0].selection = [elementOnThird];

    rerender(<Shell memory={memory} isMobile />);

    await waitFor(() => expect(editors).toHaveLength(2));
    expect(editors[1].current).toBe(slideIds[2]);
    expect(editors[1].selection).toEqual([elementOnThird]);
    await waitFor(() => expect(currentThumb()).toBe('Slide 3'));
  });

  it('keeps the current slide from phone to desktop', async () => {
    const memory = createSlidesMemory();
    const { rerender } = render(
      <Shell memory={memory} isMobile mobileMode="view" />,
    );
    await waitFor(() => expect(currentThumb()).toBe('Slide 1'));
    fireEvent.click(screen.getByRole('button', { name: 'Slide 2' }));
    await waitFor(() => expect(currentThumb()).toBe('Slide 2'));

    rerender(<Shell memory={memory} isMobile={false} />);

    await waitFor(() => expect(editors).toHaveLength(1));
    expect(editors[0].current).toBe(slideIds[1]);
  });

  it('survives a round trip through the phone editor', async () => {
    const memory = createSlidesMemory();
    const { rerender } = render(<Shell memory={memory} isMobile={false} />);
    await waitFor(() => expect(editors).toHaveLength(1));
    editors[0].current = slideIds[1];

    rerender(<Shell memory={memory} isMobile />);
    await waitFor(() => expect(editors).toHaveLength(2));
    await act(async () => {});
    rerender(<Shell memory={memory} isMobile={false} />);

    await waitFor(() => expect(editors).toHaveLength(3));
    expect(editors[2].current).toBe(slideIds[1]);
  });

  it('skips a remembered slide that was deleted meanwhile', async () => {
    const memory = createSlidesMemory();
    memory.slideId = 'gone';
    render(<Shell memory={memory} isMobile={false} />);
    await waitFor(() => expect(editors).toHaveLength(1));
    expect(editors[0].current).toBe(slideIds[0]);
  });

  it.each([
    ['desktop', false],
    ['phone', true],
  ])('commits an open text edit before the %s editor detaches', async (_, isMobile) => {
    const memory = createSlidesMemory();
    const { rerender } = render(<Shell memory={memory} isMobile={isMobile} />);
    await waitFor(() => expect(editors).toHaveLength(1));
    editors[0].textEditing = true;

    rerender(<Shell memory={memory} isMobile={!isMobile} />);

    await waitFor(() => expect(editors[0].log).toContain('detach'));
    expect(editors[0].log).toEqual(['commit', 'detach']);
  });

  it('drops an open text edit on a history-restore remount, then commits again on a swap', async () => {
    // Mirrors `DesktopSlidesLayout`: `SlidesView` keyed by the restore
    // token; the captured callback stands in for `handleHistoryRestored`.
    let restore = () => {};
    function Desktop() {
      const [token, remount] = useRestoreRemount();
      restore = remount;
      return <SlidesView key={token} readOnly={false} />;
    }
    function RestoreShell({ isMobile }: { isMobile: boolean }) {
      return (
        <MemoryRouter>
          <SlidesMemoryContext.Provider value={memory}>
            {isMobile ? <MobileSlidesView mode="edit" /> : <Desktop />}
          </SlidesMemoryContext.Provider>
        </MemoryRouter>
      );
    }
    const memory = createSlidesMemory();
    const { rerender } = render(<RestoreShell isMobile={false} />);
    await waitFor(() => expect(editors).toHaveLength(1));
    editors[0].current = slideIds[2];
    editors[0].textEditing = true;

    act(() => restore());

    await waitFor(() => expect(editors).toHaveLength(2));
    expect(editors[0].log).toEqual(['cancel', 'detach']);
    // The remembered slide still carries over the restore.
    expect(editors[1].current).toBe(slideIds[2]);
    expect(memory.discardTextEdit).toBe(false);

    editors[1].textEditing = true;
    rerender(<RestoreShell isMobile />);

    await waitFor(() => expect(editors[1].log).toContain('detach'));
    expect(editors[1].log).toEqual(['commit', 'detach']);
  });

  it.each([
    ['desktop', false],
    ['phone', true],
  ])('still detaches the %s editor when the commit throws', async (_, isMobile) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const memory = createSlidesMemory();
    const { rerender } = render(<Shell memory={memory} isMobile={isMobile} />);
    await waitFor(() => expect(editors).toHaveLength(1));
    editors[0].current = slideIds[1];
    editors[0].textEditing = true;
    editors[0].commitThrows = true;

    rerender(<Shell memory={memory} isMobile={!isMobile} />);

    await waitFor(() => expect(editors).toHaveLength(2));
    expect(editors[0].log).toEqual(['flush', 'detach']);
    // The slide is still remembered past the failed commit.
    expect(editors[1].current).toBe(slideIds[1]);
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it('does not commit an open text edit when a share link downgrades the desktop editor to read-only', async () => {
    const memory = createSlidesMemory();
    const { rerender } = render(<Shell memory={memory} isMobile={false} />);
    await waitFor(() => expect(editors).toHaveLength(1));
    editors[0].textEditing = true;

    rerender(<Shell memory={memory} isMobile={false} readOnly />);

    await waitFor(() => expect(editors).toHaveLength(2));
    expect(editors[0].log).toEqual(['cancel', 'detach']);
  });

  it('does not commit an open text edit when a share link downgrades the phone editor to view', async () => {
    const memory = createSlidesMemory();
    const { rerender } = render(
      <Shell memory={memory} isMobile mobileMode="edit" />,
    );
    await waitFor(() => expect(editors).toHaveLength(1));
    editors[0].textEditing = true;

    rerender(<Shell memory={memory} isMobile mobileMode="view" />);

    await waitFor(() => expect(editors[0].log).toContain('detach'));
    expect(editors[0].log).toEqual(['cancel', 'detach']);
  });

  it('does not commit an open text edit when the downgrade lands in the same render as the swap', async () => {
    // Mirrors `SharedSlidesLayout`: the role flows into the shell's memory,
    // and the outgoing desktop view is unmounted without re-rendering, so
    // its own read-only ref still says writable.
    function SharedShell({ isMobile, readOnly }: { isMobile: boolean; readOnly: boolean }) {
      const memory = useSlidesMemory(readOnly);
      return (
        <MemoryRouter>
          <SlidesMemoryContext.Provider value={memory}>
            {isMobile ? (
              <MobileSlidesView mode={readOnly ? 'view' : 'edit'} />
            ) : (
              <SlidesView readOnly={readOnly} />
            )}
          </SlidesMemoryContext.Provider>
        </MemoryRouter>
      );
    }
    const { rerender } = render(<SharedShell isMobile={false} readOnly={false} />);
    await waitFor(() => expect(editors).toHaveLength(1));
    editors[0].textEditing = true;

    rerender(<SharedShell isMobile readOnly />);

    await waitFor(() => expect(editors[0].log).toContain('detach'));
    expect(editors[0].log).toEqual(['cancel', 'detach']);
  });

  describe('a history restore racing a layout swap', () => {
    let restore = () => {};
    function Desktop() {
      const [token, remount] = useRestoreRemount();
      restore = remount;
      return <SlidesView key={token} readOnly={false} />;
    }
    function RestoreShell({ memory, isMobile }: { memory: SlidesMemory; isMobile: boolean }) {
      return (
        <MemoryRouter>
          <SlidesMemoryContext.Provider value={memory}>
            {isMobile ? <MobileSlidesView mode="edit" /> : <Desktop />}
          </SlidesMemoryContext.Provider>
        </MemoryRouter>
      );
    }

    it('does not drop the phone editor\'s edit when the restore completes after a fold', async () => {
      const memory = createSlidesMemory();
      const { rerender } = render(<RestoreShell memory={memory} isMobile={false} />);
      await waitFor(() => expect(editors).toHaveLength(1));
      const lateRestore = restore;

      rerender(<RestoreShell memory={memory} isMobile />);
      await waitFor(() => expect(editors).toHaveLength(2));
      act(() => lateRestore());
      editors[1].textEditing = true;
      rerender(<RestoreShell memory={memory} isMobile={false} />);

      await waitFor(() => expect(editors[1].log).toContain('detach'));
      expect(editors[1].log).toEqual(['commit', 'detach']);
    });

    it('drops the edit once when the restore and the fold share a render', async () => {
      const memory = createSlidesMemory();
      const { rerender } = render(<RestoreShell memory={memory} isMobile={false} />);
      await waitFor(() => expect(editors).toHaveLength(1));
      editors[0].textEditing = true;

      act(() => {
        restore();
        rerender(<RestoreShell memory={memory} isMobile />);
      });

      await waitFor(() => expect(editors).toHaveLength(2));
      expect(editors[0].log).toEqual(['cancel', 'detach']);
      editors[1].textEditing = true;
      rerender(<RestoreShell memory={memory} isMobile={false} />);

      await waitFor(() => expect(editors[1].log).toContain('detach'));
      expect(editors[1].log).toEqual(['commit', 'detach']);
    });
  });

  it('keeps the slide moved to after a ?at= anchor across a swap', async () => {
    const memory = createSlidesMemory();
    const url = `/p/d1?at=${encodeAnchor({ slideId: slideIds[1], label: 'Slide 2' })}`;
    function AnchorShell({ isMobile }: { isMobile: boolean }) {
      return (
        <MemoryRouter initialEntries={[url]}>
          <SlidesMemoryContext.Provider value={memory}>
            {isMobile ? <MobileSlidesView mode="edit" /> : <SlidesView readOnly={false} />}
          </SlidesMemoryContext.Provider>
        </MemoryRouter>
      );
    }
    const { rerender } = render(<AnchorShell isMobile={false} />);
    await waitFor(() => expect(editors[0]?.current).toBe(slideIds[1]));
    // The user moves on to slide 3.
    editors[0].current = slideIds[2];

    rerender(<AnchorShell isMobile />);
    await waitFor(() => expect(editors).toHaveLength(2));
    await act(async () => {});
    expect(editors[1].current).toBe(slideIds[2]);
    await waitFor(() => expect(currentThumb()).toBe('Slide 3'));

    rerender(<AnchorShell isMobile={false} />);
    await waitFor(() => expect(editors).toHaveLength(3));
    await act(async () => {});
    expect(editors[2].current).toBe(slideIds[2]);
  });
});
