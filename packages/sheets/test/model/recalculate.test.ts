import { describe, expect, it } from 'vitest';
import type { Grid } from '../../src/model/core/types';
import { recalculateGrid } from '../../src/model/worksheet/recalculate';

describe('recalculateGrid', () => {
  it('evaluates formulas in dependency order, ignoring cached values', async () => {
    const grid: Grid = new Map([
      ['A1', { v: '2' }],
      ['A2', { v: '3' }],
      ['A3', { f: '=SUM(A1:A2)', v: '999' }],
      ['B1', { f: '=A1/$A$3', v: '999' }],
      ['B2', { f: '=A2/A$3', v: '999' }],
    ]);
    const out = await recalculateGrid(grid);
    expect(out.get('A3')?.v).toBe('5');
    // Absolute references are ordered after their precedent like plain ones.
    expect(out.get('B1')?.v).toBe('0.4');
    expect(out.get('B2')?.v).toBe('0.6');
    // The input is left as it was.
    expect(grid.get('A3')?.v).toBe('999');
  });

  it('reports a cycle as #REF!', async () => {
    const out = await recalculateGrid(
      new Map([
        ['A1', { f: '=B1+1', v: '1' }],
        ['B1', { f: '=A1+1', v: '1' }],
      ]),
    );
    expect(out.get('A1')?.v).toBe('#REF!');
    expect(out.get('B1')?.v).toBe('#REF!');
  });

  it('returns an empty grid for an empty input', async () => {
    expect((await recalculateGrid(new Map())).size).toBe(0);
  });
});
