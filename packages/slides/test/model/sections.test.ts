import { describe, expect, it } from 'vitest';
import { migrateSections, planSlideStep, sectionIdForMove, sectionSpans, sectionTagFixes } from '../../src/model/sections';

const deck = (tags: string, sections = 'AB') => ({
  sections: [...sections].map((id) => ({ id, name: `Section ${id}` })),
  slides: [...tags].map((t, i) => ({ id: `s${i}`, ...(t !== '.' && { sectionId: t }) })),
});
/** The section of each slide, as one string. */
const resolved = (d: ReturnType<typeof deck>): string => {
  const spans = sectionSpans(d);
  return d.slides.map((_, i) => spans.find((s) => i >= s.start && i < s.start + s.count)!.id).join('');
};

describe('sectionSpans', () => {
  it('is empty for a deck without sections', () => {
    expect(sectionSpans({ slides: deck('AAB').slides })).toEqual([]);
    expect(sectionSpans(deck('AAB', ''))).toEqual([]);
  });

  it('covers every slide once, in order, empty sections included', () => {
    expect(sectionSpans(deck('AAC', 'ABC'))).toEqual([
      { id: 'A', name: 'Section A', start: 0, count: 2 },
      { id: 'B', name: 'Section B', start: 2, count: 0 },
      { id: 'C', name: 'Section C', start: 2, count: 1 },
    ]);
  });

  it('gives a slide without a usable tag the section of the one before it', () => {
    expect(resolved(deck('A.B.'))).toBe('AABB');
    expect(resolved(deck('AxB'))).toBe('AAB');
    expect(resolved(deck('.BB'))).toBe('BBB');
    expect(resolved(deck('..'))).toBe('AA');
  });

  it('overrules the fewest tags when a stray slide sits in another section', () => {
    // An older client moved a slide of B to the front, one of A to the end.
    expect(resolved(deck('BAAABB'))).toBe('AAAABB');
    expect(resolved(deck('AABBBA'))).toBe('AABBBB');
    expect(resolved(deck('AACBBC', 'ABC'))).toBe('AAABBC');
  });

  it('stays valid for any tags', () => {
    let seed = 1;
    for (let run = 0; run < 200; run++) {
      const tags = Array.from({ length: 12 }, () => 'ABCD.x'[(seed = (seed * 48271) % 2147483647) % 6]).join('');
      const d = deck(tags, 'ABCD');
      const spans = sectionSpans(d);
      expect(spans.map((s) => s.id).join('')).toBe('ABCD');
      let at = 0;
      for (const s of spans) {
        expect(s.start).toBe(at);
        at += s.count;
      }
      expect(at).toBe(12);
    }
  });

  it('handles a deck of 20,000 shuffled slides at once', () => {
    const slides = Array.from({ length: 20000 }, (_, i) => ({ id: `${i}`, sectionId: `${(i * 7919) % 500}` }));
    const sections = Array.from({ length: 500 }, (_, i) => ({ id: `${i}`, name: '' }));
    const t = performance.now();
    sectionSpans({ slides, sections });
    expect(performance.now() - t).toBeLessThan(500);
  });
});

describe('migrateSections', () => {
  it('drops entries without an id and repeated ids', () => {
    expect(
      migrateSections([{ id: 'a', name: 'A' }, null, { name: 'x' }, { id: 'a', name: 'again' }, { id: 'b', name: 3 }]),
    ).toEqual([{ id: 'a', name: 'A' }, { id: 'b', name: '' }]);
    expect(migrateSections('nope')).toEqual([]);
  });
});

describe('sectionTagFixes', () => {
  it('names only the slides whose tag is not what they resolve to', () => {
    expect(sectionTagFixes(deck('A.BBA'))).toEqual(new Map([['s1', 'A'], ['s4', 'B']]));
    expect(sectionTagFixes(deck('AB', ''))).toEqual(new Map());
  });
});

describe('sectionIdForMove', () => {
  const d = deck('AAB');
  it('takes the section of the slide before the slot', () => {
    expect(sectionIdForMove(d, new Set(['s2']), 1)).toBe('A');
    expect(sectionIdForMove(d, new Set(['s0']), 2)).toBe('B');
  });
  it('takes the first one at the front', () => {
    expect(sectionIdForMove(d, new Set(['s2']), 0)).toBe('A');
  });
  it('keeps the wanted section when the deck has it', () => {
    expect(sectionIdForMove(d, new Set(['s0']), 1, 'B')).toBe('B');
    expect(sectionIdForMove(d, new Set(['s0']), 1, 'gone')).toBe('A');
  });
  it('is undefined without sections', () => {
    expect(sectionIdForMove({ slides: d.slides }, new Set(['s0']), 1)).toBeUndefined();
  });
});

describe('planSlideStep', () => {
  const d = deck('AABC', 'ABCD');
  const go = (ids: string[], dir: 'up' | 'down', toEnd?: boolean) => {
    const p = planSlideStep(d, ids, dir, toEnd);
    return p && `${p.slideIds.join()}@${p.toIndex}${p.sectionId ?? ''}`;
  };
  it('steps inside a section, then across its edge at the same index', () => {
    expect(go(['s1'], 'up')).toBe('s1@0A');
    expect(go(['s2'], 'up')).toBe('s2@2A');
    expect(go(['s0'], 'down')).toBe('s0@1A');
    expect(go(['s1'], 'down')).toBe('s1@1B');
    expect(go(['s0', 's1'], 'down')).toBe('s0,s1@0B');
    // Into the empty section at the end.
    expect(go(['s3'], 'down')).toBe('s3@3D');
    expect(go(['s0'], 'up')).toBeUndefined();
  });
  it('jumps to the ends', () => {
    expect(go(['s2'], 'up', true)).toBe('s2@0A');
    expect(go(['s3'], 'down', true)).toBe('s3@3D');
    expect(go(['s0', 's1'], 'up', true)).toBeUndefined();
  });
  it('works without sections', () => {
    const plain = { slides: d.slides.map(({ id }) => ({ id })) };
    expect(planSlideStep(plain, ['s1'], 'up')).toEqual({ slideIds: ['s1'], toIndex: 0 });
    expect(planSlideStep(plain, ['s3', 's0'], 'down')).toBeUndefined();
    expect(planSlideStep(plain, ['s2', 's0'], 'down')).toEqual({ slideIds: ['s0', 's2'], toIndex: 1 });
    expect(planSlideStep(plain, ['gone'], 'up')).toBeUndefined();
  });
});
