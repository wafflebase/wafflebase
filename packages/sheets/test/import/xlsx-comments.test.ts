// @vitest-environment jsdom

import JSZip from 'jszip';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cellAnchorToSref,
  importXlsxWorkbook,
  planCommentNotifications,
} from '../../src';
import {
  isSparseWorksheet,
  worksheetAxes,
} from '../../src/model/workbook/axis-index';
import { text, xlsxFixture } from './xlsx-fixture';

const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const TC =
  'http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments';
const OFFICE =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const MS = 'http://schemas.microsoft.com/office/2017/10/relationships';
const PKG = 'http://schemas.openxmlformats.org/package/2006/relationships';

afterEach(() => vi.useRealTimers());

const rel = (id: string, type: string, target: string) =>
  `<Relationship Id="${id}" Type="${type}" Target="${target}"/>`;

/** The parts have names of their own: only the relationships lead to them. */
async function imported(parts: {
  threaded?: string;
  notes?: string;
  authors?: string[];
  persons?: string;
  modified?: string;
  tail?: string;
}) {
  const bytes = await xlsxFixture({
    rows: { 1: text('A1', 'x') },
    tail: parts.tail,
    rels:
      (parts.threaded === undefined
        ? ''
        : rel('t', `${MS}/threadedComment`, '../odd/talk.xml')) +
      (parts.notes === undefined
        ? ''
        : rel('n', `${OFFICE}/comments`, '/xl/odd/notes.xml')) +
      rel('u', 'http://example.com/other', '../comments1.xml'),
  });
  const zip = await JSZip.loadAsync(bytes);
  if (parts.threaded !== undefined) {
    zip.file(
      'xl/odd/talk.xml',
      `<ThreadedComments xmlns="${TC}">${parts.threaded}</ThreadedComments>`,
    );
  }
  if (parts.notes !== undefined) {
    const authors = (parts.authors ?? [])
      .map((name) => `<author>${name}</author>`)
      .join('');
    zip.file(
      'xl/odd/notes.xml',
      `<comments xmlns="${MAIN}"><authors>${authors}</authors><commentList>${parts.notes}</commentList></comments>`,
    );
  }
  zip.file(
    'xl/_rels/workbook.xml.rels',
    `<Relationships xmlns="${PKG}">${rel('rId1', `${OFFICE}/worksheet`, 'worksheets/sheet1.xml')}${rel('p', `${MS}/person`, 'who.xml')}</Relationships>`,
  );
  zip.file(
    'xl/who.xml',
    `<personList xmlns="${TC}">${parts.persons ?? '<person id="{A}" displayName="Ann"/><person id="{B}" displayName="Bob"/>'}</personList>`,
  );
  if (parts.modified) {
    zip.file(
      'docProps/core.xml',
      `<c:coreProperties xmlns:c="urn:c" xmlns:d="urn:d"><d:modified>${parts.modified}</d:modified></c:coreProperties>`,
    );
  }
  const [sheet] = await importXlsxWorkbook(
    await zip.generateAsync({ type: 'uint8array' }),
  );
  const axes = worksheetAxes(sheet.worksheet);
  const threads = Object.values(sheet.worksheet.comments ?? {});
  return {
    sheet,
    threads,
    skipped: sheet.skippedComments ?? 0,
    said: threads.map((t) => [
      cellAnchorToSref(t.anchor, axes),
      ...t.comments.map((c) => `${c.author.username}: ${c.body}`),
    ]),
  };
}

const tc = (attributes: string, body: string) =>
  `<threadedComment ${attributes}><text>${body}</text></threadedComment>`;
const note = (ref: string, authorId: number, body: string) =>
  `<comment ref="${ref}" authorId="${authorId}"><text>${body}</text></comment>`;

describe('XLSX comment import', () => {
  it('reads threads, and skips the notes that stand for them', async () => {
    const { threads, said, skipped } = await imported({
      threaded:
        tc(
          'ref="B2" personId="{b}" id="{2}" parentId="{1}" dT="2024-01-15T11:00:00.50"',
          'reply',
        ) +
        tc(
          'ref="B2" personId="{A}" id="{1}" done="1" dT="2024-01-15T10:30:00Z"',
          '@Bob look',
        ) +
        tc('ref="C1" personId="{none}" id="{3}"', 'who'),
      authors: ['tc={1}', 'tc={3}', 'Cy'],
      notes:
        note('B2', 0, '<t>[Threaded comment] …</t>') +
        note('C1', 1, '<t>[Threaded comment] …</t>') +
        note('D1', 2, '<t>a real note</t>'),
    });
    expect(skipped).toBe(0);
    expect(said).toEqual([
      ['B2', 'Ann: @Bob look', 'Bob: reply'],
      ['C1', '?: who'],
      ['D1', 'Cy: a real note'],
    ]);
    expect(threads[0]).toMatchObject({
      resolved: true,
      createdAt: Date.UTC(2024, 0, 15, 10, 30),
      anchor: { kind: 'sheet-cell', tabId: 'tab-1' },
    });
    expect(threads[0].comments[1].createdAt).toBe(
      Date.UTC(2024, 0, 15, 11, 0, 0, 500),
    );
  });

  it('reads notes in runs without the author Excel puts first', async () => {
    const { said, threads } = await imported({
      modified: '2024-02-03T04:05:06Z',
      authors: ['Ann Lee', ''],
      notes:
        note(
          'A1',
          0,
          '<r><rPr><b/></rPr><t>Ann Lee:</t></r><r><t xml:space="preserve">\nhello\nthere</t></r>',
        ) +
        note('A2', 0, '<t>Ann Lee: inline</t>') +
        note('A3', 1, '<t>nobody</t><rPh sb="0" eb="1"><t>hint</t></rPh>'),
    });
    expect(said).toEqual([
      ['A1', 'Ann Lee: hello\nthere'],
      ['A2', 'Ann Lee: Ann Lee: inline'],
      ['A3', '?: nobody'],
    ]);
    expect(threads[0].createdAt).toBe(Date.UTC(2024, 1, 3, 4, 5, 6));
  });

  it('dates a note by the import when the file has no date', async () => {
    vi.useFakeTimers({ now: 1_800_000_000_000, toFake: ['Date'] });
    const { threads } = await imported({
      authors: ['A'],
      notes: note('A1', 0, '<t>x</t>'),
    });
    expect(threads[0].createdAt).toBe(1_800_000_000_000);
  });

  it('never makes an author or a mention a user of ours', async () => {
    const { threads } = await imported({
      persons: '<person id="{A}" displayName="7" userId="7" providerId="AD"/>',
      threaded: tc(
        'ref="A1" personId="{A}" id="{1}"',
        'hi @[Eve](7) @[@[x](8)](9) _x0040_[y](10)',
      ),
    });
    const [thread] = threads;
    expect(thread.comments[0].author).toEqual({
      userId: 'import:7',
      username: '7',
    });
    const reply = {
      id: 'r',
      author: { userId: '1', username: 'me' },
      body: 'ok',
      createdAt: 1,
    };
    const [first] = thread.comments;
    for (const event of ['thread', 'reply', 'resolve'] as const) {
      expect(
        planCommentNotifications({
          event,
          documentId: 'd',
          actorUserId: '1',
          thread: { id: thread.id, comments: [first, reply] },
          comment: event === 'thread' ? first : reply,
        }),
      ).toEqual([]);
    }
  });

  it('keeps a far comment without filling the axis', async () => {
    const { sheet, said } = await imported({
      authors: ['A'],
      notes: note('C1048576', 0, '<t>far</t>') + note('B2', 0, '<t>near</t>'),
    });
    expect(said).toEqual([
      ['C1048576', 'A: far'],
      ['B2', 'A: near'],
    ]);
    expect(isSparseWorksheet(sheet.worksheet)).toBe(true);
    expect(sheet.worksheet.rowAxis!.length).toBeLessThan(10);
  });

  it('moves a comment out from under a merge', async () => {
    const { said } = await imported({
      tail: '<mergeCells count="1"><mergeCell ref="B2:C3"/></mergeCells>',
      authors: ['A'],
      notes: note('C3', 0, '<t>x</t>'),
    });
    expect(said).toEqual([['B2', 'A: x']]);
  });

  it('counts what it cannot read and keeps the rest', async () => {
    const { said, skipped } = await imported({
      threaded:
        tc('ref="nope" personId="{A}" id="{1}"', 'x') +
        tc('ref="XFE1" personId="{A}" id="{2}"', 'x') +
        tc('ref="A1" personId="{A}" id="{3}"', '  ') +
        tc('ref="A1" personId="{B}" id="{4}" parentId="{3}"', 'still here') +
        tc('ref="A2" personId="{A}" id="{5}"', 'x'.repeat(32_768)) +
        tc('ref="A3" personId="{A}" id="{6}" parentId="{7}"', 'loop') +
        tc('ref="A3" personId="{A}" id="{7}" parentId="{6}"', 'pool') +
        tc('ref="A4" personId="{A}" id="{8}" parentId="{gone}"', 'alone'),
    });
    expect(skipped).toBe(4);
    expect(said.flat()).toEqual(
      expect.arrayContaining([
        'Bob: still here',
        'Ann: loop',
        'Ann: pool',
        'Ann: alone',
      ]),
    );
  });

  it('falls back on the note of a thread it cannot read', async () => {
    const { said, skipped } = await imported({
      threaded: '<broken',
      authors: ['tc={1}'],
      notes: note(
        'A1',
        0,
        '<t>[Threaded comment]\n\nYour version…\n\nComment:\n    hello</t>',
      ),
    });
    expect(skipped).toBe(1);
    expect(said).toEqual([['A1', '?: hello']]);
  });

  it('survives a broken note part', async () => {
    const { threads, skipped } = await imported({ notes: '<comment' });
    expect(threads).toEqual([]);
    expect(skipped).toBe(1);
  });

  it('stops at the most comments it takes', async () => {
    const { threads, skipped } = await imported({
      threaded: Array.from({ length: 10_002 }, (_, i) =>
        tc(
          `ref="A1" personId="{A}" id="{${i}}"${i ? ` parentId="{${i - 1}}"` : ''}`,
          'x',
        ),
      ).join(''),
    });
    expect(threads).toHaveLength(1);
    expect(threads[0].comments).toHaveLength(10_000);
    expect(skipped).toBe(2);
  });
});
