import { describe, expect, it } from 'vitest';
import { MemSlidesStore } from '../../src/store/memory';
import { sectionSpans } from '../../src/model/sections';

function setup(n: number) {
  const store = new MemSlidesStore();
  const ids: string[] = [];
  store.batch(() => {
    for (let i = 0; i < n; i++) ids.push(store.addSlide('blank'));
  });
  /** `Name:indexes…` of each section, by the slides' first position. */
  const outline = () => {
    const doc = store.read();
    return sectionSpans(doc)
      .map((s) => `${s.name}:${doc.slides.slice(s.start, s.start + s.count).map((x) => ids.indexOf(x.id)).join('')}`)
      .join(' ');
  };
  const run = <T>(fn: () => T): T => {
    let out!: T;
    store.batch(() => (out = fn()));
    return out;
  };
  return { store, ids, outline, run };
}

describe('MemSlidesStore sections', () => {
  it('puts the slides before the first section in a default one', () => {
    const { store, ids, outline, run } = setup(4);
    run(() => store.addSection(ids[2], 'B'));
    expect(outline()).toBe('Default section:01 B:23');
    run(() => store.addSection(ids[3], 'C'));
    expect(outline()).toBe('Default section:01 B:2 C:3');
    store.undo();
    store.undo();
    expect(outline()).toBe('');
    expect(store.read().slides.every((s) => s.sectionId === undefined)).toBe(true);
  });

  it('starts the only section at the first slide', () => {
    const { store, ids, outline, run } = setup(2);
    run(() => store.addSection(ids[0], 'A'));
    expect(outline()).toBe('A:01');
  });

  it('renames, moves and removes', () => {
    const { store, ids, outline, run } = setup(4);
    const a = run(() => store.addSection(ids[0], 'A'));
    const b = run(() => store.addSection(ids[1], 'B'));
    const c = run(() => store.addSection(ids[3], 'C'));
    run(() => store.renameSection(b, 'Bee'));
    run(() => store.moveSection(b, 0));
    expect(outline()).toBe('Bee:12 A:0 C:3');
    run(() => store.moveSection(b, 2));
    expect(outline()).toBe('A:0 C:3 Bee:12');
    run(() => store.removeSection(c));
    expect(outline()).toBe('A:03 Bee:12');
    run(() => store.removeSection(a));
    expect(outline()).toBe('Bee:0312');
    run(() => store.removeSection(b));
    expect(outline()).toBe('');
    expect(store.read().sections).toBeUndefined();
  });

  it('moves slides between sections, and into an empty one', () => {
    const { store, ids, outline, run } = setup(4);
    const a = run(() => store.addSection(ids[0], 'A'));
    const b = run(() => store.addSection(ids[2], 'B'));
    // The same slot is the end of A or the start of B.
    run(() => store.moveSlides([ids[3]], 2, a));
    expect(outline()).toBe('A:013 B:2');
    run(() => store.moveSlide(ids[2], 0));
    expect(outline()).toBe('A:2013 B:');
    run(() => store.moveSlides([ids[1], ids[3]], 2, b));
    expect(outline()).toBe('A:20 B:13');
  });

  it('puts new and copied slides in the section of the slide before', () => {
    const { store, ids, outline, run } = setup(2);
    run(() => store.addSection(ids[0], 'A'));
    run(() => store.addSection(ids[1], 'B'));
    ids.push(run(() => store.addSlide('blank', 1)));
    ids.push(run(() => store.duplicateSlide(ids[0])));
    expect(outline()).toBe('A:032 B:1');
  });
});
