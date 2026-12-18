import { BadRequestException } from '@nestjs/common';
import type {
  FormAnswers,
  FormDefinition,
  FormQuestion,
} from '@wafflebase/core/forms';
import {
  createSpreadsheetDocument,
  createWorksheetCellKey,
  type SpreadsheetDocument,
} from '@wafflebase/sheets';
import { MAX_VALIDATION_PATTERN } from '@wafflebase/core/forms';
import { isServedImageUrl, parseFormDefinition } from './form-definition';
import {
  applySubmissions,
  buildDisplay,
  createResponseTab,
  formatTimestamp,
  formTabMeta,
  readResponses,
  syncHeaderTitles,
} from './form-sheet';

/** `applySubmissions` with displays frozen from `def`, as submit does. */
function apply(
  meta: Parameters<typeof applySubmissions>[0],
  ws: Parameters<typeof applySubmissions>[1],
  def: FormDefinition,
  subs: Array<{ seq: number; answers: FormAnswers; submittedAt: Date }>,
) {
  return applySubmissions(
    meta,
    ws,
    def,
    subs.map((s) => ({
      seq: s.seq,
      submittedAt: s.submittedAt,
      display: buildDisplay(def, s.answers),
    })),
  );
}

const FORM = 'form-1';

function definition(items: FormDefinition['items']): FormDefinition {
  return {
    title: 'Intake',
    description: '',
    items,
    theme: { preset: 'maple' },
    settings: {
      audience: 'link',
      oneResponsePerMember: false,
      accepting: true,
      confirmationMessage: '',
      closedMessage: '',
    },
  };
}

const NAME: FormQuestion = {
  id: 'qname',
  kind: 'question',
  type: 'short',
  title: 'Name',
  required: true,
};
const COLOR: FormQuestion = {
  id: 'qcolor',
  kind: 'question',
  type: 'checkboxes',
  title: 'Colors',
  required: false,
  options: [
    { id: 'r', label: 'Red' },
    { id: 'b', label: 'Blue' },
  ],
};

/** Cell values of a tab's rows, by sheet order, for the given columns. */
function grid(ws: SpreadsheetDocument['sheets'][string]): string[][] {
  return ws.rowOrder.map((r) =>
    ws.colOrder.map((c) => ws.cells[createWorksheetCellKey(r, c)]?.v ?? ''),
  );
}

describe('parseFormDefinition', () => {
  it('rebuilds a valid definition, dropping unknown keys and defaulting', () => {
    const parsed = parseFormDefinition({
      title: 'T',
      items: [
        { ...NAME, extra: 1 },
        { id: 's1', kind: 'section', title: 'S' },
      ],
      settings: { audience: 'link' },
      junk: true,
    });
    expect(parsed.items[0]).toEqual(NAME);
    expect(parsed.items[1]).toEqual({ id: 's1', kind: 'section', title: 'S' });
    expect(parsed.settings).toEqual({
      audience: 'link',
      oneResponsePerMember: false,
      accepting: true,
      confirmationMessage: '',
      closedMessage: '',
    });
    expect(parsed.theme).toEqual({ preset: 'maple' });
    expect(parsed).not.toHaveProperty('junk');
  });

  it.each([
    ['a non-object root', null],
    ['an unknown question type', { items: [{ ...NAME, type: 'grid' }] }],
    ['a duplicate item id', { items: [NAME, NAME] }],
    [
      'a duplicate option id',
      {
        items: [
          {
            ...COLOR,
            options: [
              { id: 'r', label: 'a' },
              { id: 'r', label: 'b' },
            ],
          },
        ],
      },
    ],
    ['a non-string title', { items: [{ ...NAME, title: 5 }] }],
    ['an unknown audience', { items: [NAME], settings: { audience: 'world' } }],
  ])('rejects %s', (_label, raw) => {
    expect(() => parseFormDefinition(raw)).toThrow(BadRequestException);
  });

  it('caps a regex validation pattern, naming the path', () => {
    const withPattern = (pattern: string) => ({
      items: [{ ...NAME, validation: { kind: 'regex', pattern } }],
    });
    expect(
      parseFormDefinition(withPattern('x'.repeat(MAX_VALIDATION_PATTERN)))
        .items[0],
    ).toMatchObject({ validation: { kind: 'regex' } });
    expect(() =>
      parseFormDefinition(withPattern('x'.repeat(MAX_VALIDATION_PATTERN + 1))),
    ).toThrow('items[0].validation.pattern');
  });

  describe('theme.headerImage', () => {
    const ID = '0123abcd-0123-4abc-8def-0123456789ab.png';
    const options = {
      workspaceId: 'ws-1',
      apiBase: 'https://api.example.com',
    };
    const parse = (headerImage: unknown, opts = options) =>
      parseFormDefinition({ items: [NAME], theme: { headerImage } }, opts);

    it.each([
      `/api/v1/workspaces/ws-1/images/${ID}`,
      `https://api.example.com/api/v1/workspaces/ws-1/images/${ID}`,
      `/images/${ID}`,
      `https://api.example.com/images/${ID}`,
    ])('accepts an image this deployment serves: %s', (url) => {
      expect(parse(url).theme.headerImage).toBe(url);
    });

    it.each([
      ['another origin', `https://evil.example/images/${ID}`],
      [
        'a look-alike origin',
        `https://api.example.com.evil.example/images/${ID}`,
      ],
      ['protocol-relative', `//evil.example/images/${ID}`],
      ['javascript:', 'javascript:alert(1)'],
      ['data:', 'data:image/png;base64,AAAA'],
      ['another workspace', `/api/v1/workspaces/ws-2/images/${ID}`],
      ['a bad image id', '/images/pixel.gif'],
      ['a query string', `/images/${ID}?track=1`],
      ['a traversal', `/api/v1/workspaces/ws-1/images/../../${ID}`],
      ['a non-string', 5],
    ])('rejects %s with a 400 naming the path', (_label, url) => {
      expect(() => parse(url)).toThrow('theme.headerImage');
    });

    it('treats null and empty as no image', () => {
      expect(parse(null).theme).not.toHaveProperty('headerImage');
      expect(parse('').theme).not.toHaveProperty('headerImage');
    });

    it('drops instead of failing for reads', () => {
      expect(
        parseFormDefinition(
          { items: [NAME], theme: { headerImage: 'javascript:x' } },
          { ...options, dropBadHeaderImage: true },
        ).theme,
      ).toEqual({ preset: 'maple' });
    });

    it('without an apiBase only accepts root-relative URLs', () => {
      expect(isServedImageUrl(`https://api.example.com/images/${ID}`, {})).toBe(
        false,
      );
      expect(isServedImageUrl(`/images/${ID}`, {})).toBe(true);
    });
  });

  it('requires a question only when asked (publish)', () => {
    const empty = { items: [{ id: 's', kind: 'section', title: '' }] };
    expect(parseFormDefinition(empty).items).toHaveLength(1);
    expect(parseFormDefinition({}).items).toEqual([]);
    expect(() => parseFormDefinition(empty, { requireQuestion: true })).toThrow(
      BadRequestException,
    );
  });
});

describe('response tab', () => {
  let root: SpreadsheetDocument;

  beforeEach(() => {
    root = createSpreadsheetDocument();
  });

  it('adds a frozen header row: Timestamp then one column per question', () => {
    const { tabId, name } = createResponseTab(root, FORM, [NAME, COLOR]);
    expect(name).toBe('Form responses');
    expect(root.tabOrder).toEqual(['tab-1', tabId]);
    const ws = root.sheets[tabId];
    expect(ws.frozenRows).toBe(1);
    expect(grid(ws)).toEqual([['Timestamp', 'Name', 'Colors']]);
    const bound = formTabMeta(root, tabId, FORM)!;
    expect(bound.meta).toEqual({
      formId: FORM,
      columns: { qname: ws.colOrder[1], qcolor: ws.colOrder[2] },
      timestampColId: ws.colOrder[0],
      headerRowId: ws.rowOrder[0],
      lastAppliedSeq: 0,
    });
    // Meta for another form is not this tab's.
    expect(formTabMeta(root, tabId, 'other')).toBeNull();
    expect(formTabMeta(root, 'missing', FORM)).toBeNull();
  });

  it('appends rows with formatted answers and advances lastAppliedSeq', () => {
    const { tabId } = createResponseTab(root, FORM, [NAME, COLOR]);
    const { meta, ws } = formTabMeta(root, tabId, FORM)!;
    const at = new Date('2026-12-18T09:30:05.123Z');
    const result = apply(meta, ws, definition([NAME, COLOR]), [
      {
        seq: 1,
        answers: { qname: 'Ann', qcolor: ['r', 'b'] },
        submittedAt: at,
      },
      { seq: 2, answers: { qname: 'Bo' }, submittedAt: at },
    ]);
    expect(result).toEqual({ lastAppliedSeq: 2, appended: 2 });
    expect(meta.lastAppliedSeq).toBe(2);
    expect(grid(ws)).toEqual([
      ['Timestamp', 'Name', 'Colors'],
      ['2026-12-18 09:30:05', 'Ann', 'Red, Blue'],
      ['2026-12-18 09:30:05', 'Bo', ''],
    ]);
  });

  it('skips submissions at or below lastAppliedSeq (crash replay)', () => {
    const { tabId } = createResponseTab(root, FORM, [NAME]);
    const { meta, ws } = formTabMeta(root, tabId, FORM)!;
    const def = definition([NAME]);
    const at = new Date();
    apply(meta, ws, def, [
      { seq: 1, answers: { qname: 'A' }, submittedAt: at },
    ]);
    // The same batch again, plus one new submission: only seq 2 is written.
    const again = apply(meta, ws, def, [
      { seq: 1, answers: { qname: 'A' }, submittedAt: at },
      { seq: 2, answers: { qname: 'B' }, submittedAt: at },
    ]);
    expect(again).toEqual({ lastAppliedSeq: 2, appended: 1 });
    expect(grid(ws).map((r) => r[1])).toEqual(['Name', 'A', 'B']);
    // Nothing new: no write, seq unchanged.
    expect(
      apply(meta, ws, def, [
        { seq: 2, answers: { qname: 'B' }, submittedAt: at },
      ]),
    ).toEqual({ lastAppliedSeq: 2, appended: 0 });
    expect(ws.rowOrder).toHaveLength(3);
  });

  it('adds a column with a header for a question published after linking', () => {
    const { tabId } = createResponseTab(root, FORM, [NAME]);
    const { meta, ws } = formTabMeta(root, tabId, FORM)!;
    apply(meta, ws, definition([NAME, COLOR]), [
      {
        seq: 1,
        answers: { qname: 'A', qcolor: ['b'] },
        submittedAt: new Date(),
      },
    ]);
    expect(meta.columns.qcolor).toBeDefined();
    expect(grid(ws)[0]).toEqual(['Timestamp', 'Name', 'Colors']);
    expect(grid(ws)[1].slice(1)).toEqual(['A', 'Blue']);
  });

  it('recreates a deleted response column instead of writing into nothing', () => {
    const { tabId } = createResponseTab(root, FORM, [NAME, COLOR]);
    const { meta, ws } = formTabMeta(root, tabId, FORM)!;
    // A user deletes the Name and Timestamp columns.
    const nameCol = meta.columns.qname;
    ws.colOrder = ws.colOrder.filter(
      (c) => c !== nameCol && c !== meta.timestampColId,
    );
    apply(meta, ws, definition([NAME, COLOR]), [
      {
        seq: 1,
        answers: { qname: 'Ann', qcolor: ['r'] },
        submittedAt: new Date('2026-12-18T09:30:05Z'),
      },
    ]);
    expect(meta.columns.qname).not.toBe(nameCol);
    expect(grid(ws)).toEqual([
      ['Colors', 'Timestamp', 'Name'],
      ['Red', '2026-12-18 09:30:05', 'Ann'],
    ]);
  });

  it('reads responses by column id, in sheet order, below the header', () => {
    const { tabId } = createResponseTab(root, FORM, [NAME, COLOR]);
    const { meta, ws } = formTabMeta(root, tabId, FORM)!;
    const def = definition([NAME, COLOR]);
    apply(meta, ws, def, [
      { seq: 1, answers: { qname: 'A' }, submittedAt: new Date(0) },
      {
        seq: 2,
        answers: { qname: 'B', qcolor: ['r'] },
        submittedAt: new Date(0),
      },
    ]);
    // The user moves Colors before Name and renames its header.
    ws.colOrder = [ws.colOrder[0], ws.colOrder[2], ws.colOrder[1]];
    ws.cells[createWorksheetCellKey(ws.rowOrder[0], meta.columns.qcolor)] = {
      v: 'Favorite colors',
    };
    const page = readResponses(meta, ws, def, 0, 50);
    expect(page.columns).toEqual([
      { key: 'timestamp', title: 'Timestamp' },
      { key: 'qcolor', title: 'Favorite colors' },
      { key: 'qname', title: 'Name' },
    ]);
    expect(page.total).toBe(2);
    expect(page.rows).toEqual([
      [formatTimestamp(new Date(0)), '', 'A'],
      [formatTimestamp(new Date(0)), 'Red', 'B'],
    ]);
    expect(readResponses(meta, ws, def, 1, 1).rows).toEqual([
      [formatTimestamp(new Date(0)), 'Red', 'B'],
    ]);
  });
});

describe('frozen display', () => {
  let root: SpreadsheetDocument;

  beforeEach(() => {
    root = createSpreadsheetDocument();
  });

  it('shows the label of an option deleted between submit and apply', () => {
    const { tabId } = createResponseTab(root, FORM, [NAME, COLOR]);
    const { meta, ws } = formTabMeta(root, tabId, FORM)!;
    // Frozen against the version the answer was validated with...
    const display = buildDisplay(definition([NAME, COLOR]), {
      qname: 'Ann',
      qcolor: ['r', 'b'],
    });
    // ...then the author deletes the Red option and republishes.
    const current = definition([
      NAME,
      { ...COLOR, options: [{ id: 'b', label: 'Blue' }] },
    ]);
    applySubmissions(meta, ws, current, [
      { seq: 1, display, submittedAt: new Date(0) },
    ]);
    expect(grid(ws)[1]).toEqual(['1970-01-01 00:00:00', 'Ann', 'Red, Blue']);
  });

  it('gives a question deleted between submit and apply its own column', () => {
    // The tab was linked before the question existed, so nothing is bound.
    const { tabId } = createResponseTab(root, FORM, [NAME]);
    const { meta, ws } = formTabMeta(root, tabId, FORM)!;
    const display = buildDisplay(definition([NAME, COLOR]), {
      qname: 'Ann',
      qcolor: ['b'],
    });
    // Applied after the author deleted Colors from the definition.
    applySubmissions(meta, ws, definition([NAME]), [
      { seq: 1, display, submittedAt: new Date(0) },
      { seq: 2, display, submittedAt: new Date(0) },
    ]);
    expect(meta.columns.qcolor).toBeDefined();
    expect(grid(ws)).toEqual([
      ['Timestamp', 'Name', 'Colors'],
      ['1970-01-01 00:00:00', 'Ann', 'Blue'],
      ['1970-01-01 00:00:00', 'Ann', 'Blue'],
    ]);
  });

  it('rebinds a deleted question whose column the user also deleted', () => {
    const { tabId } = createResponseTab(root, FORM, [NAME, COLOR]);
    const { meta, ws } = formTabMeta(root, tabId, FORM)!;
    const display = buildDisplay(definition([NAME, COLOR]), {
      qname: 'Ann',
      qcolor: ['r'],
    });
    ws.colOrder = ws.colOrder.filter((c) => c !== meta.columns.qcolor);
    applySubmissions(meta, ws, definition([NAME]), [
      { seq: 1, display, submittedAt: new Date(0) },
    ]);
    expect(grid(ws)).toEqual([
      ['Timestamp', 'Name', 'Colors'],
      ['1970-01-01 00:00:00', 'Ann', 'Red'],
    ]);
  });
});

describe('header sync', () => {
  let root: SpreadsheetDocument;
  let tabId: string;

  beforeEach(() => {
    root = createSpreadsheetDocument();
    tabId = createResponseTab(root, FORM, [NAME, COLOR]).tabId;
  });

  it('renames bound headers, keeps style, and leaves removed questions alone', () => {
    const { meta, ws } = formTabMeta(root, tabId, FORM)!;
    const renamed = definition([{ ...NAME, title: 'Full name' }]);
    expect(syncHeaderTitles(meta, ws, renamed)).toBe(1);
    expect(grid(ws)[0]).toEqual(['Timestamp', 'Full name', 'Colors']);
    const cell =
      ws.cells[createWorksheetCellKey(ws.rowOrder[0], meta.columns.qname)];
    expect(cell.s).toEqual({ b: true });
    // Unchanged titles write nothing.
    expect(syncHeaderTitles(meta, ws, renamed)).toBe(0);
  });

  it('syncs headers on every apply, even with no new rows', () => {
    const { meta, ws } = formTabMeta(root, tabId, FORM)!;
    apply(meta, ws, definition([{ ...NAME, title: 'Who' }, COLOR]), []);
    expect(grid(ws)[0]).toEqual(['Timestamp', 'Who', 'Colors']);
  });

  it('never writes headers once the header row is deleted', () => {
    const { meta, ws } = formTabMeta(root, tabId, FORM)!;
    apply(meta, ws, definition([NAME, COLOR]), [
      { seq: 1, answers: { qname: 'Ann' }, submittedAt: new Date(0) },
    ]);
    ws.rowOrder.shift(); // the user deletes row 1
    expect(
      syncHeaderTitles(meta, ws, definition([{ ...NAME, title: 'X' }])),
    ).toBe(0);
    expect(grid(ws)[0][1]).toBe('Ann');
    // With no header, every row reads as a response.
    expect(readResponses(meta, ws, null, 0, 10).total).toBe(1);
  });
});
