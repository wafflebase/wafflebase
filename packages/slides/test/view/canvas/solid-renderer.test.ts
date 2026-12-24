// @vitest-environment jsdom
import '../../../src/view/canvas/test-canvas-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Element } from '../../../src/model/element';
import type { SlidesDocument } from '../../../src/model/presentation';
import { defaultLight } from '../../../src/themes/default-light';
import { createCtxSpy } from '../../../src/view/canvas/ctx-spy';
import { drawElement } from '../../../src/view/canvas/element-renderer';
import { SlideRenderer } from '../../../src/view/canvas/slide-renderer';
import { drafting } from '../../../src/view/canvas/solid-renderer';

let maps: number;
/** The pixels of the baked maps. */
let baked: number;
/** The blend modes with which offscreen pictures were drawn. */
let blends: string[];

const offscreen = (canvas: HTMLCanvasElement) => {
  const ctx = {
    ...createCtxSpy(),
    canvas,
    globalCompositeOperation: 'source-over',
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    createImageData: (w: number, h: number) => {
      baked += w * h;
      return { data: new Uint8ClampedArray(4 * w * h) };
    },
    putImageData: () => void maps++,
  };
  ctx.drawImage = vi.fn(() => void blends.push(ctx.globalCompositeOperation)) as never;
  return ctx;
};

beforeEach(() => {
  maps = 0;
  baked = 0;
  blends = [];
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    return offscreen(this) as never;
  });
});
afterEach(() => vi.restoreAllMocks());

const scene = { camera: { preset: 'orthographicFront' }, light: { rig: 'threePt', dir: 't' } };
const bevel = (w: number) => ({ bevelTop: { w, h: 10, preset: 'circle' } });
const shape = (threeD: unknown, x = 0): Element => ({
  id: 'x', type: 'shape', frame: { x, y: 0, w: 200, h: 100, rotation: 0 },
  data: { kind: 'rect', fill: { kind: 'srgb', value: '#4F81BD' }, effects: { threeD } },
}) as unknown as Element;

function paint(element: Element, paintOpts?: Parameters<typeof drawElement>[9]) {
  const ctx = { ...createCtxSpy(), getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }) };
  const doc = { meta: {}, masters: [], layouts: [] } as unknown as SlidesDocument;
  drawElement(ctx as unknown as CanvasRenderingContext2D, element, doc, defaultLight, () => {}, undefined, undefined, undefined, undefined, paintOpts);
  return ctx;
}

describe('solids on a canvas', () => {
  it('lay baked light over the painted shape', () => {
    const ctx = paint(shape({ scene, shape: bevel(11) }));
    expect(maps).toBeGreaterThan(0);
    expect(blends).toEqual(expect.arrayContaining(['multiply', 'color-dodge']));
    expect(ctx.drawImage).toHaveBeenCalledTimes(1);
    expect(ctx.fill).not.toHaveBeenCalled();
  });

  it('make way for a playing video, whose frames a baked picture would freeze', () => {
    const video = Object.assign(document.createElement('video'), {});
    Object.defineProperties(video, { videoWidth: { value: 200 }, videoHeight: { value: 100 }, readyState: { value: 4 } });
    const film = {
      id: 'x', type: 'image', frame: { x: 0, y: 0, w: 200, h: 100, rotation: 0 },
      data: { src: 'poster.png', effects: { threeD: { scene, shape: bevel(13) } } },
    } as unknown as Element;
    const ctx = paint(film, { livePicture: () => video });
    expect(maps).toBe(0);
    expect((ctx.drawImage.mock.calls as unknown[][]).map((c) => c[0])).toEqual([video]);
  });

  it('are baked once, wherever the shape is dragged', () => {
    paint(shape({ scene, shape: bevel(12) }));
    const once = maps;
    paint(shape({ scene, shape: bevel(12) }, 37));
    expect(maps).toBe(once);
    paint(shape({ scene, shape: bevel(13) }));
    expect(maps).toBeGreaterThan(once);
  });

  it('leave a shape that shows none as it was painted', () => {
    for (const threeD of [undefined, 7, { scene }, { shape: { material: 'metal' } }, { shape: { bevelTop: { w: 'x', h: 1 } } }]) {
      const ctx = paint(shape(threeD));
      expect(ctx.fill).toHaveBeenCalledTimes(1);
      expect(ctx.drawImage).not.toHaveBeenCalled();
    }
    expect(maps).toBe(0);
  });

  it('fall back to the flat shape without a canvas to bake on', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    expect(paint(shape({ scene, shape: bevel(14) })).fill).toHaveBeenCalled();
  });

  const turned = { camera: { preset: 'isometricLeftDown' }, light: scene.light };

  it('are baked coarsely while a size is dragged, and in full once it is let go', () => {
    const cost = (draw: () => unknown) => {
      const before = baked;
      draw();
      return baked - before;
    };
    const solid = shape({ scene: turned, shape: { ...bevel(15), depth: 30 } });
    const wide = { ...solid, frame: { ...solid.frame, w: 230 } } as Element;
    const full = cost(() => paint(solid));
    const draft = cost(() => drafting(() => paint(wide)));
    expect(draft).toBeGreaterThan(0);
    expect(draft).toBeLessThan(full / 4);
    // The same size again, and a shape that is only moved, cost nothing.
    expect(cost(() => drafting(() => (paint(wide), paint(solid))))).toBe(0);
    expect(cost(() => paint(wide))).toBeGreaterThan(full);
    expect(cost(() => drafting(() => paint(wide)))).toBe(0);
  });

  it('are coarse for the ghosts of a slide alone', () => {
    const solid = shape({ scene: turned, shape: { ...bevel(16), depth: 30 } });
    const wide = { ...solid, frame: { ...solid.frame, w: 230 } } as Element;
    const slide = { id: 's', layoutId: 'none', background: {}, elements: [solid], notes: [] };
    const doc = { meta: { themeId: defaultLight.id }, themes: [defaultLight], masters: [], layouts: [], slides: [slide] } as unknown as SlidesDocument;
    const ctx = { ...createCtxSpy(), getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }) };
    const renderer = new SlideRenderer(ctx as unknown as CanvasRenderingContext2D, { hostWidth: 1920, hostHeight: 1080, dpr: 1 });
    renderer.forceRender(slide as never, doc);
    const full = baked;
    renderer.forceRender(slide as never, doc, [wide]);
    expect(baked).toBeGreaterThan(full);
    expect(baked - full).toBeLessThan(full / 4);
  });

  it('draw a wireframe as thin lines, without a bake', () => {
    const ctx = paint(shape({ scene: turned, shape: { material: 'legacyWireframe', depth: 40 } }));
    expect(ctx.fill).not.toHaveBeenCalled();
    expect(ctx.stroke).toHaveBeenCalledTimes(1);
    expect(ctx.lineWidth).toBe(1);
    // Two rings and four lines between them.
    expect(ctx.moveTo).toHaveBeenCalledTimes(6);
    expect(maps).toBe(0);
  });

  it('light a line and the cells of a table', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
      const getImageData = (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(4 * w * h).fill(255) });
      return { ...offscreen(this), getImageData } as never;
    });
    paint({
      id: 'l', type: 'connector', routing: 'straight', frame: { x: 0, y: 0, w: 90, h: 0, rotation: 0 }, arrowheads: {},
      start: { kind: 'free', x: 0, y: 0 }, end: { kind: 'free', x: 90, y: 0 }, stroke: { color: '#ff0000', width: 9 },
      effects: { threeD: { scene, shape: bevel(3) } },
    } as unknown as Element);
    expect(maps).toBeGreaterThan(0);
    const one = maps;
    const cell = (threeD?: unknown) => ({ body: { blocks: [] }, style: { fill: { kind: 'srgb', value: '#112233' }, threeD } });
    const table = (cells: unknown[]): Element => ({
      id: 't', type: 'table', frame: { x: 0, y: 0, w: 200, h: 40, rotation: 0 },
      data: { columnWidths: cells.map(() => 200 / cells.length), rows: [{ height: 40, cells }] },
    }) as unknown as Element;
    const raised = { scene, shape: bevel(5) };
    paint(table([cell(raised), cell(raised)]));
    const two = maps - one;
    paint(table([cell(raised), cell(raised), cell(raised), cell(raised)]));
    // As many maps for four cells as for two.
    expect([two > 0, maps - one]).toEqual([true, 2 * two]);
    expect(paint(table([cell(), cell()])).fillRect).toHaveBeenCalledTimes(2);
  });

  it('let text face the viewer in a turned group', () => {
    const body = { blocks: [{ id: 'b', type: 'paragraph', style: {}, inlines: [{ text: 'Hi', style: {} }] }] };
    const group = (threeD?: unknown): Element => ({
      id: 'g', type: 'group', frame: { x: 0, y: 0, w: 200, h: 100, rotation: 0 },
      data: {
        effects: { threeD: { scene: turned } },
        children: [{
          id: 'c', type: 'shape', frame: { x: 0, y: 0, w: 200, h: 100, rotation: 0 },
          data: { kind: 'rect', text: { ...body, threeD } },
        }],
      },
    }) as unknown as Element;
    expect(paint(group()).fillText).not.toHaveBeenCalled();
    const ctx = paint(group({ flat: { z: 0 } }));
    expect(ctx.fillText).toHaveBeenCalled();
    // The middle of the group stays where it is.
    expect(ctx.transform.mock.calls.at(-1)).toEqual([1, 0, 0, 1, 0, 0].map((v) => expect.closeTo(v, 6)));
  });
});
