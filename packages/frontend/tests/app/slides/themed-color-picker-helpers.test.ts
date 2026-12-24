// @vitest-environment dom-free
import { describe, it, expect } from 'vitest';
import { readShapeGradient, withAlpha } from '@/app/slides/themed-color-picker-helpers';
import { seedGradient } from '@/app/slides/fill-picker/gradient-helpers';
import { getBuiltInTheme } from '@wafflebase/slides';

describe('readShapeGradient', () => {
  it('returns the gradient for a gradient-filled shape', () => {
    const gradient = {
      kind: 'gradient' as const,
      type: 'linear' as const,
      angle: 0,
      stops: [
        { pos: 0, color: { kind: 'srgb' as const, value: '#000' } },
        { pos: 1, color: { kind: 'srgb' as const, value: '#fff' } },
      ],
    };
    const el = {
      type: 'shape',
      id: 'test-shape',
      data: { fill: gradient },
    };
    // Type assertion cast needed for test — data types are complex unions.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(readShapeGradient(el as any)?.stops).toHaveLength(2);
  });
  it('returns undefined for a solid-filled shape', () => {
    const el = {
      type: 'shape',
      id: 'test-shape',
      data: { fill: { kind: 'srgb', value: '#f00' } },
    };
    // Type assertion cast needed for test — data types are complex unions.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(readShapeGradient(el as any)).toBeUndefined();
  });
  it('returns undefined for a non-shape', () => {
    const el = { type: 'image', id: 'test-image', data: {} };
    // Type assertion cast needed for test — data types are complex unions.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(readShapeGradient(el as any)).toBeUndefined();
  });
});

describe('colors that carry a paint', () => {
  const red = { kind: 'srgb' as const, value: '#FF0000' };
  const blue = { kind: 'srgb' as const, value: '#0000FF' };
  const average = { kind: 'srgb' as const, value: '#800080' };
  const pattern = { ...average, paint: { kind: 'pattern' as const, preset: 'dkHorz', fg: red, bg: blue } };
  const gradient = {
    ...average,
    paint: { kind: 'gradient' as const, type: 'linear' as const, angle: 0, stops: [{ pos: 0, color: red }, { pos: 1, color: blue }] },
  };

  it('fades the paint along with its color', () => {
    expect(withAlpha(pattern, 0.5)).toEqual({
      ...average,
      alpha: 0.5,
      paint: { ...pattern.paint, fg: { ...red, alpha: 0.5 }, bg: { ...blue, alpha: 0.5 } },
    });
    expect(withAlpha(gradient, 0.5)).toMatchObject({
      paint: { stops: [{ color: { alpha: 0.5 } }, { color: { alpha: 0.5 } }] },
    });
    expect(withAlpha(withAlpha(gradient, 0.5), 1)).toEqual(gradient);
  });

  it('fades a picture through its own opacity', () => {
    const picture = { ...average, paint: { kind: 'picture' as const, src: 'a' } };
    expect(withAlpha(picture, 0.5)).toEqual({
      ...average, alpha: 0.5, paint: { kind: 'picture', src: 'a', opacity: 0.5 },
    });
    expect(withAlpha(withAlpha(picture, 0.5), 1)).toMatchObject({ paint: { opacity: 1 } });
  });

  it('seeds a gradient with the plain color', () => {
    expect(seedGradient(pattern, getBuiltInTheme('default-light')).stops[0].color).toEqual(average);
  });
});
