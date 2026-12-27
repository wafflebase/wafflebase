// @vitest-environment jsdom
import '../../../src/view/canvas/test-canvas-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Element } from '../../../src/model/element';
import type { SlidesDocument } from '../../../src/model/presentation';
import { defaultLight } from '../../../src/themes/default-light';
import { createCtxSpy } from '../../../src/view/canvas/ctx-spy';
import { clearImageCacheForTests } from '../../../src/view/canvas/image-cache';
import { drawElement } from '../../../src/view/canvas/element-renderer';

class FakeImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  complete = false;
  naturalWidth = 100;
  naturalHeight = 50;
  private _src = '';
  get src(): string { return this._src; }
  set src(value: string) {
    this._src = value;
    queueMicrotask(() => { this.complete = true; this.onload?.(); });
  }
}

/** Every derived bitmap (a tile, a duotone) made, with its context. */
let made: Array<{ canvas: HTMLCanvasElement; ctx: ReturnType<typeof bitmapCtx> }>;
const bitmapCtx = () => ({
  ...createCtxSpy(),
  getImageData: vi.fn(() => ({ data: new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 128]) })),
  putImageData: vi.fn(),
});

beforeEach(() => {
  vi.stubGlobal('Image', FakeImage);
  made = [];
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    const ctx = bitmapCtx();
    made.push({ canvas: this, ctx });
    return ctx as never;
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  clearImageCacheForTests();
});

const pattern = { setTransform: vi.fn() };
/** A canvas at `scale` device px per deck px. */
const canvas = (scale = 1) => ({
  ...createCtxSpy(),
  getTransform: () => ({ a: scale, b: 0, c: 0, d: scale, e: 0, f: 0 }),
  createPattern: vi.fn(() => pattern),
});
type Canvas = ReturnType<typeof canvas>;

const srgb = (value: string) => ({ kind: 'srgb' as const, value });
const picture = (more = {}) => ({ ...srgb('#A6A6A6'), paint: { kind: 'picture', src: 'a.png', ...more } });
const frame = { x: 0, y: 0, w: 200, h: 100, rotation: 0 };
const el = (type: string, data: object) => ({ id: 'x', type, frame, data }) as unknown as Element;
const shape = (fill: object, kind = 'ellipse') => el('shape', { kind, fill });

/** Paint, wait for the picture, and paint again. */
async function paint(element: Element, scale?: number): Promise<{ before: Canvas; after: Canvas; onLoad: ReturnType<typeof vi.fn> }> {
  const onLoad = vi.fn();
  const doc = { meta: {}, masters: [], layouts: [] } as unknown as SlidesDocument;
  const draw = () => {
    const ctx = canvas(scale);
    drawElement(ctx as unknown as CanvasRenderingContext2D, element, doc, defaultLight, onLoad);
    return ctx;
  };
  const before = draw();
  await Promise.resolve();
  return { before, after: draw(), onLoad };
}

describe('a picture fill', () => {
  it('shows its base color until the picture arrives, and asks for a repaint', async () => {
    const { before, after, onLoad } = await paint(shape(picture()));
    expect(before.fill).toHaveBeenCalledTimes(1);
    expect(before.drawImage).not.toHaveBeenCalled();
    expect(onLoad).toHaveBeenCalledTimes(1);
    expect(after.fill).not.toHaveBeenCalled();
    expect(after.clip).toHaveBeenCalledTimes(1);
    expect(after.drawImage.mock.calls[0].slice(1)).toEqual([0, 0, 200, 100]);
  });

  it('covers text boxes and table cells', async () => {
    const box = await paint(el('text', { blocks: [], fill: picture() }));
    expect(box.after.drawImage).toHaveBeenCalledTimes(1);
    const cell = { body: { blocks: [] }, style: { fill: picture({ crop: { x: 0.5, y: 0, w: 0.5, h: 1 } }) } };
    const table = await paint(el('table', { columnWidths: [80, 120], rows: [{ height: 100, cells: [{ body: { blocks: [] }, style: {} }, cell] }] }));
    expect(table.after.translate).toHaveBeenCalledWith(80, 0);
    expect(table.after.drawImage.mock.calls[0].slice(1)).toEqual([50, 0, 50, 50, 0, 0, 120, 100]);
  });

  it('paints and shades every face of a 3D-look shape', async () => {
    const { after } = await paint(shape(picture(), 'cube'));
    expect(after.drawImage.mock.calls.length).toBeGreaterThan(1);
    expect(after.fillRect).toHaveBeenCalled();
  });

  it("goes on into a callout's tail, outside the box", async () => {
    const { after } = await paint(shape(picture(), 'wedgeRectCallout'));
    expect(after.drawImage).toHaveBeenCalledTimes(9);
    expect(after.translate).toHaveBeenCalledWith(-200, 100);
    const tile = { w: 20, h: 10, x: 0, y: 0 };
    const tiled = await paint(shape(picture({ tile }), 'wedgeRectCallout'));
    expect(tiled.after.fillRect).toHaveBeenCalledWith(-200, -100, 600, 300);
  });

  it('casts the shadow of the shape, not of the clipped picture', async () => {
    const shadow = { color: srgb('#000000'), opacity: 1, blur: 4, distance: 5, angle: 0 };
    const { after } = await paint(el('shape', { kind: 'ellipse', fill: picture(), effects: { shadow } }));
    // Once for the shadow alone, from an offscreen copy, and once for itself.
    expect(after.drawImage).toHaveBeenCalledTimes(2);
    expect(after.shadowBlur).toBe(0);
  });
});

describe('the fill behind a picture', () => {
  it('is painted first, inside the clip, once the picture is there', async () => {
    const { before, after } = await paint(el('image', { src: 'a.png', fill: srgb('#00DEB9'), clip: { kind: 'ellipse' }, opacity: 0.5 }));
    expect(before.fillRect).not.toHaveBeenCalled();
    expect(after.fillRect).toHaveBeenCalledWith(0, 0, 200, 100);
    const [clip, fill, draw] = [after.clip, after.fillRect, after.drawImage].map((f) => f.mock.invocationCallOrder[0]);
    expect(clip).toBeLessThan(fill);
    expect(fill).toBeLessThan(draw);
  });

  it('casts one shadow together with the picture', async () => {
    const shadow = { color: srgb('#000000'), opacity: 1, blur: 4, distance: 5, angle: 0 };
    const { after } = await paint(el('image', { src: 'a.png', fill: srgb('#00DEB9'), effects: { shadow } }));
    // The shadow alone, from an offscreen copy of both, then the picture.
    expect(after.drawImage).toHaveBeenCalledTimes(2);
    expect(after.shadowBlur).toBe(0);
  });
});

describe('a tiled picture', () => {
  const tile = { w: 40, h: 20, x: 3, y: 4 };

  it('repeats from its origin at its own size', async () => {
    const { after } = await paint(el('image', { src: 'a.png', tile: { ...tile, align: 'br' } }));
    expect(after.drawImage).not.toHaveBeenCalled();
    expect(after.fillRect).toHaveBeenCalledWith(0, 0, 200, 100);
    const [bitmap] = after.createPattern.mock.calls[0] as unknown as [HTMLCanvasElement];
    // Halved once: 50 × 25 still covers the 40 × 20 device px of a tile.
    expect([bitmap.width, bitmap.height]).toEqual([50, 25]);
    expect(pattern.setTransform).toHaveBeenLastCalledWith({ a: 0.8, b: 0, c: 0, d: 0.8, e: 163, f: 84 });
  });

  it('keeps the bitmap of a tile it already made', async () => {
    const element = el('image', { src: 'a.png', tile });
    await paint(element);
    await paint(element);
    expect(made).toHaveLength(1);
  });

  it('mirrors every second one', async () => {
    const { after } = await paint(el('image', { src: 'a.png', tile: { ...tile, flip: 'x' } }), 4);
    const [bitmap] = after.createPattern.mock.calls[0] as unknown as [HTMLCanvasElement];
    expect([bitmap.width, bitmap.height]).toEqual([200, 50]);
    expect(made[0].ctx.setTransform.mock.calls).toEqual([[1, 0, 0, 1, 0, 0], [-1, 0, 0, 1, 200, 0]]);
  });
});

describe('a duotone', () => {
  const recolor = { kind: 'duotone', dark: srgb('#102030'), light: { kind: 'role', role: 'background' } };

  it('maps black and white to its two colors and keeps the alpha', async () => {
    const { after } = await paint(el('image', { src: 'a.png', recolor }));
    const [image] = made[0].ctx.putImageData.mock.calls[0] as unknown as [{ data: Uint8ClampedArray }];
    expect([...image.data]).toEqual([0x10, 0x20, 0x30, 255, 255, 255, 255, 128]);
    expect(after.drawImage.mock.calls[0][0]).toBe(made[0].canvas);
  });

  it('leaves the picture as it is when its pixels cannot be read', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      () => ({ ...bitmapCtx(), getImageData: () => { throw new Error('tainted'); } }) as never,
    );
    const { after } = await paint(el('image', { src: 'a.png', recolor }));
    expect(after.drawImage.mock.calls[0][0]).toBeInstanceOf(FakeImage);
  });
});

describe('a color change', () => {
  const white = srgb('#FFFFFF');
  const pixelsOf = async (data: object) => {
    await paint(el('image', { src: 'a.png', ...data }));
    const [image] = made[0].ctx.putImageData.mock.calls[0] as unknown as [{ data: Uint8ClampedArray }];
    return [...image.data];
  };

  it('makes just that color transparent', async () => {
    const colorChange = { from: white, to: { ...white, alpha: 0 } };
    expect(await pixelsOf({ colorChange })).toEqual([0, 0, 0, 255, 255, 255, 255, 0]);
  });

  it('comes before the recolor', async () => {
    const colorChange = { from: white, to: srgb('#000000') };
    const recolor = { kind: 'duotone', dark: srgb('#102030'), light: white };
    expect(await pixelsOf({ colorChange, recolor })).toEqual([0x10, 0x20, 0x30, 255, 0x10, 0x20, 0x30, 128]);
  });
});

describe('black and white', () => {
  it('cuts at the threshold, white included at 100%', async () => {
    await paint(el('image', { src: 'a.png', recolor: { kind: 'biLevel', threshold: 1 } }));
    const [image] = made[0].ctx.putImageData.mock.calls[0] as unknown as [{ data: Uint8ClampedArray }];
    expect([...image.data]).toEqual([0, 0, 0, 255, 255, 255, 255, 128]);
  });
});
