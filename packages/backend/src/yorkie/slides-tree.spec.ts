import yorkie, { Document as YorkieDocument } from '@yorkie-js/sdk';
import {
  readSlidesRoot,
  SlidesYorkieRoot,
  writeSlidesRoot,
} from './slides-tree';
import { MAX_DECK_SLIDE_HEIGHT } from '@wafflebase/slides';
import type { SlidesDocument } from './yorkie.types';

function makeDeck(): SlidesDocument {
  const theme = {
    id: 'default-light',
    name: 'Simple Light',
    colors: {
      text: '#202124',
      background: '#FFFFFF',
      textSecondary: '#5F6368',
      backgroundAlt: '#F1F3F4',
      accent1: '#1A73E8',
      accent2: '#34A853',
      accent3: '#FBBC04',
      accent4: '#EA4335',
      accent5: '#673AB7',
      accent6: '#FF6D01',
      hyperlink: '#1A73E8',
      visitedHyperlink: '#7B1FA2',
    },
    fonts: { heading: 'Inter', body: 'Inter' },
  };
  const master = {
    id: 'default',
    name: 'Default',
    background: {
      fill: { kind: 'role' as const, role: 'background' as const },
    },
    placeholderStyles: {},
  };
  return {
    meta: { title: 'Imported Deck', themeId: theme.id, masterId: master.id },
    themes: [theme],
    masters: [master],
    layouts: [
      {
        id: 'title-body',
        masterId: master.id,
        name: 'Title and body',
        placeholders: [],
        staticElements: [],
      },
    ],
    slides: [
      {
        id: 'slide-1',
        layoutId: 'title-body',
        background: { fill: { kind: 'role', role: 'background' } },
        elements: [
          {
            id: 's1-el1',
            type: 'text',
            frame: { x: 100, y: 100, w: 600, h: 80, rotation: 0 },
            data: {
              blocks: [
                {
                  id: 'b1',
                  type: 'paragraph',
                  inlines: [{ text: 'Hello slides', style: { bold: true } }],
                  style: {
                    alignment: 'left',
                    lineHeight: 1.2,
                    marginTop: 0,
                    marginBottom: 0,
                    textIndent: 0,
                    marginLeft: 0,
                  },
                },
              ],
            },
          },
        ],
        notes: [],
      },
    ],
    guides: [],
  } as unknown as SlidesDocument;
}

describe('slides-tree', () => {
  let doc: YorkieDocument<SlidesYorkieRoot>;

  beforeEach(() => {
    // Offline Yorkie document — `doc.update` mutates the root without
    // needing a real client, so the writer/reader pair round-trips in
    // process. Mirrors `docs-tree.spec.ts`.
    doc = new yorkie.Document<SlidesYorkieRoot>(
      `slides-test-${Date.now()}-${Math.random()}`,
    );
  });

  it('round-trips a SlidesDocument through writeSlidesRoot/readSlidesRoot', () => {
    const original = makeDeck();

    doc.update((root) => writeSlidesRoot(root, original));
    const result = readSlidesRoot(doc.getRoot());

    expect(result).toEqual(original);
  });

  it('keeps sections, and drops them with a deck that has none', () => {
    const base = makeDeck();
    const deck = {
      ...base,
      slides: base.slides.map((s) => ({ ...s, sectionId: 'a' })),
      sections: [
        { id: 'a', name: 'Intro' },
        { id: 'b', name: 'Empty' },
      ],
    };
    doc.update((root) => writeSlidesRoot(root, deck));
    expect(readSlidesRoot(doc.getRoot())).toEqual(deck);

    doc.update((root) => writeSlidesRoot(root, base));
    expect(readSlidesRoot(doc.getRoot())).toEqual(base);
  });

  it('reads past section entries that are not sections', () => {
    doc.update((root) => {
      writeSlidesRoot(root, makeDeck());
      root.sections = [
        null,
        3,
        { id: 'a', name: 'Intro' },
        { name: 'no id' },
        { id: 'a', name: 'again' },
      ] as never;
    });
    expect(readSlidesRoot(doc.getRoot()).sections).toEqual([
      { id: 'a', name: 'Intro' },
    ]);
  });

  it('replaces every top-level field on a subsequent write', () => {
    doc.update((root) => writeSlidesRoot(root, makeDeck()));
    const second: SlidesDocument = {
      ...makeDeck(),
      meta: {
        title: 'Replaced',
        themeId: 'default-light',
        masterId: 'default',
      },
      slides: [
        {
          id: 'only-slide',
          layoutId: 'title-body',
          background: { fill: { kind: 'role', role: 'background' } },
          elements: [],
          notes: [],
        },
      ],
    };

    doc.update((root) => writeSlidesRoot(root, second));
    const result = readSlidesRoot(doc.getRoot());

    expect(result.meta.title).toBe('Replaced');
    expect(result.slides).toHaveLength(1);
    expect(result.slides[0].id).toBe('only-slide');
  });

  it('preserves the PPTX-import meta fields (pxPerPt, slideHeight, unit, recentColors)', () => {
    const original: SlidesDocument = {
      ...makeDeck(),
      meta: {
        title: '4:3 import',
        themeId: 'default-light',
        masterId: 'default',
        pxPerPt: 2.667,
        slideHeight: 1440,
        firstSlideNumber: 5,
        unit: 'cm',
        recentColors: ['#ff0000'],
      },
    };

    doc.update((root) => writeSlidesRoot(root, original));
    const result = readSlidesRoot(doc.getRoot());

    expect(result.meta).toEqual(original.meta);
  });

  it('stores embedded fonts, but only from our own font route', () => {
    const font = {
      family: 'Brand Bold',
      src: '/fonts/0b9f3f0e-1111-4222-8333-444455556666.ttf',
      weight: '1 1000',
    };
    const original = makeDeck();
    doc.update((root) =>
      writeSlidesRoot(root, {
        ...original,
        meta: {
          ...original.meta,
          fonts: [font, { family: 'X', src: 'https://evil.example/x.ttf' }],
        },
      }),
    );
    expect(doc.getRoot().toJS().meta?.fonts).toEqual([font]);
    expect(readSlidesRoot(doc.getRoot()).meta.fonts).toEqual([font]);
  });

  it('drops invalid optional meta values instead of storing them', () => {
    const original = makeDeck();
    doc.update((root) =>
      writeSlidesRoot(root, {
        ...original,
        meta: {
          ...original.meta,
          pxPerPt: Number.NaN,
          slideHeight: -1,
        },
      }),
    );
    // Inspect the stored root, not just the read: the read filters through
    // `migrateMeta` as well, so it alone would hide a writer that stored them.
    const stored = doc.getRoot().toJS().meta;
    expect(stored).not.toHaveProperty('pxPerPt');
    expect(stored).not.toHaveProperty('slideHeight');
  });

  it('normalizes unit and recentColors on write', () => {
    const original = makeDeck();
    doc.update((root) =>
      writeSlidesRoot(root, {
        ...original,
        meta: {
          ...original.meta,
          unit: 'px' as unknown as 'cm',
          recentColors: ['#FF0000', '#ff0000', 7 as unknown as string],
        },
      }),
    );
    const stored = doc.getRoot().toJS().meta;
    expect(stored).not.toHaveProperty('unit');
    expect(stored?.recentColors).toEqual(['#ff0000']);
  });

  it('clamps an out-of-range slideHeight to MAX_DECK_SLIDE_HEIGHT on write', () => {
    const original = makeDeck();
    doc.update((root) =>
      writeSlidesRoot(root, {
        ...original,
        meta: { ...original.meta, slideHeight: 1e12 },
      }),
    );
    expect(doc.getRoot().toJS().meta?.slideHeight).toBe(MAX_DECK_SLIDE_HEIGHT);
    expect(readSlidesRoot(doc.getRoot()).meta.slideHeight).toBe(
      MAX_DECK_SLIDE_HEIGHT,
    );
  });

  it('returns sensible defaults when reading an empty root', () => {
    const result = readSlidesRoot(doc.getRoot());
    expect(result.meta.title).toBe('Untitled presentation');
    expect(result.themes).toEqual([]);
    expect(result.masters).toEqual([]);
    expect(result.layouts).toEqual([]);
    expect(result.slides).toEqual([]);
  });
});
