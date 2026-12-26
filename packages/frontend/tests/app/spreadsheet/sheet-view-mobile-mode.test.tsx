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
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

import type { ExternalEditor } from '@wafflebase/sheets';
import { TooltipProvider } from '@/components/ui/tooltip';

import { SheetView } from '@/app/spreadsheet/sheet-view';

const TAB_ID = 't1';

const fakeRoot = {
  sheets: {
    [TAB_ID]: {
      rowOrder: [] as string[],
      colOrder: [] as string[],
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
let externalEditor: ExternalEditor | null = null;
let selectionListeners: Array<() => void> = [];

function moveTo(ref: { r: number; c: number }) {
  (fakeSheet.getActiveCell as ReturnType<typeof vi.fn>).mockReturnValue(ref);
  for (const listener of selectionListeners) listener();
}

function makeFakeSheet(): Record<string, unknown> {
  const base: Record<string, unknown> = {
    publishSelection: vi.fn(),
    cleanup: vi.fn(),
    commitExternalEdit: vi.fn(async () => true),
    commitExternalEditAndAdvance: vi.fn(async () => {
      // The engine reports the move before it reopens the panel.
      moveTo({ r: 2, c: 1 });
      mobileEditCallback!('A2', 'below');
      return true;
    }),
    onSelectionChange: vi.fn((cb: () => void) => {
      selectionListeners.push(cb);
      return () => {};
    }),
    setExternalEditor: vi.fn((editor: ExternalEditor | null) => {
      externalEditor = editor;
    }),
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

/** The host's own tab id, which moves on even when it swaps this view out. */
const activeTabIdRef = { current: TAB_ID as string | null };

function tree(strict = false, previewing = false, tabId = TAB_ID) {
  activeTabIdRef.current = tabId;
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const view = (
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <SheetView
          tabId={tabId}
          activeTabIdRef={activeTabIdRef}
          previewing={previewing}
        />
      </TooltipProvider>
    </QueryClientProvider>
  );
  return strict ? <StrictMode>{view}</StrictMode> : view;
}

async function mountSheet(strict = false) {
  let previewing = false;
  let tab = TAB_ID;
  const view = render(tree(strict, previewing));
  await waitFor(() => expect(fakeSheet.publishSelection).toHaveBeenCalled());
  const fold = (mobile: boolean) => {
    isMobile = mobile;
    act(() => view.rerender(tree(strict, previewing, tab)));
  };
  const preview = (next: boolean) => {
    previewing = next;
    act(() => view.rerender(tree(strict, previewing, tab)));
  };
  const switchTab = async (tabId: string) => {
    tab = tabId;
    act(() => view.rerender(tree(strict, previewing, tab)));
    await waitFor(() => expect(initializeCalls).toHaveLength(2));
  };
  return { ...view, fold, preview, switchTab };
}

beforeEach(() => {
  isMobile = true;
  initializeCalls = [];
  mobileEditCallback = null;
  externalEditor = null;
  selectionListeners = [];
  fakeRoot.sheets[TAB_ID].rowOrder = [];
  fakeRoot.sheets[TAB_ID].colOrder = [];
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

    expect(fakeSheet.commitExternalEdit).toHaveBeenCalledWith('live!', {
      r: 1,
      c: 1,
    });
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
    expect(fakeSheet.commitExternalEdit).toHaveBeenCalledWith('live!', {
      r: 1,
      c: 1,
    });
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

describe('SheetView mobile edit panel', () => {
  let mounted: Awaited<ReturnType<typeof mountSheet>>;

  const openAndType = async (text: string) => {
    mounted = await mountSheet();
    (fakeSheet.getActiveCell as ReturnType<typeof vi.fn>).mockReturnValue({
      r: 1,
      c: 1,
    });
    act(() => mobileEditCallback!('A1', ''));
    const field = screen.getByLabelText<HTMLTextAreaElement>('Edit cell A1');
    await userEvent.setup().type(field, text);
    return field;
  };

  it('stays open through a repaint of the same cell', async () => {
    const field = await openAndType('12');
    act(() => moveTo({ r: 1, c: 1 }));
    expect(field).toBeInTheDocument();
    expect(fakeSheet.commitExternalEdit).not.toHaveBeenCalled();
  });

  it('writes the draft to the cell it was opened on, once', async () => {
    const field = await openAndType('12');
    act(() => {
      moveTo({ r: 4, c: 3 });
      moveTo({ r: 4, c: 3 });
    });
    expect(fakeSheet.commitExternalEdit).toHaveBeenCalledTimes(1);
    expect(fakeSheet.commitExternalEdit).toHaveBeenCalledWith('12', {
      r: 1,
      c: 1,
    });
    expect(field).not.toBeInTheDocument();
  });

  it('follows the cell when a collaborator inserts a row above', async () => {
    fakeRoot.sheets[TAB_ID].rowOrder = ['r1', 'r2'];
    fakeRoot.sheets[TAB_ID].colOrder = ['c1'];
    await openAndType('12');
    fakeRoot.sheets[TAB_ID].rowOrder = ['new', 'r1', 'r2'];
    act(() => moveTo({ r: 5, c: 1 }));
    expect(fakeSheet.commitExternalEdit).toHaveBeenCalledWith('12', {
      r: 2,
      c: 1,
    });
  });

  it('follows the cell on a sheet with a sparse axis', async () => {
    const sheet = fakeRoot.sheets[TAB_ID] as Record<string, unknown>;
    const { rowOrder, colOrder } = sheet;
    delete sheet.rowOrder;
    delete sheet.colOrder;
    Object.assign(sheet, { axisVersion: 2, rowAxis: ['ra', 'rb'], colAxis: ['ca'] });
    try {
      await openAndType('12');
      sheet.rowAxis = ['new', 'ra', 'rb'];
      act(() => moveTo({ r: 5, c: 1 }));
      expect(fakeSheet.commitExternalEdit).toHaveBeenCalledWith('12', {
        r: 2,
        c: 1,
      });
    } finally {
      delete sheet.axisVersion;
      delete sheet.rowAxis;
      delete sheet.colAxis;
      Object.assign(sheet, { rowOrder, colOrder });
    }
  });

  const pressReturn = (field: HTMLElement) =>
    act(async () => {
      field.dispatchEvent(
        new InputEvent('beforeinput', {
          inputType: 'insertLineBreak',
          cancelable: true,
        }),
      );
    });

  it('commits to the moved cell on Return', async () => {
    fakeRoot.sheets[TAB_ID].rowOrder = ['r1', 'r2'];
    fakeRoot.sheets[TAB_ID].colOrder = ['c1'];
    const field = await openAndType('12');
    fakeRoot.sheets[TAB_ID].rowOrder = ['new', 'r1', 'r2'];
    await pressReturn(field);
    expect(fakeSheet.commitExternalEditAndAdvance).toHaveBeenCalledWith('12', {
      r: 2,
      c: 1,
    });
  });

  it.each(['moving off it', 'Confirm', 'Return'])(
    'writes nothing once a collaborator deleted the cell: %s',
    async (how) => {
      fakeRoot.sheets[TAB_ID].rowOrder = ['r1', 'r2'];
      fakeRoot.sheets[TAB_ID].colOrder = ['c1'];
      const field = await openAndType('12');
      fakeRoot.sheets[TAB_ID].rowOrder = ['r2'];
      if (how === 'Return') await pressReturn(field);
      else if (how === 'Confirm') {
        await userEvent
          .setup()
          .click(screen.getByRole('button', { name: 'Confirm editing' }));
      } else act(() => moveTo({ r: 5, c: 1 }));
      expect(fakeSheet.commitExternalEdit).not.toHaveBeenCalled();
      expect(fakeSheet.commitExternalEditAndAdvance).not.toHaveBeenCalled();
      expect(field).not.toBeInTheDocument();
    },
  );

  it('moves to the next row on Return with the same field', async () => {
    const field = await openAndType('12');
    await act(async () => {
      field.dispatchEvent(
        new InputEvent('beforeinput', {
          inputType: 'insertLineBreak',
          cancelable: true,
        }),
      );
    });
    expect(fakeSheet.commitExternalEditAndAdvance).toHaveBeenCalledWith('12', {
      r: 1,
      c: 1,
    });
    expect(fakeSheet.commitExternalEdit).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Edit cell A2')).toBe(field);
    expect(field).toHaveValue('below');
  });

  describe('when the tab is switched', () => {
    const sheets = fakeRoot.sheets as Record<string, unknown>;
    beforeEach(() => {
      sheets.t2 = structuredClone(sheets[TAB_ID]);
    });
    afterEach(() => {
      delete sheets.t2;
    });

    // The view stays mounted, and with no axis ids yet a cell is only its
    // place, which the next tab has too.
    it('writes the draft to the tab it was typed on, before leaving it', async () => {
      const field = await openAndType('12');
      const left = fakeSheet;
      fakeSheet = makeFakeSheet();
      await mounted.switchTab('t2');
      expect(field).not.toBeInTheDocument();
      expect(left.commitExternalEdit).toHaveBeenCalledExactlyOnceWith('12', {
        r: 1,
        c: 1,
      });
      expect(
        (left.commitExternalEdit as ReturnType<typeof vi.fn>).mock
          .invocationCallOrder[0],
      ).toBeLessThan(
        (left.cleanup as ReturnType<typeof vi.fn>).mock.invocationCallOrder[0],
      );
      act(() => moveTo({ r: 4, c: 3 }));
      expect(fakeSheet.commitExternalEdit).not.toHaveBeenCalled();
    });

    it('writes nothing under a revision preview', async () => {
      const field = await openAndType('12');
      const left = fakeSheet;
      mounted.preview(true);
      await mounted.switchTab('t2');
      mounted.preview(false);
      expect(left.commitExternalEdit).not.toHaveBeenCalled();
      expect(field).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Edit cell A1')).toBeNull();
    });
  });

  // A datasource or lakehouse tab has a view of its own, so this one unmounts.
  it('writes the draft when the next tab is not a sheet', async () => {
    await openAndType('12');
    activeTabIdRef.current = 'datasource';
    mounted.unmount();
    expect(fakeSheet.commitExternalEdit).toHaveBeenCalledExactlyOnceWith('12', {
      r: 1,
      c: 1,
    });
  });

  it('writes nothing when the view goes away on the same tab', async () => {
    await openAndType('12');
    mounted.unmount();
    expect(fakeSheet.commitExternalEdit).not.toHaveBeenCalled();
  });

  it('writes nothing when the selection moves right after Cancel', async () => {
    const field = await openAndType('12');
    act(() => {
      screen.getByRole('button', { name: 'Cancel editing' }).click();
      // Before React re-renders without the panel.
      moveTo({ r: 4, c: 3 });
    });
    expect(fakeSheet.commitExternalEdit).not.toHaveBeenCalled();
    expect(field).not.toBeInTheDocument();
  });

  it('keeps a rejected value in the panel', async () => {
    const field = await openAndType('12');
    (
      fakeSheet.commitExternalEdit as ReturnType<typeof vi.fn>
    ).mockResolvedValue(false);
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Confirm editing' }));
    expect(field).toBeInTheDocument();
    expect(field).toHaveValue('12');
  });

  it('takes a tapped cell into a formula, past the opening tap', async () => {
    const field = await openAndType('=');
    // The mouse events trailing the double-tap insert nothing.
    expect(externalEditor!.insertReference('B2')).toBe(true);
    expect(field).toHaveValue('=');
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 1000);
    act(() => void expect(externalEditor!.insertReference('B2')).toBe(true));
    expect(field).toHaveValue('=B2');
    now.mockRestore();
    act(() => void screen.getByRole('button', { name: 'Cancel editing' }).click());
    expect(externalEditor).toBeNull();
  });
});

describe('SheetView comment sheet on a phone', () => {
  const ROOT_BOTTOM = 800;
  let sheetTop: number;
  let resized: Set<() => void>;

  beforeEach(() => {
    sheetTop = 500;
    resized = new Set();
    vi.stubGlobal('matchMedia', () => ({
      matches: true,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private cb: () => void) {}
        observe() {
          resized.add(this.cb);
        }
        unobserve() {}
        disconnect() {
          resized.delete(this.cb);
        }
      },
    );
    // jsdom has no layout.
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(
      () => sheetTop,
    );
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      left: 0, top: 0, right: 390, bottom: ROOT_BOTTOM, width: 390, height: ROOT_BOTTOM,
    } as DOMRect);
    const sheet = fakeRoot.sheets[TAB_ID];
    sheet.rowOrder = ['r1'];
    sheet.colOrder = ['c1'];
    sheet.comments = {
      t: {
        id: 't',
        anchor: { rowId: 'r1', colId: 'c1' },
        resolved: false,
        createdAt: 0,
        comments: [
          {
            id: 'c',
            author: { userId: '1', username: 'kim' },
            body: 'Check this',
            createdAt: 0,
          },
        ],
      },
    };
  });

  afterEach(() => {
    fakeRoot.sheets[TAB_ID].comments = {};
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const resize = () => act(() => [...resized].forEach((cb) => cb()));

  it('gives up the room it covers, and keeps the cell above it', async () => {
    const { container } = await mountSheet();
    const room = () =>
      container.querySelector<HTMLElement>('.shrink-0[aria-hidden][style*="height"]');
    expect(room()).toBeNull();

    act(() => moveTo({ r: 1, c: 1 }));
    expect(screen.getByRole('dialog', { name: 'Comments' })).toBeInTheDocument();
    expect(room()).toHaveStyle({ height: '300px' });

    // The keyboard lifts the sheet, and the grid gets shorter.
    sheetTop = 350;
    const reveal = fakeSheet.revealActiveCell as ReturnType<typeof vi.fn>;
    reveal.mockClear();
    resize();
    expect(room()).toHaveStyle({ height: '450px' });
    expect(reveal).toHaveBeenCalled();

    act(() => screen.getByRole('button', { name: 'Close' }).click());
    expect(room()).toBeNull();
    reveal.mockClear();
    resize();
    expect(reveal).not.toHaveBeenCalled();
  });
});
