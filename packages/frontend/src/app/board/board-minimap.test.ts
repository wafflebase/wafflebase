/* eslint-disable @typescript-eslint/no-explicit-any -- fakeStore is a
   minimal SlidesStore stub and the jsdom canvas 2D-context stub is a
   narrow mock; typing either precisely would just re-declare their
   real interfaces for no test-clarity gain. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { palette } from '@wafflebase/core/tokens';
import {
  createBoardMinimap,
  defaultMinimapVisible,
  viewportStrokeColor,
} from './board-minimap';

function fakeStore() {
  return {
    read: () => ({
      meta: { title: 't', themeId: 'x', masterId: 'y' },
      themes: [], masters: [], layouts: [],
      slides: [{ id: 'board', layoutId: 'blank', background: {}, elements: [], notes: [] }],
      guides: [],
    }),
  } as any;
}

describe('createBoardMinimap', () => {
  beforeEach(() => {
    // jsdom canvas getContext returns null; stub a minimal 2D context.
    (HTMLCanvasElement.prototype as any).getContext = vi.fn(() => ({
      setTransform: vi.fn(), clearRect: vi.fn(), save: vi.fn(), restore: vi.fn(),
      strokeRect: vi.fn(), drawImage: vi.fn(), fillRect: vi.fn(),
      scale: vi.fn(), translate: vi.fn(), beginPath: vi.fn(), rect: vi.fn(),
      stroke: vi.fn(), fill: vi.fn(),
    }));
  });

  it('creates a root element and toggles visibility', () => {
    const mm = createBoardMinimap({
      store: fakeStore(),
      getHostSize: () => ({ w: 800, h: 600 }),
      onNavigate: vi.fn(),
      dpr: 1,
    });
    expect(mm.element).toBeInstanceOf(HTMLElement);
    const toggle = mm.element.querySelector('button');
    expect(toggle).not.toBeNull();
    // The panel (canvas host) is the div sibling of the toggle.
    const panel = mm.element.querySelector('div');
    expect(panel).not.toBeNull();

    // Visible by default; clicking the toggle hides the panel, clicking
    // again shows it — the assertion the title actually promises.
    expect((panel as HTMLElement).style.display).toBe('block');
    (toggle as HTMLButtonElement).click();
    expect((panel as HTMLElement).style.display).toBe('none');
    (toggle as HTMLButtonElement).click();
    expect((panel as HTMLElement).style.display).toBe('block');

    mm.dispose();
  });

  it('draws one chevron-down icon in both states, not a glyph', () => {
    const mm = createBoardMinimap({
      store: fakeStore(),
      getHostSize: () => ({ w: 800, h: 600 }),
      onNavigate: vi.fn(),
      dpr: 1,
    });
    const toggle = mm.element.querySelector('button') as HTMLButtonElement;
    expect(toggle.textContent).toBe('Map');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const svg = () => toggle.querySelector('svg') as SVGSVGElement;
    // Tabler chevron-down at 16px, stroke 2.
    expect(svg().getAttribute('width')).toBe('16');
    expect(svg().getAttribute('stroke-width')).toBe('2');
    expect(svg().querySelector('path')?.getAttribute('d')).toBe('M6 9l6 6l6 -6');
    toggle.click();
    // Collapsing changes the state, not the caret's direction.
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(svg().querySelector('path')?.getAttribute('d')).toBe('M6 9l6 6l6 -6');
    mm.dispose();
  });

  it('paints its surfaces from the theme tokens, without a blur', () => {
    const mm = createBoardMinimap({
      store: fakeStore(),
      getHostSize: () => ({ w: 800, h: 600 }),
      onNavigate: vi.fn(),
      dpr: 1,
    });
    const toggle = mm.element.querySelector('button') as HTMLButtonElement;
    const panel = mm.element.querySelector('div') as HTMLElement;
    const css = (el: HTMLElement) => el.getAttribute('style') ?? '';
    // The floating-control surface the Download button and tool dock wear.
    expect(css(toggle)).toContain('var(--background');
    expect(css(toggle)).toContain('var(--foreground');
    expect(css(toggle)).toContain('var(--border');
    expect(css(panel)).toContain('var(--card');
    expect(css(panel)).toContain('var(--border');
    for (const el of [toggle, panel]) {
      expect(css(el)).not.toMatch(/backdrop-filter|#fff;|rgba\(0, ?0, ?0, ?\.6\)/);
    }
    mm.dispose();
  });

  it('paints the panel in the plane colour when the host pins one', () => {
    const mm = createBoardMinimap({
      store: fakeStore(),
      getHostSize: () => ({ w: 800, h: 600 }),
      onNavigate: vi.fn(),
      dpr: 1,
      planeBackground: '#FFFFFF',
    });
    const panel = mm.element.querySelector('div') as HTMLElement;
    expect(panel.style.background).toBe('rgb(255, 255, 255)');
    // The border is still chrome and keeps following the theme token.
    expect(panel.getAttribute('style')).toContain('var(--border');
    mm.dispose();
  });

  it('repaintScene / repaintViewport do not throw with an empty scene', () => {
    const mm = createBoardMinimap({
      store: fakeStore(),
      getHostSize: () => ({ w: 800, h: 600 }),
      onNavigate: vi.fn(),
      dpr: 1,
    });
    expect(() => {
      mm.repaintScene();
      mm.repaintViewport({ panX: 0, panY: 0, zoom: 1 });
    }).not.toThrow();
    mm.dispose();
  });

  it('starts collapsed when asked to', () => {
    const mm = createBoardMinimap({
      store: fakeStore(),
      getHostSize: () => ({ w: 800, h: 600 }),
      onNavigate: vi.fn(),
      dpr: 1,
      initialVisible: false,
    });
    const toggle = mm.element.querySelector('button') as HTMLButtonElement;
    const panel = mm.element.querySelector('div') as HTMLElement;
    expect(panel.style.display).toBe('none');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    toggle.click();
    expect(panel.style.display).toBe('block');
    mm.dispose();
  });

  it('gives the toggle a 32px floor, and 44px on a coarse pointer', () => {
    const make = (coarsePointer: boolean) =>
      createBoardMinimap({
        store: fakeStore(),
        getHostSize: () => ({ w: 800, h: 600 }),
        onNavigate: vi.fn(),
        dpr: 1,
        coarsePointer,
      });
    const fine = make(false);
    const fineToggle = fine.element.querySelector('button') as HTMLButtonElement;
    expect(fineToggle.style.minHeight).toBe('32px');
    fine.dispose();
    const coarse = make(true);
    const coarseToggle = coarse.element.querySelector('button') as HTMLButtonElement;
    expect(coarseToggle.style.minHeight).toBe('44px');
    expect(coarseToggle.style.minWidth).toBe('44px');
    coarse.dispose();
  });

  it('accepts peer dots and draws none while there is no scene to place them on', () => {
    const mm = createBoardMinimap({
      store: fakeStore(),
      getHostSize: () => ({ w: 800, h: 600 }),
      onNavigate: vi.fn(),
      dpr: 1,
    });
    const contexts = (HTMLCanvasElement.prototype.getContext as any).mock.results
      .map((r: { value: any }) => r.value);
    expect(() => mm.setPeers([{ x: 10, y: 10, color: '#f00' }])).not.toThrow();
    for (const ctx of contexts) expect(ctx.fill).not.toHaveBeenCalled();
    expect(contexts.length).toBeGreaterThan(0);
    mm.dispose();
  });
});

describe('viewportStrokeColor', () => {
  it('draws the viewport frame in the ring color of each theme', () => {
    expect(viewportStrokeColor('light')).toBe(palette.syrup);
    expect(viewportStrokeColor('dark')).toBe(palette.syrupBright);
  });
});

describe('defaultMinimapVisible', () => {
  const original = window.matchMedia;
  afterEach(() => {
    window.matchMedia = original;
  });
  const stub = (matches: boolean) => {
    window.matchMedia = ((query: string) => ({
      matches,
      media: query,
    })) as unknown as typeof window.matchMedia;
  };

  it('is closed on a narrow viewport or a coarse pointer', () => {
    stub(true);
    expect(defaultMinimapVisible()).toBe(false);
  });

  it('is open on a wide viewport with a fine pointer', () => {
    stub(false);
    expect(defaultMinimapVisible()).toBe(true);
  });

  it('asks about the app-wide phone line, not a width of its own', () => {
    const queries: string[] = [];
    window.matchMedia = ((query: string) => {
      queries.push(query);
      return { matches: false, media: query };
    }) as unknown as typeof window.matchMedia;
    defaultMinimapVisible();
    expect(queries).toEqual(['(max-width: 639px), (pointer: coarse)']);
  });
});
