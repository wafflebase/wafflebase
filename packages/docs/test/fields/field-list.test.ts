import { describe, expect, it } from 'vitest';
import { FieldListError, checkFieldList, parseFieldList } from '../../src/fields/field-list.js';
import type { Field, FieldList } from '../../src/model/fields.js';
import { cell, doc, gap, line, list, para, slot, table } from './_form.js';

const good = (): FieldList =>
  list(
    {
      name: line('p1', 'Name: ', gap('    ')),
      day: line('p2', gap('   '), '년', gap('  '), '월', gap('  '), '일'),
      pay: line('p3', gap('영수'), ' / ', gap('청구')),
      c1: line('p4', gap()),
      c2: line('p5', gap()),
    },
    [
      { id: 'name', label: '성명', type: 'text', slots: [slot('name')], pattern: '[가-힣]{2,10}' },
      { id: 'day', label: '날짜', type: 'date', slots: [{ y: slot('day', 0), m: slot('day', 1), d: slot('day', 2) }] },
      {
        id: 'pay', label: '구분', type: 'choice', mark: 'strike-others',
        options: [{ value: '영수', slots: [slot('pay', 0)] }, { value: '청구', slots: [slot('pay', 1)] }],
      },
      { id: 'no', label: '번호', type: 'digits', align: 'left', slots: [[slot('c1'), slot('c2')]] },
    ],
  );
const goodDoc = () =>
  doc(
    para('p1', 'Name:     '),
    para('p2', '   년  월  일'),
    para('p3', '영수 / 청구'),
    table('t', [[cell(para('p4', '')), cell(para('p5', ''))]]),
  );

describe('parseFieldList', () => {
  it('returns a valid list as it is', () => {
    const value = JSON.parse(JSON.stringify(good()));
    expect(parseFieldList(value)).toEqual(good());
  });

  const broken: [string, (value: any) => void, RegExp][] = [
    ['another version', (v) => (v.version = 2), /version/],
    ['an unknown key', (v) => (v.fields[0].requried = true), /unknown key "requried"/],
    ['a missing key', (v) => delete v.source.law, /"law" is missing/],
    ['a bad date', (v) => (v.source.revised = '2026.1.2'), /source\.revised/],
    ['a url that is not one', (v) => (v.source.url = 'javascript:x'), /source\.url/],
    ['a bad field id', (v) => (v.fields[0].id = 'Name'), /fields\[0\]\.id/],
    ['a field id used twice', (v) => (v.fields[1].id = 'name'), /used twice/],
    ['two gaps in a row', (v) => v.lines.name.parts.push({ gap: '' }), /two gap parts/],
    ['an empty fixed part', (v) => v.lines.name.parts.push(''), /must not be empty/],
    ['an unknown line', (v) => (v.fields[0].slots[0].line = 'constructor'), /has no gap 0/],
    ['a gap the line lacks', (v) => (v.fields[0].slots[0].gap = 1), /has no gap 1/],
    ['a gap two fields use', (v) => (v.fields[3].slots[0][0] = { line: 'name', gap: 0 }), /used twice/],
    ['two lines of one paragraph', (v) => (v.lines.c2.block = 'p4'), /same paragraph/],
    ['no slot', (v) => (v.fields[0].slots = []), /must not be empty/],
    ['an unknown type', (v) => (v.fields[0].type = 'number'), /\.type/],
    ['a pattern that is not one', (v) => (v.fields[0].pattern = '['), /regular expression/],
    ['a pattern that can take forever', (v) => (v.fields[0].pattern = '(a+)+b'), /repeat a group/],
    ['options with unequal copies', (v) => v.fields[2].options[0].slots.push({ line: 'c1', gap: 0 }), /same number of copies/],
    ['nothing to strike', (v) => (v.lines.pay.parts[0].gap = '  '), /no words to strike/],
    ['a list that is not an object', (v) => (v.lines = []), /lines/],
    ['no group of alternatives', (v) => (v.atLeastOne = []), /atLeastOne: must not be empty/],
    ['a group of one', (v) => (v.atLeastOne = [['name']]), /atLeastOne\[0\]: must name two or more/],
    ['an alternative that is no field', (v) => (v.atLeastOne = [['name', 'fax']]), /atLeastOne\[0\]: there is no field "fax"/],
    ['an alternative named twice', (v) => (v.atLeastOne = [['name', 'name']]), /"name" is used twice/],
    ['an alternative that is needed anyway', (v) => ((v.fields[0].required = true), (v.atLeastOne = [['name', 'no']])), /"name" is required by itself/],
    ['an alternative the fill refuses', (v) => ((v.fields[0].personOnly = true), (v.atLeastOne = [['name', 'no']])), /"name" is personOnly/],
  ];
  it.each(broken)('refuses %s', (_, breakIt, message) => {
    const value = JSON.parse(JSON.stringify(good()));
    breakIt(value);
    expect(() => parseFieldList(value)).toThrow(FieldListError);
    expect(() => parseFieldList(value)).toThrow(message);
  });

  it.each([null, undefined, 'x', []])('refuses %j', (value) => {
    expect(() => parseFieldList(value)).toThrow(FieldListError);
  });

  it('takes groups of fields that need one answer between them', () => {
    const value = { ...good(), atLeastOne: [['name', 'no'], ['no', 'day', 'pay']] };
    expect(parseFieldList(JSON.parse(JSON.stringify(value)))).toEqual(value);
  });

  it('lets only a person-only field go without a slot', () => {
    const value = good();
    value.fields.push({ id: 'seal', label: '서명', type: 'text', slots: [], personOnly: true });
    expect(() => parseFieldList(value)).not.toThrow();
  });
});

describe('checkFieldList', () => {
  it('has nothing to say about a list that fits its document', () => {
    expect(checkFieldList(goodDoc(), good())).toEqual([]);
  });

  it('reports a line that is not its paragraph, to the space', () => {
    const blank = goodDoc();
    blank.blocks[0].inlines[0].text += ' ';
    expect(checkFieldList(blank, good())).toEqual(['line "name" is not the text of its paragraph']);
  });

  it('reports a paragraph that is gone, and an id that is there twice', () => {
    const blank = goodDoc();
    blank.blocks[0].id = 'p2';
    const problems = checkFieldList(blank, good());
    expect(problems).toHaveLength(2);
    expect(problems.join()).toContain('"name"');
    expect(problems.join()).toContain('"day"');
  });

  it('reports a line whose own blank cannot be read back', () => {
    const fields: Field[] = [{ id: 'a', label: 'a', type: 'text', slots: [slot('x', 0)] }, { id: 'b', label: 'b', type: 'text', slots: [slot('x', 1)] }];
    const problems = checkFieldList(doc(para('p', '    ')), list({ x: line('p', gap(' '), ' ', gap('  ')) }, fields));
    expect(problems).toEqual(['line "x" can be read in more than one way']);
  });

  it('reports a gap no field uses', () => {
    const value = good();
    value.fields.shift();
    expect(checkFieldList(goodDoc(), value)).toEqual(['gap 0 of line "name" belongs to no field']);
  });

  it('reports a choice that is struck through in the blank', () => {
    const blank = goodDoc();
    blank.blocks[2].inlines = [{ text: '영수', style: { strikethrough: true } }, { text: ' / 청구', style: {} }];
    expect(checkFieldList(blank, good())).toEqual(['field "pay" is not blank']);
  });

  it('reports a row that would cut an answer off', () => {
    const blank = goodDoc();
    blank.blocks[3].tableData!.rows[0].exactHeight = true;
    expect(checkFieldList(blank, good()).join()).toContain('fixed height');
  });
});
