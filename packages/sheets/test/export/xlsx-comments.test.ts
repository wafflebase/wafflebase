// @vitest-environment jsdom

import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import {
  cellAnchorToSref,
  createWorksheet,
  exportXlsxWorkbook,
  importXlsxWorkbook,
  parseRef,
  writeWorksheetCell,
  type Comment,
  type Thread,
  type Worksheet,
} from '../../src';
import { worksheetAxes } from '../../src/model/workbook/axis-index';
import {
  cellAnchorAt,
  ensureWorksheetExtent,
} from '../../src/model/workbook/worksheet-grid';

const T0 = Date.UTC(2026, 0, 2, 3, 4, 5, 670);
const GUID = /^\{[0-9A-F]{8}(-[0-9A-F]{4}){3}-[0-9A-F]{12}\}$/;

type Said = [username: string, body: string, minute?: number];

const comment = (id: string, [username, body, minute = 0]: Said): Comment => ({
  id,
  author: { userId: '4711', username, photo: 'https://photos.test/me.png' },
  body,
  createdAt: T0 + minute * 60_000,
});

function addThread(
  ws: Worksheet,
  id: string,
  sref: string,
  said: Said[],
  rest: Partial<Thread> = {},
) {
  const ref = parseRef(sref);
  ensureWorksheetExtent(ws, ref);
  const comments = said.map((s, i) => comment(`${id}-${i}`, s));
  ws.comments![id] = {
    id,
    anchor: { kind: 'sheet-cell', tabId: 't0', ...cellAnchorAt(ws, ref)! },
    comments,
    resolved: false,
    createdAt: comments[0]?.createdAt ?? T0,
    ...rest,
  };
}

async function exported(...sheets: Worksheet[]) {
  const ids = sheets.map((_, i) => `t${i}`);
  const { bytes, report } = await exportXlsxWorkbook({
    tabs: Object.fromEntries(
      ids.map((id) => [id, { id, name: id, type: 'sheet' as const }]),
    ),
    tabOrder: ids,
    sheets: Object.fromEntries(sheets.map((ws, i) => [ids[i], ws])),
  });
  const zip = await JSZip.loadAsync(bytes);
  const xml = async (path: string) => {
    const text = await zip.file(path)?.async('string');
    if (text === undefined) return undefined;
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
    return doc;
  };
  return { bytes, report, zip, xml };
}

const all = (doc: Document | undefined, name: string) =>
  Array.from(doc?.getElementsByTagNameNS('*', name) ?? []);

/** Comments by cell, with what an import cannot repeat left out. */
function threadsOf(ws: Worksheet) {
  return Object.values(ws.comments ?? {}).map((t) => ({
    at: cellAnchorToSref(t.anchor, worksheetAxes(ws)),
    resolved: t.resolved,
    said: t.comments.map((c) => [c.author.username, c.body, c.createdAt]),
  }));
}

describe('XLSX comment export', () => {
  it('brings threads back with replies, dates and state', async () => {
    const ws = createWorksheet();
    writeWorksheetCell(ws, parseRef('A1'), { v: 'x' });
    addThread(ws, 'a', 'B2', [
      ['Ann', 'one\n  two <b> & "c" _x0041_ 한글 😀'],
      ['Bob Lee', 'reply', 5],
    ]);
    addThread(ws, 'b', 'D9', [['Bob Lee', 'done']], { resolved: true });
    const out = await exported(ws);
    expect(out.report.comments).toBe(0);

    const [back] = await importXlsxWorkbook(out.bytes);
    expect(back.skippedComments).toBeUndefined();
    expect(threadsOf(back.worksheet)).toEqual([
      {
        at: 'B2',
        resolved: false,
        said: [
          ['Ann', 'one\n  two <b> & "c" _x0041_ 한글 😀', T0],
          ['Bob Lee', 'reply', T0 + 300_000],
        ],
      },
      { at: 'D9', resolved: true, said: [['Bob Lee', 'done', T0]] },
    ]);
  });

  it('writes the parts Excel expects', async () => {
    const ws = createWorksheet();
    addThread(
      ws,
      'a',
      'B2',
      [
        ['Ann', 'q'],
        ['Bob', 'r', 1],
      ],
      {
        resolved: true,
      },
    );
    const { xml, zip } = await exported(ws);

    const types = Object.fromEntries(
      [
        ...all(await xml('[Content_Types].xml'), 'Override'),
        ...all(await xml('[Content_Types].xml'), 'Default'),
      ].map((el) => [
        el.getAttribute('PartName') ?? el.getAttribute('Extension'),
        el.getAttribute('ContentType'),
      ]),
    );
    expect(types).toMatchObject({
      '/xl/threadedComments/threadedComment1.xml':
        'application/vnd.ms-excel.threadedcomments+xml',
      '/xl/persons/person.xml': 'application/vnd.ms-excel.person+xml',
      '/xl/comments1.xml':
        'application/vnd.openxmlformats-officedocument.spreadsheetml.comments+xml',
      vml: 'application/vnd.openxmlformats-officedocument.vmlDrawing',
    });
    const relsOf = async (path: string) =>
      Object.fromEntries(
        all(await xml(path), 'Relationship').map((el) => [
          el.getAttribute('Type'),
          el.getAttribute('Target'),
        ]),
      );
    const office =
      'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const ms = 'http://schemas.microsoft.com/office/2017/10/relationships';
    expect(await relsOf('xl/worksheets/_rels/sheet1.xml.rels')).toEqual({
      [`${ms}/threadedComment`]: '/xl/threadedComments/threadedComment1.xml',
      [`${office}/comments`]: '/xl/comments1.xml',
      [`${office}/vmlDrawing`]: '/xl/drawings/vmlDrawing1.vml',
    });
    expect(await relsOf('xl/_rels/workbook.xml.rels')).toMatchObject({
      [`${ms}/person`]: 'persons/person.xml',
    });

    const [root, reply] = all(
      await xml('xl/threadedComments/threadedComment1.xml'),
      'threadedComment',
    );
    const id = root.getAttribute('id')!;
    expect(id).toMatch(GUID);
    expect(root.getAttribute('done')).toBe('1');
    expect(root.getAttribute('dT')).toBe('2026-01-02T03:04:05.67');
    expect(root.hasAttribute('parentId')).toBe(false);
    expect(reply.getAttribute('parentId')).toBe(id);
    expect(reply.hasAttribute('done')).toBe(false);

    const persons = all(await xml('xl/persons/person.xml'), 'person');
    expect(persons.map((p) => p.getAttribute('userId'))).toEqual([
      'Ann',
      'Bob',
    ]);
    expect(persons[0].getAttribute('id')).toBe(root.getAttribute('personId'));
    expect(persons[0].getAttribute('providerId')).toBe('None');

    const notes = await xml('xl/comments1.xml');
    expect(all(notes, 'author')[0].textContent).toBe(`tc=${id}`);
    const [note] = all(notes, 'comment');
    expect(note.getAttribute('xr:uid')).toBe(id);
    expect(note.textContent).toMatch(/^\[Threaded comment\]\n\nYour version/);
    expect(note.textContent).toMatch(/Comment:\n {4}q\nReply:\n {4}r$/);

    const vml = await xml('xl/drawings/vmlDrawing1.vml');
    expect(all(vml, 'Row')[0].textContent).toBe('1');
    expect(all(vml, 'Column')[0].textContent).toBe('1');

    const sheet = await xml('xl/worksheets/sheet1.xml');
    expect(all(sheet, 'legacyDrawing')).toHaveLength(1);

    for (const file of Object.values(zip.files)) {
      const text = await file.async('string');
      expect(text).not.toContain('4711');
      expect(text).not.toContain('photos.test');
    }
  });

  it('gives the same ids each time and its own to each sheet', async () => {
    const make = () => {
      const ws = createWorksheet();
      addThread(ws, 'a', 'B2', [['Ann', 'q']]);
      return ws;
    };
    const first = await exported(make(), make());
    const second = await exported(make(), make());
    const ids = async (out: typeof first) =>
      (
        await Promise.all(
          [1, 2].map((n) =>
            out.xml(`xl/threadedComments/threadedComment${n}.xml`),
          ),
        )
      ).map((doc) => all(doc, 'threadedComment')[0].getAttribute('id'));
    expect(await ids(first)).toEqual(await ids(second));
    expect(new Set(await ids(first)).size).toBe(2);
    const shapes = await Promise.all(
      [1, 2].map((n) => first.xml(`xl/drawings/vmlDrawing${n}.vml`)),
    );
    expect(shapes.map((doc) => all(doc, 'shape')[0].id)).toEqual([
      '_x0000_s1025',
      '_x0000_s2049',
    ]);
  });

  it('claims a block of shape ids for every 1,024 of them', async () => {
    const ws = createWorksheet();
    for (let r = 1; r <= 1024; r++)
      addThread(ws, `t${r}`, `A${r}`, [['A', 'x']]);
    const next = createWorksheet();
    addThread(next, 'a', 'A1', [['A', 'x']]);
    const { xml } = await exported(ws, next);
    const data = async (n: number) =>
      all(await xml(`xl/drawings/vmlDrawing${n}.vml`), 'idmap')[0].getAttribute(
        'data',
      );
    expect(await data(1)).toBe('1,2');
    expect(await data(2)).toBe('3');
  });

  it('merges the threads of one cell in time order', async () => {
    const ws = createWorksheet();
    ws.merges = { B2: { rs: 2, cs: 2 } };
    addThread(ws, 'late', 'B2', [
      ['Ann', '2', 2],
      ['Ann', '4', 4],
    ]);
    addThread(ws, 'early', 'B2', [['Bob', '1', 1]], { resolved: true });
    // Under the merge, where Excel has no comment.
    addThread(ws, 'covered', 'C3', [['Cy', '3', 3]]);
    const { bytes, report } = await exported(ws);
    expect(report.comments).toBe(0);
    const [back] = await importXlsxWorkbook(bytes);
    const threads = threadsOf(back.worksheet);
    expect(threads).toHaveLength(1);
    expect(threads[0]).toMatchObject({ at: 'B2', resolved: false });
    expect(threads[0].said.map(([, body]) => body)).toEqual([
      '1',
      '2',
      '3',
      '4',
    ]);
  });

  it('counts what it leaves out or shortens', async () => {
    const ws = createWorksheet();
    addThread(ws, 'orphan', 'B2', [['Ann', 'gone']]);
    ws.comments!.orphan.anchor.rowId = 'deleted';
    addThread(ws, 'far', 'XFE1', [['Ann', 'off the grid']]);
    addThread(ws, 'long', 'A1', [
      ['Ann', 'x'.repeat(40_000)],
      ['Ann', ' '],
      ['Ann', 'kept'],
    ]);
    const { bytes, report } = await exported(ws);
    expect(report.comments).toBe(4);
    const [back] = await importXlsxWorkbook(bytes);
    expect(threadsOf(back.worksheet).map(({ at }) => at)).toEqual(['A1']);
  });

  it('writes names only for authors and mentions', async () => {
    const ws = createWorksheet();
    addThread(ws, 'a', 'A1', [
      ['ann@corp.test', 'hi @[Bob](99887)!'],
      ['Bo Li (bo@corp.test)', 'yes'],
    ]);
    // The document holds times as bigint.
    ws.comments!.a.comments[0].createdAt = BigInt(T0) as unknown as number;
    const { bytes, zip } = await exported(ws);
    for (const file of Object.values(zip.files)) {
      const text = await file.async('string');
      expect(text).not.toContain('corp.test');
      expect(text).not.toContain('99887');
    }
    const [back] = await importXlsxWorkbook(bytes);
    expect(threadsOf(back.worksheet)[0].said).toEqual([
      ['ann', 'hi @Bob!', T0],
      ['Bo Li (bo)', 'yes', expect.any(Number)],
    ]);
  });

  it('adds nothing to a workbook without comments', async () => {
    const { zip } = await exported(createWorksheet());
    expect(
      Object.keys(zip.files).filter((p) => /comment|person|vml/i.test(p)),
    ).toEqual([]);
  });
});
