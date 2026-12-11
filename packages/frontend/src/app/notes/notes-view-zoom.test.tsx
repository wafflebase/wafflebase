import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, renderHook } from '@testing-library/react';
import { Document, Text } from '@yorkie-js/sdk';
import type { YorkieNotesRoot, NotesPresence } from '@/types/notes-document';
import {
  ZOOM_RANGES,
  ZOOM_SAVE_DEBOUNCE_MS,
  createZoomController,
  zoomStorageKey,
} from '@/app/shared/zoom';

/**
 * Notes zoom is text zoom: the route's controller drives the engine's
 * `setZoom` (14px × zoom in the source, the same factor in the preview), and
 * every input path — the dropdown, `Mod+=/-/0`, ctrl/⌘+wheel, trackpad and
 * touch pinch — lands on that one controller.
 */

let initOptions: Array<{ zoom?: number }> = [];
let setZoomCalls: number[] = [];

vi.mock('@/components/theme-provider', () => ({
  useTheme: () => ({ resolvedTheme: 'light' }),
}));

let mockDoc: Document<YorkieNotesRoot, NotesPresence> | undefined;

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

vi.mock('@wafflebase/notes', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@wafflebase/notes')>();
  return {
    ...actual,
    initialize: (
      _container: HTMLElement,
      _store: unknown,
      _theme: unknown,
      _readOnly?: boolean,
      _viewMode?: unknown,
      options: { zoom?: number } = {},
    ) => {
      initOptions.push(options);
      return {
        dispose: () => {},
        setKeymap: () => {},
        setTheme: () => {},
        setViewMode: () => {},
        setShowAuthors: () => {},
        setShowCursors: () => {},
        setZoom: (z: number) => setZoomCalls.push(z),
      };
    },
  };
});

import { NotesView } from './notes-view';
import { useNotesZoom } from './notes-zoom';

beforeEach(() => {
  initOptions = [];
  setZoomCalls = [];
  localStorage.clear();
  mockDoc = new Document<YorkieNotesRoot, NotesPresence>('note-zoom');
  mockDoc.setActor('000000000000000000000001');
  mockDoc.update((root) => {
    root.content = new Text();
    root.content.edit(0, 0, 'hello');
  });
});

afterEach(() => {
  vi.useRealTimers();
});

const notesController = () => createZoomController({ range: ZOOM_RANGES.notes });

function surface(): HTMLElement {
  const el = document.querySelector<HTMLElement>('[data-zoom-surface]');
  if (!el) throw new Error('no zoom surface');
  return el;
}

function touches(...points: Array<[number, number]>) {
  return points.map(([clientX, clientY]) => ({ clientX, clientY }));
}

describe('NotesView zoom', () => {
  it('mounts the editor at the controller zoom and follows later changes', () => {
    const controller = notesController();
    controller.set(1.5);
    render(<NotesView zoomController={controller} />);
    expect(initOptions.at(-1)?.zoom).toBe(1.5);

    act(() => controller.set(2, 'menu'));
    expect(setZoomCalls.at(-1)).toBe(2);
  });

  it('marks the editor surface so Mod+= inside CodeMirror still zooms', () => {
    render(<NotesView zoomController={notesController()} />);
    expect(surface()).toBeTruthy();
    // One finger keeps scrolling natively; the pinch is ours.
    expect(surface().style.touchAction).toBe('pan-x pan-y');
  });

  it('zooms on ctrl+wheel over the note and swallows the page zoom', () => {
    const controller = notesController();
    render(<NotesView zoomController={controller} />);
    const wheel = new WheelEvent('wheel', {
      deltaY: -10,
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      surface().dispatchEvent(wheel);
    });
    expect(wheel.defaultPrevented).toBe(true);
    expect(controller.get()).toBeCloseTo(Math.exp(0.1));
    expect(controller.getSource()).toBe('wheel');
  });

  it('leaves a plain wheel to scroll the note', () => {
    const controller = notesController();
    render(<NotesView zoomController={controller} />);
    const wheel = new WheelEvent('wheel', {
      deltaY: -10,
      bubbles: true,
      cancelable: true,
    });
    surface().dispatchEvent(wheel);
    expect(wheel.defaultPrevented).toBe(false);
    expect(controller.get()).toBe(1);
  });

  it('zooms on a two-finger touch pinch, clamped to the notes range', () => {
    const controller = notesController();
    render(<NotesView zoomController={controller} />);
    const el = surface();
    fireEvent.touchStart(el, { touches: touches([100, 100], [200, 100]) });
    act(() => {
      fireEvent.touchMove(el, { touches: touches([50, 100], [250, 100]) });
    });
    expect(controller.get()).toBeCloseTo(2);
    expect(controller.getSource()).toBe('pinch');

    // Past the range end the level stays at the notes maximum.
    act(() => {
      fireEvent.touchMove(el, { touches: touches([0, 100], [400, 100]) });
    });
    expect(controller.get()).toBe(ZOOM_RANGES.notes.max);
  });

  it('flashes the level after a gesture zoom', () => {
    const controller = notesController();
    const { getByRole } = render(<NotesView zoomController={controller} />);
    act(() => controller.set(1.25, 'shortcut'));
    expect(getByRole('status').textContent).toBe('Zoom 125%');
  });
});

describe('useNotesZoom', () => {
  it('is text zoom: no Fit, opens and resets to 100%', () => {
    const { result } = renderHook(() => useNotesZoom('n1'));
    const controller = result.current;
    expect(controller.supportsFit).toBe(false);
    expect(controller.range).toEqual(ZOOM_RANGES.notes);
    expect(controller.get()).toBe(1);
    act(() => controller.set(1.5));
    act(() => controller.reset());
    expect(controller.get()).toBe(1);
  });

  it('steps with Mod+= and Mod+- while the route is mounted', () => {
    const { result } = renderHook(() => useNotesZoom('n1'));
    const isApple = /Mac|iPhone|iPad/.test(navigator.platform);
    const mod = isApple ? { metaKey: true } : { ctrlKey: true };
    act(() => {
      fireEvent.keyDown(window, { key: '=', code: 'Equal', ...mod });
    });
    expect(result.current.get()).toBe(1.25);
    act(() => {
      fireEvent.keyDown(window, { key: '-', code: 'Minus', ...mod });
      fireEvent.keyDown(window, { key: '-', code: 'Minus', ...mod });
    });
    expect(result.current.get()).toBe(0.9);
  });

  it('remembers the level per note under the notes key', () => {
    vi.useFakeTimers();
    const { result, unmount } = renderHook(() => useNotesZoom('n1'));
    act(() => result.current.set(1.5, 'menu'));
    act(() => {
      vi.advanceTimersByTime(ZOOM_SAVE_DEBOUNCE_MS);
    });
    expect(localStorage.getItem(zoomStorageKey('notes', 'n1', 'desktop'))).toBe(
      '1.5',
    );
    unmount();

    const again = renderHook(() => useNotesZoom('n1'));
    expect(again.result.current.get()).toBe(1.5);
  });
});
