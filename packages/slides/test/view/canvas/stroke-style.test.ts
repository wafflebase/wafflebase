// @vitest-environment jsdom
import '../../../src/view/canvas/test-canvas-env';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { ConnectorElement } from '../../../src/model/connector';
import type { ImageElement, Stroke } from '../../../src/model/element';
import { dashFamily, type StrokeDash } from '../../../src/model/stroke-dash';
import { defaultLight } from '../../../src/themes/default-light';
import { drawConnector } from '../../../src/view/canvas/connector-renderer';
import { asCtx, createCtxSpy } from '../../../src/view/canvas/ctx-spy';
import { drawImageElement } from '../../../src/view/canvas/image-renderer';
import { dashArray } from '../../../src/view/canvas/render-context';

vi.mock('../../../src/view/canvas/image-cache', () => ({
  getOrLoadImage: (src: string) => (src === 'ready' ? { naturalWidth: 10, naturalHeight: 10 } : undefined),
  isImageFailed: () => false,
}));

/** Line state at each `stroke()`, which is what reaches the canvas. */
function recordStrokes(ctx: ReturnType<typeof createCtxSpy>) {
  const seen: Array<Record<string, unknown>> = [];
  ctx.stroke.mockImplementation((path?: unknown) => {
    const c = asCtx(ctx);
    seen.push({
      cap: c.lineCap, join: c.lineJoin, width: c.lineWidth, color: c.strokeStyle,
      dash: ctx.setLineDash.mock.lastCall?.[0], path,
    });
  });
  return seen;
}

describe('dashArray, OOXML presets', () => {
  it.each<[StrokeDash, number[]]>([
    ['dot', [1, 3]], ['dash', [4, 3]], ['lgDash', [8, 3]],
    ['dashDot', [4, 3, 1, 3]], ['lgDashDot', [8, 3, 1, 3]], ['lgDashDotDot', [8, 3, 1, 3, 1, 3]],
    ['sysDash', [3, 1]], ['sysDot', [1, 1]],
    ['sysDashDot', [3, 1, 1, 1]], ['sysDashDotDot', [3, 1, 1, 1, 1, 1]],
  ])('%s is a multiple of the width', (dash, ratio) => {
    expect(dashArray(dash, 5)).toEqual(ratio.map((r) => r * 5));
  });

  it('fits a round or square cap inside the dash', () => {
    expect(dashArray('sysDash', 4, 'round')).toEqual([8, 8]);
    expect(dashArray('sysDot', 4, 'square')).toEqual([0, 8]);
  });

  it('leaves the toolbar styles and unknown values alone', () => {
    expect(dashArray('dashed', 2, 'round')).toEqual([12, 8]);
    expect(dashArray('constructor' as StrokeDash, 2)).toEqual([]);
  });

  it('files each under the toolbar style it looks like', () => {
    expect(['dot', 'sysDot', 'lgDashDot', 'dashed', undefined].map((d) => dashFamily(d))).toEqual([
      'dotted', 'dotted', 'dashed', 'dashed', 'solid',
    ]);
  });
});

describe('drawConnector', () => {
  it('uses the stroke cap and does not leak it', () => {
    const ctx = createCtxSpy();
    const seen = recordStrokes(ctx);
    const el = {
      id: 'c', type: 'connector', routing: 'straight', arrowheads: {},
      frame: { x: 0, y: 0, w: 10, h: 0, rotation: 0 },
      start: { kind: 'free', x: 0, y: 0 }, end: { kind: 'free', x: 10, y: 0 },
      stroke: { color: '#ff0000', width: 4, dash: 'sysDash', cap: 'round' },
    } as ConnectorElement;
    drawConnector(asCtx(ctx), el, new Map(), defaultLight);
    expect(seen[0]).toMatchObject({ cap: 'round', dash: [8, 8] });
    expect(asCtx(ctx).lineCap).toBe('butt');
    expect(ctx.setLineDash.mock.lastCall?.[0]).toEqual([]);
  });
});

describe('drawImageElement', () => {
  const size = { w: 40, h: 20 };
  const stroke: Stroke = { color: '#ff0000', width: 6, join: 'miter' };
  const draw = (data: Partial<ImageElement['data']>) => {
    const ctx = createCtxSpy();
    const seen = recordStrokes(ctx);
    drawImageElement(asCtx(ctx), size, { src: 'ready', stroke, ...data }, defaultLight, () => {});
    return { ctx, seen };
  };
  let rects: number[][];
  beforeAll(() => {
    const rect = vi.spyOn(Path2D.prototype, 'rect').mockImplementation((...a: number[]) => {
      rects.push(a);
    });
    rects = [];
    return () => rect.mockRestore();
  });

  it('outlines the frame after the bitmap', () => {
    const { ctx, seen } = draw({});
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ width: 6, color: '#ff0000', join: 'miter' });
    expect(rects).toContainEqual([0, 0, 40, 20]);
    expect(ctx.drawImage.mock.invocationCallOrder[0]).toBeLessThan(ctx.stroke.mock.invocationCallOrder[0]);
  });

  it('keeps a line around the picture off it', () => {
    const { seen } = draw({ stroke: { ...stroke, align: 'outside' } });
    expect(seen).toEqual([expect.objectContaining({ width: 6 })]);
    expect(rects).toContainEqual([-3, -3, 46, 26]);
  });

  it('draws nothing in a frame without area', () => {
    const ctx = createCtxSpy();
    const seen = recordStrokes(ctx);
    expect(drawImageElement(asCtx(ctx), { w: 0, h: 0 }, { src: 'ready', stroke }, defaultLight, () => {})).toBe(true);
    expect(seen).toEqual([]);
    expect(ctx.drawImage).not.toHaveBeenCalled();
  });

  it('outlines the clip, outside the clip region so its outer half shows', () => {
    const { ctx, seen } = draw({ clip: { kind: 'ellipse' } });
    expect(seen).toHaveLength(1);
    expect(seen[0].path).toBeDefined();
    expect(ctx.restore.mock.invocationCallOrder[0]).toBeLessThan(ctx.stroke.mock.invocationCallOrder[0]);
  });

  it('draws nothing for a zero width or while the picture loads', () => {
    expect(draw({ stroke: { ...stroke, width: 0 } }).seen).toEqual([]);
    expect(draw({ src: 'loading' }).seen).toEqual([]);
  });
});
