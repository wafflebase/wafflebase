// @vitest-environment jsdom

import { describe, expect, it } from 'vitest';
import { getWorksheetCell, importXlsxWorkbook, parseRef } from '../../src';
import { text, xlsxFixture } from './xlsx-fixture';

const link = (ref: string, attrs = 'r:id="l1"') => `<hyperlink ref="${ref}" ${attrs}/>`;

async function imported(
  target: string,
  rows: Record<number, string>,
  links: string,
) {
  const rels = `<Relationship Id="l1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${target}" TargetMode="External"/>`;
  const [sheet] = await importXlsxWorkbook(
    await xlsxFixture({ rows, rels, tail: `<hyperlinks>${links}</hyperlinks>` }),
  );
  return {
    cell: (ref: string) => getWorksheetCell(sheet.worksheet, parseRef(ref)),
    skipped: sheet.skippedHyperlinks ?? 0,
  };
}

describe('XLSX hyperlink import', () => {
  it('keeps a labelled link as a HYPERLINK formula', async () => {
    const { cell, skipped } = await imported(
      'https://example.com/a?b=1&amp;c=2',
      { 1: text('A1', 'The "docs"') + '<c r="B1"><v>1234</v></c>' },
      link('A1', 'r:id="l1" location="top"') + link('B1'),
    );
    expect(cell('A1')).toEqual({
      v: 'The "docs"',
      f: '=HYPERLINK("https://example.com/a?b=1&c=2#top","The ""docs""")',
    });
    expect(cell('B1')).toEqual({
      v: '1234',
      f: '=HYPERLINK("https://example.com/a?b=1&c=2","1234")',
    });
    expect(skipped).toBe(0);
  });

  it('leaves text that already is the link', async () => {
    const web = await imported(
      'https://example.com/', { 1: text('A1', 'https://example.com') }, link('A1'),
    );
    expect(web.cell('A1')).toEqual({ v: 'https://example.com' });
    const mail = await imported(
      'mailto:a@example.com', { 1: text('A1', 'a@example.com') }, link('A1'),
    );
    expect(mail.cell('A1')).toEqual({ v: 'a@example.com' });
    expect(web.skipped + mail.skipped).toBe(0);
  });

  it.each([
    'javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,x', 'tel:123',
    'ftp://example.com', '../other.xlsx', 'https://user@evil.example/',
    'java\tscript:alert(1)',
  ])('drops and counts %s', async (target) => {
    const { cell, skipped } = await imported(
      target.replace('\t', '&#9;'), { 1: text('A1', 'Click') }, link('A1'),
    );
    expect(cell('A1')).toEqual({ v: 'Click' });
    expect(skipped).toBe(1);
  });

  it('leaves the cells of a spilled array alone', async () => {
    const { cell, skipped } = await imported(
      'https://example.com',
      {
        1: '<c r="A1"><v>1</v></c><c r="B1"><v>2</v></c><c r="D1"><f t="array" ref="D1:D2">TRANSPOSE(A1:B1)</f><v>1</v></c>',
        2: '<c r="D2"><v>2</v></c>',
      },
      link('D2'),
    );
    expect(cell('D2')).toEqual({ v: '2', spillAnchor: 'D1' });
    expect(skipped).toBe(1);
  });

  it('drops and counts links it has no place for', async () => {
    const { cell, skipped } = await imported(
      'https://example.com',
      { 1: '<c r="A1"><f>1+1</f><v>2</v></c>' + text('B1', 'In the file') },
      link('A1') + link('B1', 'location="S!A1"') + link('C1') + link('D1', 'r:id="none"'),
    );
    expect(cell('A1')).toEqual({ f: '=1+1', v: '2' });
    expect(cell('B1')).toEqual({ v: 'In the file' });
    expect(skipped).toBe(4);
  });

  it('applies a link to every cell of its range', async () => {
    const { cell, skipped } = await imported(
      'https://example.com', { 1: text('A1', 'a') + text('B1', 'b') }, link('A1:XFD1048576'),
    );
    expect(cell('A1')?.f).toBe('=HYPERLINK("https://example.com","a")');
    expect(cell('B1')?.f).toBe('=HYPERLINK("https://example.com","b")');
    expect(skipped).toBe(0);
  });
});
