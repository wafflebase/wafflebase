import { describe, expect, it } from 'vitest';
import { hasResidentNumber } from '../../src/fields/field-values.js';
import { missingOneOf, readFieldStates } from '../../src/fields/field-states.js';
import { applyFillEdits } from '../../src/fields/fill-edits.js';
import { planFill } from '../../src/fields/plan-fill.js';
import type { Document } from '../../src/model/types.js';
import type { Field, FieldLine, FieldList, FieldValue, FillOptions, FillPlan } from '../../src/model/fields.js';
import { cell, counter, doc, find, gap, line, list, para, slot, table, textOf } from './_form.js';

type Values = Record<string, FieldValue>;

function plan(document: Document, fields: FieldList, values: Values, options: FillOptions = {}) {
  const saved = JSON.stringify(document);
  const { measure, calls } = counter();
  const outcome = planFill(document, fields, values, options, measure);
  expect(JSON.stringify(document)).toBe(saved);
  return { outcome, calls: calls() };
}

function fill(document: Document, fields: FieldList, values: Values, options: FillOptions = {}): { after: Document; plan: FillPlan; calls: number } {
  const { outcome, calls } = plan(document, fields, values, options);
  if (!outcome.ok) throw new Error(JSON.stringify(outcome.errors));
  return { after: applyFillEdits(document, outcome.plan.edits), plan: outcome.plan, calls };
}

function errors(document: Document, fields: FieldList, values: Values, options: FillOptions = {}): string[] {
  const { outcome } = plan(document, fields, values, options);
  if (outcome.ok) throw new Error('no error');
  return outcome.errors.map(({ field, code }) => `${field} ${code}`);
}

const text = (id: string, more: Partial<Field> = {}, ...lines: string[]): Field =>
  ({ id, label: id, type: 'text', slots: (lines.length ? lines : [id]).map((l) => slot(l)), ...more }) as Field;

/** One paragraph holding one field. */
const single = (blank: string, l: FieldLine, field: Field) => ({ document: doc(para('p', blank)), fields: list({ f: l }, [field]) });

describe('planFill: writing', () => {
  it('fills an empty cell without padding, at the line’s size', () => {
    const { document, fields } = single('', line('p', gap()), text('f'));
    const { after, plan: made, calls } = fill(document, fields, { f: ' 홍길동 ' });
    expect(textOf(after, 'p')).toBe('홍길동');
    expect(find(after, 'p').inlines[0].style.fontSize).toBe(10);
    expect(made).toEqual({
      edits: [{ block: 'p', expected: '', spans: [{ start: 0, end: 0, text: '홍길동', fontSize: 10 }] }],
      filled: ['f'], shrunk: [], missingRequired: [], personOnly: [], pages: 1,
    });
    expect(calls).toBe(2);
  });

  it('takes the value’s width out of the gap, and keeps one space at each side', () => {
    const l = line('p', '동(', gap(' '.repeat(20)), ')층');
    const { document, fields } = single(`동(${' '.repeat(20)})층`, l, text('f'));
    const wide = textOf(fill(document, fields, { f: '가나' }).after, 'p');
    expect(wide).toBe('동(      가나      )층');
    expect(textOf(fill(document, fields, { f: '가나다라마바사' }).after, 'p')).toBe('동( 가나다라마바사 )층');
  });

  it('knows that a space is wider in a fixed-pitch face', () => {
    const blank = `${' '.repeat(20)}원`;
    const document = doc(para('p', blank, { fontSize: 10, fontFamily: '돋움체' }));
    const { after } = fill(document, list({ f: line('p', gap(' '.repeat(20)), '원') }, [text('f')]), { f: '10,000,000' });
    expect(textOf(after, 'p')).toBe(`${' '.repeat(9)}10,000,000 원`);
  });

  it('adds no space where the blank had none', () => {
    const { document, fields } = single('성명:(인)', line('p', '성명:', gap(), '(인)'), text('f'));
    expect(textOf(fill(document, fields, { f: '홍길동' }).after, 'p')).toBe('성명:홍길동(인)');
  });

  it('starts right after a label, and leaves no space behind at the line’s end', () => {
    const { document, fields } = single('성명:      ', line('p', '성명:', gap('      ')), text('f'));
    expect(textOf(fill(document, fields, { f: '홍길동' }).after, 'p')).toBe('성명: 홍길동');
  });

  it('keeps the tab that places what follows', () => {
    const { document, fields } = single('성명\t(인)', line('p', '성명', gap('\t'), '(인)'), text('f'));
    expect(textOf(fill(document, fields, { f: '홍길동' }).after, 'p')).toMatch(/^성명 ?홍길동\t\(인\)$/);
  });

  it('replaces words that mark a blank', () => {
    const { document, fields } = single('(기관명) 귀하', line('p', gap('(기관명)'), ' 귀하'), text('f'));
    expect(textOf(fill(document, fields, { f: '가나구청장' }).after, 'p')).toBe('가나구청장 귀하');
    expect(errors(document, fields, { f: '(기관명)' })).toEqual(['f BAD_VALUE']);
  });

  it('writes an answer that repeats fixed text once, and then leaves it alone', () => {
    const l = line('p', '건물명(', gap('    '), ')', gap('  '), '동');
    const fields = list({ l }, [text('a', { slots: [slot('l', 0)] } as never), text('b', { slots: [slot('l', 1)] } as never)]);
    const { after } = fill(doc(para('p', '건물명(    )  동')), fields, { a: '가나(주)' });
    expect(textOf(after, 'p')).toBe('건물명( 가나(주) )  동');
    expect(readFieldStates(after, fields).problems.map((problem) => problem.code)).toEqual(['UNREADABLE', 'UNREADABLE']);
    expect(errors(after, fields, { b: '1' }, { overwrite: true })).toEqual(['b FIELD_BROKEN']);
  });

  it('merges the fields of one line into one edit', () => {
    const l = line('p', gap('    '), '동', gap('    '), '층');
    const fields = list({ l }, [text('a', { slots: [slot('l', 0)] } as never), text('b', { slots: [slot('l', 1)] } as never)]);
    const { after, plan: made } = fill(doc(para('p', '    동    층')), fields, { b: '7', a: '101' });
    expect(made.edits).toHaveLength(1);
    expect(made.edits[0].spans.map((span) => span.text)).toEqual(['101', '7']);
    expect(textOf(after, 'p').replace(/ /g, '')).toBe('101동7층');
  });

  it('writes every copy', () => {
    const document = doc(para('p', ''), para('q', '성명 '));
    const fields = list({ a: line('p', gap()), b: line('q', '성명', gap(' ')) }, [text('f', {}, 'a', 'b')]);
    const { after } = fill(document, fields, { f: '홍길동' });
    expect([textOf(after, 'p'), textOf(after, 'q')]).toEqual(['홍길동', '성명 홍길동']);
  });

  it('keeps a line break inside the paragraph', () => {
    const { document, fields } = single('', line('p', gap()), text('f', { multiline: true } as never));
    const { after } = fill(document, fields, { f: '첫째\r\n둘째' });
    expect(after.blocks).toHaveLength(1);
    expect(textOf(after, 'p')).toBe('첫째\n둘째');
    expect(readFieldStates(after, fields).fields[0].value).toBe('첫째\n둘째');
  });

  it('writes a date as numbers, and two digits after a printed century', () => {
    const day = (parts: FieldLine) => list({ l: parts }, [{ id: 'd', label: 'd', type: 'date', slots: [{ y: slot('l', 0), m: slot('l', 1), d: slot('l', 2) }] }]);
    const plain = day(line('p', gap('   '), '년', gap('   '), '월', gap('   '), '일'));
    const { after } = fill(doc(para('p', '   년   월   일')), plain, { d: '2026-01-05' });
    expect(textOf(after, 'p')).toMatch(/^ ?2026 +년 +1 +월 +5 +일$/);
    const century = day(line('p', '20', gap('  '), '.', gap(' '), '.', gap(' ')));
    expect(textOf(fill(doc(para('p', '20  . . ')), century, { d: '2026-01-05' }).after, 'p').replace(/ /g, '')).toBe('2026.1.5');
    expect(errors(doc(para('p', '20  . . ')), century, { d: '1999-01-05' })).toEqual(['d BAD_VALUE']);
    for (const bad of ['2026-02-30', '2026.1.5', '', '2026-13-01', 20260105]) {
      expect(errors(doc(para('p', '   년   월   일')), plain, { d: bad as string })).toEqual(['d BAD_VALUE']);
    }
  });
});

describe('planFill: choices', () => {
  const l = line('p', '[', gap('  '), '] 가 [', gap('  '), '] 나 [', gap('  '), '] 다');
  const options = ['가', '나', '다'].map((value, i) => ({ value, slots: [slot('l', i)] }));
  const blank = doc(para('p', '[  ] 가 [  ] 나 [  ] 다'));
  const boxes = (multiple: boolean) => list({ l }, [{ id: 'c', label: 'c', type: 'choice', mark: 'check', multiple, options }]);

  it('checks boxes, moves the mark, and clears it exactly', () => {
    const { after } = fill(blank, boxes(false), { c: '나' });
    expect(textOf(after, 'p')).toBe('[  ] 가 [√] 나 [  ] 다');
    expect(errors(after, boxes(false), { c: '다' })).toEqual(['c ALREADY_FILLED']);
    const moved = fill(after, boxes(false), { c: '다' }, { overwrite: true }).after;
    expect(textOf(moved, 'p')).toBe('[  ] 가 [  ] 나 [√] 다');
    expect(textOf(fill(moved, boxes(false), {}, { clear: ['c'] }).after, 'p')).toBe(textOf(blank, 'p'));
    expect(textOf(fill(blank, boxes(true), { c: ['다', '가'] }).after, 'p')).toBe('[√] 가 [  ] 나 [√] 다');
  });

  it('writes the sign the form asks for', () => {
    const circled = list({ l }, [{ id: 'c', label: 'c', type: 'choice', mark: 'check', symbol: '○', options }]);
    const { after } = fill(blank, circled, { c: '나' });
    expect(textOf(after, 'p')).toBe('[  ] 가 [○] 나 [  ] 다');
    expect(readFieldStates(after, circled).fields[0].value).toBe('나');
  });

  it('refuses what is not on offer, naming what is', () => {
    const { outcome } = plan(blank, boxes(false), { c: '라마' });
    expect(outcome).toMatchObject({ ok: false, errors: [{ code: 'UNKNOWN_OPTION', message: expect.stringContaining('가, 나, 다') }] });
    expect(JSON.stringify(outcome)).not.toContain('라마');
    expect(errors(blank, boxes(false), { c: ['가', '나'] })).toEqual(['c BAD_VALUE']);
    expect(errors(blank, boxes(true), { c: [] })).toEqual(['c BAD_VALUE']);
  });

  it('strikes the options not chosen, in every copy', () => {
    const pay = line('p', gap('영수'), ' / ', gap('청구'));
    const field: Field = {
      id: 'c', label: 'c', type: 'choice', mark: 'strike-others',
      options: ['영수', '청구'].map((value, i) => ({ value, slots: [slot('a', i), slot('b', i)] })),
    };
    const fields = list({ a: pay, b: { ...pay, block: 'q' } }, [field]);
    const document = doc(para('p', '영수 / 청구'), para('q', '영수 / 청구'));
    const struck = (d: Document, id: string) => find(d, id).inlines.filter((i) => i.style.strikethrough).map((i) => i.text);
    const { after } = fill(document, fields, { c: '청구' });
    expect([struck(after, 'p'), struck(after, 'q')]).toEqual([['영수'], ['영수']]);
    expect(readFieldStates(after, fields).fields[0].value).toBe('청구');
    const other = fill(after, fields, { c: '영수' }, { overwrite: true }).after;
    expect(struck(other, 'q')).toEqual(['청구']);
    expect(struck(fill(other, fields, {}, { clear: ['c'] }).after, 'p')).toEqual([]);

    // Half struck by hand: neither chosen nor free of the line.
    const half = structuredClone(document);
    find(half, 'p').inlines = [{ text: '영', style: { strikethrough: true } }, { text: '수 / 청구', style: {} }];
    expect(struck(fill(half, fields, { c: '영수' }, { overwrite: true }).after, 'p')).toEqual(['청구']);
    expect(struck(fill(half, fields, {}, { clear: ['c'] }).after, 'p')).toEqual([]);
  });
});

describe('planFill: digits', () => {
  const ids = ['c0', 'c1', 'c2', 'c3', 'c4'];
  const lines = Object.fromEntries(ids.map((id) => [id, line(id, gap())]));
  const document = doc(table('t', [ids.map((id) => cell(para(id, '')))]));
  const digits = (more: object) => list(lines, [{ id: 'n', label: 'n', type: 'digits', align: 'left', slots: [ids.map((id) => slot(id))], ...more } as Field]);
  const cells = (d: Document) => ids.map((id) => textOf(d, id) || '_').join('');

  it('puts one digit in a cell, from the left or the right', () => {
    expect(cells(fill(document, digits({}), { n: '12-3' }).after)).toBe('123__');
    const { after } = fill(document, digits({ align: 'right' }), { n: '1,234' });
    expect(cells(after)).toBe('_1234');
    expect(cells(fill(after, digits({ align: 'right' }), { n: '56' }, { overwrite: true }).after)).toBe('___56');
  });

  it('checks the length', () => {
    expect(errors(document, digits({}), { n: '123456' })).toEqual(['n WRONG_LENGTH']);
    expect(errors(document, digits({ exact: true }), { n: '1234' })).toEqual(['n WRONG_LENGTH']);
    expect(errors(document, digits({}), { n: '12a' })).toEqual(['n BAD_VALUE']);
  });
});

describe('planFill: rows', () => {
  const at = (r: number, c: string) => `${c}${r}`;
  const rows = [0, 1, 2];
  const lines = Object.fromEntries(rows.flatMap((r) => ['n', 'q'].map((c) => [at(r, c), line(at(r, c), gap())])));
  const blank = doc(table('t', rows.map((r) => ['n', 'q'].map((c) => cell(para(at(r, c), ''))))));
  const fields = list(lines, [{
    id: 'items', label: 'items', type: 'rows',
    columns: [{ id: 'name', label: '품명' }, { id: 'qty', label: '수량' }],
    rows: rows.map((r) => ({ name: [slot(at(r, 'n'))], qty: [slot(at(r, 'q'))] })),
  }]);
  const value = (d: Document) => readFieldStates(d, fields).fields[0].value;
  const two = [{ name: '책상', qty: '2' }, { name: '의자', qty: '4' }];

  it('fills from the first row, and adds rows without overwriting', () => {
    const { after } = fill(blank, fields, { items: two });
    expect(value(after)).toEqual(two);
    const three = [...two, { name: '선반' }];
    expect(value(fill(after, fields, { items: three }).after)).toEqual(three);
  });

  it('leaves the rows after a shorter answer, unless overwriting', () => {
    const { after } = fill(blank, fields, { items: two });
    const kept = fill(after, fields, { items: [two[0]] });
    expect(kept.plan.edits).toEqual([]);
    expect(errors(after, fields, { items: [{ name: '선반', qty: '2' }] })).toEqual(['items ALREADY_FILLED']);
    // An answer left out of a given row counts as empty.
    expect(errors(after, fields, { items: [{ name: '책상' }] })).toEqual(['items ALREADY_FILLED']);
    expect(value(fill(after, fields, { items: [{ name: '선반' }] }, { overwrite: true }).after)).toEqual([{ name: '선반' }]);
  });

  it('checks the rows and their columns', () => {
    expect(errors(blank, fields, { items: [...two, ...two] })).toEqual(['items TOO_MANY_ROWS']);
    expect(errors(blank, fields, { items: [{ price: '1' }] })).toEqual(['items BAD_VALUE']);
    expect(errors(blank, fields, { items: [{ name: 'a\nb' }] })).toEqual(['items BAD_VALUE']);
    expect(errors(blank, fields, { items: [{}] })).toEqual(['items BAD_VALUE']);
    expect(errors(blank, fields, { items: '책상' })).toEqual(['items BAD_VALUE']);
  });

  it('empties every row', () => {
    const { after } = fill(blank, fields, { items: two });
    expect(value(fill(after, fields, {}, { clear: ['items'] }).after)).toBeNull();
  });
});

describe('planFill: refusals', () => {
  const document = doc(para('p', '성명:    '), para('q', ''), para('r', ''));
  const fields = list({ a: line('p', '성명:', gap('    ')), b: line('q', gap()), c: line('r', gap()) }, [
    text('a', { required: true }), text('b', { personOnly: true, required: true }), text('c', { required: true }),
    { id: 'seal', label: 'seal', type: 'text', slots: [], personOnly: true },
  ]);

  it('reports every error at once and repeats no value', () => {
    const { outcome, calls } = plan(document, fields, { a: '비밀\u0007', b: '비밀', zip: '비밀' }, { clear: ['b', '홍길동 비밀'] });
    expect(calls).toBe(0);
    if (outcome.ok) throw new Error('no error');
    expect(outcome.errors.map((e) => `${e.field} ${e.code}`)).toEqual([
      'b PERSON_ONLY', '? UNKNOWN_FIELD', 'a BAD_VALUE', 'zip UNKNOWN_FIELD',
    ]);
    expect(JSON.stringify(outcome)).not.toContain('비밀');
  });

  it('lists what is still missing', () => {
    const { plan: made, after } = fill(document, fields, { a: '홍길동' });
    expect(made.missingRequired).toEqual(['c']);
    expect(made.personOnly).toEqual(['b', 'seal']);
    expect(fill(after, fields, { c: '값' }).plan.missingRequired).toEqual([]);
    expect(fill(after, fields, { c: '값' }, { clear: ['a'] }).plan.missingRequired).toEqual(['a']);
  });

  it('says when none of several fields has an answer', () => {
    const blank = doc(para('p', ''), para('q', ''), para('r', ''));
    const lines = { a: line('p', gap()), b: line('q', gap()), c: line('r', gap()) };
    const either = { ...list(lines, [text('a'), text('b'), text('c')]), atLeastOne: [['a', 'b']] };
    const { plan: none, after } = fill(blank, either, { c: '값' });
    expect(none).toMatchObject({ missingRequired: [], missingOneOf: [['a', 'b']] });
    const one = fill(after, either, { b: '값' });
    expect(one.plan).not.toHaveProperty('missingOneOf');
    expect(fill(one.after, either, { c: '값' }).plan).not.toHaveProperty('missingOneOf');
    expect(fill(one.after, either, {}, { clear: ['b'] }).plan.missingOneOf).toEqual([['a', 'b']]);
    // A field that cannot be read may well be filled.
    const broken = doc(para('q', ''), para('r', ''));
    expect(fill(broken, either, { c: '값' }).plan).not.toHaveProperty('missingOneOf');
    expect(missingOneOf(either, readFieldStates(after, either))).toEqual({ missingOneOf: [['a', 'b']] });
    expect(missingOneOf(either, readFieldStates(one.after, either))).toEqual({});
    expect(missingOneOf(either, readFieldStates(broken, either))).toEqual({});
  });

  it('protects another value, and takes the same one again', () => {
    const { after } = fill(document, fields, { a: '홍길동' });
    expect(errors(after, fields, { a: '김가상' })).toEqual(['a ALREADY_FILLED']);
    expect(fill(after, fields, { a: '홍길동' }).plan).toMatchObject({ edits: [], filled: ['a'], pages: 1 });
    const other = fill(after, fields, { a: '김가상' }, { overwrite: true }).after;
    expect(textOf(other, 'p')).toBe('성명: 김가상');
    expect(textOf(fill(other, fields, {}, { clear: ['a'] }).after, 'p')).toBe('성명:    ');
  });

  it('does not write into a line that was changed', () => {
    const changed = doc(para('p', '이름:    '), para('q', ''), para('r', ''));
    expect(errors(changed, fields, { a: '홍길동', c: '값' })).toEqual(['a FIELD_BROKEN']);
    expect(errors(changed, fields, {}, { clear: ['a'] })).toEqual(['a FIELD_BROKEN']);
    expect(fill(changed, fields, { c: '값' }).plan.missingRequired).toEqual([]);
  });

  it.each(['a\nb', 'a\tb', 'a\uFFFCb', 'a\fb', '\uD800', 'a\u202Eb', '', '   ', 'x'.repeat(501)])('refuses %j', (value) => {
    expect(errors(document, fields, { a: value })).toEqual(['a BAD_VALUE']);
  });

  it('refuses a field both filled and cleared, and values too long together', () => {
    expect(errors(document, fields, { a: '값' }, { clear: ['a'] })).toEqual(['a BAD_VALUE']);
    expect(errors(document, fields, { a: [{ x: 'y'.repeat(30_000) }], c: '값' })).toEqual(['a BAD_VALUE']);
  });

  it('matches a whole pattern', () => {
    const { document: d, fields: f } = single('', line('p', gap()), text('f', { pattern: '\\d{3}-\\d{2}|없음' } as never));
    expect(fill(d, f, { f: '123-45' }).plan.filled).toEqual(['f']);
    for (const bad of ['x123-45', '123-456', '없음!']) expect(errors(d, f, { f: bad })).toEqual(['f BAD_VALUE']);
  });
});

describe('resident registration numbers', () => {
  it.each(['900101-1234567', '9001011234567', '900101 2234567', '번호는 000229-3234567 입니다', '８50630–5234567', '900101 - 1234567'])(
    'finds %s', (value) => expect(hasResidentNumber(value)).toBe(true),
  );
  it.each([
    '010-1234-5678', '01012345678', '02-123-4567', '+82 10-1234-5678', '123-45-67890', '1234567890',
    '12가 3456', '1,500,000', '15000000000000', '1,012,011,234,567', '2026-12-31', '901301-1234567', '900230-1234567',
    '900101-9234567', '900101-12345678', '1900101-1234567', '04524 02-123-4567', '110-123-456789',
  ])('leaves %s', (value) => expect(hasResidentNumber(value)).toBe(false));

  it('refuses one in any field but a corporate number’s', () => {
    const number = '110101-1234567';
    const plain = single('', line('p', gap()), text('f'));
    expect(errors(plain.document, plain.fields, { f: `주주 ${number}` })).toEqual(['f BAD_VALUE']);
    const company = single('', line('p', gap()), text('f', { corporateNumber: true }));
    expect(fill(company.document, company.fields, { f: number }).plan.filled).toEqual(['f']);
  });
});

describe('planFill: fitting', () => {
  // Cells about 90 px wide inside: 6 to 7 letters of 10 pt.
  const names = ['a', 'b', 'c', 'd', 'e', 'f'];
  const grid = (rows: string[][]) => doc(table('t', rows.map((ids) => ids.map((id) => cell(para(id, ''))))));
  const wide = (rows: string[][]) => list(Object.fromEntries(rows.flat().map((id) => [id, line(id, gap())])), rows.flat().map((id) => text(id)));
  const rows = [names];
  const heights = (d: Document) => counter().measure(d).rowHeights;
  const sizeOf = (d: Document, id: string) => find(d, id).inlines[0].style.fontSize;
  const long = '가나다라마바사아';

  it('takes two layouts when everything fits', () => {
    const { calls, plan: made } = fill(grid(rows), wide(rows), Object.fromEntries(names.map((id) => [id, '가나'])));
    expect(calls).toBe(2);
    expect(made.shrunk).toEqual([]);
  });

  it('shrinks only the value that makes its row taller', () => {
    const { after, plan: made, calls } = fill(grid(rows), wide(rows), { a: '가나', b: long, c: '다라' });
    expect(made.shrunk.map((s) => s.field)).toEqual(['b']);
    expect(made.shrunk[0].from).toBe(10);
    expect(made.shrunk[0].to).toBeGreaterThanOrEqual(6);
    expect(sizeOf(after, 'b')).toBe(made.shrunk[0].to);
    expect(sizeOf(after, 'a')).toBe(10);
    expect(heights(after)).toEqual(heights(grid(rows)));
    expect(calls).toBeLessThanOrEqual(8);
    // No larger size would have fitted.
    const larger = applyFillEdits(grid(rows), [{ block: 'b', expected: '', spans: [{ start: 0, end: 0, text: long, fontSize: made.shrunk[0].to + 0.5 }] }]);
    expect(heights(larger)[0]).toBeGreaterThan(heights(after)[0]);
  });

  it('blames each value that cannot fit, and no other in its row', () => {
    const values = { a: '가나', b: long.repeat(3), c: long, d: long.repeat(4), e: '라' };
    const { outcome } = plan(grid(rows), wide(rows), values);
    if (outcome.ok) throw new Error('no error');
    expect(outcome.errors.map((e) => `${e.field} ${e.code}`).sort()).toEqual(['b OVERFLOW', 'd OVERFLOW']);
    expect(outcome.errors[0].message).toMatch(/lines?, even at 6 pt/);
  });

  it('writes at full size what may run over, and still shrinks the rest', () => {
    const { after, plan: made } = fill(grid([['a', 'b'], ['c', 'd']].map((r) => [...r, `${r[0]}1`, `${r[0]}2`, `${r[0]}3`, `${r[0]}4`])), wide([['a', 'b'], ['c', 'd']].map((r) => [...r, `${r[0]}1`, `${r[0]}2`, `${r[0]}3`, `${r[0]}4`])), { a: long.repeat(3), d: long }, { allowOverflow: true });
    expect(sizeOf(after, 'a')).toBe(10);
    expect(made.shrunk.map((s) => s.field)).toEqual(['d']);
  });

  it('searches the rows that grew side by side', () => {
    const many = Array.from({ length: 12 }, (_, r) => names.map((id) => `${id}${r}`));
    const { calls, plan: made } = fill(grid(many), wide(many), Object.fromEntries(many.flat().map((id) => [id, id.startsWith('c') ? long : '가'])));
    expect(made.shrunk).toHaveLength(12);
    expect(calls).toBeLessThanOrEqual(12);
  });

  it('gives up padding before size', () => {
    const l = line('p', '(', gap(' '.repeat(16)), ')', gap(' '), '원');
    const document = doc(table('t', [[cell(para('p', `(${' '.repeat(16)}) 원`)), ...names.slice(0, 5).map((id) => cell(para(id, '')))]]));
    const fields = list({ l }, [text('x', { slots: [slot('l', 0)] } as never), text('y', { slots: [slot('l', 1)] } as never)]);
    const { after, plan: made } = fill(document, fields, { x: 'WWWWWWW' });
    expect(made.shrunk).toEqual([]);
    expect(heights(after)).toEqual(heights(document));
  });

  it('does not count what is already in the row', () => {
    const first = fill(grid(rows), wide(rows), { a: long.repeat(3) }, { allowOverflow: true }).after;
    const { plan: made } = fill(first, wide(rows), { b: '가나' });
    expect(made.shrunk).toEqual([]);
    const edited = grid(rows);
    edited.blocks.unshift(...Array.from({ length: 200 }, (_, i) => para(`x${i}`, '한 줄')));
    const outcome = fill(edited, wide(rows), { b: '가나' });
    expect(outcome.plan.pages).toBeGreaterThan(1);
  });

  it('sees a merged cell grow, and a table inside a cell', () => {
    const merged = table('t', [[cell(para('m', '')), cell(para('a', ''))], [cell(para('covered', '')), cell(para('b', ''))]], [0.1, 0.9]);
    merged.tableData!.rows[0].cells[0].rowSpan = 2;
    merged.tableData!.rows[1].cells[0].colSpan = 0;
    const lines = { m: line('m', gap()), b: line('b', gap()) };
    expect(errors(doc(merged), list(lines, [text('m'), text('b')]), { m: long.repeat(4), b: '가' })).toEqual(['m OVERFLOW']);

    const outer = table('o', [[cell(para('x', ''), table('i', [[cell(para('m', ''))]])), cell(para('b', ''))]], [0.15, 0.85]);
    expect(errors(doc(outer), list(lines, [text('m'), text('b')]), { m: long.repeat(4), b: '가' })).toEqual(['m OVERFLOW']);
  });

  it('holds a value to its row in a table inside a cell that has room', () => {
    // The merged-free outer row is as high as its last cell, so it never grows.
    const inner = table('i', [[cell(para('m', '')), cell(para('n', ''))]], [0.2, 0.8]);
    const tall = cell(...Array.from({ length: 12 }, (_, i) => para(`t${i}`, '줄')));
    const outer = doc(table('o', [[cell(para('x', ''), inner), cell(para('b', '')), tall]], [0.6, 0.2, 0.2]));
    const fields = list({ m: line('m', gap()), n: line('n', gap()), b: line('b', gap()) }, [text('m'), text('n'), text('b')]);

    const { after, plan: made } = fill(outer, fields, { m: long, n: '가나', b: '다라' });
    expect(made.shrunk.map((s) => s.field)).toEqual(['m']);
    expect(heights(after)).toEqual(heights(outer));
    expect(errors(outer, fields, { m: long.repeat(4), n: '가나' })).toEqual(['m OVERFLOW']);
    expect(sizeOf(fill(outer, fields, { m: long.repeat(4) }, { allowOverflow: true }).after, 'm')).toBe(10);
    // The cell around the inner table still has room for more lines, its own row is what counts.
    expect(fill(outer, fields, { b: '가나다 라마바 사아자 차카타' }).plan.shrunk).toEqual([]);
  });

  it('blames the inner table for its own growth, not the row around it', () => {
    const inner = table('i', [[cell(para('m', ''))]]);
    const outer = doc(table('o', [[cell(inner), cell(para('b', ''))]], [0.15, 0.85]));
    const fields = list({ m: line('m', gap()), b: line('b', gap()) }, [text('m'), text('b')]);
    const { after, plan: made } = fill(outer, fields, { m: long.repeat(4), b: long }, { allowOverflow: true });
    expect(made.shrunk).toEqual([]);
    expect([sizeOf(after, 'm'), sizeOf(after, 'b')]).toEqual([10, 10]);
  });

  it('counts a paragraph outside tables only when it adds a page', () => {
    const page = (lines: number) => doc(...Array.from({ length: lines }, (_, i) => para(`x${i}`, '줄')), para('p', ''));
    const { measure } = counter();
    let full = 1;
    while (measure(page(full + 1)).pages === 1) full++;
    const fields = list({ f: line('p', gap()) }, [text('f')]);
    const value = '가나다라마바사'.repeat(10);
    expect(fill(page(10), fields, { f: value }).plan).toMatchObject({ pages: 1, shrunk: [] });
    // Small enough, it fits in the one line there is.
    expect(fill(page(full), fields, { f: value }).plan).toMatchObject({ pages: 1, shrunk: [{ field: 'f', from: 10 }] });
    const { outcome } = plan(page(full), fields, { f: value.repeat(3) });
    expect(outcome).toMatchObject({ ok: false, errors: [{ field: 'f', code: 'OVERFLOW', message: expect.stringContaining('another page') }] });
    expect(fill(page(full), fields, { f: value.repeat(3) }, { allowOverflow: true }).plan.pages).toBe(2);
  });

  it('sets all short answers of one line smaller when they fit only together', () => {
    const l = line('p', gap(' '), '동', gap(' '), '호');
    const document = doc(table('t', [[cell(para('p', ' 동 호')), ...names.slice(0, 5).map((id) => cell(para(id, '')))]]));
    const fields = list({ l }, ['x', 'y'].map((id, i) => text(id, { slots: [slot('l', i)] } as never)));
    const { after, plan: made } = fill(document, fields, { x: '가나다라', y: '가나다라' });
    expect(made.shrunk.map((s) => s.field)).toEqual(['x', 'y']);
    expect(heights(after)).toEqual(heights(document));
    expect(errors(document, fields, { x: '가나다', y: '가나다라마바사아자차카' })).toEqual(['y OVERFLOW']);
  });

  it('refills a shrunk value at full size', () => {
    const small = fill(grid(rows), wide(rows), { a: long }).after;
    const { after } = fill(small, wide(rows), { a: '가나' }, { overwrite: true });
    expect(sizeOf(after, 'a')).toBe(10);
    expect(sizeOf(fill(small, wide(rows), {}, { clear: ['a'] }).after, 'a')).toBe(10);
  });

  it('does not trust a layout that counts other rows', () => {
    expect(() => planFill(grid(rows), wide(rows), { a: '가' }, {}, () => ({ pages: 1, rowHeights: [], lines: new Map() }))).toThrow(/table rows/);
  });
});

describe('planFill: numbers and Latin words stay whole', () => {
  /** A cell of a Hangul form that breaks lines at any letter, about 90 px wide inside, with room for `room` lines. */
  const form = (blank: string, room: number, l: FieldLine = line('p', gap(blank))) => {
    const p = para('p', blank);
    p.style = { ...p.style, breakCjk: true, breakLatin: true, hangulWidths: true };
    const tall = cell(...Array.from({ length: room }, (_, i) => para(`t${i}`, '줄')));
    const others = ['a', 'b', 'c', 'd'].map((id) => cell(para(id, '')));
    return { document: doc(table('t', [[cell(p), tall, ...others]])), fields: list({ f: l }, [text('f')]) };
  };
  /** The lines of paragraph 'p' as laid out. */
  const linesOf = (d: Document): string[] => {
    const value = textOf(d, 'p');
    const starts = counter().measure(d, new Set(['p'])).lines.get('p')!.map(({ start }) => start);
    return starts.map((start, i) => value.slice(start, starts[i + 1]).trim());
  };
  const heights = (d: Document) => counter().measure(d).rowHeights;

  it.each([
    ['가나다라 120,000,000', ['가나다라', '120,000,000']],
    ['가나다라 010-1234-5678', ['가나다라', '010-1234-5678']],
    ['가나다라 2026-12-31', ['가나다라', '2026-12-31']],
    ['가나다라 1,234.5㎡', ['가나다라', '1,234.5㎡']],
    ['가나다라마 NGUYEN', ['가나다라마', 'NGUYEN']],
  ])('moves a word to the next line of %s', (value, wanted) => {
    const { document, fields } = form('', 3);
    const { after, plan: made } = fill(document, fields, { f: value });
    expect(linesOf(after)).toEqual(wanted);
    expect(made.shrunk).toEqual([]);
    expect(find(after, 'p').style.keepWords).toBe(true);
    expect(heights(after)).toEqual(heights(document));
  });

  it('lets a line end after ~', () => {
    const { document, fields } = form('', 3);
    const { after, plan: made } = fill(document, fields, { f: '2025.12.21.~2027.12.20.' });
    expect(linesOf(after)).toEqual(['2025.12.21.~', '2027.12.20.']);
    expect(made.shrunk).toEqual([]);
  });

  it('moves a phone number behind a label', () => {
    const { document, fields } = form('휴대전화 ', 3, line('p', '휴대전화 ', gap()));
    expect(linesOf(fill(document, fields, { f: '010-1234-5678' }).after)).toEqual(['휴대전화', '010-1234-5678']);
  });

  it('sets a word smaller that is wider than the line, or has no next line', () => {
    const wide = form('', 3);
    const { after, plan: made } = fill(wide.document, wide.fields, { f: 'hong.gildong@a.com' });
    expect(linesOf(after)).toEqual(['hong.gildong@a.com']);
    expect(made.shrunk).toMatchObject([{ field: 'f', from: 10 }]);

    const low = form('', 1);
    const one = fill(low.document, low.fields, { f: '가나다라 1,200,000' });
    expect(linesOf(one.after)).toEqual(['가나다라 1,200,000']);
    expect(heights(one.after)).toEqual(heights(low.document));
  });

  it('narrows the letters of a word that is too wide at the smallest size, and only of that value', () => {
    const { document, fields } = form('', 3);
    const value = 'hong.gildong.north@example.com';
    const { after, plan: made } = fill(document, fields, { f: value });
    expect(linesOf(after)).toEqual([value]);
    expect(made.shrunk).toEqual([{ field: 'f', from: 10, to: 6 }]);
    const { charScale } = find(after, 'p').inlines[0].style;
    expect(charScale).toBeGreaterThanOrEqual(0.7);
    expect(charScale).toBeLessThan(1);
    const next = fill(after, fields, { f: '홍길동' }, { overwrite: true }).after;
    const cleared = fill(after, fields, {}, { clear: ['f'] }).after;
    for (const d of [next, cleared]) expect(find(d, 'p').inlines[0].style.charScale).toBeUndefined();
    // A long answer that only needs more lines is not squeezed to fit.
    const low = form('', 1);
    expect(errors(low.document, low.fields, { f: '가나다라마바사아자차카타파하' })).toEqual(['f OVERFLOW']);
  });

  it('gives a later answer behind a label the width of the form again', () => {
    const value = 'kim@example.com';
    const own = para('p', '전화        원');
    Object.assign(own.style, { breakCjk: true, breakLatin: true, hangulWidths: true });
    const document = doc(table('t', [[cell(own), cell(para('q', 'x'))]], [70 / 600, 530 / 600]));
    document.pageSetup = { paperSize: { name: 'x', width: 660, height: 1123 }, orientation: 'portrait', margins: { top: 40, bottom: 40, left: 30, right: 30 } };
    const fields = list({ f: line('p', '전화 ', gap('      '), ' 원') }, [text('f')]);
    const { after } = fill(document, fields, { f: value });
    const scales = (d: Document) => find(d, 'p').inlines.map(({ style }) => style.charScale ?? 1);
    expect(Math.min(...scales(after))).toBeLessThan(1);
    expect(Math.min(...scales(fill(after, fields, { f: '김' }, { overwrite: true }).after))).toBe(1);
    expect(Math.min(...scales(fill(after, fields, {}, { clear: ['f'] }).after))).toBe(1);
  });

  it('gives it back beside another narrowed answer too', () => {
    const mail = 'hong.gildong.north@example.com';
    const blank = ' '.repeat(6);
    const own = para('p', `${blank}\n${blank}`);
    Object.assign(own.style, { breakCjk: true, breakLatin: true, hangulWidths: true });
    const document = doc(table('t', [[cell(own), cell(para('q', '가\n나\n다\n라'))]], [1 / 6, 5 / 6]));
    const fields = list({ l: line('p', gap(blank), '\n', gap(blank)) }, [text('a', { slots: [slot('l', 0)] }), text('b', { slots: [slot('l', 1)] })]);
    const { after } = fill(document, fields, { a: mail, b: mail });
    const scaleOf = (d: Document) => find(d, 'p').inlines.find(({ text: t }) => t.includes('김'))!.style.charScale ?? 1;
    expect(Math.min(...find(after, 'p').inlines.map(({ style }) => style.charScale ?? 1))).toBeLessThan(1);
    expect(scaleOf(fill(after, fields, { b: '김' }, { overwrite: true }).after)).toBe(1);
  });

  it('goes back to the width of a small label that the form has narrow itself', () => {
    const own = para('p', [{ text: '전화 ', style: { fontSize: 6, charScale: 0.8 } }, { text: ' '.repeat(6), style: { fontSize: 10, charScale: 0.8 } }]);
    Object.assign(own.style, { breakCjk: true, breakLatin: true, hangulWidths: true });
    const document = doc(table('t', [[cell(own), cell(para('q', '가\n나'))]], [94 / 600, 506 / 600]));
    document.pageSetup = { paperSize: { name: 'x', width: 660, height: 1123 }, orientation: 'portrait', margins: { top: 40, bottom: 40, left: 30, right: 30 } };
    const fields = list({ f: line('p', '전화 ', gap(' '.repeat(6))) }, [text('f')]);
    const { after } = fill(document, fields, { f: 'hong.gildong.north@example.com' });
    const scales = (d: Document) => find(d, 'p').inlines.map(({ style }) => style.charScale ?? 1);
    expect(Math.min(...scales(after))).toBeLessThan(0.8);
    expect(scales(fill(after, fields, {}, { clear: ['f'] }).after).every((scale) => scale === 0.8)).toBe(true);
  });

  it('parts a long number behind a hyphen before it gets hard to read', () => {
    const number = '0000-1111-2222-333333';
    const fitted = (room: number, value = number, size = 10) => {
      const { document, fields } = form('', room);
      fields.lines.f.fontSize = size;
      const result = fill(document, fields, { f: value });
      expect(heights(result.after)).toEqual(heights(document));
      return { lines: linesOf(result.after), to: result.plan.shrunk[0]?.to };
    };
    // On one line at 7 pt, or on two as the form has it.
    expect(fitted(3)).toEqual({ lines: ['0000-1111-2222-', '333333'], to: undefined });
    const shorter = fitted(3, '0000-0000-0000000');
    expect(shorter.lines).toEqual(['0000-0000-0000000']);
    expect(shorter.to).toBeGreaterThanOrEqual(7.5);
    expect(fitted(3, `${number}-444`, 7)).toEqual({ lines: ['0000-1111-2222-', '333333-444'], to: undefined });
    // A phone number stays whole, and so does this one where there is no second line.
    expect(fitted(3, '0505-1234-5678 (자택)').lines[0]).toBe('0505-1234-5678');
    expect(fitted(1)).toEqual({ lines: [number], to: 7 });
  });

  it('does not narrow letters again that are drawn narrow already', () => {
    const { document, fields } = form('', 3);
    find(document, 'p').inlines[0].style.fontFamily = '굴림체';
    const small = 'n'.repeat(26);
    // Both are laid out half an em a letter; the capitals are drawn at two thirds of their own width for that.
    expect(find(fill(document, fields, { f: small }).after, 'p').inlines[0].style.charScale).toBeLessThan(1);
    expect(errors(document, fields, { f: small.toUpperCase() })).toEqual(['f OVERFLOW']);
    const { after, plan: made } = fill(document, fields, { f: 'N'.repeat(20) });
    expect(made.shrunk[0].to).toBeLessThan(8);
    expect(find(after, 'p').inlines[0].style.charScale).toBeUndefined();
  });

  it('refuses a word that no size keeps whole, and writes it when it may run over', () => {
    const { document, fields } = form('', 5);
    const value = 'hong.gildong.of.the.north@example.com';
    const { outcome } = plan(document, fields, { f: value });
    expect(outcome).toMatchObject({ ok: false, errors: [{ field: 'f', code: 'OVERFLOW', message: expect.stringMatching(/cut in two.*even at 6 pt/) }] });
    const { after } = fill(document, fields, { f: value }, { allowOverflow: true });
    expect(find(after, 'p').inlines[0].style.fontSize).toBe(10);
  });

  it('keeps a date with spaces on one line where a smaller size does, and never refuses one', () => {
    const { document, fields } = form('', 5);
    expect(linesOf(fill(document, fields, { f: '서기 2026. 12. 31.' }).after)).toEqual(['서기 2026. 12. 31.']);
    const long = fill(document, fields, { f: '가나다라마바사아자차카타파하 2026. 12. 31.' });
    expect(long.after).toBeDefined();
  });

  it('does not set a date much smaller only to keep it on one line', () => {
    const { document, fields } = form('', 5);
    const { after, plan: made } = fill(document, fields, { f: '서기년월 2026. 12. 31.' });
    expect(made.shrunk).toEqual([]);
    expect(textOf(after, 'p')).toBe('서기년월 2026. 12. 31.');
  });

  it('leaves a long web address, and an answer that was not cut, as they are', () => {
    const { document, fields } = form('', 6);
    const { after, plan: made } = fill(document, fields, { f: 'https://www.example.com/forms/official/2026/one' });
    expect(made.shrunk).toEqual([]);
    expect(find(after, 'p').style.keepWords).toBeUndefined();
    expect(find(fill(document, fields, { f: '가나 123' }).after, 'p').style.keepWords).toBeUndefined();
  });
});

describe('planFill: the form’s own words keep their place', () => {
  /** Where `words` start and end in the one line of paragraph 'p'. */
  const spot = (d: Document, words: string): { x: number; line: number } => {
    const at = textOf(d, 'p').indexOf(words);
    const lines = counter().measure(d, new Set(['p'])).lines.get('p')!;
    const line = lines.findIndex(({ start, edges }) => at >= start && at < start + edges.length - 1);
    return { x: lines[line].edges[at - lines[line].start], line };
  };
  /** Half a space of 10 pt text and a bit, in px. */
  const near = 1.8;

  it.each(['left', 'right', 'center'] as const)('beside a name in a line aligned %s', (alignment) => {
    const blank = `신청인${' '.repeat(20)}(서명 또는 인)`;
    const p = para('p', blank);
    p.style = { ...p.style, alignment };
    const document = doc(p);
    const fields = list({ f: line('p', '신청인', gap(' '.repeat(20)), '(서명 또는 인)') }, [text('f')]);
    // The estimate takes a Latin letter for wider than this measurer does.
    for (const name of ['홍길동', 'WILLIAMS', 'Ann']) {
      const { after } = fill(document, fields, { f: name });
      for (const words of ['신청인', '(서명']) expect(Math.abs(spot(after, words).x - spot(document, words).x)).toBeLessThan(near * 2);
    }
  });

  it('makes up for a value wider than its gap in the next one', () => {
    const wide = ' '.repeat(16);
    const blank = `  년${wide}월${wide}일`;
    const document = doc(para('p', blank));
    const l = line('p', gap('  '), '년', gap(wide), '월', gap(wide), '일');
    const fields = list({ l }, [{ id: 'd', label: 'd', type: 'date', slots: [{ y: slot('l', 0), m: slot('l', 1), d: slot('l', 2) }] }]);
    const { after } = fill(document, fields, { d: '2026-12-31' });
    for (const words of ['월', '일']) expect(Math.abs(spot(after, words).x - spot(document, words).x)).toBeLessThan(near * 2);
  });

  it('does not cut a word to bring them back', () => {
    const wide = ' '.repeat(16);
    const p = para('p', `이름${wide}연락${wide}(서명)`);
    p.style = { ...p.style, breakCjk: true, breakLatin: true, hangulWidths: true };
    const document = doc(table('t', [[cell(p), cell(para('q', '줄\n줄\n줄\n줄'))]], [104 / 600, 496 / 600]));
    document.pageSetup = { paperSize: { name: 'x', width: 660, height: 1123 }, orientation: 'portrait', margins: { top: 40, bottom: 40, left: 30, right: 30 } };
    const fields = list({ l: line('p', '이름', gap(wide), '연락', gap(wide), '(서명)') }, [text('a', { slots: [slot('l', 0)] }), text('b', { slots: [slot('l', 1)] })]);
    const { after } = fill(document, fields, { a: 'NNNNNN', b: 'n'.repeat(14) });
    const from = textOf(after, 'p').indexOf('nnn');
    const starts = counter().measure(after, new Set(['p'])).lines.get('p')!.map(({ start }) => start);
    expect(starts.filter((start) => start > from && start < from + 14)).toEqual([]);
  });

  it('sets a long name smaller before the seal goes to another line', () => {
    const tall = cell(...Array.from({ length: 5 }, (_, i) => para(`t${i}`, '줄')));
    const blank = `신청인${' '.repeat(8)}(서명)`;
    const document = doc(table('t', [[cell(para('p', blank)), tall]], [0.19, 0.81]));
    const fields = list({ f: line('p', '신청인', gap(' '.repeat(8)), '(서명)') }, [text('f')]);
    const { after, plan: made } = fill(document, fields, { f: '홍길동' });
    expect(spot(after, '(서명)').line).toBe(0);
    expect(made.shrunk.map((s) => s.field)).toEqual(['f']);
    // No size helps this one: it is written as before, not refused.
    expect(fill(document, fields, { f: '가나다라마바사 아자차카타파하 거너더러머버서' }).plan.shrunk).toEqual([]);
  });

  it('does not set a value smaller when that does not bring the words back', () => {
    const tall = cell(...Array.from({ length: 5 }, (_, i) => para(`t${i}`, '줄')));
    const document = doc(table('t', [[cell(para('p', `${' '.repeat(8)}까지`)), tall]], [0.19, 0.81]));
    const fields = list({ f: line('p', gap(' '.repeat(8)), '까지') }, [text('f')]);
    expect(fill(document, fields, { f: '가나다라마 바사아자차' }).plan.shrunk).toEqual([]);
  });

  it('leaves alone what the line does not say the place of', () => {
    const tabs = doc(para('p', '성명\t(인)'));
    const fields = list({ f: line('p', '성명', gap('\t'), '(인)') }, [text('f')]);
    expect(textOf(fill(tabs, fields, { f: '홍길동' }).after, 'p')).toMatch(/홍길동\t\(인\)$/);
  });
});
