import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { act, render } from '@testing-library/react';
import { Document } from '@yorkie-js/sdk';
import type { YorkieSlidesRoot } from '@/types/slides-document';
import type { SlidesPresence } from '@/types/users';

/**
 * The phone view has no per-frame render loop, so an image or web font that
 * arrives after the first paint shows only if the view asks for the repaint.
 */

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
  };
});

const { editorRender, renderThumbnail, editorOptions } = vi.hoisted(() => ({
  editorRender: vi.fn(),
  renderThumbnail: vi.fn(),
  editorOptions: { current: undefined as { onAssetLoad?: () => void } | undefined },
}));

vi.mock('@wafflebase/slides', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@wafflebase/slides')>();
  const noop = () => {};
  const off = () => noop;
  return {
    ...actual,
    initializeEditor: (options: { onAssetLoad?: () => void }) => {
      editorOptions.current = options;
      return {
        setHostSize: noop,
        setCurrentSlide: noop,
        markDirty: noop,
        render: editorRender,
        getCurrentSlideId: () => null,
        getSelection: () => [],
        isTextEditing: () => false,
        onSelectionChange: off,
        onCurrentSlideChange: off,
        detach: noop,
      };
    },
    renderThumbnail,
  };
});

import { MobileSlidesView } from './mobile-slides-view';

const flushFrames = () => act(() => void vi.advanceTimersByTime(16));

beforeEach(() => {
  mockDoc = new Document<YorkieSlidesRoot, SlidesPresence>('slides-mobile-assets');
  mockDoc.setActor('000000000000000000000001');
  Element.prototype.scrollIntoView = () => {};
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    {} as unknown as null,
  );
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  document.head.innerHTML = '';
  delete (Element.prototype as Partial<Element>).scrollIntoView;
});

const mount = () => render(<MobileSlidesView mode="edit" />, { wrapper: MemoryRouter });

describe('MobileSlidesView late assets', () => {
  it('repaints the edit canvas once per frame when images arrive', () => {
    const view = mount();
    flushFrames();
    editorRender.mockClear();
    editorOptions.current!.onAssetLoad!();
    editorOptions.current!.onAssetLoad!();
    expect(editorRender).not.toHaveBeenCalled();
    flushFrames();
    expect(editorRender).toHaveBeenCalledTimes(1);

    // An image that settles around the teardown paints nothing.
    editorOptions.current!.onAssetLoad!();
    view.unmount();
    editorOptions.current!.onAssetLoad!();
    flushFrames();
    expect(editorRender).toHaveBeenCalledTimes(1);
  });

  it('repaints the strip when images arrive, coalesced, until unmounted', () => {
    const view = mount();
    act(() => void vi.advanceTimersByTime(500));
    flushFrames();
    const painted = renderThumbnail.mock.calls.length;
    expect(painted).toBeGreaterThan(0);
    const onAssetLoad = renderThumbnail.mock.calls[painted - 1][4] as () => void;
    onAssetLoad();
    onAssetLoad();
    act(() => void vi.advanceTimersByTime(500));
    expect(renderThumbnail).toHaveBeenCalledTimes(painted + 1);

    view.unmount();
    onAssetLoad();
    vi.advanceTimersByTime(500);
    expect(renderThumbnail).toHaveBeenCalledTimes(painted + 1);
  });

  it('paints the strip when its thumbnails mount after the first frame', () => {
    // The slide list reaches the strip one commit after the store does, and a
    // frame can fall in between.
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0);
      return 0;
    });
    mount();
    expect(renderThumbnail).toHaveBeenCalled();
  });

  it('requests the web fonts the deck is painted with', () => {
    mount();
    expect(document.getElementById('wafflebase-google-fonts')).not.toBeNull();
  });
});
