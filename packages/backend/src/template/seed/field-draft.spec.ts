import type { DocsDocument } from '../../yorkie/yorkie.types';
import { eachBlock } from '../../docs-render/doc-blocks';
import {
  coveredCell,
  parseContent,
  renumberBlocks,
  stringifyContent,
} from './content-json';
import { draftFields, markFields } from './field-draft';

type Block = DocsDocument['blocks'][number];

const para = (id: string, text: string): Block =>
  ({
    id,
    type: 'paragraph',
    inlines: [{ text, style: { fontSize: 10 } }],
    style: {},
  }) as unknown as Block;

const cell = (blocks: Block[], backgroundColor?: string) => ({
  blocks,
  style: { backgroundColor },
});

const form = (cells: ReturnType<typeof cell>[]): DocsDocument =>
  ({
    blocks: [
      {
        id: 't',
        type: 'table',
        inlines: [],
        style: {},
        tableData: { rows: [{ cells }], columnWidths: [] },
      },
    ],
  }) as unknown as DocsDocument;

describe('draftFields', () => {
  it('takes an empty cell as the blank of the label to its left', () => {
    const { lines, fields } = draftFields(
      form([cell([para('a', '성명')]), cell([para('b', '')])]),
    );
    expect(lines).toEqual({
      b: { block: 'b', parts: [{ gap: '' }], fontSize: 10 },
    });
    expect(fields).toMatchObject([{ type: 'text', label: '성명' }]);
  });

  it('finds the blanks that end at tab stops, each before its tab or unit', () => {
    const { lines, fields } = draftFields(
      form([cell([para('a', '\t  년\t  월\t 일'), para('b', '금액( \t)원')])]),
    );
    expect(lines.a.parts).toEqual([
      '\t',
      { gap: '  ' },
      '년\t',
      { gap: '  ' },
      '월\t',
      { gap: ' ' },
      '일',
    ]);
    expect(lines.b.parts).toEqual(['금액(', { gap: ' \t' }, ')원']);
    expect(fields.map(({ type }) => type)).toEqual(['date', 'text']);
  });

  it('finds the blanks of a date that has tabs alone, as imported', () => {
    const { lines, fields } = draftFields(
      form([cell([para('a', '\t년\t월\t일')])]),
    );
    expect(lines.a.parts).toEqual([
      { gap: '\t' },
      '년',
      { gap: '\t' },
      '월',
      { gap: '\t' },
      '일',
    ]);
    expect(fields.map(({ type }) => type)).toEqual(['date']);
  });

  it('finds boxes, dates and brackets, and keeps the whole line', () => {
    const boxes = '[  ]열람 [  ]기타(    )';
    const date = '   년   월   일';
    const { lines, fields } = draftFields(
      form([
        cell([para('a', '방법')]),
        cell([para('b', boxes), para('c', date), para('d', '□ 동의')]),
      ]),
    );
    const join = (name: string) =>
      lines[name].parts
        .map((p) => (typeof p === 'string' ? p : p.gap))
        .join('');
    expect([join('b'), join('c'), join('d')]).toEqual([boxes, date, '□ 동의']);
    expect(fields.map((f) => f.type)).toEqual([
      'text',
      'choice',
      'date',
      'choice',
    ]);
    expect(fields[1]).toMatchObject({
      options: [{ value: '열람' }, { value: '기타' }],
    });
  });

  it('takes the end of a label that waits for an answer', () => {
    const { lines } = draftFields(form([cell([para('a', '신청인 성명: ')])]));
    expect(lines.a.parts).toEqual(['신청인 성명: ', { gap: '' }]);
  });

  it('leaves the space under a sentence alone', () => {
    const notice =
      '「예시법」 제1조제1항에 따라 위와 같이 신청하오니 확인하여 주시기 바랍니다.';
    const { fields } = draftFields(
      form([cell([para('a', notice), para('b', '')])]),
    );
    expect(fields).toEqual([]);
  });

  it('leaves the shaded cells of the office out', () => {
    const { fields } = draftFields(
      form([
        cell([para('a', '접수번호')], '#b2b2b2'),
        cell([para('b', '')], '#b2b2b2'),
      ]),
    );
    expect(fields).toEqual([]);
  });
});

describe('markFields', () => {
  it('writes each id into the blanks of the field', () => {
    const [edit] = markFields({
      version: 1,
      source: { name: '', law: '', revised: '', url: '', checkedAt: '' },
      pages: 1,
      lines: {
        l: {
          block: 'b',
          parts: ['이름: ', { gap: '  ' }, ' 번호: ', { gap: '' }],
          fontSize: 10,
        },
      },
      fields: [
        { id: 'name', label: '', type: 'text', slots: [{ line: 'l', gap: 0 }] },
        {
          id: 'number',
          label: '',
          personOnly: true,
          type: 'text',
          slots: [{ line: 'l', gap: 1 }],
        },
      ],
    });
    expect(edit).toEqual({
      block: 'b',
      expected: '이름:    번호: ',
      spans: [
        { start: 4, end: 6, text: 'name', fontSize: 6 },
        { start: 11, end: 11, text: 'number*', fontSize: 6 },
      ],
    });
  });
});

describe('content.json', () => {
  // A merged cell covers the one beside it, and a table sits in a cell.
  const inner = form([cell([para('x', '안'), para('y', '')])]);
  const document = renumberBlocks(
    form([
      { ...cell([para('a', '성명'), ...inner.blocks]), colSpan: 2 },
      coveredCell('b'),
      { ...cell([para('c', '남은 글')]), colSpan: 0 },
    ] as ReturnType<typeof cell>[]),
  );
  const doc = { document };

  it('writes a covered cell as the id of its paragraph', () => {
    const [table] = (
      JSON.parse(stringifyContent(document)) as {
        blocks: { tableData: { rows: { cells: unknown[] }[] } }[];
      }
    ).blocks;
    const [, covered, unusual] = table.tableData.rows[0].cells;
    expect(covered).toBe('b0006');
    // Text in a covered cell would be lost that way, so it stays.
    expect(unusual).toMatchObject({ colSpan: 0 });
  });

  it('reads back what it wrote', () => {
    const text = stringifyContent(doc.document);
    expect(stringifyContent(parseContent(text))).toBe(text);
    expect(parseContent(text)).toEqual(doc.document);
  });

  it('numbers blocks the same way every time', () => {
    expect(renumberBlocks(renumberBlocks(doc.document))).toEqual(
      renumberBlocks(doc.document),
    );
  });

  it('gives every block an id of its own, table cells included', () => {
    const ids: string[] = [];
    eachBlock(renumberBlocks(doc.document), (block) => ids.push(block.id));
    expect(ids.length).toBeGreaterThan(doc.document.blocks.length);
    expect(ids).toEqual(
      ids.map((_, i) => `b${String(i + 1).padStart(4, '0')}`),
    );
  });
});
