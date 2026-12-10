/**
 * Sheet zoom wiring in `SheetView` (docs/design/document-zoom.md, "Sheets"):
 * the grid container is the zoom surface, ctrl/⌘+wheel zooms the grid about
 * the cursor instead of the page, `Mod+=` steps it, a remembered level comes
 * back on mount, and gesture zooms flash the readout.
 *
 * The engine is a double (like `sheet-view-mount-presence.test.tsx`) whose
 * zoom clamps the way `Worksheet.setZoom` does.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { zoomStorageKey } from '@/app/shared/zoom/zoom-persistence';

vi.mock('@yorkie-js/react', () => ({
  useDocument: () => ({ doc: fakeDoc, loading: false, error: undefined }),
}));
vi.mock('@/components/theme-provider', () => ({
  useTheme: () => ({ resolvedTheme: 'light' }),
}));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));
vi.mock('@/api/auth', () => ({
  fetchMeOptional: async () => null,
}));
vi.mock('@/components/formatting-toolbar', () => ({
  FormattingToolbar: () => null,
}));
vi.mock('@/app/spreadsheet/yorkie-store', () => ({
  YorkieStore: class {},
}));
vi.mock('@wafflebase/sheets', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@wafflebase/sheets')>()),
  initialize: async () => fakeSheet,
}));

import { TooltipProvider } from '@/components/ui/tooltip';

import { SheetView } from './sheet-view';

const TAB_ID = 't1';
const DOC_ID = 'doc-zoom';

const fakeRoot = {
  sheets: {
    [TAB_ID]: {
      rowOrder: [],
      colOrder: [],
      cells: {},
      comments: {},
      merges: {},
      charts: {},
      images: {},
    },
  },
  tabs: { [TAB_ID]: { name: 'Sheet1', type: 'sheet' } },
  tabOrder: [TAB_ID],
};

const fakeDoc = {
  getRoot: () => fakeRoot,
  update: vi.fn(),
  subscribe: vi.fn(() => () => {}),
};

let fakeSheet: Record<string, unknown>;

function makeFakeSheet(): Record<string, unknown> {
  let zoom = 1;
  const zoomListeners = new Set<(z: number) => void>();
  const base: Record<string, unknown> = {
    cleanup: vi.fn(),
    render: vi.fn(),
    renderOverlay: vi.fn(),
    reloadDimensions: vi.fn(async () => {}),
    recalculateCrossSheetFormulas: vi.fn(async () => {}),
    getActiveCell: vi.fn(() => undefined),
    getSelectedIndices: vi.fn(() => null),
    getSelectionType: vi.fn(() => 'cell'),
    getSelectionRangeOrActiveCell: vi.fn(() => null),
    getSearchState: vi.fn(() => ({ total: 0, currentIndex: -1 })),
    setMobileMode: vi.fn(async () => {}),
    getZoom: () => zoom,
    setZoom: vi.fn((level: number) => {
      const next = Math.min(2, Math.max(0.5, level));
      if (next === zoom) return;
      zoom = next;
      zoomListeners.forEach((cb) => cb(next));
    }),
    onZoomChange: (cb: (z: number) => void) => {
      zoomListeners.add(cb);
      return () => zoomListeners.delete(cb);
    },
  };
  return new Proxy(base, {
    get(target, prop) {
      if (typeof prop !== 'string' || prop === 'then') {
        return Reflect.get(target, prop);
      }
      if (!(prop in target)) {
        target[prop] = vi.fn(() => () => {});
      }
      return target[prop];
    },
  });
}

function tree() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return (
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <SheetView tabId={TAB_ID} documentId={DOC_ID} />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

const setZoom = () => fakeSheet.setZoom as ReturnType<typeof vi.fn>;

async function mounted() {
  const view = render(tree());
  const grid = view.container.querySelector('[data-sheet-container]');
  if (!grid) throw new Error('no grid container');
  await waitFor(() => expect(fakeSheet.cleanup).not.toHaveBeenCalled());
  // The engine is bound once `initialize` resolves.
  await act(async () => {});
  return { view, grid: grid as HTMLElement };
}

beforeEach(() => {
  fakeSheet = makeFakeSheet();
  localStorage.clear();
});

afterEach(() => {
  localStorage.clear();
});

describe('SheetView zoom', () => {
  it('marks the grid container as the zoom surface', async () => {
    const { grid } = await mounted();
    expect(grid.hasAttribute('data-zoom-surface')).toBe(true);
  });

  it('zooms the grid, not the page, on ctrl+wheel and flashes the level', async () => {
    const { grid } = await mounted();
    const wheel = new WheelEvent('wheel', {
      deltaY: -10,
      ctrlKey: true,
      clientX: 320,
      clientY: 240,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      grid.dispatchEvent(wheel);
    });

    expect(wheel.defaultPrevented).toBe(true);
    const [level, anchor] = setZoom().mock.calls.at(-1)!;
    expect(level).toBeGreaterThan(1);
    expect(anchor).toEqual({ clientX: 320, clientY: 240 });
    expect(screen.getByRole('status').textContent).toMatch(/^Zoom 1\d\d%$/);
  });

  it('zooms the grid on ctrl+wheel over an object drawn above it', async () => {
    await mounted();
    // Charts, images and the cell popovers are siblings of the grid
    // container, laid over it in the same surface box (the readout's).
    const surface = screen.getByRole('status').parentElement!;
    const chart = document.createElement('div');
    surface.appendChild(chart);
    const wheel = new WheelEvent('wheel', {
      deltaY: -10,
      ctrlKey: true,
      clientX: 320,
      clientY: 240,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      chart.dispatchEvent(wheel);
    });

    expect(wheel.defaultPrevented).toBe(true);
    expect(setZoom().mock.calls.at(-1)?.[1]).toEqual({
      clientX: 320,
      clientY: 240,
    });
  });

  it('steps the zoom with Mod+=', async () => {
    await mounted();
    act(() => {
      fireEvent.keyDown(window, { key: '=', code: 'Equal', ctrlKey: true });
    });
    expect(setZoom()).toHaveBeenLastCalledWith(1.25);
  });

  it('brings back the level this viewer left the sheet at', async () => {
    localStorage.setItem(zoomStorageKey('sheet', DOC_ID, 'desktop'), '1.5');
    await mounted();
    expect(setZoom()).toHaveBeenCalledWith(1.5);
  });
});
