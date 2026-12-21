import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { act, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Document } from '@yorkie-js/sdk';
import type { ReactNode } from 'react';
import type { YorkieDocsRoot } from '@/types/docs-document';
import type { DocsPresence } from '@/types/users';
import { isMac } from '@/components/text-formatting/platform';
import { createDocsZoomController } from './docs-zoom';
import { TooltipProvider } from '@/components/ui/tooltip';

/**
 * DocsView's host-bound keys: Mod+/ follows the shared sheet rule (skip
 * handled events, never open over another dialog), and Mod+G from the
 * editor opens the find bar. (Stub adapted from `docs-view-zoom.test.tsx`.)
 *
 * Originally: `DocsView` is the docs zoom surface (docs/design/document-zoom.md): the
 * kit's shortcuts work from the engine's IME textarea (which marks itself
 * `data-zoom-surface`) but not from the view's own inputs, the editor
 * container keeps one-finger scrolling
 * native while leaving a two-finger pinch to the document (finding F14 —
 * a phone pinch must zoom content, not the page chrome), drives the
 * engine from the controller, and announces gesture / shortcut zooms.
 */

const setZoomCalls: unknown[][] = [];
const editorCallbacks: Record<string, (...args: unknown[]) => void> = {};

vi.mock('@/components/theme-provider', () => ({
  useTheme: () => ({ resolvedTheme: 'light' }),
}));

vi.mock('@/api/auth', () => ({
  fetchMeOptional: async () => null,
}));

let mockDoc: Document<YorkieDocsRoot, DocsPresence> | undefined;

vi.mock('@yorkie-js/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@yorkie-js/react')>();
  return {
    ...actual,
    Tree: actual.Tree,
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

/** Same shape as `docs-view-readonly.test.tsx`'s stub, plus the zoom API. */
function makeEditorStub(): unknown {
  const named: Record<string, unknown> = {
    dispose: () => {},
    getDoc: () => ({ document: { blocks: [] } }),
    getPeerCursorPixels: () => [],
    getActiveSelection: () => null,
    getLinkAtCursor: () => undefined,
    getCursorScreenRect: () => null,
    getCommentMarkerAt: () => undefined,
    getTableMergeContext: () => null,
    isInTable: () => false,
    isComposing: () => false,
    getSpellErrorAt: () => undefined,
    getSpellSuggestions: async () => [],
    positionAtClientPoint: () => null,
    setZoom: (...args: unknown[]) => {
      setZoomCalls.push(args);
    },
    getFitScale: () => 0.75,
    onFitScaleChange: () => () => {},
    onFindStepRequest: (cb: (...args: unknown[]) => void) => {
      editorCallbacks.findStep = cb;
    },
  };
  return new Proxy(named, {
    get(target, prop) {
      if (typeof prop === 'symbol' || prop === 'then') return undefined;
      if (prop in target) return target[prop as string];
      return () => {};
    },
  });
}

vi.mock('@wafflebase/docs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@wafflebase/docs')>();
  return {
    ...actual,
    initialize: () => makeEditorStub(),
  };
});

import { DocsView } from './docs-view';

let client: QueryClient;

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <MemoryRouter>{children}</MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  document.body.innerHTML = '';
  client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  mockDoc = new Document<YorkieDocsRoot, DocsPresence>('docs-shortcuts');
  mockDoc.setActor('000000000000000000000001');
});

const MOD = { ctrlKey: !isMac, metaKey: isMac };

function renderView() {
  return render(
    <Wrapper>
      <DocsView zoom={createDocsZoomController(false)} />
    </Wrapper>,
  );
}

function pressHelp(target: EventTarget = document.body) {
  act(() => {
    target.dispatchEvent(
      new KeyboardEvent('keydown', { key: '/', code: 'Slash', ...MOD, bubbles: true, cancelable: true }),
    );
  });
}

describe('DocsView Mod+/', () => {
  it('opens the shortcut sheet', () => {
    renderView();
    pressHelp();
    expect(screen.queryAllByRole('dialog')).toHaveLength(1);
  });

  it('leaves an event something else already handled', () => {
    renderView();
    const claim = (e: Event) => e.preventDefault();
    document.addEventListener('keydown', claim);
    try {
      pressHelp();
    } finally {
      document.removeEventListener('keydown', claim);
    }
    expect(screen.queryAllByRole('dialog')).toHaveLength(0);
  });

  it('does not open over another dialog', () => {
    renderView();
    const other = document.createElement('div');
    other.setAttribute('role', 'dialog');
    document.body.appendChild(other);
    pressHelp();
    expect(screen.queryAllByRole('dialog')).toEqual([other]);
  });
});

describe('DocsView find next from the editor', () => {
  it('opens the find bar when it is closed', () => {
    renderView();
    expect(screen.queryByLabelText('Find')).toBeNull();
    act(() => editorCallbacks.findStep?.(1));
    expect(screen.queryByLabelText('Find')).not.toBeNull();
  });
});
