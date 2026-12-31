import type { FieldList } from '@wafflebase/docs';
import { seedContentHash } from './seed-hash';
import type { SeedContent } from './types';

/**
 * `seedContentHash` decides whether `sync:templates` rewrites a seed and
 * whether a rendered thumbnail is still the catalogue's, so the id
 * canonicalization under it has to be injective: two contents a viewer can
 * tell apart must not share a hash.
 */
describe('seedContentHash', () => {
  const deck = (id: string, text: string, ref = id): SeedContent =>
    ({
      kind: 'slides',
      document: {
        slides: [
          {
            id: 's-1',
            elements: [
              { id, data: { blocks: [{ id: `${id}-p0`, text }] } },
              { id: 'c-1', type: 'connector', from: ref },
            ],
          },
        ],
      },
    }) as unknown as SeedContent;

  // Tokens are numbered in collection order, depth first: the slide `s-1` is
  // `#0`, the element is `#1`, its block `<id>-p0` is `#2`, the connector
  // `c-1` is `#3`. The tests below name `#1` / `#2` because those are the
  // tokens the element and its block really take; any other number is a
  // literal the old canonicalization already kept apart, and proves nothing.
  const ELEMENT_TOKEN = '#1';
  const BLOCK_TOKEN = '#2';

  it('still ignores which id the builders happened to mint', () => {
    expect(seedContentHash(deck('a1b2c3d4', 'Hi'))).toBe(
      seedContentHash(deck('9f8e7d6c', 'Hi')),
    );
  });

  it('moves when text is edited to read like a token', () => {
    // `x` renames to `#1`. Text reading `x` used to take that token, and
    // text reading `#1` was left alone, so the two decks hashed the same.
    expect(seedContentHash(deck('x', 'x'))).not.toBe(
      seedContentHash(deck('x', ELEMENT_TOKEN)),
    );
  });

  it('hashes text as written, not as the id it happens to equal', () => {
    // Two decks whose only difference is what the paragraph reads.
    expect(seedContentHash(deck('x', 'x'))).not.toBe(
      seedContentHash(deck('y', 'y')),
    );
  });

  it('keeps a token-looking literal apart from a renamed reference', () => {
    // A connector pointing at the element (`x` → `#1`) and one whose `from`
    // is the literal string `#1` are different decks.
    expect(seedContentHash(deck('x', 'Hi', 'x'))).not.toBe(
      seedContentHash(deck('x', 'Hi', ELEMENT_TOKEN)),
    );
    // The same for the block id (`x-p0` → `#2`) …
    expect(seedContentHash(deck('x', 'Hi', 'x-p0'))).not.toBe(
      seedContentHash(deck('x', 'Hi', BLOCK_TOKEN)),
    );
    // … and for a string keyed off the element (`x-q` → `#1-q`).
    expect(seedContentHash(deck('x', 'Hi', 'x-q'))).not.toBe(
      seedContentHash(deck('x', 'Hi', `${ELEMENT_TOKEN}-q`)),
    );
  });
});

describe('seedContentHash on a sheet seed', () => {
  const sheet = (extra: object): SeedContent =>
    ({
      kind: 'sheet',
      tabName: 'Stock',
      cells: { A1: { v: 'Status' }, A2: { v: 'Reorder' } },
      ...extra,
    }) as SeedContent;
  const rule = (bg: string) => ({
    id: 'stock-reorder',
    ranges: [
      [
        { r: 2, c: 1 },
        { r: 200, c: 1 },
      ],
    ],
    op: 'textContains',
    value: 'Reorder',
    style: { bg },
  });

  it('moves with column widths and conditional formats', () => {
    const plain = seedContentHash(sheet({}));
    expect(seedContentHash(sheet({ colWidths: { '1': 120 } }))).not.toBe(plain);
    expect(seedContentHash(sheet({ colWidths: { '1': 120 } }))).not.toBe(
      seedContentHash(sheet({ colWidths: { '1': 140 } })),
    );
    const ruled = seedContentHash(
      sheet({ conditionalFormats: [rule('#F8DADC')] }),
    );
    expect(ruled).not.toBe(plain);
    expect(ruled).not.toBe(
      seedContentHash(sheet({ conditionalFormats: [rule('#FBE8A8')] })),
    );
  });
});

describe('seedContentHash with a field list', () => {
  const content = (first: string, second: string): SeedContent =>
    ({
      kind: 'doc',
      document: {
        blocks: [
          { id: first, type: 'paragraph', inlines: [{ text: '' }] },
          { id: second, type: 'paragraph', inlines: [{ text: '' }] },
        ],
      },
    }) as unknown as SeedContent;
  const list = (block: string, id = 'name'): FieldList => ({
    version: 1,
    source: {
      name: 'Request',
      law: 'Rule 1',
      revised: '2024-09-13',
      url: 'https://example.com/form',
      checkedAt: '2026-12-31',
    },
    pages: 1,
    lines: { name: { block, parts: [{ gap: '' }], fontSize: 10 } },
    fields: [{ id, label: 'Name', type: 'text', slots: [] }],
  });

  it('leaves a seed without a list at the hash it always had', () => {
    // Recorded before field lists existed: a different value here rewrites
    // and re-approves every public template on the next sync.
    expect(seedContentHash(content('a', 'b'))).toBe(
      '028bfb38dea481fae4cf9409fbe57873eee6f9f59b004318185ad97b75296461',
    );
  });

  it('moves when a list is added, and when only the list changes', () => {
    const base = seedContentHash(content('a', 'b'), list('a'));
    expect(base).not.toBe(seedContentHash(content('a', 'b')));
    expect(seedContentHash(content('a', 'b'), list('b'))).not.toBe(base);
    expect(seedContentHash(content('a', 'b'), list('a', 'other'))).not.toBe(
      base,
    );
  });

  it('ignores block ids that moved together, and only those', () => {
    const base = seedContentHash(content('a', 'b'), list('a'));
    expect(seedContentHash(content('x', 'y'), list('x'))).toBe(base);
    // A field that happens to be called like a block keeps its own name.
    expect(seedContentHash(content('a', 'b'), list('a', 'a'))).not.toBe(
      seedContentHash(content('x', 'y'), list('x', 'x')),
    );
    // A list pointing at no block is not one pointing at the first.
    expect(seedContentHash(content('a', 'b'), list('#0'))).not.toBe(base);
  });
});
