import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RevisionPreview, RevisionPreviewOverlay } from '../revision-preview';
import { firstWorksheetTabId } from '../first-worksheet-tab';
import { setPreviewLoadingId, usePreviewLoadingId } from '../preview-loading';

const getRevision = vi.fn();
const listRevisions = vi.fn().mockResolvedValue([]);
const createRevision = vi.fn().mockResolvedValue({ id: 'safety' });
const restoreRevision = vi.fn().mockResolvedValue(undefined);
vi.mock('@yorkie-js/react', () => ({
  useRevisions: () => ({
    getRevision,
    listRevisions,
    createRevision,
    restoreRevision,
  }),
}));

// A real `SpreadsheetDocument` (`{tabs, tabOrder, sheets}` — the brief's own
// `{"worksheets":{}}` sketch was a different, nonexistent shape, so that
// version of this fixture never reached `SheetPreview`'s mount effect at
// all: `doc.tabOrder` was `undefined`, so the `if (!container || !worksheet)
// return` guard fired before `MemStore.load`/`initializeSheet` ever ran).
// Cells are keyed by `rowId|colId` axis-ID pairs, not by A1 notation — that
// is how every worksheet (Mem- and Yorkie-backed alike) actually stores
// cells (`createWorksheetCellKey`, `packages/sheets/src/model/workbook/
// worksheet-record.ts`), and `MemStore.load`'s `getWorksheetEntries` call
// resolves exactly that format via `rowOrder`/`colOrder`.
const worksheet = {
  cells: { 'r1|c1': { v: '1' }, 'r1|c2': { v: '2' } },
  rowOrder: ['r1'],
  colOrder: ['c1', 'c2'],
  nextRowId: 2,
  nextColId: 3,
  rowHeights: {},
  colWidths: {},
  colStyles: {},
  rowStyles: {},
  conditionalFormats: [],
  dataValidations: [],
  merges: {},
  charts: {},
  images: {},
  comments: {},
  frozenRows: 0,
  frozenCols: 0,
};

const SHEET_SNAPSHOT = JSON.stringify({
  tabs: { 'tab-1': { id: 'tab-1', name: 'Sheet1', type: 'sheet' } },
  tabOrder: ['tab-1'],
  sheets: { 'tab-1': worksheet },
});

/**
 * Every tab is external, so no tab has a `sheets` entry to render.
 *
 * Doubles as the snapshot for every test below that is about the preview
 * *shell* (keyboard containment, restore reporting) rather than its content:
 * it exercises the whole load-and-parse path but stops short of mounting a
 * Canvas engine, which jsdom cannot paint — `HTMLCanvasElement.getContext`
 * returns null, and the sheets renderer's next animation frame then rejects
 * after the test that started it has already finished.
 */
const EXTERNAL_ONLY_SNAPSHOT = JSON.stringify({
  tabs: {
    'tab-1': { id: 'tab-1', name: 'Postgres', type: 'datasource' },
    'tab-2': { id: 'tab-2', name: 'Iceberg', type: 'lakehouse' },
  },
  tabOrder: ['tab-1', 'tab-2'],
  sheets: {},
});

/**
 * A three-slide deck. Only `slides[].id` is read by the banner's prev/next
 * control; the Canvas engine that would consume the rest never mounts here
 * (jsdom's `HTMLCanvasElement.getContext` returns null, and
 * `SlidesEditorImpl`'s constructor throws on that — caught by
 * `SlidesPreview`'s own try/catch, which is why this still renders).
 */
const THREE_SLIDE_SNAPSHOT = JSON.stringify({
  meta: { title: 'Deck', themeId: 't', masterId: 'm' },
  themes: [],
  masters: [],
  layouts: [],
  slides: [
    { id: 's1', layoutId: 'l', elements: [] },
    { id: 's2', layoutId: 'l', elements: [] },
    { id: 's3', layoutId: 'l', elements: [] },
  ],
});

const ONE_SLIDE_SNAPSHOT = JSON.stringify({
  meta: { title: 'Deck', themeId: 't', masterId: 'm' },
  themes: [],
  masters: [],
  layouts: [],
  slides: [{ id: 's1', layoutId: 'l', elements: [] }],
});

/** Stands in for the `HistoryPanel` that reads the same module store. */
function LoadingProbe() {
  const id = usePreviewLoadingId();
  return <span data-testid="loading-probe">{id ?? 'none'}</span>;
}

/**
 * The probe has to outlive the overlay, because the behavior under test is
 * what the *panel* sees after the preview is gone — so it cannot be a child
 * of the tree the unmount tears down. Toggling `open` on a shared parent is
 * what gives the overlay its own mount lifetime with the probe still up.
 */
function PreviewHarness({
  open,
  revisionId = 'r1',
}: {
  open: boolean;
  revisionId?: string;
}) {
  return (
    <>
      <LoadingProbe />
      {open && (
        <RevisionPreview
          revisionId={revisionId}
          type="sheet"
          onRestore={vi.fn()}
          onBack={vi.fn()}
        />
      )}
    </>
  );
}

/** A `getRevision` that stays in flight until the returned settler is called. */
function pendingRevision() {
  let settle: (revision: unknown) => void = () => {};
  getRevision.mockReturnValue(
    new Promise((resolve) => {
      settle = resolve;
    }),
  );
  return (snapshot: string) =>
    settle({
      id: 'r1',
      label: 'v1',
      description: '',
      createdAt: new Date('2026-09-02T10:00:00Z'),
      snapshot,
    });
}

function resolveWith(snapshot: string) {
  getRevision.mockResolvedValue({
    id: 'r1',
    label: 'v1',
    description: '',
    createdAt: new Date('2026-09-02T10:00:00Z'),
    snapshot,
  });
}

afterEach(() => {
  // `preview-loading.ts` is a module global shared by every test in this
  // file. Without this reset, a test that asserts the id *is* published is
  // only non-vacuous by accident of ordering, and a leaked id from one test
  // silently satisfies the next.
  setPreviewLoadingId(null);
  vi.clearAllMocks();
  listRevisions.mockResolvedValue([]);
  createRevision.mockResolvedValue({ id: 'safety' });
  restoreRevision.mockResolvedValue(undefined);
});

describe('RevisionPreview', () => {
  it('announces that this is a past version, with its time', async () => {
    resolveWith(SHEET_SNAPSHOT);
    render(
      <RevisionPreview revisionId="r1" type="sheet" onRestore={vi.fn()} onBack={vi.fn()} />,
    );
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(/Viewing/),
    );
    expect(screen.getByRole('button', { name: /back/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /restore/i })).toBeInTheDocument();
  });

  // The banner used to render under `{meta && …}`, so until `getRevision`
  // resolved the overlay was an empty rectangle over the editor: no spinner,
  // and no "Back to current version", which is the only exit a preview has.
  // Snapshots grow with the document, so the gap was longest on exactly the
  // documents history matters most for (#1093).
  it('shows a loading banner with a working exit before the snapshot arrives', async () => {
    let settle: (revision: unknown) => void = () => {};
    getRevision.mockReturnValue(
      new Promise((resolve) => {
        settle = resolve;
      }),
    );
    render(
      <RevisionPreview revisionId="r1" type="sheet" onRestore={vi.fn()} onBack={vi.fn()} />,
    );

    const banner = screen.getByRole('status');
    expect(banner).toHaveTextContent(/Loading version…/);
    expect(banner).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByTestId('revision-preview-skeleton')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /back to current version/i }),
    ).toBeEnabled();
    // Nothing to restore *to* until the fetch lands.
    expect(
      screen.getByRole('button', { name: /restore this version/i }),
    ).toBeDisabled();

    await act(async () => {
      settle({
        id: 'r1',
        label: 'v1',
        description: '',
        createdAt: new Date('2026-09-02T10:00:00Z'),
        snapshot: EXTERNAL_ONLY_SNAPSHOT,
      });
    });

    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(/Viewing/),
    );
    expect(screen.getByRole('status')).not.toHaveAttribute('aria-busy');
    expect(
      screen.queryByTestId('revision-preview-skeleton'),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /restore this version/i }),
    ).toBeEnabled();
  });

  // The `HistoryPanel` is a sibling of this overlay, so the row the user
  // clicked learns about the fetch only through the module store.
  it('publishes the fetching revision to the history panel, and clears it', async () => {
    const settle = pendingRevision();
    render(<PreviewHarness open />);

    expect(screen.getByTestId('loading-probe')).toHaveTextContent('r1');

    await act(async () => {
      settle(EXTERNAL_ONLY_SNAPSHOT);
    });

    await waitFor(() =>
      expect(screen.getByTestId('loading-probe')).toHaveTextContent('none'),
    );
  });

  // The other half of the same contract, and the one with no second chance:
  // the fetch is still running when the overlay goes away, so nothing later
  // in its own lifecycle will clear the id. Only the load effect's cleanup
  // does — and without it the row the user clicked is left permanently
  // `aria-busy` with its Preview button disabled, i.e. a version they can no
  // longer open, for as long as the page lives.
  it('clears the loading id when the overlay unmounts mid-fetch', async () => {
    const settle = pendingRevision();
    const { rerender } = render(<PreviewHarness open />);

    expect(screen.getByTestId('loading-probe')).toHaveTextContent('r1');

    rerender(<PreviewHarness open={false} />);

    await waitFor(() =>
      expect(screen.getByTestId('loading-probe')).toHaveTextContent('none'),
    );

    // The in-flight fetch still lands afterwards; it must not resurrect the
    // spinner on a panel whose preview is already gone.
    await act(async () => {
      settle(EXTERNAL_ONLY_SNAPSHOT);
    });
    expect(screen.getByTestId('loading-probe')).toHaveTextContent('none');
  });

  // The `if (!cancelled)` guard on the shared `.finally()`. A fetch that
  // settles after the preview has moved on to another revision must not
  // clear the id the *current* load published, or the panel stops spinning
  // the row that is actually still loading.
  it('lets a stale fetch settle without clearing the current load', async () => {
    const settleFirst = pendingRevision();
    const { rerender } = render(<PreviewHarness open revisionId="r1" />);
    expect(screen.getByTestId('loading-probe')).toHaveTextContent('r1');

    pendingRevision();
    rerender(<PreviewHarness open revisionId="r2" />);
    await waitFor(() =>
      expect(screen.getByTestId('loading-probe')).toHaveTextContent('r2'),
    );

    await act(async () => {
      settleFirst(EXTERNAL_ONLY_SNAPSHOT);
    });
    expect(screen.getByTestId('loading-probe')).toHaveTextContent('r2');
  });

  // The loading state is "no metadata *and* no error", so a rejected fetch
  // has to end it — a spinner that never stops is the same blank screen with
  // extra steps. The *panel* beside the overlay learns that only through the
  // shared module store, so the rejection path has to clear that too: a row
  // left `aria-busy` with its Preview button disabled is a version the user
  // can no longer open.
  it('reports a failed fetch instead of spinning forever', async () => {
    getRevision.mockRejectedValue(new Error('network down'));
    render(<PreviewHarness open />);

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        "Couldn't load this version. Check your connection and pick it again from the list.",
      ),
    );
    // The rejection's own text is developer text, not a sentence for a reader.
    expect(screen.getByRole('alert')).not.toHaveTextContent(/network down/i);
    expect(screen.getByRole('status')).not.toHaveAttribute('aria-busy');
    expect(screen.getByRole('status')).not.toHaveTextContent(/Loading version/);
    expect(
      screen.queryByTestId('revision-preview-skeleton'),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /back to current version/i }),
    ).toBeEnabled();
    expect(screen.getByTestId('loading-probe')).toHaveTextContent('none');
    // Ending the spinner must not hand the user a Restore button. The
    // preview *is* the confirmation (there is no second confirm dialog), and
    // a failed fetch showed them nothing — so restoring from here would be a
    // blind write to their document. Gating the button on `isLoading` alone
    // enabled it exactly here, since a rejection clears the spinner without
    // ever producing a revision.
    expect(
      screen.getByRole('button', { name: /restore this version/i }),
    ).toBeDisabled();
    // And the banner says which state it is in rather than sitting empty.
    expect(screen.getByRole('status')).toHaveTextContent(
      /could not be loaded/i,
    );
  });

  // The other side of that gate: a snapshot that *arrived* but this build
  // cannot parse keeps Restore enabled. The version was identified in the
  // banner and the restore runs server-side, so our parser's opinion of the
  // bytes is not a reason to refuse it.
  it('keeps Restore enabled when the snapshot arrived but would not parse', async () => {
    getRevision.mockResolvedValue({
      id: 'r2', label: 'v2', description: '', createdAt: new Date('2026-09-02T10:00:00Z'),
      snapshot: '{"content":Tree({"type":"doc"})}',
    });
    render(
      <RevisionPreview revisionId="r2" type="sheet" onRestore={vi.fn()} onBack={vi.fn()} />,
    );

    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(/Viewing/),
    );
    expect(
      screen.getByRole('button', { name: /restore this version/i }),
    ).toBeEnabled();
  });

  // A snapshot this build cannot parse must say so. Rendering an empty
  // document would read as "this version was blank".
  it('reports an unreadable snapshot instead of rendering an empty document', async () => {
    getRevision.mockResolvedValue({
      id: 'r2', label: 'v2', description: '', createdAt: new Date(),
      snapshot: '{"content":Tree({"type":"doc","children":[{"type":"block","children":[{"type":"inline","children":[{"type":"text","value":"a"}]}]}]})}',
    });
    render(
      <RevisionPreview revisionId="r2" type="sheet" onRestore={vi.fn()} onBack={vi.fn()} />,
    );
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
  });

  // Same rule, one step further in: the snapshot parsed fine, but nothing in
  // it can be rendered. Silence would still read as "this version was blank".
  it('says so when no tab in the version has a worksheet to render', async () => {
    resolveWith(EXTERNAL_ONLY_SNAPSHOT);
    render(
      <RevisionPreview revisionId="r1" type="sheet" onRestore={vi.fn()} onBack={vi.fn()} />,
    );
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(/no sheet to show/i),
    );
  });

  // The last step in: the snapshot parsed and there *was* something to
  // render, but the engine refused to mount it. That used to go to
  // `console.error` and leave an empty container — which is exactly how a
  // slides deck whose every integer was a YSON wrapper reached a user as a
  // solid dark rectangle instead of an error.
  //
  // jsdom supplies the failure for free: `HTMLCanvasElement.getContext`
  // returns null and `SlidesEditorImpl`'s constructor throws on that.
  it('reports a canvas mount failure instead of leaving a blank surface', async () => {
    resolveWith(ONE_SLIDE_SNAPSHOT);
    render(
      <RevisionPreview revisionId="r1" type="slides" onRestore={vi.fn()} onBack={vi.fn()} />,
    );
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        /Couldn't show this version's slide/i,
      ),
    );
  });

  it('reports a board canvas mount failure the same way', async () => {
    resolveWith(JSON.stringify({ meta: { title: 'B' }, elements: [] }));
    render(
      <RevisionPreview revisionId="r1" type="board" onRestore={vi.fn()} onBack={vi.fn()} />,
    );
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        /Couldn't show this version's canvas/i,
      ),
    );
  });
});

// The preview mounts ONE canvas and the thumbnail rail lives in
// `SlidesView`, which the overlay hides; `readOnly: true` skips
// `attachInteractions()` and the keyboard suppressor blocks the arrow keys
// anyway. Without a control in the banner a 30-slide deck previewed as
// slide 1 and the other 29 were unreachable.
describe('RevisionPreview slide navigation', () => {
  it('offers prev/next with a position indicator for a multi-slide deck', async () => {
    resolveWith(THREE_SLIDE_SNAPSHOT);
    render(
      <RevisionPreview revisionId="r1" type="slides" onRestore={vi.fn()} onBack={vi.fn()} />,
    );
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(/Viewing/),
    );

    expect(screen.getByLabelText('Slide position')).toHaveTextContent('1 / 3');
    expect(screen.getByRole('button', { name: 'Previous slide' })).toBeDisabled();

    await userEvent.click(screen.getByRole('button', { name: 'Next slide' }));
    expect(screen.getByLabelText('Slide position')).toHaveTextContent('2 / 3');

    await userEvent.click(screen.getByRole('button', { name: 'Next slide' }));
    expect(screen.getByLabelText('Slide position')).toHaveTextContent('3 / 3');
    expect(screen.getByRole('button', { name: 'Next slide' })).toBeDisabled();

    await userEvent.click(screen.getByRole('button', { name: 'Previous slide' }));
    expect(screen.getByLabelText('Slide position')).toHaveTextContent('2 / 3');
  });

  it('shows no navigation for a single-slide deck', async () => {
    resolveWith(ONE_SLIDE_SNAPSHOT);
    render(
      <RevisionPreview revisionId="r1" type="slides" onRestore={vi.fn()} onBack={vi.fn()} />,
    );
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(/Viewing/),
    );
    expect(screen.queryByRole('button', { name: 'Next slide' })).not.toBeInTheDocument();
  });

  // Board renders as one synthetic slide, so a rail would be noise.
  it('shows no navigation for a board', async () => {
    resolveWith('{"meta":{"title":"Board"},"elements":[]}');
    render(
      <RevisionPreview revisionId="r1" type="board" onRestore={vi.fn()} onBack={vi.fn()} />,
    );
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(/Viewing/),
    );
    expect(screen.queryByRole('button', { name: 'Next slide' })).not.toBeInTheDocument();
  });

  // Switching to a shorter revision must not leave the index past its end.
  it('returns to the first slide when the revision changes', async () => {
    resolveWith(THREE_SLIDE_SNAPSHOT);
    const { rerender } = render(
      <RevisionPreview revisionId="r1" type="slides" onRestore={vi.fn()} onBack={vi.fn()} />,
    );
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(/Viewing/),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Next slide' }));
    expect(screen.getByLabelText('Slide position')).toHaveTextContent('2 / 3');

    resolveWith(THREE_SLIDE_SNAPSHOT);
    rerender(
      <RevisionPreview revisionId="r2" type="slides" onRestore={vi.fn()} onBack={vi.fn()} />,
    );
    await waitFor(() =>
      expect(screen.getByLabelText('Slide position')).toHaveTextContent('1 / 3'),
    );
  });
});

// The overlay is a *sibling* of the live editor, which stays mounted and
// keeps its `document`-level keydown listener (worksheet.ts:2649,
// editor.ts:2803). Without suppression, Cmd+Z with a preview open undoes a
// real change in the live document and Delete deletes the live selection.
describe('RevisionPreview keyboard containment', () => {
  it('keeps keystrokes away from document-level listeners in both phases', async () => {
    const bubble = vi.fn();
    // Registered *before* the preview mounts, exactly as the live editor's
    // is — a listener we cannot outrun by registration order. `window` in
    // the capture phase is upstream of `document` in either phase, which is
    // what makes both of these unreachable.
    const capture = vi.fn();
    document.addEventListener('keydown', bubble);
    document.addEventListener('keydown', capture, true);

    try {
      resolveWith(EXTERNAL_ONLY_SNAPSHOT);
      render(
        <RevisionPreview revisionId="r1" type="sheet" onRestore={vi.fn()} onBack={vi.fn()} />,
      );
      await waitFor(() =>
        expect(screen.getByRole('status')).toHaveTextContent(/Viewing/),
      );

      // Nothing focused inside the overlay...
      fireEvent.keyDown(document.body, { key: 'z', metaKey: true });
      // ...and a focused control inside it (the sheets engine's
      // `isExternalInput` guard lets a focused <button> through).
      fireEvent.keyDown(screen.getByRole('button', { name: /back/i }), {
        key: 'Delete',
      });

      expect(bubble).not.toHaveBeenCalled();
      expect(capture).not.toHaveBeenCalled();
    } finally {
      document.removeEventListener('keydown', bubble);
      document.removeEventListener('keydown', capture, true);
    }
  });

  it('moves focus into the overlay so the next keystroke lands there', async () => {
    resolveWith(EXTERNAL_ONLY_SNAPSHOT);
    const { container } = render(
      <RevisionPreview revisionId="r1" type="sheet" onRestore={vi.fn()} onBack={vi.fn()} />,
    );
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(/Viewing/),
    );
    expect(document.activeElement).toBe(container.firstChild);
  });

  // Escape closes the preview — the innermost surface — and stops there, so
  // the history panel beside it does not close on the same press.
  it('closes on Escape without letting it reach the panel', async () => {
    const bubble = vi.fn();
    const onBack = vi.fn();
    document.addEventListener('keydown', bubble);
    try {
      resolveWith(EXTERNAL_ONLY_SNAPSHOT);
      render(
        <RevisionPreview revisionId="r1" type="sheet" onRestore={vi.fn()} onBack={onBack} />,
      );
      await waitFor(() =>
        expect(screen.getByRole('status')).toHaveTextContent(/Viewing/),
      );
      fireEvent.keyDown(document.body, { key: 'Escape' });
      expect(onBack).toHaveBeenCalledTimes(1);
      expect(bubble).not.toHaveBeenCalled();
    } finally {
      document.removeEventListener('keydown', bubble);
    }
  });

  // The panel's restore confirmation and any open menu dismiss themselves.
  it('leaves an Escape aimed at a dialog or an IME composition alone', async () => {
    const bubble = vi.fn();
    const onBack = vi.fn();
    document.addEventListener('keydown', bubble);
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'alertdialog');
    const inside = document.createElement('button');
    dialog.appendChild(inside);
    document.body.appendChild(dialog);
    try {
      resolveWith(EXTERNAL_ONLY_SNAPSHOT);
      render(
        <RevisionPreview revisionId="r1" type="sheet" onRestore={vi.fn()} onBack={onBack} />,
      );
      await waitFor(() =>
        expect(screen.getByRole('status')).toHaveTextContent(/Viewing/),
      );
      fireEvent.keyDown(inside, { key: 'Escape' });
      fireEvent.keyDown(document.body, { key: 'Escape', isComposing: true });
      expect(onBack).not.toHaveBeenCalled();
      expect(bubble).toHaveBeenCalledTimes(2);
    } finally {
      dialog.remove();
      document.removeEventListener('keydown', bubble);
    }
  });

  it('stops suppressing once the preview closes', async () => {
    const bubble = vi.fn();
    document.addEventListener('keydown', bubble);
    try {
      resolveWith(EXTERNAL_ONLY_SNAPSHOT);
      const { unmount } = render(
        <RevisionPreview revisionId="r1" type="sheet" onRestore={vi.fn()} onBack={vi.fn()} />,
      );
      await waitFor(() =>
        expect(screen.getByRole('status')).toHaveTextContent(/Viewing/),
      );
      unmount();
      fireEvent.keyDown(document.body, { key: 'z', metaKey: true });
      expect(bubble).toHaveBeenCalledTimes(1);
    } finally {
      document.removeEventListener('keydown', bubble);
    }
  });
});

describe('RevisionPreviewOverlay', () => {
  it('reports a failed restore instead of closing on it', async () => {
    resolveWith(EXTERNAL_ONLY_SNAPSHOT);
    restoreRevision.mockRejectedValue(new Error('permission denied'));
    const onClose = vi.fn();
    render(
      <RevisionPreviewOverlay
        revisionId="r1"
        type="sheet"
        userId={42}
        onClose={onClose}
      />,
    );
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(/Viewing/),
    );

    await userEvent.click(
      screen.getByRole('button', { name: /restore this version/i }),
    );

    await waitFor(() =>
      expect(
        screen.getByText(
          "Couldn't restore this version. Check your connection and try again.",
        ),
      ).toBeInTheDocument(),
    );
    expect(screen.queryByText(/permission denied/i)).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes once the restore succeeds', async () => {
    resolveWith(EXTERNAL_ONLY_SNAPSHOT);
    const onClose = vi.fn();
    render(
      <RevisionPreviewOverlay
        revisionId="r1"
        type="sheet"
        userId={42}
        onClose={onClose}
      />,
    );
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(/Viewing/),
    );
    await userEvent.click(
      screen.getByRole('button', { name: /restore this version/i }),
    );
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(restoreRevision).toHaveBeenCalled();
  });
});

describe('firstWorksheetTabId', () => {
  // Datasource and lakehouse tabs occupy a `tabOrder` slot without a
  // `sheets` entry, so `tabOrder[0]` is not necessarily renderable.
  it('skips leading tabs that have no worksheet', () => {
    expect(
      firstWorksheetTabId({
        tabs: {
          ds: { id: 'ds', name: 'Postgres', type: 'datasource' },
          s1: { id: 's1', name: 'Sheet1', type: 'sheet' },
        },
        tabOrder: ['ds', 's1'],
        sheets: { s1: worksheet },
      } as never),
    ).toBe('s1');
  });

  it('returns undefined when no tab has one', () => {
    expect(
      firstWorksheetTabId({
        tabs: { ds: { id: 'ds', name: 'Postgres', type: 'datasource' } },
        tabOrder: ['ds'],
        sheets: {},
      } as never),
    ).toBeUndefined();
  });
});
