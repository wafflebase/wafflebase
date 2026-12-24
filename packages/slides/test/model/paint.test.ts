import { describe, expect, it } from 'vitest';
import { migrateDocument } from '../../src/model/migrate';
import {
  gradientAxis,
  gradientFocus, outlineLevels,
  orientPaint,
  PATTERN_PRESETS,
  patternBitmap,
  patternCoverage,
  readPaint,
} from '../../src/model/paint';
import {
  representativeColor,
  resolveColor,
  type GradientFill,
  type PaintedColor,
} from '../../src/model/theme';
import { defaultLight } from '../../src/themes/default-light';

const red = { kind: 'srgb', value: '#FF0000' } as const;
const blue = { kind: 'srgb', value: '#0000FF' } as const;
const gradient: GradientFill = {
  kind: 'gradient', type: 'linear', angle: 0,
  stops: [{ pos: 0, color: red }, { pos: 1, color: blue }],
};
const pattern = { kind: 'pattern', preset: 'dkHorz', fg: red, bg: blue } as const;
const painted = (paint: unknown) => ({ kind: 'srgb', value: '#800080', paint }) as PaintedColor;

describe('PaintedColor', () => {
  it('is its solid color to a reader that knows no paint', () => {
    expect(resolveColor(painted(gradient), defaultLight)).toBe('#800080');
    expect(representativeColor(painted(gradient))).toEqual({ kind: 'srgb', value: '#800080' });
  });

  it('reads a gradient and a pattern', () => {
    expect(readPaint(painted(gradient))).toEqual(gradient);
    expect(readPaint(painted(pattern))).toEqual(pattern);
  });

  it.each([
    ['nothing', undefined],
    ['a number', 7],
    ['an unknown kind', { kind: 'video' }],
    ['a gradient without stops', { kind: 'gradient', stops: 'x' }],
    ['a gradient with one usable stop', { kind: 'gradient', stops: [{ pos: 0, color: red }, { pos: NaN, color: blue }, null] }],
    ['stop colors a canvas would throw on', { kind: 'gradient', stops: [{ pos: 0, color: { kind: 'srgb', value: 'zzz' } }, { pos: 1, color: { kind: 'role', role: 'constructor' } }] }],
    ['a modifier that is no number', { ...gradient, stops: [{ pos: 0, color: { ...red, alpha: 'x' } }, { pos: 1, color: blue }] }],
    ['an unknown preset', { ...pattern, preset: 'constructor' }],
    ['a pattern without colors', { kind: 'pattern', preset: 'dkHorz' }],
  ])('ignores %s', (_, paint) => {
    expect(readPaint(painted(paint))).toBeUndefined();
  });

  it('repairs what it can', () => {
    expect(
      readPaint(painted({ kind: 'gradient', angle: 'up', stops: [{ pos: -3, color: red }, { pos: 9, color: blue }] })),
    ).toEqual(gradient);
    expect(readPaint('#FF0000')).toBeUndefined();
    expect(readPaint(null)).toBeUndefined();
  });

  it('survives a document migration, where a broken plain gradient loses its bad stops', () => {
    const doc = migrateDocument({
      slides: [{ id: 's', elements: [
        { type: 'shape', data: { kind: 'rect', fill: painted(pattern), stroke: { width: 1, color: painted(gradient) } } },
        { type: 'shape', data: { kind: 'rect', fill: { ...gradient, stops: [null, { pos: 'x', color: red }, ...gradient.stops] } } },
      ] }],
    });
    const [a, b] = doc.slides[0].elements as unknown as Array<{ data: { fill: unknown; stroke: { color: unknown } } }>;
    expect(a.data.fill).toEqual(painted(pattern));
    expect(a.data.stroke.color).toEqual(painted(gradient));
    expect(b.data.fill).toEqual(gradient);
  });
});

describe('pattern presets', () => {
  it('has a bitmap for every ST_PresetPatternVal', () => {
    expect(PATTERN_PRESETS).toHaveLength(54);
    for (const p of PATTERN_PRESETS) expect(patternBitmap(p)).toHaveLength(8);
  });

  it('draws stripes the way their names say', () => {
    // Down diagonals run top-left to bottom-right: the bit moves right.
    const col = (p: string, row: number) => patternBitmap(p)![row].toString(2).padStart(8, '0').indexOf('1');
    expect(col('dnDiag', 1)).toBe(col('dnDiag', 0) + 1);
    expect(col('upDiag', 1)).toBe(col('upDiag', 0) - 1);
    expect(patternBitmap('dkHorz')).toEqual([255, 255, 0, 0, 255, 255, 0, 0]);
  });

  it('covers what the preset names or its bitmap says', () => {
    expect(patternCoverage('pct75')).toBe(0.75);
    expect(patternCoverage('dkHorz')).toBe(0.5);
    expect(patternCoverage('horz')).toBe(0.125);
  });
});

describe('gradient geometry', () => {
  it('spans the box along the angle, and is absent without extent', () => {
    expect(gradientAxis(0, 100, 40, 10, 20)).toEqual({ x1: 10, y1: 40, x2: 110, y2: 40 });
    expect(gradientAxis(0, 0, 0)).toBeUndefined();
  });

  it('turns and mirrors a gradient, leaving other colors alone', () => {
    const turn = (o: Parameters<typeof orientPaint>[1]) =>
      (readPaint(orientPaint(painted(gradient), o)) as GradientFill).angle;
    expect(turn({ flipH: true })).toBeCloseTo(Math.PI);
    expect(turn({ flipV: true })).toBeCloseTo(0);
    expect(turn({ rotation: -Math.PI / 2 })).toBeCloseTo(1.5 * Math.PI);
    expect(orientPaint('#fff', { flipH: true })).toBe('#fff');
    expect(orientPaint(painted(pattern), { flipH: true })).toEqual(painted(pattern));
  });
});

describe('path gradient geometry', () => {
  const stops = [{ pos: 0, color: { kind: 'srgb', value: '#FF0000' } }, { pos: 1, color: { kind: 'srgb', value: '#0000FF' } }] as const;
  const g = (o: object) => ({ kind: 'gradient', type: 'radial', angle: 0, stops: [...stops], ...o }) as GradientFill;

  it('a circle reaches the farthest corner', () => {
    expect(gradientFocus(g({}), 80, 60)).toMatchObject({ cx: 40, cy: 30, r: 50, inner: 0 });
    expect(gradientFocus(g({ center: { x: 0, y: 0 } }), 80, 60, 10, 10)).toMatchObject({ cx: 10, cy: 10, r: 100 });
  });

  it('starts at the circle inscribed in the focus', () => {
    expect(gradientFocus(g({ size: { w: 0.5, h: 0.5 } }), 80, 60)).toMatchObject({ r: 50, inner: 0.3, left: 20, right: 60, top: 15, bottom: 45 });
  });

  it.each([{ center: 'x', size: 3 }, { center: { x: NaN, y: 9 }, size: { w: -1, h: Infinity } }])('survives a malformed focus %j', (o) => {
    const f = gradientFocus(g(o), 80, 60)!;
    expect(Object.values(f).every(Number.isFinite)).toBe(true);
    expect(readPaint({ kind: 'srgb', value: '#000000', paint: g(o) })).toMatchObject({ type: 'radial' });
  });

  it('nests an outline from the whole box down to the focus', () => {
    const g: GradientFill = { ...gradient, type: 'shape', center: { x: 0.25, y: 0.5 }, size: { w: 0.1, h: 0.2 } };
    const levels = outlineLevels(g, 200, 100, 4);
    expect(levels.map((l) => l.level)).toEqual([0.875, 0.625, 0.375, 0.125, 0]);
    expect(levels[0]).toMatchObject({ a: 1, d: 1, e: 0, f: 0 });
    const last = levels[4];
    expect([last.a, last.d, last.e, last.f].map((v) => +v.toFixed(6))).toEqual([0.1, 0.2, 40, 40]);
    // A point has nothing to paint.
    expect(outlineLevels({ ...gradient, type: 'shape' }, 200, 100, 4)).toHaveLength(4);
  });

  it('has none without an extent', () => {
    expect(gradientFocus(g({}), 0, 0)).toBeUndefined();
  });
});
