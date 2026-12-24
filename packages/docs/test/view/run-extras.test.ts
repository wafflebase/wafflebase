// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { storedColorsEqual, type StoredColor } from '../../src/model/color';
import { bandRunExtras, readRunExtras } from '../../src/model/run-extras';
import { createBlock, type InlineStyle } from '../../src/model/types';
import { computeLayout } from '../../src/view/layout';
import { paintLayout, type PaintLayoutOpts } from '../../src/view/paint-layout';
import { stubMeasurer } from './_stub-measurer';

type Call = { op: 'fill' | 'stroke'; text: string; x: number; font: string; ink: unknown; width: number; shadow: string };

/** Colors of the lines through and under the text last painted. */
let lines: unknown[] = [];

/** Paint one line of `runs`; what reached the canvas, in order. */
function paint(runs: Array<[string, InlineStyle]>, opts: PaintLayoutOpts = {}, rtl?: true): Call[] {
  const calls: Call[] = [];
  lines = [];
  const saved: object[] = [];
  const noop = () => {};
  const ctx: Record<string, unknown> = {
    font: '', fillStyle: '', strokeStyle: '', lineWidth: 1, textBaseline: '', shadowColor: '',
    save: () => saved.push({ ...ctx }),
    restore: () => Object.assign(ctx, saved.pop()),
    measureText: (t: string) => ({ width: t.length * 8 }),
    setTransform: noop, beginPath: noop, moveTo: noop, lineTo: noop, stroke: () => lines.push(ctx.strokeStyle), setLineDash: noop, fillRect: noop,
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
  };
  const draw = (op: Call['op']) => (text: string, x: number) =>
    calls.push({
      op, text, x,
      font: ctx.font as string,
      ink: op === 'fill' ? ctx.fillStyle : ctx.strokeStyle,
      width: ctx.lineWidth as number,
      shadow: ctx.shadowColor as string,
    });
  ctx.fillText = draw('fill');
  ctx.strokeText = draw('stroke');
  const block = createBlock('paragraph');
  block.inlines = runs.map(([text, style]) => ({ text, style }));
  if (rtl) block.style = { ...block.style, rtl };
  const { layout } = computeLayout([block], stubMeasurer(), 600);
  paintLayout(ctx as unknown as CanvasRenderingContext2D, layout, 0, 0, opts);
  return calls;
}

it('underlines in the color of the text, whatever the resolver takes no color for', () => {
  const colorResolver: PaintLayoutOpts['colorResolver'] = (c) => (typeof c === 'string' ? c : '#000000');
  paint([['a', { color: '#ff0000', underline: true }]], { colorResolver });
  expect(lines).toEqual(['#ff0000']);
  paint([['a', { color: '#ff0000', underline: true, underlineKind: 'wavy', underlineStyle: 'wavy' }]], { colorResolver });
  expect(lines).toEqual(['#ff0000']);
  paint([['a', { color: '#ff0000', underline: true, underlineColor: '#00ff00' }]], { colorResolver });
  expect(lines).toEqual(['#00ff00']);
});

describe('a face per script', () => {
  it('draws each character in the face of its script', () => {
    const calls = paint([['ab한글cd', { fontFamily: 'Lat', eaFontFamily: 'East' }]]);
    expect(calls.map((c) => [c.text, /East/.test(c.font)])).toEqual([['ab', false], ['한글', true], ['cd', false]]);
  });

  it('starts at the right with a right-to-left word', () => {
    const at = paint([['(שלום עולם', { fontFamily: 'Lat', csFontFamily: 'Hebrew' }]], {}, true)
      .map((c): [string, number] => [c.text, c.x]);
    const order = at.sort((a, b) => a[1] - b[1]).map(([text]) => text);
    expect(order).toEqual(['עולם', ' ', 'שלום', '(']);
  });

  it('draws a run without one in a single call, as before', () => {
    expect(paint([['ab한글cd', { fontFamily: 'Lat' }]]).map((c) => c.text)).toEqual(['ab한글cd']);
  });
});

describe('text effects', () => {
  const red = { kind: 'srgb', value: '#FF0000' } as const;

  it('strokes an outline over the fill, and alone on hollow text', () => {
    const outline = { color: red, width: 3 };
    const both = paint([['A', { color: '#0000ff', textEffects: { outline } }]]);
    expect(both.map((c) => [c.op, c.ink])).toEqual([['fill', '#0000ff'], ['stroke', '#FF0000']]);
    expect(both[1].width).toBe(4);
    expect(paint([['A', { textEffects: { outline, hollow: true } }]]).map((c) => c.op)).toEqual(['stroke']);
  });

  it('casts the shadows of a line before any of its text', () => {
    const shadow = { color: red, blur: 2, dx: 1, dy: 1 };
    const calls = paint([['A', {}], ['B', { textEffects: { shadow } }]]);
    expect(calls.map((c) => [c.text, c.shadow])).toEqual([['B', '#FF0000'], ['A', ''], ['B', '']]);
  });
});

describe('what needs a silhouette', () => {
  const inner = { color: '#000', blur: 1, dx: 1, dy: 1 };
  const mirror = { opacity: 0.5, size: 0.5, distance: 2 };

  it('leaves it to the caller, and paints plainly without one', () => {
    const run: [string, InlineStyle] = ['AB', { textEffects: { innerShadow: inner, reflection: mirror } }];
    expect(paint([run])).toHaveLength(1);
    const seen: Array<[string[], number]> = [];
    const calls = paint([run, ['CD', { bold: true, textEffects: { reflection: mirror } }]], {
      silhouette: (target, box, effect, body) => {
        seen.push([Object.entries(effect).flatMap(([key, v]) => (v ? [key] : [])), box.w]);
        if ('innerShadow' in effect) body(target);
        return true;
      },
    });
    // One reflection for the two neighbours, under everything.
    expect(seen).toEqual([[['reflection'], 32], [['innerShadow'], 16]]);
    expect(calls.map((c) => c.text)).toEqual(['AB', 'CD']);
  });
});

describe('gradient text', () => {
  it('paints outlines and underlines of their own, and soft edges through the caller', () => {
    const paintOf = (kind: string) => ({ kind: 'srgb', value: '#808080', paint: { kind } }) as unknown as StoredColor;
    const style: InlineStyle = {
      color: '#0000ff', underline: true, underlineColor: paintOf('under'),
      textEffects: { outline: { color: paintOf('around'), width: 3 }, softEdge: { radius: 2 } },
    };
    let soft: unknown;
    const calls = paint([['A', style]], {
      textPaint: (c) => (c as unknown as { paint: { kind: string } }).paint.kind as unknown as CanvasGradient,
      silhouette: (target, _box, effect, body) => {
        soft = effect;
        body(target);
        return true;
      },
    });
    expect(calls.map((c) => [c.op, c.ink])).toEqual([['fill', '#0000ff'], ['stroke', 'around']]);
    expect(lines).toContain('under');
    expect(soft).toMatchObject({ softEdge: { radius: 2 } });
  });

  const color = { kind: 'srgb', value: '#808080', paint: { kind: 'gradient' } } as unknown as StoredColor;

  it('spans the neighbouring runs of the same color', () => {
    const boxes: number[] = [];
    const grad = {} as CanvasGradient;
    const calls = paint([['AB', { color }], ['CD', { color, bold: true }]], {
      textPaint: (_, box) => { boxes.push(box.w); return grad; },
    });
    expect(calls.every((c) => c.ink === grad)).toBe(true);
    expect(new Set(boxes).size).toBe(1);
  });

  it('spans a right-to-left line from its left edge to its right one', () => {
    const boxes: Array<{ x: number; w: number }> = [];
    paint([['אב ', { color }], ['גד', { color, bold: true }]], {
      textPaint: (_, box) => { boxes.push(box); return {} as CanvasGradient; },
    }, true);
    expect(boxes).toHaveLength(1);
    // Five characters of 8 px, the first of them rightmost.
    expect(boxes[0]).toMatchObject({ x: 0, w: 40 });
  });

  it('falls back to the plain color', () => {
    expect(paint([['A', { color }]])[0].ink).toBe('#808080');
    expect(paint([['A', { color }]], { textPaint: () => undefined })[0].ink).toBe('#808080');
  });

  it('is not the same color as another gradient', () => {
    const other = { ...(color as object), paint: { kind: 'pattern' } } as unknown as StoredColor;
    expect(storedColorsEqual(color, other)).toBe(false);
    expect(storedColorsEqual(color, structuredClone(color))).toBe(true);
  });
});

describe('reading stored extras', () => {
  it('bounds numbers and drops what it cannot read', () => {
    expect(readRunExtras({
      eaFontFamily: 7,
      csFontFamily: 'Amiri',
      field: { type: 'slidenum', lang: 3 },
      textEffects: {
        outline: { color: '#000', width: 1e9 },
        shadow: { color: '#000', blur: Infinity, dx: -1e9, dy: 'x' },
        glow: { radius: 3 },
        innerShadow: { color: '#000', dx: 2 },
        reflection: { opacity: 7, size: 0.5, distance: -4 },
      },
      underlineKind: 'constructor',
      underlineWidth: -1,
      baselineShift: 1e9,
    })).toEqual({
      csFontFamily: 'Amiri',
      field: { type: 'slidenum' },
      textEffects: {
        outline: { color: '#000', width: 1584 },
        shadow: { color: '#000', blur: 0, dx: -1584, dy: 0 },
        innerShadow: { color: '#000', blur: 0, dx: 2, dy: 0 },
        reflection: { opacity: 1, size: 0.5, distance: 0 },
      },
      baselineShift: 10,
    });
  });

  it('bounds how a reflection is moved and slanted', () => {
    const reflection = { opacity: 1, size: 1, distance: 0 };
    const read = (more: object) => readRunExtras({ textEffects: { reflection: { ...reflection, ...more } } }).textEffects!.reflection!;
    expect(read({ blur: -1, angle: NaN, scaleX: 1e9, scaleY: '2', align: 'nowhere', rotWithShape: 'no', skewY: 'x' }))
      .toEqual({ ...reflection, blur: 0, scaleX: 10 });
    expect(Math.tan(read({ skewX: Math.PI / 2 }).skewX!)).toBeLessThan(12);
    expect(read({ align: 'ctr', rotWithShape: false, start: 2 })).toEqual({ ...reflection, align: 'ctr', rotWithShape: false, start: 1 });
    expect(readRunExtras({ textEffects: { softEdge: { radius: 1e9 } } })).toEqual({ textEffects: { softEdge: { radius: 1584 } } });
    expect(readRunExtras({ textEffects: { softEdge: { radius: -1 } } })).toEqual({});
  });

  it('leaves other styles alone', () => {
    const style: Record<string, unknown> = { bold: true, textEffects: 'x' };
    bandRunExtras(style);
    expect(style).toEqual({ bold: true });
  });
});
