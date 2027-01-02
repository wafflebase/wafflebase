import { describe, expect, it, vi } from 'vitest';
import * as server from '../../src/node.js';
import { applyFillEdits } from '../../src/fields/fill-edits.js';
import { fillByPerson, readPersonFields, writeFillEdits } from '../../src/fields/person-fill.js';
import { planFill, planPersonFill } from '../../src/fields/plan-fill.js';
import type { FieldValue, FillEdit, FillOptions } from '../../src/model/fields.js';
import { MemDocStore } from '../../src/store/memory.js';
import type { Document } from '../../src/model/types.js';
import { cell, counter, doc, find, gap, line, list, measurer, para, slot, table, textOf } from './_form.js';

const RRN = '900101-1234567';

const form = list(
  {
    name: line('name', '성명', gap(' '.repeat(12)), '(인)'),
    rrn: line('rrn', gap()),
    day: line('day', gap('   '), '년', gap('  '), '월', gap('  '), '일'),
  },
  [
    { id: 'name', label: '성명', type: 'text', required: true, slots: [slot('name')] },
    { id: 'rrn', label: '주민등록번호', type: 'text', personOnly: true, slots: [slot('rrn')] },
    { id: 'day', label: '날짜', type: 'date', slots: [{ y: slot('day', 0), m: slot('day', 1), d: slot('day', 2) }] },
    { id: 'sign', label: '서명', help: 'Sign here', type: 'text', personOnly: true, slots: [] },
  ],
);

const blank = (): Document =>
  doc(para('name', '성명            (인)'), table('t', [[cell(para('rrn', '')), cell(para('day', '   년  월  일'))]]));

function open(document = blank()) {
  const store = new MemDocStore();
  store.setDocument(document);
  const write = (id: string, value: FieldValue | null, was: FieldValue | null = null, allowOverflow = false) =>
    fillByPerson(store, form, id, value, { was, measurer, allowOverflow });
  const field = (id: string) => readPersonFields(store.getDocument(), form).find((f) => f.id === id)!;
  return { store, write, field, text: (id: string) => textOf(store.getDocument(), id) };
}

describe('person-only fields', () => {
  it('take what the person writes', async () => {
    const { write, field, text } = open();
    expect(await write('rrn', RRN)).toEqual({ ok: true });
    expect(text('rrn')).toBe(RRN);
    expect(field('rrn')).toMatchObject({ personOnly: true, filled: true, value: RRN });
  });

  it('are refused by the fill that servers have, whatever its options say', () => {
    const smuggled = { overwrite: true, byPerson: true, personOnly: true, person: true } as FillOptions;
    for (const [id, code] of [['rrn', 'PERSON_ONLY'], ['name', 'BAD_VALUE']] as const) {
      const outcome = planFill(blank(), form, { [id]: RRN }, smuggled, counter().measure);
      expect(outcome).toMatchObject({ ok: false, errors: [{ field: id, code }] });
    }
    expect(planPersonFill(blank(), form, { rrn: RRN }, {}, counter().measure).ok).toBe(true);
  });

  it('have no way in from the node entry', () => {
    expect(Object.keys(server).filter((name) => /person/i.test(name))).toEqual([]);
  });
});

describe('fillByPerson', () => {
  it('keeps the printed words, and is one undo step', async () => {
    const { store, write, text } = open();
    await write('name', '홍길동');
    expect(text('name')).toMatch(/^성명 *홍길동 *\(인\)$/);
    await write('day', '2027-01-02');
    expect(text('day')).toMatch(/2027 ?년 ?1 ?월 ?2 ?일/);
    store.undo();
    expect(text('day')).toBe('   년  월  일');
    expect(text('name')).toContain('홍길동');
    store.undo();
    expect(text('name')).toBe('성명            (인)');
  });

  it('puts the blank back for null', async () => {
    const { write, text, field } = open();
    await write('name', '홍길동');
    expect(await write('name', null, '홍길동')).toEqual({ ok: true });
    expect(text('name')).toBe('성명            (인)');
    expect(field('name')).toMatchObject({ value: null, filled: false });
  });

  it('keeps an answer that came in since the person began', async () => {
    const { store, write, text } = open();
    store.insertText('name', 3, '김철수');
    expect(await write('name', '홍길동')).toEqual({ ok: false, code: 'CHANGED_MEANWHILE' });
    expect(text('name')).toContain('김철수');
    expect(await write('name', '홍길동', '김철수')).toEqual({ ok: true });
    expect(text('name')).not.toContain('김철수');
  });

  it('sets a long answer smaller, and writes one that fits nowhere only if told to', async () => {
    const document = doc(table('t', [[cell(para('rrn', '')), cell(para('day', '   년  월  일'))]], [0.15, 0.85]), para('name', '성명            (인)'));
    const { write, store } = open(document);
    await write('rrn', '가나다라마바사아');
    expect(find(store.getDocument(), 'rrn').inlines[0].style.fontSize).toBeLessThan(10);
    const long = '가나다라'.repeat(20);
    expect(await write('rrn', long, '가나다라마바사아')).toEqual({ ok: false, code: 'OVERFLOW' });
    expect(await write('rrn', long, '가나다라마바사아', true)).toEqual({ ok: true });
  });

  it('writes nothing over a picture in the blank', () => {
    const { store } = open(doc(para('name', [
      { text: '성명 ', style: {} },
      { text: '\uFFFC', style: { image: { src: 'x', width: 1, height: 1 } } },
      { text: ' (인)', style: {} },
    ])));
    const document = store.getDocument();
    const edit: FillEdit = { block: 'name', expected: '성명 \uFFFC (인)', spans: [{ start: 2, end: 5, text: '홍' }] };
    expect(writeFillEdits(store, document, [edit])).toBe(false);
    expect(store.getDocument()).toEqual(document);
  });
});

describe('readPersonFields', () => {
  it('says where the blanks are, and that a signature has none', async () => {
    const { field, write } = open();
    expect(field('name').places).toEqual([{ blockId: 'name', start: 2, end: 14 }]);
    expect(field('rrn').places).toEqual([{ blockId: 'rrn', start: 0, end: 0 }]);
    expect(field('sign')).toMatchObject({ filled: null, help: 'Sign here', places: [] });
    await write('day', '2027-01-02');
    expect(field('day')).toMatchObject({ value: '2027-01-02', filled: true });
  });

  it('points at the paragraph whose words were changed', () => {
    const { store, field } = open();
    store.deleteText('name', 0, 1);
    expect(field('name')).toMatchObject({ problem: 'CHANGED', value: null, filled: null, places: [{ blockId: 'name', start: 0 }] });
  });
});

describe('writeFillEdits', () => {
  // The layout was measured on what `applyFillEdits` gives.
  const runs = (document: Document) => find(document, 'p').inlines.map(({ text, style }) => [text, style]);
  const gray = { fontSize: 10, color: '#888888' };
  it.each<[string, Document, FillEdit['spans']]>([
    ['into an empty paragraph', doc(para('p', '', gray)), [{ start: 0, end: 0, text: '가', fontSize: 8 }]],
    ['inside one run', doc(para('p', '가  나  다')), [{ start: 1, end: 3, text: ' 값 ', fontSize: 7 }, { start: 4, end: 6, text: '둘', charScale: 0.8 }]],
    ['over two runs', doc(para('p', [{ text: '가 ', style: gray }, { text: ' 나', style: { fontSize: 12, bold: true } }])), [{ start: 1, end: 3, text: '값' }]],
    ['a blank that is a run of its own', doc(para('p', [{ text: '가', style: {} }, { text: '  ', style: gray }, { text: '나', style: {} }])), [{ start: 1, end: 3, text: '값', fontSize: 9 }]],
    ['behind a label, with no space', doc(para('p', [{ text: '가', style: gray }, { text: '나', style: { bold: true } }])), [{ start: 1, end: 1, text: '값', fontSize: 9 }]],
    ['strikethrough, on and off', doc(para('p', [{ text: '영수', style: { strikethrough: true } }, { text: ' / 청구', style: {} }])), [{ start: 0, end: 2, text: '영수', strikethrough: false }, { start: 5, end: 7, text: '청구', strikethrough: true }]],
    ['nothing in place of an answer', doc(para('p', [{ text: '가', style: {} }, { text: '값', style: { fontSize: 6 } }, { text: '나', style: {} }])), [{ start: 1, end: 2, text: '' }]],
  ])('writes what was measured: %s', (_, document, spans) => {
    const edits = [{ block: 'p', expected: textOf(document, 'p'), spans, keepWords: true as const }];
    const store = new MemDocStore();
    store.setDocument(document);
    expect(writeFillEdits(store, store.getDocument(), edits)).toBe(true);
    expect(runs(store.getDocument())).toEqual(runs(applyFillEdits(document, edits)));
    expect(find(store.getDocument(), 'p').style.keepWords).toBe(true);
    store.undo();
    expect(runs(store.getDocument())).toEqual(runs(document));
  });
});

describe('an answer in letters whose face is not there yet', () => {
  /** Fonts that are loading until `arrive`. */
  const waiting = async (test: (arrive: () => void) => Promise<void>) => {
    let arrive = () => {};
    const fonts = { status: 'loading', ready: new Promise<void>((resolve) => { arrive = resolve; }) };
    vi.stubGlobal('document', { fonts });
    try {
      await test(arrive);
    } finally {
      vi.unstubAllGlobals();
    }
  };

  it('is measured again when it is, and planned on what the document has then', () => waiting(async (arrive) => {
    const { store, text } = open();
    const written = fillByPerson(store, form, 'name', '김철수', { was: null, measurer });
    await Promise.resolve();
    expect(text('name')).not.toContain('김철수');
    // Another's answer to the same blank, while the face is on its way.
    store.insertText('name', 4, '이영희');
    arrive();
    expect(await written).toEqual({ ok: false, code: 'CHANGED_MEANWHILE' });
    expect(await fillByPerson(store, form, 'name', '김철수', { was: '이영희', measurer })).toEqual({ ok: true });
    expect(text('name')).toContain('김철수');
  }));

  it('does not go over another copy of the blank that changed meanwhile', () => waiting(async (arrive) => {
    const { store, text } = open(doc(para('one', '성명            (인)'), para('two', '성명            (인)')));
    const parts = ['성명', gap(' '.repeat(12)), '(인)'] as const;
    const twice = list({ one: line('one', ...parts), two: line('two', ...parts) }, [
      { id: 'name', label: '성명', type: 'text', slots: [slot('one'), slot('two')] },
    ]);
    const written = fillByPerson(store, twice, 'name', '김철수', { was: null, measurer });
    store.insertText('two', 4, '이영희');
    arrive();
    // The first copy is blank still, so the value of the field is now that of the second.
    expect(await written).toEqual({ ok: false, code: 'CHANGED_MEANWHILE' });

    const over = fillByPerson(store, twice, 'name', '박', { was: '이영희', measurer, wait: false });
    expect([text('one'), text('two')].every((each) => each.includes('박'))).toBe(true);
    expect(await over).toEqual({ ok: true });
    const again = fillByPerson(store, twice, 'name', '최', { was: '박', measurer });
    store.insertText('two', text('two').indexOf('박') + 1, '정');
    arrive();
    expect(await again).toEqual({ ok: false, code: 'CHANGED_MEANWHILE' });
    expect(text('two')).toContain('박정');
  }));

  it('is not said to be written when the editor closed, and is written at once when told not to wait', () => waiting(async (arrive) => {
    const { store, text } = open();
    let closed = false;
    const written = fillByPerson(store, form, 'name', '김철수', { was: null, measurer, stopped: () => closed });
    closed = true;
    arrive();
    expect(await written).toEqual({ ok: false, code: 'STOPPED' });
    expect(text('name')).not.toContain('김철수');

    void fillByPerson(store, form, 'name', '김철수', { was: null, measurer, wait: false });
    expect(text('name')).toContain('김철수');
  }));
});
