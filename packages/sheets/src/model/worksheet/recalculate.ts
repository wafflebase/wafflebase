import { MemStore } from '../../store/memory';
import type { Grid, Sref } from '../core/types';
import { calculate } from './calculator';
import { Sheet } from './sheet';

/**
 * `recalculateGrid` evaluates every formula in `grid` with the real
 * calculator and returns the resulting cells, without a view or a document.
 *
 * It runs on a throwaway `MemStore`, so it works anywhere the engine loads,
 * Node included: the backend uses it to check that a template seed's cached
 * values are what its formulas evaluate to. Cached `v` on formula cells are
 * dropped first, so no result can lean on a stale value — a formula cell in a
 * cycle comes back as `#REF!`, as it would in the editor. The input is not
 * mutated.
 */
export async function recalculateGrid(grid: Grid): Promise<Grid> {
  const input: Grid = new Map();
  for (const [sref, cell] of grid) {
    const copy = { ...cell };
    if (copy.f) delete copy.v;
    input.set(sref, copy);
  }

  const store = new MemStore(input);
  const sheet = new Sheet(store);
  const formulas = new Set<Sref>((await store.getFormulaGrid()).keys());
  if (formulas.size > 0) {
    const dependants = await store.buildDependantsMap([...formulas]);
    await calculate(sheet, dependants, formulas);
  }

  const bounds = await store.getUsedBounds();
  return bounds ? store.getGrid(bounds) : new Map();
}
