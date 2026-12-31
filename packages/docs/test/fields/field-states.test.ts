import { describe, expect, it } from 'vitest';
import { readFieldStates } from '../../src/fields/field-states.js';
import { readGaps } from '../../src/fields/line-reader.js';
import type { Field, FieldLine } from '../../src/model/fields.js';
import { cell, doc, gap, line, list, para, slot, table } from './_form.js';

const read = (l: FieldLine, text: string) => {
  const result = readGaps(l, text);
  return result.ok ? result.gaps.map((g) => g.text) : result.code;
};

describe('readGaps', () => {
  const building = line('p', 'Name(', gap('    '), ')', gap('  '), '동', gap('  '), '층');
  const period = line('p', gap('  '), '년', gap(' '), '월 ~ ', gap(' '), '년', gap(' '), '월');

  it('reads several gaps of one line', () => {
    expect(read(building, 'Name( 가나 ) 1 동 7 층')).toEqual([' 가나 ', ' 1 ', ' 7 ']);
  });

  it('tells repeated words apart by the whole line', () => {
    expect(read(period, '2027년 1월 ~ 2029년 2월')).toEqual(['2027', ' 1', '2029', ' 2']);
  });

  it('says when an answer repeats a fixed part', () => {
    expect(read(building, 'Name( 가나(주) ) 1 동 7 층')).toBe('UNREADABLE');
  });

  it('reads an answer that repeats a fixed part when only one reading is left', () => {
    expect(read(line('p', '(', gap(' '), ')'), '(가나(주))')).toEqual(['가나(주)']);
  });

  it.each(['Nam( 가 ) 1 동 7 층', 'Name( 가 ) 1 동 7 층.', 'x Name( 가 ) 1 동 7 층', 'Name( 가 ) 7 층', '', '층'])(
    'says when fixed text is changed: %s',
    (text) => expect(read(building, text)).toBe('CHANGED'),
  );

  it('does not let two fixed parts overlap', () => {
    expect(read(line('p', 'aba', gap(), 'ba'), 'aba')).toBe('CHANGED');
    expect(read(line('p', 'abc'), 'abcabc')).toBe('CHANGED');
  });

  it('reads an empty cell whole', () => {
    expect(read(line('p', gap()), '무엇이든')).toEqual(['무엇이든']);
  });
});

describe('readFieldStates', () => {
  const field = (value: Partial<Field> & Pick<Field, 'type'>): Field => ({ id: 'f', label: '라벨', ...value }) as Field;
  const state = (text: string | Parameters<typeof para>[1], l: FieldLine, f: Field) =>
    readFieldStates(doc(para('p', text)), list({ l }, [f])).fields[0];

  it('takes the blank text, or only spaces, as no answer', () => {
    const l = line('p', gap('(기관명)'), ' 귀하');
    const f = field({ type: 'text', slots: [slot('l')] });
    expect(state('(기관명) 귀하', l, f).value).toBeNull();
    expect(state('   귀하', l, f).value).toBeNull();
    expect(state(' 가나구청장  귀하', l, f).value).toBe('가나구청장');
  });

  it('finds paragraphs in nested tables', () => {
    const inner = table('inner', [[cell(para('p', '홍길동'))]]);
    const states = readFieldStates(
      doc(table('outer', [[cell(para('x', ''), inner)]])),
      list({ l: line('p', gap()) }, [field({ type: 'text', slots: [slot('l')] })]),
    );
    expect(states.fields[0].value).toBe('홍길동');
  });

  it('reads a date in one form, and one half written as it is', () => {
    const l = line('p', gap('  '), '년', gap(' '), '월', gap(' '), '일');
    const f = field({ type: 'date', slots: [{ y: slot('l', 0), m: slot('l', 1), d: slot('l', 2) }] });
    expect(state('2026 년 1 월 05 일', l, f).value).toBe('2026-01-05');
    expect(state('2026 년  월  일', l, f).value).toBe('2026--');
    expect(state('  년 월 일', l, f).value).toBeNull();
  });

  it('adds the century the form prints', () => {
    const l = line('p', '20', gap('  '), '.', gap(' '), '.', gap(' '), '.');
    const f = field({ type: 'date', slots: [{ y: slot('l', 0), m: slot('l', 1), d: slot('l', 2) }] });
    expect(state('2027. 3. 4.', l, f).value).toBe('2027-03-04');
  });

  it('reads check boxes, whatever mark a person used', () => {
    const l = line('p', '[', gap('  '), '] 가 [', gap('  '), '] 나');
    const options = [{ value: '가', slots: [slot('l', 0)] }, { value: '나', slots: [slot('l', 1)] }];
    const one = field({ type: 'choice', mark: 'check', options });
    const many = field({ type: 'choice', mark: 'check', multiple: true, options });
    expect(state('[  ] 가 [V] 나', l, one).value).toBe('나');
    expect(state('[  ] 가 [V] 나', l, many).value).toEqual(['나']);
    expect(state('[O] 가 [V] 나', l, one).value).toEqual(['가', '나']);
    expect(state('[  ] 가 [  ] 나', l, many).value).toBeNull();
  });

  it('reads the option that is not struck through', () => {
    const l = line('p', gap('영수'), ' / ', gap('청구'));
    const f = field({
      type: 'choice', mark: 'strike-others',
      options: [{ value: '영수', slots: [slot('l', 0)] }, { value: '청구', slots: [slot('l', 1)] }],
    });
    const struck = { strikethrough: true };
    expect(state('영수 / 청구', l, f).value).toBeNull();
    expect(state([{ text: '영', style: struck }, { text: '수', style: { ...struck, bold: true } }, { text: ' / 청구', style: {} }], l, f).value).toBe('청구');
    expect(state([{ text: '영', style: struck }, { text: '수 / 청구', style: {} }], l, f).value).toBeNull();
  });

  it('reads digits and rows across cells, and gives the limits', () => {
    const cells = ['a', 'b', 'c', 'd'];
    const lines = Object.fromEntries(cells.map((id) => [id, line(id, gap())]));
    const states = readFieldStates(
      doc(table('t', [[cell(para('a', '1')), cell(para('b', '2'))], [cell(para('c', '책상')), cell(para('d', ''))]])),
      list(lines, [
        { id: 'no', label: 'no', type: 'digits', align: 'left', slots: [[slot('a'), slot('b')]] },
        { id: 'items', label: 'items', type: 'rows', columns: [{ id: 'name', label: '품명' }], rows: [{ name: [slot('c')] }, { name: [slot('d')] }] },
      ]),
    );
    expect(states.fields).toEqual([
      { id: 'no', label: 'no', type: 'digits', length: 2, value: '12' },
      { id: 'items', label: 'items', type: 'rows', columns: [{ id: 'name', label: '품명' }], maxRows: 2, value: [{ name: '책상' }] },
    ]);
  });

  it('never gives the value of a person-only field', () => {
    const f = field({ type: 'text', slots: [slot('l')], personOnly: true });
    const filled = state('900101', line('p', gap()), f);
    expect(filled).toEqual({ id: 'f', label: '라벨', type: 'text', personOnly: true, filled: true });
    expect(state('', line('p', gap()), f).filled).toBe(false);
    expect(state('', line('p', gap()), field({ type: 'text', slots: [], personOnly: true })).filled).toBeNull();
  });

  it('reports a broken field by name, without its text', () => {
    const lines = { l: line('p', '성명: ', gap()), gone: line('q', gap()), again: line('r', '(', gap(), ')', gap(), '동') };
    const result = readFieldStates(
      doc(para('p', '이름: 홍길동'), para('r', '(가(나))1동')),
      list(lines, [
        { id: 'a', label: '가', type: 'text', slots: [slot('l')] },
        { id: 'b', label: '나', type: 'text', slots: [slot('gone')] },
        { id: 'c', label: '다', type: 'text', slots: [slot('again')] },
      ]),
    );
    expect(result.problems.map(({ field: id, code }) => [id, code])).toEqual([['a', 'CHANGED'], ['b', 'MISSING'], ['c', 'UNREADABLE']]);
    expect(result.fields.map((f) => f.value)).toEqual([null, null, null]);
    expect(JSON.stringify(result.problems)).not.toContain('홍길동');
  });
});
