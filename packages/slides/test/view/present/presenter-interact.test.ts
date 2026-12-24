// @vitest-environment jsdom
import '../../../src/view/canvas/test-canvas-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Element } from '../../../src/model/element';
import type { SlideAnimation, SlidesDocument, SlideTransition } from '../../../src/model/presentation';
import { transitionEffect, transitionEffectOf, transitionEffectText, type TransitionEffect } from '../../../src/anim';
import { morphFrame, morphPairs, morphText } from '../../../src/anim/morph';
import { MemSlidesStore } from '../../../src/store/memory';
import { SlideRenderer } from '../../../src/view/canvas/slide-renderer';
import { startPresenter } from '../../../src/view/present/presenter';
import { movesContent, transitionPainter } from '../../../src/view/present/transition-paint';

const frame = (x: number, y: number, w = 200, h = 100, rotation = 0) => ({ x, y, w, h, rotation });
const shape = (id: string, f: object, data: object = {}): Element =>
  ({ id, type: 'shape', frame: f, data: { kind: 'rect', ...data } }) as unknown as Element;

/** Counts what is painted and keeps its transform, so that areas can be found. */
function fakeCtx(calls: string[] = []): CanvasRenderingContext2D {
  let m = [1, 0, 0, 1, 0, 0];
  const stack: number[][] = [];
  const own: Record<string, unknown> = {
    save: () => stack.push(m),
    restore: () => { m = stack.pop() ?? m; },
    setTransform: (...n: number[]) => { m = n; },
    translate: (x: number, y: number) => { m = [m[0], m[1], m[2], m[3], m[4] + m[0] * x, m[5] + m[3] * y]; },
    scale: (x: number, y: number) => { m = [m[0] * x, m[1], m[2], m[3] * y, m[4], m[5]]; },
    getTransform: () => ({ a: m[0], b: m[1], c: m[2], d: m[3], e: m[4], f: m[5] }),
    measureText: (t: string) => ({ width: t.length * 8 }),
  };
  return new Proxy(own, {
    get: (o, key) => (key in o ? o[key as string] : (...args: unknown[]) => {
      for (const a of args) if (typeof a === 'number' && !Number.isFinite(a)) throw new Error(`${String(key)}: ${args.join()}`);
      calls.push(String(key));
    }),
    set: (o, key, v) => { o[key as string] = v; return true; },
  }) as never;
}

let frames: FrameRequestCallback[] = [];
let now = 0;
const run = (ms: number, step = 50) => {
  for (const end = now + ms; now < end; ) {
    now += step;
    const due = frames;
    frames = [];
    for (const f of due) f?.(now);
  }
};

const fake = globalThis.OffscreenCanvas;
beforeEach(() => {
  frames = [];
  now = 0;
  globalThis.OffscreenCanvas = class { getContext = () => fakeCtx(); } as never;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => fakeCtx() as never);
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => frames.push(f) );
  vi.stubGlobal('cancelAnimationFrame', (h: number) => { delete frames[h - 1]; });
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  (HTMLElement.prototype as unknown as { requestFullscreen: unknown }).requestFullscreen = vi.fn().mockResolvedValue(undefined);
});
afterEach(() => {
  globalThis.OffscreenCanvas = fake;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function present(edit: (doc: SlidesDocument) => void, count = 4, options = {}) {
  const store = new MemSlidesStore();
  store.batch(() => { for (let i = 0; i < count; i++) store.addSlide('blank'); });
  const doc = structuredClone(store.read()) as SlidesDocument;
  doc.slides.forEach((s, i) => { s.id = `s${i + 1}`; });
  edit(doc);
  const container = document.body.appendChild(document.createElement('div'));
  const onExit = vi.fn();
  const presenter = startPresenter({ container, doc, startSlideId: 's1', onExit, ...options });
  const canvas = container.querySelector('canvas')!;
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1920, height: 1080 }) as DOMRect;
  const at = (type: string, x: number, y: number) =>
    canvas.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y, bubbles: true }));
  return {
    doc, presenter, onExit, canvas,
    click: (x: number, y: number) => at('click', x, y),
    move: (x: number, y: number) => at('mousemove', x, y),
    slide: () => presenter.getCurrentSlideId(),
    player: () => (presenter as never as { __test: { getAnimPlayer(): { isMoving: boolean; restingState(): Map<string, { hidden: boolean }> } } }).__test.getAnimPlayer(),
  };
}

const appear = (elementId: string): SlideAnimation =>
  ({ id: elementId, elementId, category: 'entrance', effect: 'fadeIn', start: 'onClick', durationMs: 100 });

describe('triggers', () => {
  it('play on a click on their object, which does not leave the slide', () => {
    const p = present((doc) => {
      doc.slides[0].elements = [shape('button', frame(100, 100)), shape('box', frame(500, 500))];
      doc.slides[0].triggers = [{ elementId: 'button', animations: [appear('box')] }];
    });
    expect(p.player()!.restingState().get('box')!.hidden).toBe(true);
    p.move(150, 150);
    expect(p.canvas.style.cursor).toBe('pointer');
    p.click(150, 150);
    run(200);
    expect(p.player()!.restingState().get('box')).toMatchObject({ hidden: false, opacity: 1 });
    expect(p.slide()).toBe('s1');
    expect(frames.filter(Boolean)).toHaveLength(0); // Nothing spins once it is over.
    p.click(1000, 900);
    expect(p.slide()).toBe('s2');
    p.presenter.dispose();
  });
});

describe('links', () => {
  const linked = (link: string, hover = false) => (doc: SlidesDocument) => {
    doc.meta.customShows = [{ id: '7', name: 'Short', slideIds: ['s4', 'gone', 's3'] }];
    doc.slides[0].elements = [shape('a', frame(100, 100), hover ? { hoverLink: link } : { link })];
    doc.slides[3].elements = [shape('b', frame(100, 100), { link: '#slide:viewed' })];
  };

  it('end the show', () => {
    const p = present(linked('#slide:end'));
    p.click(150, 150);
    expect(p.onExit).toHaveBeenCalledTimes(1);
    p.presenter.dispose();
  });

  it('go back to the slide seen before', () => {
    const p = present(linked('#slide=s4'));
    p.click(150, 150);
    expect(p.slide()).toBe('s4');
    p.click(150, 150);
    expect(p.slide()).toBe('s1');
    p.presenter.dispose();
  });

  it.each([['#show=7', null], ['#showonce=7', 's1']])('play a custom show: %s', (link, after) => {
    const p = present(linked(link));
    p.click(150, 150);
    expect(p.slide()).toBe('s4');
    p.click(900, 900);
    expect(p.slide()).toBe('s3');
    p.click(900, 900);
    expect(p.slide()).toBe(after);
    expect(p.presenter.isAtEndScreen()).toBe(after === null);
    p.presenter.dispose();
  });

  it('come back through every show that was left to return to', () => {
    const p = present((doc) => {
      doc.meta.customShows = [
        { id: '1', name: 'Outer', slideIds: ['s2', 's3'] },
        { id: '2', name: 'Inner', slideIds: ['s4'] },
      ];
      doc.slides[0].elements = [shape('a', frame(100, 100), { link: '#showonce=1' })];
      doc.slides[1].elements = [shape('b', frame(100, 100), { link: '#showonce=2' })];
    });
    const seen: unknown[] = [];
    for (const at of [150, 150, 900, 900, 900]) {
      p.click(at, at);
      seen.push(p.slide());
    }
    expect(seen).toEqual(['s2', 's4', 's2', 's3', 's1']);
    p.presenter.dispose();
  });

  it('keep the place in a show that has a slide twice', () => {
    const start = () => {
      const p = present((doc) => {
        doc.meta.customShows = [{ id: '7', name: 'Twice', slideIds: ['s2', 's3', 's2', 's4'] }];
        doc.slides[0].elements = [shape('a', frame(100, 100), { link: '#show=7' })];
      });
      p.click(150, 150);
      return p;
    };
    const edited = start();
    edited.click(900, 900);
    edited.click(900, 900);
    edited.presenter.setDocument(structuredClone(edited.doc));
    edited.click(900, 900);
    expect(edited.slide()).toBe('s4');
    edited.presenter.dispose();

    const typed = start();
    for (const key of ['3', 'Enter']) document.dispatchEvent(new KeyboardEvent('keydown', { key }));
    expect(typed.slide()).toBe('s2');
    typed.click(900, 900);
    expect(typed.slide()).toBe('s4');
    typed.presenter.dispose();
  });

  it('do nothing for a show that is gone', () => {
    const p = present(linked('#show=8'));
    p.click(150, 150);
    expect(p.slide()).toBe('s1');
    p.presenter.dispose();
  });

  it('follow the pointer once it comes over them, but never to a web page', () => {
    const p = present(linked('#slide=s3', true));
    p.move(150, 150); // It was there when the slide came.
    expect(p.slide()).toBe('s1');
    p.move(900, 900);
    p.move(150, 150);
    expect(p.slide()).toBe('s3');
    p.presenter.dispose();

    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const web = present(linked('https://a.b/', true));
    web.move(900, 900);
    web.move(150, 150);
    expect(open).not.toHaveBeenCalled();
    web.presenter.dispose();
  });
});

describe('media', () => {
  const SRC = '/media/00000000-0000-4000-8000-000000000000.mp4';
  const video = (src: string): Element =>
    ({ id: 'v', type: 'image', frame: frame(100, 100), data: { src: 'poster.png', media: { kind: 'video', src, volume: 0.25, trimStartMs: 2000 } } }) as never;

  it('loads and plays on a click, and stops with its slide', () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockReturnValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockReturnValue(undefined);
    const mediaUrl = vi.fn((src: string) => `https://api.test${src}`);
    const p = present((doc) => { doc.slides[0].elements = [video(SRC)]; }, 2, { mediaUrl });
    expect(mediaUrl).not.toHaveBeenCalled();
    p.click(150, 150);
    expect(mediaUrl).toHaveBeenCalledWith(SRC);
    const node = play.mock.instances[0] as unknown as HTMLVideoElement;
    expect([node.volume, node.currentTime]).toEqual([0.25, 2]);
    p.click(900, 900);
    expect(p.slide()).toBe('s2');
    expect(pause).toHaveBeenCalled();
    expect(node.hasAttribute('src')).toBe(false);
    p.presenter.dispose();
  });

  it('shows in a transition what it showed before it', () => {
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockReturnValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockReturnValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'paused', 'get').mockReturnValue(false);
    vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(4);
    vi.spyOn(HTMLMediaElement.prototype, 'duration', 'get').mockReturnValue(60);
    vi.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockReturnValue(64);
    vi.spyOn(HTMLVideoElement.prototype, 'videoHeight', 'get').mockReturnValue(36);
    const p = present((doc) => {
      doc.slides[0].elements = [video(SRC)];
      const sound = { ...video(SRC), id: 'icon' } as never as { data: { media: object } };
      sound.data = { ...sound.data, media: { kind: 'audio', src: SRC, hideStopped: true } };
      doc.slides[1].elements = [sound as never];
      doc.slides[1].transition = { type: 'fade', durationMs: 500 };
    }, 2, { mediaUrl: (src: string) => src });
    p.click(150, 150);
    const shown = new Set<unknown>();
    vi.spyOn(SlideRenderer.prototype, 'forceRender').mockImplementation(function (this: SlideRenderer) {
      const { livePicture } = (this as never as { options: { livePicture(id: string): unknown } }).options;
      for (const id of ['v', 'icon']) shown.add(livePicture(id));
    });
    p.click(900, 900);
    expect(p.slide()).toBe('s2');
    expect([...shown]).toEqual([expect.any(HTMLCanvasElement), 'hidden']);
    p.presenter.dispose();
  });

  it('goes on over the slides it is meant to, and ends with the show', () => {
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockReturnValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockReturnValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'paused', 'get').mockReturnValue(false);
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    const start = () => {
      const p = present((doc) => {
        const el = video(SRC);
        (el as { data: { media: object } }).data.media = { kind: 'audio', src: SRC, slides: 2 };
        doc.slides[0].elements = [el];
      }, 3, { mediaUrl: (src: string) => src });
      p.click(150, 150);
      return { ...p, node: play.mock.instances.at(-1) as unknown as HTMLAudioElement };
    };
    const p = start();
    p.click(900, 900);
    expect(p.node.hasAttribute('src')).toBe(true);
    p.click(900, 900);
    expect(p.slide()).toBe('s3');
    expect(p.node.hasAttribute('src')).toBe(false);
    p.presenter.dispose();
    const closed = start();
    closed.click(900, 900);
    closed.presenter.dispose();
    expect(closed.node.hasAttribute('src')).toBe(false);
  });

  it('asks for the address first when that takes a while', async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockReturnValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockReturnValue(undefined);
    const p = present((doc) => { doc.slides[0].elements = [video(SRC)]; }, 2, { mediaUrl: async (src: string) => `/x${src}` });
    p.click(150, 150);
    expect(play).not.toHaveBeenCalled();
    await Promise.resolve();
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1));
    expect((play.mock.instances[0] as unknown as HTMLVideoElement).getAttribute('src')).toBe(`/x${SRC}`);
    p.presenter.dispose();
  });

  it('never asks for a file that is not of the document', () => {
    const mediaUrl = vi.fn((src: string) => src);
    for (const src of ['https://evil.test/a.mp4', '/media/../secret.mp4', 'file:///a.mp4', `${SRC}?x`, '/media/x.mp4']) {
      const p = present((doc) => { doc.slides[0].elements = [video(src)]; }, 2, { mediaUrl });
      p.click(150, 150);
      expect(p.slide()).toBe('s2');
      p.presenter.dispose();
    }
    expect(mediaUrl).not.toHaveBeenCalled();
  });
});

describe('sounds', () => {
  const WAV = '/media/00000000-0000-4000-8000-000000000001.wav';
  const OTHER = '/media/00000000-0000-4000-8000-000000000002.mp3';
  const setup = (edit: (doc: SlidesDocument) => void, options = {}) => {
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockReturnValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockReturnValue(undefined);
    const heard: Array<[string | null, number]> = [];
    const nodes: HTMLMediaElement[] = [];
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
      heard.push([this.getAttribute('src'), this.volume]);
      nodes.push(this);
      return Promise.resolve();
    });
    return { heard, nodes, ...present(edit, 4, { mediaUrl: (src: string) => src, ...options }) };
  };

  it('come with a transition, one at a time, but not on the way back', () => {
    const p = setup((doc) => {
      doc.slides[1].transition = { type: 'none', durationMs: 0, sound: `${WAV}#wind.wav`, soundLoop: true };
      doc.slides[3].transition = { type: 'none', durationMs: 0, sound: 'stop' };
    });
    p.click(900, 900);
    expect(p.heard).toEqual([[WAV, 1]]);
    p.nodes[0].dispatchEvent(new Event('ended'));
    expect(p.heard).toHaveLength(1 + Number(p.nodes[0].paused));
    p.click(900, 900); // Goes on over a slide that says nothing.
    expect(p.nodes[0].hasAttribute('src')).toBe(true);
    p.click(900, 900);
    expect(p.nodes[0].hasAttribute('src')).toBe(false);
    const before = p.heard.length;
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(p.slide()).toBe('s2');
    expect(p.heard).toHaveLength(before);
    p.presenter.dispose();
  });

  it('come with a click and with the pointer, and lead nowhere by themselves', () => {
    const p = setup((doc) => {
      doc.slides[0].elements = [shape('a', frame(100, 100), { linkSound: WAV, hoverSound: OTHER })];
    });
    p.move(900, 900);
    p.move(150, 150);
    p.move(160, 150);
    expect(p.heard).toEqual([[OTHER, 1]]);
    p.click(150, 150);
    expect(p.heard).toHaveLength(2);
    expect(p.slide()).toBe('s1');
    p.presenter.dispose();
    expect(p.nodes[1].hasAttribute('src')).toBe(false);
  });

  it('come with an effect, also when nothing moves', () => {
    const edit = (doc: SlidesDocument) => {
      doc.slides[0].elements = [shape('a', frame(100, 100))];
      doc.slides[0].animations = [{ ...appear('a'), sound: WAV, soundVolume: 0.3 }];
    };
    for (const reducedMotion of [false, true]) {
      vi.stubGlobal('matchMedia', () => ({ matches: reducedMotion, addEventListener() {}, removeEventListener() {} }));
      const p = setup(edit);
      p.click(900, 900);
      run(200);
      expect(p.heard).toEqual([[WAV, 0.3]]);
      p.presenter.dispose();
    }
  });

  it('are never a file that is not a sound of the document', () => {
    for (const sound of ['https://evil.test/a.wav', '/media/../a.wav', WAV.replace('wav', 'mp4'), 7, `${WAV}?x`]) {
      const p = setup((doc) => { doc.slides[1].transition = { type: 'none', durationMs: 0, sound } as never; });
      p.click(900, 900);
      expect(p.slide()).toBe('s2');
      expect(p.heard).toEqual([]);
      p.presenter.dispose();
    }
  });
});

describe('repeats', () => {
  const SRC = '/media/00000000-0000-4000-8000-000000000000.mp4';
  const playing = (media: object) => {
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockReturnValue(undefined);
    let paused = true;
    vi.spyOn(HTMLMediaElement.prototype, 'paused', 'get').mockImplementation(() => paused);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => { paused = true; });
    vi.spyOn(HTMLMediaElement.prototype, 'duration', 'get').mockReturnValue(10);
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async () => { paused = false; });
    const p = present((doc) => {
      doc.slides[0].elements = [{ id: 'v', type: 'image', frame: frame(100, 100), data: { src: 'p.png', media: { kind: 'video', src: SRC, ...media } } } as never];
    }, 2, { mediaUrl: (src: string) => src });
    p.click(150, 150);
    const node = play.mock.instances[0] as unknown as HTMLVideoElement;
    const to = (s: number) => { node.currentTime = s; node.dispatchEvent(new Event('timeupdate')); };
    const end = () => { paused = true; node.dispatchEvent(new Event('ended')); };
    return { p, node, to, end, isPaused: () => paused };
  };

  it('stop after so many times', () => {
    const { p, node, to, end, isPaused } = playing({ repeat: 2.5 });
    end();
    end();
    expect([isPaused(), node.currentTime]).toEqual([false, 0]);
    to(4.9);
    expect(isPaused()).toBe(false);
    to(5);
    expect(isPaused()).toBe(true);
    p.click(150, 150); // Once more from the start.
    expect([isPaused(), node.currentTime]).toEqual([false, 0]);
    p.presenter.dispose();
  });

  it('stop after so long, trimmed too', () => {
    const { p, to, isPaused } = playing({ repeatMs: 9000, trimStartMs: 2000, trimEndMs: 4000 });
    to(6);
    to(6);
    expect(isPaused()).toBe(false);
    to(3);
    expect(isPaused()).toBe(true);
    p.presenter.dispose();
  });

  it('play once when it says nothing', () => {
    const { p, end, isPaused } = playing({});
    end();
    expect(isPaused()).toBe(true);
    p.presenter.dispose();
  });
});

describe('transitions', () => {
  const names = [
    'blinds', 'checker', 'circle', 'comb', 'cover', 'cut', 'diamond', 'dissolve', 'fade', 'newsflash', 'plus', 'pull', 'push',
    'random', 'randomBar', 'split', 'strips', 'wedge', 'wheel', 'wipe', 'zoom', 'conveyor', 'doors', 'ferris', 'flash', 'flip',
    'flythrough', 'gallery', 'glitter', 'honeycomb', 'pan', 'prism', 'reveal', 'ripple', 'shred', 'switch', 'vortex', 'warp',
    'wheelReverse', 'window',
  ];
  const presets = ['fallOver', 'drape', 'curtains', 'wind', 'prestige', 'fracture', 'crush', 'peelOff', 'pageCurlDouble', 'pageCurlSingle', 'airplane', 'origami'];
  const effects: TransitionEffect[] = [
    ...names.flatMap((n) => ['l', 'r', 'u', 'd', 'lu', 'vert', 'in'].map((dir) => transitionEffectOf(n, (k) => (k === 'dir' ? dir : k === 'thruBlk' ? '1' : undefined))!)),
    ...presets.flatMap((prst) => ['0', '1'].map((inv) => transitionEffectOf('prstTrans', (k) => (k === 'prst' ? prst : inv))!)),
  ];

  it('paints every effect at every moment', () => {
    const picture = document.createElement('canvas');
    const layers = { background: picture, content: picture };
    for (const effect of effects) {
      const t = { type: effect.type, durationMs: 1 } as SlideTransition;
      const paint = transitionPainter(effect, t, () => 0.999);
      for (const p of [-1, 0, 0.01, 0.25, 0.5, 0.75, 0.99, 1, 2]) {
        const calls: string[] = [];
        const scene = { ctx: fakeCtx(calls), prev: picture, next: picture, w: 160, h: 90, ...(movesContent(effect) && { prevLayers: layers, nextLayers: layers }) };
        paint(scene, p);
        expect(calls.length, `${transitionEffectText(effect)} at ${p}`).toBeGreaterThan(0);
      }
    }
  });

  it('counts only while its type is the one that is stored', () => {
    const t: SlideTransition = { type: 'fade', durationMs: 1, effect: 'wheel;spokes=8' };
    expect(transitionEffect(t)?.attrs.get('spokes')).toBe('8');
    expect(transitionEffect({ ...t, type: 'wipe' })).toBeUndefined();
    expect(transitionEffect({ ...t, effect: 'wheel;spokes=9e9' })?.attrs.get('spokes')).toBe('4');
    for (const effect of ['', 'constructor', '__proto__;a=b', 7, 'x'.repeat(999)]) {
      expect(transitionEffect({ ...t, effect } as never)).toBeUndefined();
    }
  });

  it('starts from what is on screen and ends before the first step', () => {
    const p = present((doc) => {
      doc.slides[1].elements = [shape('late', frame(0, 0))];
      doc.slides[1].animations = [appear('late')];
      doc.slides[1].transition = { type: 'fade', durationMs: 100, effect: 'morph;option=byObject' };
    });
    p.click(900, 900);
    run(200);
    expect(p.slide()).toBe('s2');
    expect(p.player()!.restingState().get('late')!.hidden).toBe(true);
    p.presenter.dispose();
  });
});

describe('Morph', () => {
  const keyed = (el: Element, morphKey: string): Element => ({ ...el, morphKey });
  it('matches by name and id, each once, and moves both part-way', () => {
    const prev = [keyed(shape('a', frame(0, 0)), '!!box'), keyed(shape('b', frame(0, 0)), '4 x'), shape('c', frame(0, 0))];
    const next = [
      keyed(shape('A', frame(100, 0, 400, 100, Math.PI / 2)), '!!box'), keyed(shape('A2', frame(0, 0)), '!!box'),
      keyed({ ...shape('B', frame(0, 0)), type: 'image' } as Element, '4 x'), shape('C', frame(0, 0)),
    ];
    const pairs = morphPairs(prev, next);
    expect(pairs.map(({ from, to }) => [from.id, to.id])).toEqual([['a', 'A']]);
    const side = (elements: Element[]) => ({ slide: { elements } as never, states: new Map() });
    const at = morphFrame(pairs, 0.5, side(prev), side(next));
    const middle = { x: 50, y: 0, w: 300, h: 100, rotation: Math.PI / 4 };
    expect(at.prev.slide.elements[0].frame).toMatchObject(middle);
    expect(at.next.slide.elements[0].frame).toMatchObject(middle);
    expect(at.next.slide.elements[3]).toBe(next[3]);
  });

  it('takes equal words from one place to the other, each once', () => {
    const say = (id: string, x: number, ...lines: string[]): Element => keyed(shape(id, frame(x, 0), {
      text: { blocks: lines.map((text) => ({ inlines: [{ text, style: {} }] })) },
    }), 'k');
    const [from, to] = [say('a', 0, 'one two', 'two'), say('A', 100, 'two new one two')];
    const pairs = morphPairs([from], [to]);
    expect(morphText(pairs, 'byObject')).toBeUndefined();
    const text = morphText(pairs, 'byWord')!;
    const boxes = { prev: ['0:0', '0:1', '1:0'], next: ['0:0', '0:1', '0:2', '0:3'] };
    const boxOf = (side: 'prev' | 'next', key: string) => ({ x: (side === 'next' ? 100 : 0) + boxes[side].indexOf(key) * 40, y: 0, w: 30, h: 20 });
    const stateOf = (state: ReturnType<typeof text.at>, side: 'prev' | 'next', key: string) => {
      const [p, i] = key.split(':').map(Number);
      return state!.paragraphs!.get(p)!.units![0].at(i).atBox![0](boxOf(side, key));
    };
    for (const side of ['prev', 'next'] as const) {
      const states = text.measured(side, new Map());
      for (const key of boxes[side]) stateOf(states.get(side === 'prev' ? 'a' : 'A'), side, key);
    }
    const at = frame(50, 0);
    // "one": first of three before, third of four after; both pictures have it in the same place.
    const [before, after] = [text.at('prev', from, at, at, 0.5), text.at('next', to, at, at, 0.5)];
    const middle = (state: typeof before, side: 'prev' | 'next', key: string) => {
      const box = boxOf(side, key);
      const [p, i] = key.split(':').map(Number);
      const own = { ...box, x: box.x + 50 - (side === 'next' ? 100 : 0) };
      return own.x + state!.paragraphs!.get(p)!.units![0].at(i).atBox![0](own).dx;
    };
    expect(middle(before, 'prev', '0:0')).toBeCloseTo(middle(after, 'next', '0:2'));
    expect(middle(before, 'prev', '0:0')).toBeCloseTo(50 + 40);
    expect(middle(before, 'prev', '0:1')).toBeCloseTo(middle(after, 'next', '0:0'));
    // A word that is new stays in its place.
    expect(middle(after, 'next', '0:1')).toBeCloseTo(50 + 40);
  });

  it('moves a long text as one', () => {
    const long = (id: string) => keyed(shape(id, frame(0, 0), { text: { blocks: [{ inlines: [{ text: 'word '.repeat(300), style: {} }] }] } }), 'k');
    expect(morphText(morphPairs([long('a')], [long('b')]), 'byChar')).toBeUndefined();
  });

  it('resizes text instead of laying it out again', () => {
    const text = { text: { blocks: [] } };
    const pairs = morphPairs([keyed(shape('a', frame(0, 0), text), 'k')], [keyed(shape('A', frame(100, 0, 400, 100), text), 'k')]);
    const at = morphFrame(pairs, 0, { slide: { elements: [pairs[0].from] } as never, states: new Map() }, { slide: { elements: [pairs[0].to] } as never, states: new Map() });
    expect(at.next.states.get('A')).toMatchObject({ dx: -200, stretch: [0.5, 1] });
    expect(at.prev.states.get('a')).toMatchObject({ dx: 0, stretch: [1, 1] });
  });
});
