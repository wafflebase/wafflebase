import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { Document } from '@yorkie-js/sdk';
import type { YorkieSlidesRoot } from '@/types/slides-document';
import type { SlidesPresence } from '@/types/users';

/**
 * The desktop deck owns Mod+= / Mod+- / Mod+0 while it is mounted, except
 * while a presentation owns the screen: then a zoom key would resize the
 * editor hidden behind it and cancel the presenter's page zoom. Same
 * Yorkie / editor doubles as `slides-view-readonly.test.tsx`.
 */

let initCalls: Array<boolean | undefined> = [];

vi.mock('@/components/theme-provider', () => ({
  useTheme: () => ({ resolvedTheme: 'light' }),
}));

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
    usePresences: () => [],
  };
});

vi.mock('@wafflebase/slides', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@wafflebase/slides')>();
  const noop = () => {};
  const off = () => noop;
  return {
    ...actual,
    initializeEditor: (opts: { readOnly?: boolean }) => {
      initCalls.push(opts.readOnly);
      return {
        setRulerScroll: noop,
        setHostSize: noop,
        setSlideOffset: noop,
        markDirty: noop,
        render: noop,
        setPeers: noop,
        getCellSelection: () => null,
        getCurrentSlideId: () => null,
        getSelection: () => [],
        isTextEditing: () => false,
        onSelectionChange: off,
        onTextEditingChange: off,
        onCurrentSlideChange: off,
        onCellSelectionChange: off,
        detach: noop,
      };
    },
    mountThumbnailPanel: () => ({
      refresh: noop,
      refreshContent: noop,
      dispose: noop,
    }),
    mountNotesPanel: () => ({ dispose: noop }),
  };
});

import { act, render as rtlRender } from '@testing-library/react';
import { SlidesView } from './slides-view';
import { createSlidesZoomController } from './slides-zoom';
import { FIT_ZOOM } from '@/app/shared/zoom/zoom-controller';

beforeEach(() => {
  initCalls = [];
  mockDoc = new Document<YorkieSlidesRoot, SlidesPresence>('slides-zoom-keys');
  mockDoc.setActor('000000000000000000000001');
  vi.stubGlobal('requestAnimationFrame', () => 0);
  vi.stubGlobal('cancelAnimationFrame', () => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function press(key: string, code: string) {
  const e = new KeyboardEvent('keydown', { key, code, ctrlKey: true, bubbles: true, cancelable: true });
  act(() => {
    document.body.dispatchEvent(e);
  });
  return e;
}

describe('SlidesView zoom shortcuts', () => {
  it('zoom the deck while the editor is showing', () => {
    const c = createSlidesZoomController();
    c.setFitScale(0.5);
    rtlRender(<SlidesView zoomController={c} />, { wrapper: MemoryRouter });
    expect(press('=', 'Equal').defaultPrevented).toBe(true);
    expect(c.get()).toBe(0.67);
  });

  it('leave the keys alone while presenting, and come back after', () => {
    const c = createSlidesZoomController();
    c.setFitScale(0.5);
    const view = rtlRender(<SlidesView zoomController={c} presenting />, { wrapper: MemoryRouter });
    expect(press('=', 'Equal').defaultPrevented).toBe(false);
    expect(c.get()).toBe(FIT_ZOOM);

    view.rerender(<SlidesView zoomController={c} presenting={false} />);
    expect(press('=', 'Equal').defaultPrevented).toBe(true);
    // A prop change must not rebuild the editor.
    expect(initCalls).toHaveLength(1);
  });
});
