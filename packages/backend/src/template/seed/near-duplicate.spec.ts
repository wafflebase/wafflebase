import { TEMPLATE_CATALOG } from './catalog';
import {
  fingerprint,
  jaccard,
  nearDuplicates,
  pairKey,
  scorePairs,
  shingles,
  structureSimilarity,
  textSimilarity,
  textTokens,
  type Fingerprint,
} from './near-duplicate';
import { NEAR_DUPLICATE_ALLOW } from './near-duplicate-allow';
import type { TemplateSeed } from './types';

/**
 * Near-duplicate gate (docs/design/template-catalog-scaling.md §2.2). A
 * same-kind pair whose structure is > 0.8 alike and whose title/tags are
 * > 0.5 alike fails unless `near-duplicate-allow.ts` lists it with a reason;
 * an allow entry that no longer matches a pair fails too, mirroring
 * `lint.spec.ts`.
 */

/** A minimal note seed: its structure is its heading run. */
const note = (
  slug: string,
  title: string,
  tags: string[],
  headings: string[],
): TemplateSeed => ({
  slug,
  title,
  description: '',
  category: TEMPLATE_CATALOG[0].category,
  tags,
  content: {
    kind: 'note',
    document: { content: headings.map((h) => `## ${h}\nbody`).join('\n\n') },
  },
});

describe('near-duplicate similarity', () => {
  it('shingles a sequence into adjacent pairs', () => {
    expect(shingles(['a', 'b', 'c'])).toEqual(['a\u241fb', 'b\u241fc']);
    expect(shingles(['a'])).toEqual(['a']);
    expect(shingles([])).toEqual([]);
  });

  it('scores Jaccard, with two empty sets at 0', () => {
    expect(jaccard(['a', 'b'], ['b', 'c'])).toBeCloseTo(1 / 3);
    expect(jaccard(['a'], ['a'])).toBe(1);
    expect(jaccard([], [])).toBe(0);
  });

  it('weighs order in the sequence but not in the set', () => {
    const base: Fingerprint = { sequence: ['a', 'b', 'c'], set: ['x', 'y'] };
    expect(
      structureSimilarity(base, { sequence: ['a', 'b', 'c'], set: ['y', 'x'] }),
    ).toBe(1);
    // Same tokens, reversed: no shingle survives, only the set matches.
    expect(
      structureSimilarity(base, { sequence: ['c', 'b', 'a'], set: ['x', 'y'] }),
    ).toBeCloseTo(2 / 6);
  });

  it('tokenizes title and tags in any script', () => {
    expect(textTokens('Weekly 1:1 — notes', ['team-sync', '회의록'])).toEqual([
      'weekly',
      '1',
      '1',
      'notes',
      'team',
      'sync',
      '회의록',
    ]);
    expect(
      textSimilarity(
        { title: 'Sprint review', tags: ['agile'] },
        { title: 'Sprint retro', tags: ['agile'] },
      ),
    ).toBeCloseTo(2 / 4);
  });

  it('fingerprints a note by its heading levels and text', () => {
    expect(
      fingerprint(note('n', 'N', [], ['Agenda <date>', 'Actions'])).sequence,
    ).toEqual(['h2:agenda', 'h2:actions']);
  });

  it('flags a same-structure, same-topic pair', () => {
    const headings = ['Agenda', 'Updates', 'Risks', 'Decisions', 'Actions'];
    const a = note('team-sync', 'Team sync notes', ['meeting'], headings);
    const b = note(
      'team-sync-notes',
      'Team sync',
      ['meeting', 'notes'],
      [...headings],
    );
    expect(nearDuplicates([a, b])).toEqual([
      expect.objectContaining({ a: 'team-sync', b: 'team-sync-notes' }),
    ]);
  });

  it('passes a same-structure pair whose topics differ', () => {
    const headings = ['Agenda', 'Updates', 'Risks', 'Decisions', 'Actions'];
    const a = note('team-sync', 'Team sync notes', ['meeting'], headings);
    const b = note('board-meeting', 'Board minutes', ['governance'], headings);
    expect(nearDuplicates([a, b])).toEqual([]);
  });

  it('never compares a Korean variant with its English template', () => {
    const headings = ['Agenda', 'Updates', 'Risks'];
    const en = note('team-sync', 'Team sync', ['meeting'], headings);
    const ko = note('team-sync.ko', 'Team sync', ['meeting'], headings);
    expect(scorePairs([en, ko])).toEqual([]);
    // A shared familyKey groups seeds whose slugs do not line up.
    const keyed = { ...ko, slug: 'team-sync-kr', familyKey: 'team-sync' };
    expect(scorePairs([en, keyed])).toEqual([]);
  });

  it('never compares seeds of different kinds', () => {
    const a = note('x', 'Same', [], ['A', 'B']);
    const b = {
      ...note('y', 'Same', [], ['A', 'B']),
      content: TEMPLATE_CATALOG[0].content,
    };
    expect(scorePairs([a, b])).toEqual([]);
  });
});

// The synthetic cases above only exercise notes. These run every kind's real
// fingerprint, so a fingerprint that goes blank or constant for one kind —
// which would silently switch the gate off for it — fails here.
describe.each(
  (['slides', 'sheet', 'doc', 'note', 'board', 'form'] as const).map((kind) => [
    kind,
    TEMPLATE_CATALOG.filter((s) => s.content.kind === kind),
  ]),
)('%s fingerprint', (kind, seeds) => {
  it('flags a renamed copy of a real seed', () => {
    expect(seeds.length).toBeGreaterThan(0);
    const original = seeds[0];
    const copy = { ...original, slug: `${original.slug}-copy` };
    expect(nearDuplicates([original, copy])).toEqual([
      expect.objectContaining({ kind, structure: 1, text: 1 }),
    ]);
  });

  it('tells two different seeds of the kind apart', () => {
    if (seeds.length < 2) return;
    expect(
      structureSimilarity(fingerprint(seeds[0]), fingerprint(seeds[1])),
    ).toBeLessThan(1);
  });
});

describe('a doc made of tables', () => {
  const table = (cells: string[]): TemplateSeed => ({
    ...note('form', 'Form', [], []),
    content: {
      kind: 'doc',
      document: {
        blocks: [
          {
            id: 't',
            type: 'table',
            inlines: [],
            style: {},
            tableData: {
              columnWidths: [],
              rows: [
                {
                  cells: cells.map((text, i) => ({
                    blocks: [{ id: `c${i}`, inlines: [{ text, style: {} }] }],
                    style: {},
                  })),
                },
              ],
            },
          },
        ],
      } as unknown as Extract<
        TemplateSeed['content'],
        { kind: 'doc' }
      >['document'],
    },
  });

  it('is compared on its cell labels, not on its notices', () => {
    const notice = 'A sentence that the forms of one office all end with.';
    expect(fingerprint(table(['성명', '', '주소', notice])).sequence).toEqual([
      'cell:성명',
      'cell:주소',
    ]);
  });
});

describe('seed templates have no unlisted near-duplicates', () => {
  const found = nearDuplicates(TEMPLATE_CATALOG);
  const allowed = new Set(NEAR_DUPLICATE_ALLOW.map((e) => pairKey(e.a, e.b)));

  it('fingerprints every seed with something to compare', () => {
    // An empty fingerprint scores 0 against everything, which would let a
    // kind slip past the gate unnoticed. `retrospective-board` predates
    // sections, so a board may legitimately carry only its grid token.
    for (const seed of TEMPLATE_CATALOG) {
      const fp = fingerprint(seed);
      expect([seed.slug, fp.sequence.length + fp.set.length > 0]).toEqual([
        seed.slug,
        true,
      ]);
    }
  });

  it('every allow entry carries a reason', () => {
    for (const e of NEAR_DUPLICATE_ALLOW) expect(e.reason.trim()).not.toBe('');
  });

  it('has no near-duplicate pairs beyond the allow list', () => {
    // A failure lists each pair with its scores: make the two templates
    // genuinely different, drop one, or add the pair to
    // near-duplicate-allow.ts with a reason both earn a place.
    expect(found.filter((p) => !allowed.has(pairKey(p.a, p.b)))).toEqual([]);
  });

  it('has no stale allow entries', () => {
    const seen = new Set(found.map((p) => pairKey(p.a, p.b)));
    expect(
      NEAR_DUPLICATE_ALLOW.map((e) => pairKey(e.a, e.b)).filter(
        (k) => !seen.has(k),
      ),
    ).toEqual([]);
  });
});
