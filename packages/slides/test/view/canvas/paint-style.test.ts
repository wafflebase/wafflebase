// @vitest-environment jsdom
import '../../../src/view/canvas/test-canvas-env';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConnectorElement } from '../../../src/model/connector';
import type { ShapeElement, TableElement } from '../../../src/model/element';
import type { GradientFill, PaintedColor } from '../../../src/model/theme';
import { defaultLight } from '../../../src/themes/default-light';
import { drawConnector } from '../../../src/view/canvas/connector-renderer';
import { resolveFillStyle, strokePaint } from '../../../src/view/canvas/render-context';
import { asCtx, createCtxSpy } from '../../../src/view/canvas/ctx-spy';
import { drawShape, shapeOutline } from '../../../src/view/canvas/shape-renderer';
import { drawTable } from '../../../src/view/canvas/table-renderer';
import { drawText } from '../../../src/view/canvas/text-renderer';

const red = { kind: 'srgb', value: '#FF0000' } as const;
const blue = { kind: 'srgb', value: '#0000FF' } as const;
const average = { kind: 'srgb', value: '#800080' } as const;
const gradient: PaintedColor = {
  ...average,
  paint: { kind: 'gradient', type: 'linear', angle: 0, stops: [{ pos: 0, color: red }, { pos: 1, color: blue }] },
};
const pattern: PaintedColor = { ...average, paint: { kind: 'pattern', preset: 'dkHorz', fg: red, bg: blue } };

/** What each stroke / fill reaches the canvas with. */
function record() {
  const ctx = createCtxSpy();
  const tile = { setTransform: vi.fn() };
  const createPattern = vi.fn(() => tile);
  Object.assign(ctx, { createPattern });
  const strokes: unknown[] = [];
  const fills: unknown[] = [];
  ctx.stroke.mockImplementation(() => strokes.push(ctx.strokeStyle));
  ctx.strokeRect.mockImplementation(() => strokes.push(ctx.strokeStyle));
  ctx.fill.mockImplementation(() => fills.push(ctx.fillStyle));
  ctx.fillRect.mockImplementation(() => fills.push(ctx.fillStyle));
  return { ctx, strokes, fills, tile, createPattern };
}

const shape = (data: Partial<ShapeElement['data']>) => {
  const r = record();
  drawShape(asCtx(r.ctx), { w: 100, h: 40 }, { kind: 'rect', ...data }, defaultLight);
  return r;
};

/** jsdom has no 2D context, so pattern tiles need a stand-in. */
function stubTile() {
  const cells: Array<[string, ...number[]]> = [];
  const t = { fillStyle: '', fillRect: (...a: number[]) => cells.push([t.fillStyle, ...a]) };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(t as never);
  return cells;
}
afterEach(() => vi.restoreAllMocks());

describe('gradient outlines', () => {
  it('span the shape box', () => {
    const { ctx, strokes } = shape({ stroke: { color: gradient, width: 4 } });
    expect(ctx.gradientCoords).toEqual([[0, 20, 100, 20]]);
    expect(strokes).toEqual([{ addColorStop: expect.any(Function) }]);
  });

  it('fall back to the solid color when broken', () => {
    const { strokes } = shape({ stroke: { color: { ...average, paint: { kind: 'gradient', stops: 3 } } as never, width: 4 } });
    expect(strokes).toEqual(['#800080']);
  });

  it('span a connector end to end, arrowheads included', () => {
    const { ctx, strokes, fills } = record();
    const el = {
      id: 'c', type: 'connector', routing: 'straight', arrowheads: { end: { kind: 'triangle', size: 'md' } },
      frame: { x: 0, y: 0, w: 0, h: 0, rotation: 0 },
      start: { kind: 'free', x: 210, y: 30 }, end: { kind: 'free', x: 10, y: 30 },
      stroke: { color: gradient, width: 2 },
    } as ConnectorElement;
    drawConnector(asCtx(ctx), el, new Map(), defaultLight);
    expect(ctx.gradientCoords[0]).toEqual([10, 30, 210, 30]);
    expect(strokes[0]).toHaveProperty('addColorStop');
    expect(fills[0]).toHaveProperty('addColorStop');
  });
});

describe('rectangular gradients', () => {
  // The tile repeats, so an outline reaching past it would start the colors over.
  it.each([
    ['a level line', 600, 0],
    ['a thin box', 600, 4],
    ['an upright line', 0, 600],
    ['an ordinary box', 300, 200],
  ])('leave room for the outline of %s', (_, w, h) => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      createLinearGradient: () => ({ addColorStop: () => {} }),
      fillRect: () => {},
      clearRect: () => {},
      putImageData: () => {},
      getImageData: (_x: number, _y: number, iw: number, ih: number) => ({ data: new Uint8ClampedArray(iw * ih * 4) }),
      createImageData: (iw: number, ih: number) => ({ data: new Uint8ClampedArray(iw * ih * 4) }),
    } as never);
    const { ctx, tile, createPattern } = record();
    // Colors of its own: tiles are cached across tests.
    const green = { kind: 'srgb', value: '#00FF00' } as const;
    const paint: GradientFill = { kind: 'gradient', type: 'rect', angle: 0, stops: [{ pos: 0, color: green }, { pos: 1, color: blue }] };
    resolveFillStyle(asCtx(ctx), { ...average, paint }, defaultLight, w, h);
    expect(createPattern).toHaveBeenCalled();
    const { a, d, e, f } = tile.setTransform.mock.calls[0][0];
    const room = Math.max(w, h) / 16;
    for (const [scale, origin, side] of [[a, e, w], [d, f, h]]) {
      expect(origin).toBeLessThanOrEqual(-room);
      expect(origin + scale * 256).toBeGreaterThanOrEqual(side + room);
    }
  });
});

describe('patterns', () => {
  it('tile the preset bitmap in both colors', () => {
    const cells = stubTile();
    const { fills, strokes, tile } = shape({ fill: pattern, stroke: { color: pattern, width: 4 } });
    expect(fills).toEqual([tile]);
    expect(strokes).toEqual([tile]);
    const px = cells[0][3];
    const at = (x: number, y: number) =>
      cells.find(([, cx, cy, w, h]) => x * px >= cx && x * px < cx + w && y * px >= cy && y * px < cy + h)?.[0];
    expect([at(0, 0), at(7, 1), at(0, 2), at(7, 3), at(0, 4)]).toEqual(['#FF0000', '#FF0000', '#0000FF', '#0000FF', '#FF0000']);
    // 8 pattern pixels of 1.5 deck px each, whatever the tile's resolution.
    expect(tile.setTransform.mock.calls[0][0]).toMatchObject({ a: 1.5 / px, d: 1.5 / px });
  });

  it('fall back to the solid color without a canvas', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const other = { ...average, paint: { kind: 'pattern', preset: 'cross', fg: red, bg: blue } } as PaintedColor;
    expect(shape({ fill: other }).fills).toEqual(['#800080']);
  });

  it('paint text boxes too', () => {
    stubTile();
    const { ctx, fills, tile } = record();
    drawText(asCtx(ctx), { w: 10, h: 10 }, { blocks: [], fill: pattern }, defaultLight);
    expect(fills).toEqual([tile]);
  });
});

describe('tables', () => {
  const draw = (style: TableElement['data']['rows'][0]['cells'][0]['style'], gridSpan?: number) => {
    const r = record();
    const cell = { body: { blocks: [] }, style, ...(gridSpan ? { gridSpan } : {}) };
    const rest = { body: { blocks: [] }, style: {}, ...(gridSpan ? { gridSpan: 0 } : {}) };
    drawTable(asCtx(r.ctx), { w: 100, h: 20 }, { columnWidths: [60, 40], rows: [{ height: 20, cells: [cell, rest] }] }, defaultLight);
    return r;
  };

  it('spans a gradient over its own cell', () => {
    const { ctx, fills } = draw({ fill: gradient });
    expect(ctx.gradientCoords).toEqual([[0, 10, 60, 10]]);
    expect(fills[0]).toHaveProperty('addColorStop');
  });

  it('draws diagonals corner to corner, through a merge', () => {
    const { ctx, strokes } = draw({ border: { tlToBr: { color: '#111111', width: 1 }, blToTr: { color: '#222222', width: 2 } } }, 2);
    expect(ctx.moveTo.mock.calls).toEqual([[0, 0], [0, 20]]);
    expect(ctx.lineTo.mock.calls).toEqual([[100, 20], [100, 0]]);
    expect(strokes).toEqual(['#111111', '#222222']);
  });

  it('skips a diagonal a peer stored without a width or color', () => {
    expect(draw({ border: { tlToBr: 5, blToTr: { width: 3 } } as never }).strokes).toEqual([]);
  });
});

describe('path gradients', () => {
  const radial = (type: 'radial' | 'rect'): PaintedColor => ({
    ...average,
    paint: { kind: 'gradient', type, angle: 0, center: { x: 0.5, y: 0.5 }, stops: [{ pos: 0, color: red }, { pos: 1, color: blue }] },
  });

  it('a circle is centered on the box and reaches its corners', () => {
    const r = record();
    const stop = vi.fn();
    const createRadialGradient = vi.fn(() => ({ addColorStop: stop }));
    Object.assign(r.ctx, { createRadialGradient });
    drawShape(asCtx(r.ctx), { w: 80, h: 60 }, { kind: 'rect', fill: radial('radial') }, defaultLight);
    expect(createRadialGradient).toHaveBeenCalledWith(40, 30, 0, 40, 30, 50);
    expect(stop.mock.calls).toEqual([[0, '#FF0000'], [1, '#0000FF']]);
  });

  it('a rectangle without a canvas to build it on paints the average', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const { fills } = shape({ fill: radial('rect') });
    expect(fills).toEqual(['#800080']);
  });
});

describe('patterns too small to see', () => {
  it('paint their average', () => {
    stubTile();
    const r = record();
    Object.assign(r.ctx, { getTransform: () => ({ a: 0.1, b: 0, c: 0, d: 0.1 }) });
    drawShape(asCtx(r.ctx), { w: 100, h: 40 }, { kind: 'rect', fill: pattern }, defaultLight);
    expect(r.createPattern).not.toHaveBeenCalled();
    expect(r.fills).toEqual(['#800080']);
  });
});

describe('gradients that follow the outline', () => {
  const follow: PaintedColor = { ...average, paint: { kind: 'gradient', type: 'shape', angle: 0, stops: [{ pos: 0, color: red }, { pos: 1, color: blue }] } };

  /** A tile whose fills are recorded by grey level. */
  function stubLevels() {
    const greys: string[] = [];
    const t = {
      fillStyle: '' as unknown, strokeStyle: '', lineWidth: 1, lineJoin: '',
      createLinearGradient: () => ({ addColorStop: vi.fn() }),
      fillRect: vi.fn(), clearRect: vi.fn(), putImageData: vi.fn(),
      stroke: vi.fn(),
      fill: () => greys.push(t.fillStyle as string),
      getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(4 * w * h) }),
      createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(4 * w * h) }),
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(t as never);
    return { greys, t };
  }

  it('nest copies of it, once for each shape', () => {
    const { greys, t } = stubLevels();
    const { fills, tile } = shape({ kind: 'ellipse', fill: follow });
    expect(fills).toEqual([tile]);
    expect(greys).toHaveLength(128);
    expect(greys[0]).toBe('rgb(254, 254, 254)');
    expect(greys.at(-1)).toBe('rgb(1, 1, 1)');
    expect(t.stroke).not.toHaveBeenCalled();
    shape({ kind: 'ellipse', fill: follow });
    expect(greys).toHaveLength(128);
    shape({ kind: 'star5', fill: follow });
    expect(greys).toHaveLength(256);
  });

  it('are circles on a line, around its outside, and on what they do not follow', () => {
    const { greys } = stubLevels();
    const createRadialGradient = vi.fn((..._: number[]) => ({ addColorStop: vi.fn() }));
    const ctx = { createRadialGradient } as never;
    strokePaint(ctx, { color: follow, width: 20 }, defaultLight, { w: 40, h: 60 });
    expect(createRadialGradient.mock.calls[0]).toEqual([20, 30, 0, 20, 30, 50]);
    for (const kind of ['donut', 'freeform'] as const) {
      const outline = shapeOutline({ kind }, new Path2D());
      resolveFillStyle(ctx, follow, defaultLight, 60, 80, 0, 0, outline);
      expect(createRadialGradient.mock.lastCall).toEqual([30, 40, 0, 30, 40, 50]);
    }
    expect(greys).toEqual([]);
  });

  it('are rectangular on a rectangle, and solid without a canvas', () => {
    const { greys } = stubLevels();
    expect(shape({ fill: follow }).createPattern).toHaveBeenCalled();
    expect(greys).toEqual([]);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    expect(shape({ kind: 'heart', fill: follow }).fills).toEqual(['#800080']);
  });
});
