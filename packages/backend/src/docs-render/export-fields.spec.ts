import {
  createBlock,
  type Document,
  type Field,
  type FieldList,
} from '@wafflebase/docs';
import { readExportFields } from './export-fields';

/** A made-up form: one line per field, `Label: answer`. */
function form(answers: Record<string, string>, fields: Field[]) {
  const doc: Document = {
    blocks: Object.entries(answers).map(([id, answer]) => ({
      ...createBlock('paragraph'),
      id,
      inlines: [{ text: `${id}: ${answer}`, style: { fontSize: 10 } }],
    })),
  };
  const list: FieldList = {
    version: 1,
    source: {
      name: 'Test form',
      law: 'Test rule No. 1',
      revised: '2026-01-02',
      url: 'https://example.com/form',
      checkedAt: '2026-12-31',
    },
    pages: 1,
    lines: Object.fromEntries(
      Object.keys(answers).map((id) => [
        id,
        { block: id, parts: [`${id}: `, { gap: '' }], fontSize: 10 },
      ]),
    ),
    fields,
  };
  // As it comes out of the JSON column.
  return { doc, list: JSON.parse(JSON.stringify(list)) as unknown };
}

const text = (id: string, over: object = {}): Field =>
  ({
    id,
    label: id,
    type: 'text',
    slots: [{ line: id, gap: 0 }],
    ...over,
  }) as Field;

describe('readExportFields', () => {
  it('says nothing about an ordinary document', () => {
    for (const none of [null, undefined]) {
      expect(readExportFields({ blocks: [] }, none)).toEqual({
        expectedPages: null,
        missingRequired: [],
        personOnly: [],
        problems: [],
      });
    }
  });

  it('names what is blank and what only the person can fill', () => {
    const { doc, list } = form(
      { name: '', phone: '02', note: '', sign: '', account: '1' },
      [
        text('name', { required: true }),
        text('phone', { required: true }),
        text('note'),
        text('sign', { required: true, personOnly: true }),
        text('account', { personOnly: true }),
      ],
    );
    expect(readExportFields(doc, list)).toEqual({
      expectedPages: 1,
      missingRequired: ['name'],
      personOnly: ['sign'],
      problems: [],
    });
  });

  it('names several fields that need one answer between them', () => {
    const fields = [text('phone'), text('mobile')];
    const either = (values: Record<string, string>) => {
      const { doc, list } = form(values, fields);
      return readExportFields(doc, {
        ...(list as object),
        atLeastOne: [['phone', 'mobile']],
      });
    };
    expect(either({ phone: '', mobile: '' }).missingOneOf).toEqual([
      ['phone', 'mobile'],
    ]);
    expect(either({ phone: '', mobile: '010' })).not.toHaveProperty(
      'missingOneOf',
    );
  });

  it('reports a field whose line someone changed', () => {
    const { doc, list } = form({ name: 'x' }, [text('name')]);
    doc.blocks[0].inlines[0].text = 'something else';
    const { problems } = readExportFields(doc, list);
    expect(problems).toEqual([expect.stringMatching(/^name: /)]);
  });

  it('still lets the PDF out when the stored list is not readable', () => {
    const result = readExportFields({ blocks: [] }, { version: 9 });
    expect(result.expectedPages).toBeNull();
    expect(result.problems).toHaveLength(1);
  });
});
