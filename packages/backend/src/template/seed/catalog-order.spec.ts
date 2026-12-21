import { TEMPLATE_CATALOG } from './catalog';
import { CATALOG_ORDER } from './catalog-order';
import {
  checkCatalogOrder,
  renderCatalogOrder,
  unpinnedSlugs,
} from './pin-catalog-order';

/**
 * The catalogue's order, pinned against a generated snapshot.
 *
 * A re-run of the seeder finds each document by its slug, so a template that
 * shipped may never be renamed, dropped or moved past another one. A new
 * template may land anywhere — appending to a family file that is not last
 * puts it mid-catalogue — and needs no edit here to pass: adding a seed stays
 * one file plus one import. `pnpm backend template:pin-order` then pins it.
 */

const REGENERATE =
  'Run `pnpm backend template:pin-order` after adding a template; ' +
  'never rename, drop or reorder a pinned one.';

describe('catalogue order', () => {
  const current = TEMPLATE_CATALOG.map((seed) => seed.slug);
  const problems = checkCatalogOrder(CATALOG_ORDER, current);

  it('pins slugs that are unique', () => {
    expect(new Set(CATALOG_ORDER).size).toBe(CATALOG_ORDER.length);
  });

  it('still holds every pinned template', () => {
    // A missing slug is a renamed or dropped template: its seeded document
    // would be orphaned and a duplicate published beside it.
    expect({ missing: problems.missing, hint: REGENERATE }).toEqual({
      missing: [],
      hint: REGENERATE,
    });
  });

  it('keeps the pinned templates in their relative order', () => {
    expect({ moved: problems.moved, hint: REGENERATE }).toEqual({
      moved: [],
      hint: REGENERATE,
    });
  });
});

describe('catalogue order check', () => {
  it('allows a new slug anywhere', () => {
    expect(checkCatalogOrder(['a', 'b'], ['a', 'new', 'b'])).toEqual({
      missing: [],
      moved: [],
    });
    expect(unpinnedSlugs(['a', 'b'], ['a', 'new', 'b'])).toEqual(['new']);
  });

  it('reports a dropped or renamed slug', () => {
    expect(checkCatalogOrder(['a', 'b', 'c'], ['a', 'c'])).toEqual({
      missing: ['b'],
      moved: [],
    });
  });

  it('reports a reordered slug', () => {
    expect(checkCatalogOrder(['a', 'b', 'c'], ['b', 'a', 'c']).moved).toEqual([
      'a must come before b',
    ]);
  });

  it('renders a snapshot that lists every slug once, in order', () => {
    const src = renderCatalogOrder(['x', 'y.ko']);
    expect(src).toContain("  'x',\n  'y.ko',\n];");
  });
});
