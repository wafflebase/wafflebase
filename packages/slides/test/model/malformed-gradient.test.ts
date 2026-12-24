// @vitest-environment jsdom
import '../../src/view/canvas/test-canvas-env';
import { describe, expect, it, vi } from 'vitest';
import { fillXml } from '../../src/export/pptx/color';
import { fillPaint } from '../../src/model/paint';
import type { Fill } from '../../src/model/theme';
import { defaultLight } from '../../src/themes/default-light';
import { resolveFillStyle } from '../../src/view/canvas/render-context';

const red = { kind: 'srgb', value: '#FF0000' };
const blue = { kind: 'srgb', value: '#0000FF' };
const linear = { kind: 'gradient', type: 'linear', angle: 0 };

/** A context whose gradients refuse what a browser's refuse. */
function strictCtx() {
  const stops: string[] = [];
  const grad = {
    addColorStop: vi.fn((_: number, color: string) => {
      if (!/^(#|rgba?\()/.test(color)) throw new SyntaxError(`cannot parse ${color}`);
      stops.push(color);
    }),
  };
  const ctx = { createLinearGradient: () => grad, createRadialGradient: () => grad };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, grad, stops };
}
const paint = (fill: unknown) => {
  const { ctx, grad, stops } = strictCtx();
  const style = resolveFillStyle(ctx, fill as Fill, defaultLight, 100, 40);
  return { gradient: style === (grad as unknown), style, stops };
};

// Peers and `PUT .../content` can write any of these into a stroke, a text
// box, a table cell or a master background, which no migration normalizes.
describe('a malformed plain gradient', () => {
  it.each([
    ['no stops', { ...linear }, '#000000'],
    ['stops that are not a list', { ...linear, stops: 3 }, '#000000'],
    ['one stop', { ...linear, stops: [{ pos: 0, color: red }] }, '#FF0000'],
    ['stops without colors', { ...linear, stops: [null, { pos: 0 }, { pos: 1, color: '#fff' }] }, '#000000'],
  ])('with %s paints and exports a solid', (_, fill, solid) => {
    expect(paint(fill).style).toBe(solid);
    expect(fillXml(fill as Fill)).toBe(`<a:solidFill><a:srgbClr val="${solid.slice(1)}"/></a:solidFill>`);
  });

  it('skips a stop the canvas cannot parse', () => {
    const bogus = { kind: 'srgb', value: 'bogus' };
    const r = paint({ ...linear, stops: [{ pos: 0, color: red }, { pos: 0.5, color: bogus }, { pos: 1, color: blue }] });
    expect(r.gradient).toBe(true);
    expect(r.stops).toEqual(['#FF0000', '#0000FF']);
  });

  it('reads a missing type and angle as linear, left to right', () => {
    const stops = [{ pos: 0, color: red }, { pos: 1, color: blue }];
    expect(fillPaint({ kind: 'gradient', stops } as unknown as Fill)).toMatchObject({ type: 'linear', angle: 0, stops });
  });

  it('resolves an unknown role or a color without a value to black', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    for (const color of [{ kind: 'role', role: 'zz', alpha: 0.5 }, { kind: 'srgb', value: 3, alpha: 0.5 }]) {
      expect(paint(color).style).toBe('rgba(0, 0, 0, 0.5)');
      for (const type of ['rect', 'shape']) {
        expect(() => paint({ ...linear, type, stops: [{ pos: 0, color }, { pos: 1, color: blue }] })).not.toThrow();
      }
    }
  });

  it('keeps colors a strict paint would refuse, as old decks may hold them', () => {
    const rgb = { kind: 'srgb', value: 'rgb(1, 2, 3)' };
    expect(paint({ ...linear, stops: [{ pos: 0, color: rgb }, { pos: 1, color: blue }] }).stops).toEqual(['rgb(1, 2, 3)', '#0000FF']);
  });
});
