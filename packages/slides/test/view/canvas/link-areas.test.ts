// @vitest-environment jsdom
import '../../../src/view/canvas/test-canvas-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Element } from '../../../src/model/element';
import type { SlideAnimation, SlidesDocument } from '../../../src/model/presentation';
import { MemSlidesStore } from '../../../src/store/memory';
import { linkAt, slideLinkAreas } from '../../../src/view/canvas/link-areas';
import { startPresenter } from '../../../src/view/present/presenter';

type M = [number, number, number, number, number, number];
const mul = (m: M, n: M): M => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];

/** A context that draws nothing but keeps its transform, and what it is told to write. */
function matrixCtx(written: string[] = []): object {
  let m: M = [1, 0, 0, 1, 0, 0];
  const stack: M[] = [];
  const own: Record<string, unknown> = {
    save: () => stack.push(m),
    restore: () => { m = stack.pop() ?? m; },
    setTransform: (...n: M) => { m = n; },
    transform: (...n: M) => { m = mul(m, n); },
    translate: (x: number, y: number) => { m = mul(m, [1, 0, 0, 1, x, y]); },
    scale: (x: number, y: number) => { m = mul(m, [x, 0, 0, y, 0, 0]); },
    rotate: (a: number) => { m = mul(m, [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0]); },
    getTransform: () => ({ a: m[0], b: m[1], c: m[2], d: m[3], e: m[4], f: m[5] }),
    measureText: (t: string) => ({ width: t.length * 8 }),
    fillText: (t: string) => written.push(t),
  };
  return new Proxy(own, {
    get: (o, key) => (key in o ? o[key as string] : () => undefined),
    set: (o, key, v) => { o[key as string] = v; return true; },
  });
}

const frame = (x: number, y: number, w = 200, h = 100, rotation = 0) => ({ x, y, w, h, rotation });
const shape = (id: string, f: object, link?: string, text?: object): Element =>
  ({ id, type: 'shape', frame: f, data: { kind: 'rect', link, text } }) as unknown as Element;

function deck(elements: Element[], count = 3): SlidesDocument {
  const store = new MemSlidesStore();
  store.batch(() => { for (let i = 0; i < count; i++) store.addSlide('blank'); });
  const doc = structuredClone(store.read()) as SlidesDocument;
  doc.slides[0].elements = elements;
  return doc;
}
const areasOf = (elements: Element[]) => {
  const doc = deck(elements);
  return slideLinkAreas(doc.slides[0], doc);
};

const fake = globalThis.OffscreenCanvas;
beforeEach(() => {
  globalThis.OffscreenCanvas = class { getContext = () => matrixCtx(); } as never;
});
afterEach(() => { globalThis.OffscreenCanvas = fake; vi.restoreAllMocks(); });

describe('slideLinkAreas', () => {
  it('follows a turned shape', () => {
    const areas = areasOf([shape('a', frame(100, 100, 200, 100, Math.PI / 2), 'https://a.b/')]);
    expect(linkAt(areas, { x: 200, y: 60 })).toEqual({ kind: 'url', url: 'https://a.b/' });
    expect(linkAt(areas, { x: 110, y: 150 })).toBeUndefined();
  });

  it('finds the links of a group that paints through a layer', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => matrixCtx() as never);
    const group = {
      id: 'g', type: 'group', frame: frame(50, 50),
      data: { children: [shape('a', frame(0, 0), 'https://a.b/')], effects: { softEdge: { radius: 8 } } },
    } as unknown as Element;
    expect(linkAt(areasOf([group]), { x: 100, y: 100 })).toEqual({ kind: 'url', url: 'https://a.b/' });
  });

  it('follows text into its second column', () => {
    const paragraph = (id: string, href?: string) => ({
      id, type: 'paragraph', style: {}, inlines: [{ text: 'link', style: { fontSize: 24, href } }],
    });
    const text = {
      inset: { left: 0, right: 0, top: 0, bottom: 0 }, verticalAnchor: 'top',
      columns: { count: 2, gap: 0 },
      // The first column has room for one line.
      blocks: [paragraph('p1'), paragraph('p2', 'https://a.b/')],
    };
    const [{ quad }] = areasOf([shape('a', frame(100, 100, 400, 60), undefined, text)]);
    expect(quad[0].x).toBeCloseTo(300);
  });

  it('puts the link of the text over that of its shape', () => {
    const text = {
      inset: { left: 0, right: 0, top: 0, bottom: 0 }, verticalAnchor: 'top',
      blocks: [{ id: 'b', type: 'paragraph', style: {}, inlines: [{ text: 'word', style: { href: '#slide:next' } }] }],
    };
    const areas = areasOf([shape('a', frame(100, 100), '#slide:last', text)]);
    expect(linkAt(areas, { x: 105, y: 105 })).toEqual({ kind: 'jump', jump: 'next' });
    expect(linkAt(areas, { x: 290, y: 190 })).toEqual({ kind: 'jump', jump: 'last' });
  });

  it("gives a group's link to its children, not to the gaps", () => {
    const group = {
      id: 'g', type: 'group', frame: frame(100, 100, 600, 100),
      data: {
        link: '#slide:first', refSize: { w: 300, h: 50 },
        children: [shape('a', frame(0, 0, 100, 50)), shape('b', frame(200, 0, 100, 50), '#slide:next')],
      },
    } as unknown as Element;
    const areas = areasOf([group]);
    expect(linkAt(areas, { x: 250, y: 150 })).toEqual({ kind: 'jump', jump: 'first' });
    expect(linkAt(areas, { x: 400, y: 150 })).toBeUndefined();
    expect(linkAt(areas, { x: 600, y: 150 })).toEqual({ kind: 'jump', jump: 'next' });
  });

  it('ignores unsafe links', () => {
    expect(areasOf([shape('a', frame(0, 0), 'javascript:alert(1)')])).toEqual([]);
  });
});

describe('in the slideshow', () => {
  function present(elements: Element[], animations?: SlideAnimation[]) {
    (HTMLElement.prototype as unknown as { requestFullscreen: unknown }).requestFullscreen = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    const doc = deck(elements);
    doc.slides[0].animations = animations;
    const container = document.body.appendChild(document.createElement('div'));
    const presenter = startPresenter({ container, doc, startSlideId: doc.slides[0].id, onExit: vi.fn() });
    const canvas = container.querySelector('canvas')!;
    canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 960, height: 540 }) as DOMRect;
    const click = (x: number, y: number) => canvas.dispatchEvent(new MouseEvent('click', { clientX: x, clientY: y, bubbles: true }));
    return { doc, presenter, click };
  }

  it('goes to the linked slide, and advances beside the link', () => {
    const { doc, presenter, click } = present([shape('a', frame(100, 100), '#slide:last')]);
    click(100, 75);
    expect(presenter.getCurrentSlideId()).toBe(doc.slides[2].id);
    presenter.dispose();
    const beside = present([shape('a', frame(100, 100), '#slide:last')]);
    beside.click(500, 400);
    expect(beside.presenter.getCurrentSlideId()).toBe(beside.doc.slides[1].id);
    beside.presenter.dispose();
  });

  it('follows a link in a paragraph once that is shown', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const el = {
      id: 't', type: 'text', frame: frame(0, 0, 400, 200),
      data: { blocks: [{ id: 'p', type: 'paragraph', style: {}, inlines: [{ text: 'link', style: { fontSize: 24, href: 'https://a.b/' } }] }] },
    } as unknown as Element;
    const { presenter, click } = present([el], [{
      id: 'a', elementId: 't', category: 'entrance', effect: 'appear', start: 'onClick', durationMs: 0, byParagraph: true,
    }]);
    click(8, 8); // Nothing is there yet, so this shows the paragraph.
    expect(open).not.toHaveBeenCalled();
    click(8, 8);
    expect(open).toHaveBeenCalledWith('https://a.b/', '_blank', 'noopener,noreferrer');
    presenter.dispose();
  });

  it('opens a URL in a tab of its own, and stays', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const { doc, presenter, click } = present([shape('a', frame(100, 100), 'https://a.b/')]);
    click(100, 75);
    expect(open).toHaveBeenCalledWith('https://a.b/', '_blank', 'noopener,noreferrer');
    expect(presenter.getCurrentSlideId()).toBe(doc.slides[0].id);
    presenter.dispose();
  });
});

describe('fields on the canvas', () => {
  it('are drawn live, and stay as stored on a board', async () => {
    const { drawSlide } = await import('../../../src/view/canvas/slide-renderer');
    const el = {
      id: 't', type: 'text', frame: frame(0, 0),
      data: { blocks: [{ id: 'b', type: 'paragraph', style: {}, inlines: [{ text: '‹#›', style: { field: { type: 'slidenum' } } }] }] },
    } as unknown as Element;
    const doc = deck([el]);
    doc.meta.firstSlideNumber = 5;
    const paint = (options = {}) => {
      const written: string[] = [];
      drawSlide(matrixCtx(written) as never, doc.slides[0], doc, { hostWidth: 1920, hostHeight: 1080, dpr: 1, ...options });
      return written.join('');
    };
    expect(paint()).toBe('5');
    expect(paint({ viewport: { panX: 0, panY: 0, zoom: 1 } })).toBe('‹#›');
    const written: string[] = [];
    drawSlide(
      matrixCtx(written) as never, { ...doc.slides[0], elements: [] }, doc,
      { hostWidth: 1920, hostHeight: 1080, dpr: 1 }, undefined, [el],
    );
    expect(written.join('')).toBe('5');
  });
});
