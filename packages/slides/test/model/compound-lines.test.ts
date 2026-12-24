import { describe, expect, it } from 'vitest';
import { compoundLines } from '../../src/model/stroke-compound';

const [a, b] = [{ x: 0, y: 0 }, { x: 10, y: 0 }];

describe('compoundLines', () => {
  it('leaves a single line, and one of no length, alone', () => {
    expect(compoundLines({ width: 6 }, a, b)).toEqual([{ from: a, to: b, width: 6 }]);
    expect(compoundLines({ width: 6, compound: 'double' }, a, a)).toHaveLength(1);
    expect(compoundLines({ width: 6, compound: 'constructor' as never }, a, b)).toHaveLength(1);
  });

  it('keeps to the width, the outer line above or left whichever way it runs', () => {
    for (const [from, to] of [[a, b], [b, a]]) {
      const lines = compoundLines({ width: 10, compound: 'thickThin' }, from, to);
      expect(lines.map((l) => [l.from.y, l.width])).toEqual([[-2, 6], [4, 2]].map((r) => r.map((v) => expect.closeTo(v, 6))));
    }
    const upright = compoundLines({ width: 10, compound: 'thinThick' }, a, { x: 0, y: 9 });
    expect(upright.map((l) => [l.from.x, l.width])).toEqual([[-4, 2], [2, 6]].map((r) => r.map((v) => expect.closeTo(v, 6))));
    expect(compoundLines({ width: 6, compound: 'triple' }, a, b)).toHaveLength(3);
  });
});
