import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { act, render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Document } from '@yorkie-js/sdk';
import type { ReactNode } from 'react';
import type { YorkieDocsRoot } from '@/types/docs-document';
import type { DocsPresence } from '@/types/users';
import { isMac } from '@/components/text-formatting/platform';
import { createDocsZoomController } from './docs-zoom';

/**
 * `DocsView` is the docs zoom surface (docs/design/document-zoom.md): the
 * kit's shortcuts work from the engine's IME textarea (which marks itself
 * `data-zoom-surface`) but not from the view's own inputs, the editor
 * container keeps one-finger scrolling
 * native while leaving a two-finger pinch to the document (finding F14 —
 * a phone pinch must zoom content, not the page chrome), drives the
 * engine from the controller, and announces gesture / shortcut zooms.
 */

const setZoomCalls: unknown[][] = [];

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
      <MemoryRouter>{children}</MemoryRouter>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  setZoomCalls.length = 0;
  client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  mockDoc = new Document<YorkieDocsRoot, DocsPresence>('docs-zoom');
  mockDoc.setActor('000000000000000000000001');
});

describe('DocsView zoom surface', () => {
  it('keeps native one-finger pan on the editor container', () => {
    const zoom = createDocsZoomController(false);
    const { container } = render(
      <Wrapper>
        <DocsView zoom={zoom} />
      </Wrapper>,
    );
    const root = container.firstElementChild as HTMLElement;
    expect(root.style.touchAction).toBe('pan-x pan-y');
  });

  it("leaves Mod+= to the browser in the view's own inputs (comment box, find bar)", () => {
    // The overlays render inside the editor container; only the engine's
    // IME textarea marks itself as the zoom surface, so a comment box or
    // the find field keeps the browser's behaviour (the design's rule).
    const zoom = createDocsZoomController(false);
    const { container } = render(
      <Wrapper>
        <DocsView zoom={zoom} />
      </Wrapper>,
    );
    const field = document.createElement('textarea');
    (container.firstElementChild as HTMLElement).appendChild(field);
    act(() => {
      field.dispatchEvent(
        new KeyboardEvent('keydown', { key: '=', ctrlKey: !isMac, metaKey: isMac, bubbles: true }),
      );
    });
    expect(zoom.get()).toBe(1);
  });

  it('drives the editor from the controller and reads its fit scale back', () => {
    const zoom = createDocsZoomController(false);
    render(
      <Wrapper>
        <DocsView zoom={zoom} />
      </Wrapper>,
    );
    expect(setZoomCalls.at(-1)).toEqual([1, undefined]);
    expect(zoom.getFitScale()).toBe(0.75);
  });

  it('zooms on Mod+= while the route is mounted and shows the readout', () => {
    const zoom = createDocsZoomController(false);
    const { container } = render(
      <Wrapper>
        <DocsView zoom={zoom} />
      </Wrapper>,
    );
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: '=', ctrlKey: !isMac, metaKey: isMac, bubbles: true }),
      );
    });
    expect(zoom.get()).toBe(1.25);
    expect(setZoomCalls.at(-1)).toEqual([1.25, undefined]);
    expect(container.querySelector('[role="status"]')?.textContent).toBe('Zoom 125%');
  });

  it('leaves zoom alone while a revision preview covers the view', () => {
    const zoom = createDocsZoomController(false);
    render(
      <Wrapper>
        <DocsView zoom={zoom} previewing />
      </Wrapper>,
    );
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: '=', ctrlKey: !isMac, metaKey: isMac, bubbles: true }),
      );
    });
    expect(zoom.get()).toBe(1);
  });
});
