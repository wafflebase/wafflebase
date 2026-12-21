import {
  assertValidDocsBody,
  assertValidNoteBody,
  assertValidSlidesBody,
} from '../../api/v1/docs-content.controller';
import { parseFormDefinition } from '../../form/form-definition';
import { TEMPLATE_CATALOG } from './catalog';
import { expectedRootHash, seedDocumentId } from './seed-templates';

/**
 * The catalogue's contract with the rest of the product.
 *
 * The point of running the **real** validators here rather than re-asserting
 * a shape by hand is that they are the ones `PUT /documents/:id/content`
 * applies. A seed that passes here is a payload the product's own write path
 * accepts; a second copy of the contract in this file would drift from it and
 * the drift would surface half-way through a seed run against a live
 * deployment instead of in CI.
 */

import {
  createWorksheet,
  getWorksheetCell,
  parseRef,
  replaceWorksheetCells,
} from '@wafflebase/sheets';
import { ALL_CATEGORY_SLUGS } from '../template-taxonomy';

describe('template seed catalogue', () => {
  it('is not empty', () => {
    expect(TEMPLATE_CATALOG.length).toBeGreaterThan(0);
  });

  it('has unique slugs', () => {
    const slugs = TEMPLATE_CATALOG.map((s) => s.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
  });

  // A slug is the seed's identity (it derives the document id below), so the
  // shape is fixed once, here, rather than left to taste: lower kebab case, a
  // `.ko` suffix for a Korean variant, short enough to read in a URL.
  it.each(TEMPLATE_CATALOG.map((s) => [s.slug] as const))(
    'slug %s is lower kebab case, at most 48 characters',
    (slug) => {
      expect(slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*(\.ko)?$/);
      expect(slug.length).toBeLessThanOrEqual(48);
    },
  );

  // Relative order of existing templates: catalog-order.spec.ts.

  it('maps every slug to a distinct, stable document id', () => {
    const ids = TEMPLATE_CATALOG.map((s) => seedDocumentId(s.slug));
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) {
      expect(id).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
    }
    // Pinned to a literal, not to another call of the same function — that
    // holds for any pure function and proves nothing. The property worth
    // guarding is that the derivation never *changes*: it is how a re-run
    // finds the document it created last time, so altering it orphans every
    // document already seeded on every deployment.
    expect(seedDocumentId('weekly-business-review')).toBe(
      '88d23516-225e-5b7c-911a-ea882d767f70',
    );
  });

  it.each(TEMPLATE_CATALOG.map((s) => [s.slug, s] as const))(
    '%s carries listing metadata the gallery can show',
    (_slug, seed) => {
      expect(seed.title.trim()).not.toBe('');
      expect(seed.description.trim()).not.toBe('');
      expect(ALL_CATEGORY_SLUGS).toContain(seed.category);
      // Seeds are filed under their most precise leaf, never a bare top: a
      // top is the fallback for a listing that fits no leaf, and the catalog
      // is authored to fit.
      expect(seed.category).toContain('/');
      expect(seed.tags.length).toBeGreaterThan(0);
      for (const tag of seed.tags) expect(tag.trim()).not.toBe('');
    },
  );

  it.each(TEMPLATE_CATALOG.map((s) => [s.slug, s] as const))(
    '%s content is a payload the v1 write path accepts',
    (_slug, seed) => {
      const content = seed.content;
      if (content.kind === 'doc') {
        expect(() => assertValidDocsBody(content.document)).not.toThrow();
        return;
      }
      if (content.kind === 'slides') {
        expect(() => assertValidSlidesBody(content.document)).not.toThrow();
        return;
      }
      if (content.kind === 'note') {
        expect(() => assertValidNoteBody(content.document)).not.toThrow();
        return;
      }
      if (content.kind === 'board') {
        expect(content.root.meta.title.trim()).not.toBe('');
        expect(content.root.elements.length).toBeGreaterThan(0);
        for (const el of content.root.elements) {
          expect(el.id).not.toBe('');
          // The renderer reads all four unconditionally, and a board has no
          // layout to fall back on the way a slide does.
          for (const side of ['x', 'y', 'w', 'h'] as const) {
            expect(Number.isFinite(el.frame[side])).toBe(true);
          }
          expect(el.frame.w).toBeGreaterThan(0);
          expect(el.frame.h).toBeGreaterThan(0);
        }
        return;
      }
      if (content.kind === 'form') {
        // The publish path's sanitizer, with the publish-only rule on. It
        // rebuilds the definition from known fields, so equality also proves
        // nothing in the seed is a field it would drop or a value it would
        // default away.
        expect(
          parseFormDefinition(content.definition, { requireQuestion: true }),
        ).toEqual(content.definition);
        return;
      }
      // sheet
      expect(content.tabName.trim()).not.toBe('');
      expect(Object.keys(content.cells).length).toBeGreaterThan(0);
      for (const ref of Object.keys(content.cells)) {
        expect(ref).toMatch(/^[A-Z]+[0-9]+$/);
      }
    },
  );

  // Every sheet seed's cached formula values are checked against the real
  // calculator in `sheet-formulas.spec.ts`.

  it('rebuilds a worksheet rather than merging into it', () => {
    // `--force-content` re-writes a document that already holds the previous
    // catalogue. `updateWorksheetCell` per cell would leave anything a
    // revision *removed* sitting there, so the sheet on screen would match no
    // version of the catalogue while the run still reported `rewritten`.
    // The other kinds go through whole-root writers that replace; this
    // pins that sheets do too.
    const ws = createWorksheet();
    replaceWorksheetCells(ws, [[parseRef('A1'), { v: 'stale' }]]);
    expect(getWorksheetCell(ws, parseRef('A1'))?.v).toBe('stale');

    const budget = TEMPLATE_CATALOG.find(
      (s) => s.slug === 'monthly-budget-tracker',
    );
    if (!budget || budget.content.kind !== 'sheet') throw new Error('missing');
    replaceWorksheetCells(
      ws,
      Object.entries(budget.content.cells).map(
        ([ref, cell]) => [parseRef(ref), cell] as const,
      ),
    );

    // A1 is a header in this catalogue entry, so it is overwritten rather than
    // dropped — the cell that proves removal is one the catalogue never names.
    expect(getWorksheetCell(ws, parseRef('A1'))?.v).toBe('Category');
    replaceWorksheetCells(ws, [[parseRef('Z99'), { v: 'orphan' }]]);
    expect(getWorksheetCell(ws, parseRef('A1'))).toBeUndefined();
  });

  it('gives every element on a board a unique id', () => {
    for (const seed of TEMPLATE_CATALOG) {
      if (seed.content.kind !== 'board') continue;
      const ids = seed.content.root.elements.map((e) => e.id);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it('gives every slide and element in a deck a unique id', () => {
    for (const seed of TEMPLATE_CATALOG) {
      if (seed.content.kind !== 'slides') continue;
      const slideIds = seed.content.document.slides.map((s) => s.id);
      expect(new Set(slideIds).size).toBe(slideIds.length);
      for (const slide of seed.content.document.slides) {
        const ids = slide.elements.map((e) => e.id);
        expect(new Set(ids).size).toBe(ids.length);
      }
    }
  });

  it('gives every docs block a unique id', () => {
    for (const seed of TEMPLATE_CATALOG) {
      if (seed.content.kind !== 'doc') continue;
      const ids = seed.content.document.blocks.map((b) => b.id);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  // `writeContent` refuses a write that does not match the catalogue from
  // *inside* the `doc.update` building it, reading the half-built root: that
  // is the only point at which a refusal actually withholds the change, since
  // `withDocument` detaches unconditionally and a Yorkie detach ships the
  // document's pending change pack. Reading the half-built root stands in for
  // the committed one only while the two hash the same, which
  // `expectedRootHash` computes both of and refuses the seed over. Running it
  // across the catalogue is what turns that into a guarantee.
  it.each(TEMPLATE_CATALOG.map((s) => [s.slug, s] as const))(
    'hashes %s the same before and after commit, and on every build',
    (_, seed) => {
      // `expectedRootHash` throws when the half-built and committed roots
      // disagree, so not throwing is the before/after half.
      const first = expectedRootHash(seed.content);
      expect(first).toMatch(/^[0-9a-f]{64}$/);
      // A second build mints fresh random ids (sheet axis ids, layout
      // placeholders) in a fresh document; the canonical root must not move,
      // or every sync would refuse the write it just made.
      expect(expectedRootHash(seed.content)).toBe(first);
    },
  );
});
