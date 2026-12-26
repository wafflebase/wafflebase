/**
 * The datasource result grid zooms like a sheet tab (F2): ctrl/⌘+wheel and
 * `Mod+=` zoom the grid, never the page, while the SQL editor keeps the
 * browser's own keys.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@yorkie-js/react', () => ({
  useDocument: () => ({
    doc: { getRoot: () => ({ tabs: { t1: { query: '' } } }), update: vi.fn() },
    loading: false,
    error: undefined,
  }),
}));
vi.mock('@/components/theme-provider', () => ({
  useTheme: () => ({ resolvedTheme: 'light' }),
}));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => isMobile }));
vi.mock('@wafflebase/sheets', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@wafflebase/sheets')>()),
  initialize: async (...args: unknown[]) => {
    initialize(...args);
    return fakeSheet;
  },
}));

import { DataSourceView } from './datasource-view';

let zoom = 1;
let isMobile = false;
const initialize = vi.fn();
const fakeSheet = {
  cleanup: vi.fn(),
  setMobileMode: vi.fn(async () => {}),
  getZoom: () => zoom,
  setZoom: vi.fn((level: number) => {
    zoom = Math.min(2, Math.max(0.5, level));
  }),
};

const isApple = /Mac|iPhone|iPad/.test(navigator.platform);
const mod = isApple ? { metaKey: true } : { ctrlKey: true };

async function mounted() {
  const view = render(<DataSourceView tabId="t1" />);
  const grid = view.container.querySelector<HTMLElement>('[data-zoom-surface]');
  if (!grid) throw new Error('no zoom surface');
  await act(async () => {});
  return grid;
}

beforeEach(() => {
  zoom = 1;
  isMobile = false;
  initialize.mockClear();
  fakeSheet.setZoom.mockClear();
});

describe('DataSourceView on a phone', () => {
  it('hides the formula bar, and shows it again when unfolded', async () => {
    isMobile = true;
    const view = render(<DataSourceView tabId="t1" />);
    await act(async () => {});
    expect(initialize.mock.lastCall?.[1]).toMatchObject({
      hideFormulaBar: true,
      showMobileHandles: true,
    });

    isMobile = false;
    view.rerender(<DataSourceView tabId="t1" />);
    expect(fakeSheet.setMobileMode).toHaveBeenLastCalledWith(false);
  });
});

describe('DataSourceView zoom', () => {
  it('zooms the result grid on ctrl+wheel instead of the page', async () => {
    const grid = await mounted();
    const e = new WheelEvent('wheel', {
      deltaY: -10,
      ctrlKey: true,
      cancelable: true,
      bubbles: true,
    });
    act(() => {
      grid.dispatchEvent(e);
    });
    expect(e.defaultPrevented).toBe(true);
    expect(zoom).toBeGreaterThan(1);
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(/%/),
    );
  });

  it('steps the grid on Mod+= but leaves the SQL editor to the browser', async () => {
    await mounted();
    act(() => {
      fireEvent.keyDown(window, { key: '=', code: 'Equal', ...mod });
    });
    await waitFor(() => expect(zoom).toBe(1.25));

    const sql = screen.getByLabelText('SQL query');
    const e = new KeyboardEvent('keydown', {
      key: '=',
      code: 'Equal',
      bubbles: true,
      cancelable: true,
      ...mod,
    });
    sql.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(false);
    expect(zoom).toBe(1.25);
  });
});
