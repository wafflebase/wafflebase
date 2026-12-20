// @vitest-environment dom-free
import { describe, expect, it } from 'vitest';
import { Document } from '@yorkie-js/sdk';
import {
  questionBranches,
  type FormDefinition,
  type FormQuestion,
} from '@wafflebase/core/forms';
import {
  initialFormRoot,
  normalizeFormRoot,
  type FormPresence,
  type YorkieFormRoot,
} from '@/types/form-document';
import { FormStore } from './form-store';

function makeDoc(key = 'form-test'): Document<YorkieFormRoot, FormPresence> {
  const doc = new Document<YorkieFormRoot, FormPresence>(key);
  const seed = initialFormRoot();
  doc.update((root) => {
    root.title = seed.title;
    root.description = seed.description;
    root.items = seed.items;
    root.theme = seed.theme;
    root.settings = seed.settings;
  });
  return doc;
}

function read(doc: Document<YorkieFormRoot, FormPresence>): FormDefinition {
  return normalizeFormRoot(JSON.parse(doc.getRoot().toJSON()));
}

function question(def: FormDefinition, id: string): FormQuestion {
  const item = def.items.find((i) => i.id === id);
  if (!item || item.kind !== 'question') throw new Error(`no question ${id}`);
  return item;
}

describe('FormStore', () => {
  it('adds questions and sections after an item or at the end', () => {
    const doc = makeDoc();
    const store = new FormStore(doc);
    const first = read(doc).items[0].id;
    const section = store.addSection();
    const q = store.addQuestion('choice', first);
    const ids = read(doc).items.map((i) => i.id);
    expect(ids).toEqual([first, q, section]);
    const added = question(read(doc), q);
    expect(added.type).toBe('choice');
    expect(added.options).toHaveLength(1);
  });

  it('removes and duplicates items with fresh ids', () => {
    const doc = makeDoc();
    const store = new FormStore(doc);
    const q = store.addQuestion('choice');
    store.setOptionLabel(q, question(read(doc), q).options![0].id, 'Laptop');
    const copy = store.duplicateItem(q)!;
    const def = read(doc);
    expect(def.items.map((i) => i.id).indexOf(copy)).toBe(
      def.items.map((i) => i.id).indexOf(q) + 1,
    );
    const original = question(def, q);
    const duplicated = question(def, copy);
    expect(duplicated.options![0].label).toBe('Laptop');
    expect(duplicated.options![0].id).not.toBe(original.options![0].id);

    store.removeItem(q);
    expect(read(doc).items.some((i) => i.id === q)).toBe(false);
  });

  it('moves items in place', () => {
    const doc = makeDoc();
    const store = new FormStore(doc);
    const a = read(doc).items[0].id;
    const b = store.addQuestion('short');
    const c = store.addQuestion('short');
    store.moveItem(c, 0);
    expect(read(doc).items.map((i) => i.id)).toEqual([c, a, b]);
    store.moveItem(c, 2);
    expect(read(doc).items.map((i) => i.id)).toEqual([a, b, c]);
    store.moveItem(a, 1);
    expect(read(doc).items.map((i) => i.id)).toEqual([b, a, c]);
  });

  it('keeps a peer edit on a question moved concurrently', () => {
    const mine = new Document<YorkieFormRoot, FormPresence>('form-peers');
    const peer = new Document<YorkieFormRoot, FormPresence>('form-peers');
    mine.setActor('000000000000000000000001');
    peer.setActor('000000000000000000000002');
    const seed = initialFormRoot();
    mine.update((root) => {
      root.items = seed.items;
    });
    const store = new FormStore(mine);
    const a = read(mine).items[0].id;
    const b = store.addQuestion('short');
    peer.applyChangePack(mine.createChangePack());

    // Concurrently: I drag b to the top while the peer retitles it.
    store.moveItem(b, 0);
    new FormStore(peer).updateQuestion(b, { title: 'Renamed' });
    mine.applyChangePack(peer.createChangePack());

    const def = read(mine);
    expect(def.items.map((i) => i.id)).toEqual([b, a]);
    expect(question(def, b).title).toBe('Renamed');
  });

  it('updates question fields and omits a removed description', () => {
    const doc = makeDoc();
    const store = new FormStore(doc);
    const id = read(doc).items[0].id;
    store.updateQuestion(id, { title: 'Name', description: 'Full name', required: true });
    expect(question(read(doc), id)).toMatchObject({
      title: 'Name',
      description: 'Full name',
      required: true,
    });
    store.updateQuestion(id, { description: null });
    expect('description' in question(read(doc), id)).toBe(false);
  });

  it('keeps what still applies when the type changes', () => {
    const doc = makeDoc();
    const store = new FormStore(doc);
    const section = store.addSection();
    const id = store.addQuestion('choice');
    const optionId = question(read(doc), id).options![0].id;
    store.setOptionGoTo(id, optionId, { kind: 'section', sectionId: section });

    store.setQuestionType(id, 'checkboxes');
    let q = question(read(doc), id);
    expect(q.options).toHaveLength(1);
    expect(q.options![0].goTo).toBeUndefined();
    expect('branching' in q).toBe(false);

    store.setQuestionType(id, 'short');
    store.setValidation(id, { kind: 'email' });
    q = question(read(doc), id);
    expect(q.options).toBeUndefined();
    expect(q.validation).toEqual({ kind: 'email' });

    store.setQuestionType(id, 'scale');
    q = question(read(doc), id);
    expect(q.validation).toBeUndefined();
    expect(q.scale).toEqual({ min: 1, max: 5 });

    store.setQuestionType(id, 'rating');
    q = question(read(doc), id);
    expect(q.scale).toBeUndefined();
    expect(q.rating).toEqual({ max: 5 });

    store.setQuestionType(id, 'datetime');
    q = question(read(doc), id);
    expect(q.rating).toBeUndefined();
    expect(q.dateTime).toEqual({ start: 'today', from: '09:00', to: '18:00', step: 30 });

    store.setQuestionType(id, 'date');
    q = question(read(doc), id);
    expect(q.dateTime).toBeUndefined();
  });

  it('writes a datetime range without absent bounds or an every-day list', () => {
    const doc = makeDoc();
    const store = new FormStore(doc);
    const id = store.addQuestion('datetime');
    expect(question(read(doc), id).dateTime).toEqual({
      start: 'today',
      from: '09:00',
      to: '18:00',
      step: 30,
    });

    store.setDateTime(id, {
      start: '2026-12-21',
      end: '2027-01-15',
      weekdays: [5, 1, 3],
      from: '10:00',
      to: '24:00',
      step: 60,
    });
    expect(question(read(doc), id).dateTime).toEqual({
      start: '2026-12-21',
      end: '2027-01-15',
      weekdays: [1, 3, 5],
      from: '10:00',
      to: '24:00',
      step: 60,
    });

    store.setDateTime(id, {
      start: 'today',
      end: undefined,
      weekdays: [0, 1, 2, 3, 4, 5, 6],
      from: '09:00',
      to: '18:00',
      step: 15,
    });
    expect(question(read(doc), id).dateTime).toEqual({
      start: 'today',
      from: '09:00',
      to: '18:00',
      step: 15,
    });

    // A capacity is rounded into 1..1000; the waitlist needs one.
    const base = { from: '09:00', to: '18:00', step: 30 } as const;
    store.setDateTime(id, { ...base, capacity: 10, waitlist: true });
    expect(question(read(doc), id).dateTime).toEqual({
      ...base,
      capacity: 10,
      waitlist: true,
    });
    store.setDateTime(id, { ...base, capacity: 2.6, waitlist: false });
    expect(question(read(doc), id).dateTime).toEqual({ ...base, capacity: 3 });
    store.setDateTime(id, { ...base, capacity: 5000 });
    expect(question(read(doc), id).dateTime!.capacity).toBe(1000);
    store.setDateTime(id, { ...base, capacity: 0 });
    expect(question(read(doc), id).dateTime!.capacity).toBe(1);
    store.setDateTime(id, { ...base, capacity: Number.NaN, waitlist: true });
    expect(question(read(doc), id).dateTime).toEqual(base);
    store.setDateTime(id, { ...base, capacity: undefined, waitlist: true });
    expect(question(read(doc), id).dateTime).toEqual(base);

    // Only datetime questions hold a range.
    const short = store.addQuestion('short');
    store.setDateTime(short, { from: '09:00', to: '18:00', step: 30 });
    expect(question(read(doc), short).dateTime).toBeUndefined();
  });

  it('adds, reorders, relabels, branches and removes options', () => {
    const doc = makeDoc();
    const store = new FormStore(doc);
    const section = store.addSection();
    const id = store.addQuestion('dropdown');
    const first = question(read(doc), id).options![0].id;
    const second = store.addOption(id, 'Monitor');
    const third = store.addOption(id, 'Other');
    store.moveOption(id, third, 0);
    expect(question(read(doc), id).options!.map((o) => o.id)).toEqual([
      third,
      first,
      second,
    ]);

    store.setOptionGoTo(id, second, { kind: 'section', sectionId: section });
    expect(question(read(doc), id).options![2].goTo).toEqual({
      kind: 'section',
      sectionId: section,
    });
    store.setOptionGoTo(id, second, { kind: 'next' });
    expect(question(read(doc), id).options![2].goTo).toBeUndefined();

    store.removeOption(id, first);
    expect(question(read(doc), id).options!.map((o) => o.label)).toEqual([
      'Other',
      'Monitor',
    ]);
  });

  it('toggles branching and keeps option targets while off', () => {
    const doc = makeDoc();
    const store = new FormStore(doc);
    const section = store.addSection();
    const id = store.addQuestion('choice');
    const optionId = question(read(doc), id).options![0].id;
    expect(question(read(doc), id).branching).toBeUndefined();
    expect(questionBranches(question(read(doc), id))).toBe(false);

    store.setQuestionBranching(id, true);
    expect(questionBranches(question(read(doc), id))).toBe(true);
    store.setOptionGoTo(id, optionId, { kind: 'section', sectionId: section });
    store.setQuestionBranching(id, false);
    let q = question(read(doc), id);
    expect(q.branching).toBe(false);
    expect(questionBranches(q)).toBe(false);
    expect(q.options![0].goTo).toEqual({ kind: 'section', sectionId: section });

    store.setQuestionBranching(id, true);
    expect(questionBranches(question(read(doc), id))).toBe(true);

    // Not a branching type: no flag.
    store.setQuestionType(id, 'checkboxes');
    store.setQuestionBranching(id, true);
    q = question(read(doc), id);
    expect('branching' in q).toBe(false);
  });

  it('pins the flag when a legacy question edits its targets', () => {
    const doc = makeDoc();
    const store = new FormStore(doc);
    const section = store.addSection();
    const id = store.addQuestion('dropdown');
    const optionId = question(read(doc), id).options![0].id;
    // A question written before the flag: branching follows its targets.
    doc.update((root) => {
      const q = root.items.find((i) => i.id === id) as FormQuestion;
      q.options![0].goTo = { kind: 'section', sectionId: section };
    });
    expect(questionBranches(question(read(doc), id))).toBe(true);
    store.setOptionGoTo(id, optionId, null);
    const q = question(read(doc), id);
    expect(q.options![0].goTo).toBeUndefined();
    expect(q.branching).toBe(true);
  });

  it('clamps scale and rating settings', () => {
    const doc = makeDoc();
    const store = new FormStore(doc);
    const id = store.addQuestion('scale');
    store.setScale(id, { min: 0, max: 42, minLabel: 'Low', maxLabel: '' });
    expect(question(read(doc), id).scale).toEqual({ min: 0, max: 10, minLabel: 'Low' });
    store.setQuestionType(id, 'rating');
    store.setRatingMax(id, 1);
    expect(question(read(doc), id).rating).toEqual({ max: 3 });
  });

  it('updates a section and clears its target', () => {
    const doc = makeDoc();
    const store = new FormStore(doc);
    const id = store.addSection();
    store.updateSection(id, { title: 'Details', next: { kind: 'submit' } });
    let section = read(doc).items.find((i) => i.id === id)!;
    expect(section).toMatchObject({ title: 'Details', next: { kind: 'submit' } });
    store.updateSection(id, { next: { kind: 'next' } });
    section = read(doc).items.find((i) => i.id === id)!;
    expect('next' in section).toBe(false);
  });

  it('sets theme overrides and resets them with a preset', () => {
    const doc = makeDoc();
    const store = new FormStore(doc);
    store.setTheme({ accent: '#1F6F6B', fonts: 'serif', background: 'tinted' });
    expect(read(doc).theme).toEqual({
      preset: 'maple',
      accent: '#1F6F6B',
      fonts: 'serif',
      background: 'tinted',
    });
    store.applyPreset('denim');
    expect(read(doc).theme).toEqual({ preset: 'denim', background: 'tinted' });
    store.setTheme({ headerImage: 'https://x/y.png' });
    store.setTheme({ headerImage: null });
    expect(read(doc).theme.headerImage).toBeUndefined();
  });

  it('merges settings', () => {
    const doc = makeDoc();
    const store = new FormStore(doc);
    store.setSettings({ audience: 'link', confirmationMessage: 'Thanks' });
    expect(read(doc).settings).toMatchObject({
      audience: 'link',
      confirmationMessage: 'Thanks',
      accepting: true,
    });
    store.setSettings({ notify: true, timeZone: 'Asia/Seoul' });
    expect(read(doc).settings).toMatchObject({ notify: true, timeZone: 'Asia/Seoul' });
  });

  it('restores a removed item at its index after later edits', () => {
    const doc = makeDoc();
    const store = new FormStore(doc);
    const a = read(doc).items[0].id;
    const b = store.addQuestion('choice');
    const c = store.addQuestion('short');
    store.updateQuestion(b, { title: 'Device' });
    const removed = store.removeItem(b)!;
    expect(removed.index).toBe(1);
    store.updateQuestion(c, { title: 'Later edit' });
    store.restoreItem(removed.item, removed.index);
    const def = read(doc);
    expect(def.items.map((i) => i.id)).toEqual([a, b, c]);
    expect(question(def, b).title).toBe('Device');
    expect(question(def, c).title).toBe('Later edit');
    // A second restore is a no-op.
    store.restoreItem(removed.item, removed.index);
    expect(read(doc).items).toHaveLength(3);
  });

  it('undoes a removal', () => {
    const doc = makeDoc();
    const store = new FormStore(doc);
    const id = store.addQuestion('short');
    store.removeItem(id);
    expect(read(doc).items.some((i) => i.id === id)).toBe(false);
    expect(store.canUndo()).toBe(true);
    store.undo();
    expect(read(doc).items.some((i) => i.id === id)).toBe(true);
  });

  it('replaces the whole definition in one undo step', () => {
    const doc = makeDoc();
    const store = new FormStore(doc);
    const before = read(doc);
    store.setTitle('Draft title');
    store.addSection();
    store.setTheme({ accent: '#1a73e8' });
    store.setSettings({ notify: true, closedMessage: 'Closed' });

    const published: FormDefinition = {
      ...before,
      title: 'Published title',
      description: 'Published description',
      theme: { preset: 'denim' },
      settings: { ...before.settings, accepting: false },
    };
    store.replaceDefinition(published);
    const after = read(doc);
    expect(after).toEqual(normalizeFormRoot(published));
    expect(after.items.map((i) => i.id)).toEqual(before.items.map((i) => i.id));
    expect(after.theme.accent).toBeUndefined();
    expect(after.settings.notify).toBeUndefined();

    store.undo();
    const undone = read(doc);
    expect(undone.title).toBe('Draft title');
    expect(undone.items).toHaveLength(before.items.length + 1);
    expect(undone.theme.accent).toBe('#1a73e8');
    expect(undone.settings.notify).toBe(true);
  });
});
