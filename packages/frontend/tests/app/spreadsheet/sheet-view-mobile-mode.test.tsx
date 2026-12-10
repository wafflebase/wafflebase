/**
 * Executable coverage for `SheetView` following `useIsMobile()` live.
 *
 * A foldable phone crosses the phone breakpoint on every fold. The engine used
 * to read the phone options once at mount, so unfolding left the formula bar
 * hidden and the double-tap routed to a `MobileEditPanel` that no longer
 * rendered — cell editing by double-tap did nothing. The view now flips the
 * mounted engine with `setMobileMode` / `setMobileEditCallback` instead of
 * remounting it, and commits a draft the panel was holding.
 *
 * The engine is stubbed (it owns a canvas jsdom does not implement); the
 * test keeps the callbacks `SheetView` hands it.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@yorkie-js/react', () => ({
  useDocument: () => ({ doc: fakeDoc, loading: false, error: undefined }),
}));
vi.mock('@/components/theme-provider', () => ({
  useTheme: () => ({ resolvedTheme: 'light' }),
}));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => isMobile }));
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
  initialize: (...args: unknown[]) => {
    initializeCalls.push(args);
    return Promise.resolve(fakeSheet);
  },
}));

import { TooltipProvider } from '@/components/ui/tooltip';

import { SheetView } from '@/app/spreadsheet/sheet-view';

const TAB_ID = 't1';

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

let isMobile = true;
let initializeCalls: unknown[][] = [];
let fakeSheet: Record<string, unknown>;
type MobileEditCallback = ((cellRef: string, value: string) => void) | null;
let mobileEditCallback: MobileEditCallback = null;

function makeFakeSheet(): Record<string, unknown> {
  const base: Record<string, unknown> = {
    publishSelection: vi.fn(),
    cleanup: vi.fn(),
    commitExternalEdit: vi.fn(async () => {}),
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
    setMobileEditCallback: vi.fn((cb: MobileEditCallback) => {
      mobileEditCallback = cb;
    }),
  };
  return new Proxy(base, {
    get(target, prop) {
      // `initialize` resolves with this object, so a synthesized `then` would
      // be treated as a thenable and hang the promise forever.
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

function tree(strict = false, previewing = false) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const view = (
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <SheetView tabId={TAB_ID} previewing={previewing} />
      </TooltipProvider>
    </QueryClientProvider>
  );
  return strict ? <StrictMode>{view}</StrictMode> : view;
}

async function mountSheet(strict = false) {
  let previewing = false;
  const view = render(tree(strict, previewing));
  await waitFor(() => expect(fakeSheet.publishSelection).toHaveBeenCalled());
  const fold = (mobile: boolean) => {
    isMobile = mobile;
    act(() => view.rerender(tree(strict, previewing)));
  };
  const preview = (next: boolean) => {
    previewing = next;
    act(() => view.rerender(tree(strict, previewing)));
  };
  return { ...view, fold, preview };
}

beforeEach(() => {
  isMobile = true;
  initializeCalls = [];
  mobileEditCallback = null;
  fakeSheet = makeFakeSheet();
});

describe('SheetView mobile mode follows the viewport', () => {
  it('flips the mounted engine instead of remounting it', async () => {
    const { fold } = await mountSheet();
    expect(fakeSheet.setMobileMode).toHaveBeenLastCalledWith(true);
    expect(mobileEditCallback).toBeTypeOf('function');

    fold(false);

    expect(fakeSheet.setMobileMode).toHaveBeenLastCalledWith(false);
    // Cleared, so a double-click opens the inline editor again.
    expect(mobileEditCallback).toBeNull();

    fold(true);

    expect(fakeSheet.setMobileMode).toHaveBeenLastCalledWith(true);
    expect(mobileEditCallback).toBeTypeOf('function');
    expect(initializeCalls).toHaveLength(1);
    expect(fakeSheet.cleanup).not.toHaveBeenCalled();
  });

  it('commits a draft the mobile panel held when unfolding', async () => {
    const { fold } = await mountSheet();
    act(() => mobileEditCallback!('A1', 'live'));
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Edit cell A1'), '!');

    fold(false);

    expect(fakeSheet.commitExternalEdit).toHaveBeenCalledWith('live!');
    // Folding back must not resurface the committed draft.
    fold(true);
    expect(screen.queryByLabelText('Edit cell A1')).toBeNull();
  });

  // React may call a state updater twice (StrictMode does, in development),
  // so the commit must not live inside one: it would write the draft twice.
  it('commits the draft exactly once under StrictMode', async () => {
    const { fold } = await mountSheet(true);
    act(() => mobileEditCallback!('A1', 'live'));
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Edit cell A1'), '!');

    fold(false);

    expect(fakeSheet.commitExternalEdit).toHaveBeenCalledTimes(1);
    expect(fakeSheet.commitExternalEdit).toHaveBeenCalledWith('live!');
  });

  it('closes an unchanged panel without writing', async () => {
    const { fold } = await mountSheet();
    act(() => mobileEditCallback!('A1', 'live'));

    fold(false);
    fold(true);

    expect(fakeSheet.commitExternalEdit).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('Edit cell A1')).toBeNull();
  });

  // A revision preview withholds the draft; committing it on unfold would
  // write it to the LIVE sheet behind the banner. It is kept instead.
  it('keeps the draft without writing when unfolding under a preview', async () => {
    const { fold, preview } = await mountSheet();
    act(() => mobileEditCallback!('A1', 'live'));
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Edit cell A1'), '!');
    preview(true);

    fold(false);

    expect(fakeSheet.commitExternalEdit).not.toHaveBeenCalled();
    expect(fakeSheet.setMobileMode).toHaveBeenLastCalledWith(false);

    // Held, not discarded: back on a phone with the preview closed, the
    // panel returns.
    fold(true);
    preview(false);
    expect(screen.getByLabelText('Edit cell A1')).toBeInTheDocument();
    expect(fakeSheet.commitExternalEdit).not.toHaveBeenCalled();
  });
});
