import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { TEMPLATE_CATALOG } from './catalog';
import {
  NO_ATTRIBUTION,
  classifyLicense,
  collectExternalRefs,
  refKey,
  renderAttribution,
  validateImported,
  validateSeedProvenance,
} from './provenance';
import type {
  ImportedProvenance,
  SeedAsset,
  SeedContent,
  TemplateSeed,
} from './types';

const PHOTO = 'https://images.example.com/photo-123.webp';

function asset(overrides: Partial<SeedAsset> = {}): SeedAsset {
  return {
    ref: PHOTO,
    sourceUrl: 'https://unsplash.com/photos/abc',
    license: 'LicenseRef-Unsplash',
    author: 'Jane Doe',
    retrievedAt: '2026-12-01',
    ...overrides,
  };
}

/** A slides seed whose one slide holds an image element with `src`. */
function seedWithImage(src: string, assets?: SeedAsset[]): TemplateSeed {
  const content = {
    kind: 'slides',
    document: {
      slides: [
        {
          id: 's1',
          elements: [{ id: 'e1', type: 'image', data: { src } }],
        },
      ],
    },
  } as unknown as SeedContent;
  return {
    slug: 'synthetic',
    title: 'Synthetic',
    description: 'A seed built by the test.',
    category: 'work/meeting-notes' as TemplateSeed['category'],
    tags: [],
    content,
    assets,
  };
}

describe('the template catalogue', () => {
  it('references nothing without a licensed assets entry', () => {
    const problems = TEMPLATE_CATALOG.flatMap(validateSeedProvenance);
    expect(problems).toEqual([]);
  });

  it('carries the generated Attribution section in its README', () => {
    const readme = readFileSync(
      path.join(__dirname, 'catalog', 'README.md'),
      'utf8',
    );
    const section = /^## Attribution\n\n([\s\S]*?)\n+## /m.exec(readme);
    expect(section).not.toBeNull();
    const body = section![1].replace(/<!--[\s\S]*?-->/g, '').trim();
    expect(body).toBe(renderAttribution(TEMPLATE_CATALOG));
  });
});

describe('collectExternalRefs', () => {
  it('finds image sources, links and URLs in prose', () => {
    const refs = collectExternalRefs({
      kind: 'doc',
      document: {
        blocks: [
          {
            inlines: [
              { text: 'logo', style: { image: { src: 'logo.png' } } },
              { text: 'site', style: { href: 'https://example.com/a' } },
              { text: 'see #top', style: { href: '#top' } },
            ],
          },
        ],
      },
    });
    expect(refs.map((r) => r.ref)).toEqual([
      'logo.png',
      'https://example.com/a',
    ]);
    expect(refs[0].path).toBe('document.blocks[0].inlines[0].style.image.src');
  });

  it('finds markdown images, asset ids and data URIs inside text', () => {
    const data = 'data:image/png;base64,iVBORw0KGgo=';
    const refs = collectExternalRefs({
      kind: 'note',
      document: {
        content: `# Plan\n\n![hero](https://cdn.example.com/h.jpg). Also asset:abc123 and ${data}`,
      },
    });
    expect(refs.map((r) => r.ref)).toEqual([
      'https://cdn.example.com/h.jpg',
      'asset:abc123',
      refKey(data),
    ]);
    expect(refKey(data)).toMatch(/^data:sha256-[0-9a-f]{64}$/);
  });

  it('finds blob: and file: URLs inside text', () => {
    const refs = collectExternalRefs({
      kind: 'note',
      document: {
        content:
          'See blob:https://app.example.com/1f2e and file:///Users/x/logo.png.',
      },
    });
    expect(refs.map((r) => r.ref)).toEqual([
      'https://app.example.com/1f2e',
      'file:///Users/x/logo.png',
    ]);
  });

  it('finds URLs in sheet cells and formulas, not ordinary words', () => {
    const refs = collectExternalRefs({
      kind: 'sheet',
      cells: {
        A1: { v: 'Raw data: 12, metadata:x' },
        A2: { f: '=HYPERLINK("https://example.org/report","Report")' },
        A3: { v: '//cdn.example.com/x.png' },
      },
    });
    expect(refs.map((r) => r.ref)).toEqual([
      'https://example.org/report',
      '//cdn.example.com/x.png',
    ]);
  });

  it('can leave out an address a form prints, but not a link or an image', () => {
    const inlines = [
      { text: 'http://www.example.go.kr', style: {} },
      { text: '누리집', style: { href: 'https://www.example.go.kr/a' } },
      { text: ' ', style: { image: { src: PHOTO } } },
    ];
    const refs = collectExternalRefs(
      { document: { blocks: [{ inlines }] } },
      { printedText: true },
    );
    expect(refs.map((r) => r.ref)).toEqual([
      'https://www.example.go.kr/a',
      PHOTO,
    ]);
  });

  it('deduplicates a reference used twice', () => {
    expect(collectExternalRefs([{ src: PHOTO }, { src: PHOTO }])).toHaveLength(
      1,
    );
  });
});

describe('classifyLicense', () => {
  it.each([
    ['CC0-1.0', true],
    ['CC-BY-4.0', true],
    ['ISC', true],
    ['LicenseRef-Unsplash', true],
    ['CC-BY-NC-4.0', 'non-commercial'],
    ['CC-BY-NC-SA-4.0', 'non-commercial'],
    ['CC-BY-ND-4.0', 'no-derivatives'],
    ['CC-BY-SA-4.0', 'copyleft'],
    ['LGPL-3.0-only', 'copyleft'],
    ['NOASSERTION', 'no-assertion'],
    ['LicenseRef-Whatever', 'unknown'],
    ['', 'unknown'],
  ])('%s', (license, expected) => {
    const verdict = classifyLicense(license);
    if (expected === true) expect(verdict).toEqual({ ok: true });
    else expect(verdict).toEqual({ ok: false, reason: expected });
  });
});

describe('validateSeedProvenance', () => {
  it('passes a seed with no external references and no assets', () => {
    expect(validateSeedProvenance(seedWithImage('#anchor'))).toEqual([]);
  });

  it('passes a reference with one valid entry', () => {
    expect(validateSeedProvenance(seedWithImage(PHOTO, [asset()]))).toEqual([]);
  });

  it('fails a URL with no entry', () => {
    expect(validateSeedProvenance(seedWithImage(PHOTO))).toEqual([
      `synthetic: "${PHOTO}" at document.slides[0].elements[0].data.src has no assets entry`,
    ]);
  });

  it('fails a reference with two entries', () => {
    const problems = validateSeedProvenance(
      seedWithImage(PHOTO, [asset(), asset()]),
    );
    expect(problems).toEqual([expect.stringContaining('has 2 assets entries')]);
  });

  it('fails a non-commercial licence', () => {
    const problems = validateSeedProvenance(
      seedWithImage(PHOTO, [asset({ license: 'CC-BY-NC-4.0' })]),
    );
    expect(problems).toEqual([
      expect.stringContaining('rejected (non-commercial)'),
    ]);
  });

  it('fails a stale entry that matches nothing', () => {
    const problems = validateSeedProvenance(
      seedWithImage(PHOTO, [
        asset(),
        asset({ ref: 'https://gone.example.com/x.png' }),
      ]),
    );
    expect(problems).toEqual([
      expect.stringContaining('matches nothing in the content (stale)'),
    ]);
  });

  it('fails CC-BY without attribution, and passes it with one', () => {
    const bare = asset({ license: 'CC-BY-4.0' });
    expect(validateSeedProvenance(seedWithImage(PHOTO, [bare]))).toEqual([
      expect.stringContaining('CC-BY-4.0 requires a non-empty attribution'),
    ]);
    const credited = asset({
      license: 'CC-BY-4.0',
      attribution: '"Harbour" by Jane Doe, CC BY 4.0',
    });
    expect(validateSeedProvenance(seedWithImage(PHOTO, [credited]))).toEqual(
      [],
    );
  });

  it('fails an entry missing its source, author or date', () => {
    const problems = validateSeedProvenance(
      seedWithImage(PHOTO, [
        asset({ sourceUrl: '', author: ' ', retrievedAt: 'Dec 1' }),
      ]),
    );
    expect(problems).toHaveLength(3);
  });

  it('matches a data URI by its digest', () => {
    const data = 'data:image/png;base64,iVBORw0KGgo=';
    expect(
      validateSeedProvenance(
        seedWithImage(data, [asset({ ref: refKey(data) })]),
      ),
    ).toEqual([]);
  });
});

describe('the record of an imported template', () => {
  const imported = (): ImportedProvenance => ({
    license: 'LicenseRef-KR-Copyright-Act-Art7',
    source: {
      url: 'https://law.example.com/form',
      sha256: 'a'.repeat(64),
      author: 'Ministry',
      retrievedAt: '2026-12-01',
    },
    form: { name: 'Form', law: 'Rule No. 1', revised: '2024-01-02' },
    modifications: [],
    currency: { status: 'confirmed', checkedAt: '2026-12-02', note: 'Same' },
    assets: [],
    checkedBy: 'someone',
    checkedAt: '2026-12-02',
  });

  it('passes when complete', () => {
    expect(validateImported(imported())).toEqual([]);
  });

  it('fails the skeleton the import command writes', () => {
    const blank = {
      ...imported(),
      license: '',
      source: { url: '', sha256: '', author: '', retrievedAt: '' },
      form: { name: '', law: '', revised: '' },
      currency: { status: 'unconfirmed' as const, checkedAt: '', note: '' },
      checkedBy: '',
      checkedAt: '',
    };
    expect(validateImported(blank).length).toBeGreaterThan(8);
  });

  it('is part of what a seed is checked for', () => {
    const seed: TemplateSeed = {
      ...seedWithImage('#x'),
      provenance: { ...imported(), license: 'CC-BY-NC-4.0' },
    };
    expect(validateSeedProvenance(seed)).toEqual([
      expect.stringContaining('CC-BY-NC-4.0'),
    ]);
  });
});

describe('renderAttribution', () => {
  it('says None when no seed has assets', () => {
    expect(renderAttribution([seedWithImage('#x')])).toBe(NO_ATTRIBUTION);
  });

  it('prints one line per asset, preferring the attribution text', () => {
    const seed = seedWithImage(PHOTO, [
      asset({
        license: 'CC-BY-4.0',
        attribution: '"Harbour" by Jane Doe, CC BY 4.0',
        modifications: 'Cropped to 16:9',
      }),
      asset({ ref: 'asset:ff' }),
    ]);
    expect(renderAttribution([seed])).toBe(
      [
        '- `synthetic`: "Harbour" by Jane Doe, CC BY 4.0 (https://unsplash.com/photos/abc). Modified: Cropped to 16:9',
        '- `synthetic`: Jane Doe, LicenseRef-Unsplash (https://unsplash.com/photos/abc).',
      ].join('\n'),
    );
  });
});
