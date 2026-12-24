// @vitest-environment dom-free
import { describe, expect, it } from 'vitest';
import yorkie from '@yorkie-js/sdk';
import { MemSlidesStore, sectionSpans, type SlidesDocument, type SlidesStore } from '@wafflebase/slides';
import { YorkieSlidesStore, ensureSlidesRoot } from '@/app/slides/yorkie-slides-store.ts';
import type { YorkieSlidesRoot } from '@/types/slides-document.ts';

function makeDoc() {
  const doc = new yorkie.Document<YorkieSlidesRoot>(`sections-${Math.random()}`);
  ensureSlidesRoot(doc);
  return doc;
}

const shape = (doc: SlidesDocument) =>
  sectionSpans(doc).map((s) => ({
    name: s.name,
    // The layout tells the slides apart: ids differ between the stores.
    slides: doc.slides.slice(s.start, s.start + s.count).map((x) => x.layoutId),
  }));

const LAYOUTS = ['blank', 'title-slide', 'title-body', 'title-only', 'quote'];

describe('YorkieSlidesStore sections', () => {
  it('gives what MemSlidesStore gives, step by step', () => {
    const run = (store: SlidesStore) => {
      const seen: unknown[] = [];
      const step = <T,>(fn: () => T): T => {
        let out!: T;
        store.batch(() => (out = fn()));
        seen.push(shape(store.read()));
        return out;
      };
      const ids = step(() => LAYOUTS.map((l) => store.addSlide(l)));
      const b = step(() => store.addSection(ids[2], 'B'));
      const c = step(() => store.addSection(ids[4], 'C'));
      step(() => store.moveSection(c, 0));
      step(() => store.moveSection(c, 1));
      step(() => store.moveSlides([ids[0], ids[4]], 1, b));
      step(() => store.moveSlide(ids[3], 0));
      step(() => store.duplicateSlide(ids[2]));
      step(() => store.addSlide('caption', 1));
      step(() => store.renameSection(b, 'Bee'));
      step(() => store.removeSection(c));
      step(() => store.removeSection(b));
      const [last] = store.read().sections!;
      step(() => store.removeSection(last.id));
      return seen;
    };
    expect(run(new YorkieSlidesStore(makeDoc()))).toEqual(run(new MemSlidesStore()));
  });

  it('keeps every slide in its section when one with a stray tag is duplicated', () => {
    const doc = makeDoc();
    const store = new YorkieSlidesStore(doc);
    let ids: string[] = [];
    store.batch(() => (ids = ['blank', 'quote'].map((l) => store.addSlide(l))));
    store.batch(() => store.addSection(ids[1], 'B'));
    const [a, b] = store.read().sections!.map((s) => s.id);
    // What two moves at once can leave.
    doc.update((r) => {
      r.slides[0].sectionId = b;
      r.slides[1].sectionId = a;
    });
    const before = shape(store.read());
    store.batch(() => store.duplicateSlide(ids[0]));
    const after = shape(store.read());
    expect(after.map((s) => s.slides.length > 0)).toEqual(before.map((s) => s.slides.length > 0));
  });

  it('undoes each operation as one step', () => {
    const doc = makeDoc();
    const store = new YorkieSlidesStore(doc);
    let ids: string[] = [];
    store.batch(() => (ids = LAYOUTS.map((l) => store.addSlide(l))));
    let b = '';
    store.batch(() => (b = store.addSection(ids[2], 'B')));
    const before = shape(store.read());
    store.batch(() => store.moveSection(b, 0));
    store.undo();
    expect(shape(store.read())).toEqual(before);
    store.batch(() => store.removeSection(b));
    store.undo();
    expect(shape(store.read())).toEqual(before);
    store.undo();
    expect(store.read().sections).toBeUndefined();
  });

  it('stays valid when a client that knows no sections edits the slides', () => {
    const doc = makeDoc();
    const store = new YorkieSlidesStore(doc);
    let ids: string[] = [];
    store.batch(() => (ids = LAYOUTS.map((l) => store.addSlide(l))));
    store.batch(() => store.addSection(ids[2], 'B'));
    doc.update((r) => {
      // Its new slide has no tag; its move keeps the old one.
      (r.slides as unknown as { moveAfterByIndex(p: number, t: number): void }).moveAfterByIndex(4, 0);
      r.slides.splice(1, 0, { id: 'old', layoutId: 'quote', background: {}, elements: [], notes: [] } as never);
    });
    const deck = store.read();
    expect(deck.slides).toHaveLength(6);
    expect(sectionSpans(deck).map((s) => s.count)).toEqual([2, 4]);
    // The next move settles the stray tags.
    store.batch(() => store.moveSlide('old', 0));
    const spans = sectionSpans(store.read());
    store.read().slides.forEach((s, i) => {
      expect(s.sectionId).toBe(spans.find((x) => i >= x.start && i < x.start + x.count)!.id);
    });
  });

  it('reads junk without throwing', () => {
    const doc = makeDoc();
    const store = new YorkieSlidesStore(doc);
    store.batch(() => store.addSlide('blank'));
    doc.update((r) => {
      (r as { sections: unknown }).sections = [null, { id: 3 }, { id: 'a' }, 'x'];
    });
    expect(store.read().sections).toEqual([{ id: 'a', name: '' }]);
    store.batch(() => store.removeSection('a'));
    expect(store.read().sections).toBeUndefined();
  });

  it('is not written by a viewer', () => {
    const doc = new yorkie.Document<YorkieSlidesRoot>('viewer');
    ensureSlidesRoot(doc, { readOnly: true });
    expect(doc.getRoot().sections).toBeUndefined();
  });
});
