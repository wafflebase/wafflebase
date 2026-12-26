import { BadRequestException } from '@nestjs/common';
import type {
  FormAnswers,
  FormDefinition,
  FormQuestion,
} from '@wafflebase/core/forms';
import {
  applyWorksheetShift,
  createSpreadsheetDocument,
  createWorksheet,
  createWorksheetCellKey,
  getWorksheetCell,
  normalizeStoredCell,
  parseRef,
  writeWorksheetCell,
  type SpreadsheetDocument,
  type Worksheet,
  storedAxisOrder,
} from '@wafflebase/sheets';
import { MAX_VALIDATION_PATTERN } from '@wafflebase/core/forms';
import {
  isServedImageUrl,
  MAX_CAPACITY_QUESTIONS,
  parseFormDefinition,
} from './form-definition';
import {
  applySubmissions,
  buildDisplay,
  createResponseTab,
  formatTimestamp,
  formTabMeta,
  QUESTION_COLUMN_WIDTH,
  readResponses,
  repairColumnWidthKeys,
  syncHeaderTitles,
  TIMESTAMP_COLUMN_WIDTH,
  yorkieDocBytes,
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
/** The width the grid shows for `colId`: `colWidths` is keyed by position. */
function widthOf(
  ws: SpreadsheetDocument['sheets'][string],
  colId: string,
): number | undefined {
  return ws.colWidths[String(storedAxisOrder(ws, 'column')!.indexOf(colId) + 1)];
}

function grid(ws: SpreadsheetDocument['sheets'][string]): string[][] {
  return storedAxisOrder(ws, 'row')!.map((r) =>
    storedAxisOrder(ws, 'column')!.map((c) => ws.cells[createWorksheetCellKey(r, c)]?.v ?? ''),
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

  it('keeps branching, timeZone and notify', () => {
    const parsed = parseFormDefinition({
      items: [{ ...COLOR, type: 'choice', branching: false }],
      settings: { timeZone: 'Asia/Seoul', notify: true },
    });
    expect(parsed.items[0]).toMatchObject({ branching: false });
    expect(parsed.settings).toMatchObject({
      timeZone: 'Asia/Seoul',
      notify: true,
    });
  });

  it('leaves branching, timeZone and notify absent when unset', () => {
    const parsed = parseFormDefinition({
      items: [
        { ...COLOR, type: 'choice' },
        { ...NAME, branching: true },
      ],
      settings: { timeZone: '' },
    });
    expect(parsed.items[0]).not.toHaveProperty('branching');
    // Only choice and dropdown branch.
    expect(parsed.items[1]).not.toHaveProperty('branching');
    expect(parsed.settings).not.toHaveProperty('timeZone');
    expect(parsed.settings).not.toHaveProperty('notify');
  });

  it.each([
    [
      'an unknown time zone',
      { settings: { timeZone: 'Mars/Olympus' } },
      'settings.timeZone',
    ],
    [
      'a non-string time zone',
      { settings: { timeZone: 9 } },
      'settings.timeZone',
    ],
    [
      'a non-boolean notify',
      { settings: { notify: 'yes' } },
      'settings.notify',
    ],
    [
      'a non-boolean branching',
      { items: [{ ...COLOR, type: 'dropdown', branching: 'on' }] },
      'items[0].branching',
    ],
  ])('rejects %s, naming the path', (_label, raw, path) => {
    expect(() => parseFormDefinition(raw)).toThrow(path);
  });

  it('requires a question only when asked (publish)', () => {
    const empty = { items: [{ id: 's', kind: 'section', title: '' }] };
    expect(parseFormDefinition(empty).items).toHaveLength(1);
    expect(parseFormDefinition({}).items).toEqual([]);
    expect(() => parseFormDefinition(empty, { requireQuestion: true })).toThrow(
      BadRequestException,
    );
  });

  describe('dateTime', () => {
    const WHEN = {
      id: 'qwhen',
      kind: 'question',
      title: 'When',
      required: true,
    };
    const range = (dateTime: unknown) => ({
      items: [{ ...WHEN, type: 'datetime', dateTime }],
    });

    it('defaults a missing range and drops it on other types', () => {
      const parsed = parseFormDefinition({
        items: [
          { ...WHEN, type: 'datetime' },
          { ...NAME, dateTime: { from: '09:00', to: '10:00', step: 30 } },
        ],
      });
      expect(parsed.items[0]).toMatchObject({
        type: 'datetime',
        dateTime: { start: 'today', from: '09:00', to: '18:00', step: 30 },
      });
      expect(parsed.items[1]).not.toHaveProperty('dateTime');
    });

    it('keeps known fields, sorts weekdays and drops unknown keys', () => {
      const parsed = parseFormDefinition(
        range({
          start: '2026-03-02',
          end: '2026-03-31',
          weekdays: [5, 1, 3],
          from: '13:00',
          to: '24:00',
          step: 60,
          extra: true,
        }),
      );
      expect((parsed.items[0] as FormQuestion).dateTime).toEqual({
        start: '2026-03-02',
        end: '2026-03-31',
        weekdays: [1, 3, 5],
        from: '13:00',
        to: '24:00',
        step: 60,
      });
      expect(
        (
          parseFormDefinition(range({ from: '09:00', to: '09:15', step: 30 }))
            .items[0] as FormQuestion
        ).dateTime,
      ).toEqual({ from: '09:00', to: '09:15', step: 30 });
    });

    const ok = { from: '09:00', to: '18:00', step: 30 };
    it.each([
      ['a non-object range', 'soon', 'dateTime must be an object'],
      ['an unreal start', { ...ok, start: '2026-02-30' }, 'dateTime.start'],
      ['a non-date end', { ...ok, end: 'today' }, 'dateTime.end'],
      ['a malformed from', { ...ok, from: '9:00' }, 'dateTime.from'],
      [
        'a from of 24:00',
        { ...ok, from: '24:00', to: '24:00' },
        'dateTime.from',
      ],
      ['a to past 24:00', { ...ok, to: '24:30' }, 'dateTime.to'],
      ['from not before to', { ...ok, from: '18:00' }, 'dateTime.to'],
      ['an unknown step', { ...ok, step: 20 }, 'dateTime.step'],
      ['empty weekdays', { ...ok, weekdays: [] }, 'dateTime.weekdays'],
      ['a weekday of 7', { ...ok, weekdays: [7] }, 'dateTime.weekdays[0]'],
      ['a duplicate weekday', { ...ok, weekdays: [1, 1] }, 'dateTime.weekdays'],
      ['a capacity of 0', { ...ok, capacity: 0 }, 'dateTime.capacity'],
      ['a fractional capacity', { ...ok, capacity: 1.5 }, 'dateTime.capacity'],
      [
        'a capacity over the cap',
        { ...ok, capacity: 1001 },
        'dateTime.capacity',
      ],
      ['a text capacity', { ...ok, capacity: '3' }, 'dateTime.capacity'],
      [
        'a non-boolean waitlist',
        { ...ok, capacity: 3, waitlist: 'yes' },
        'dateTime.waitlist',
      ],
    ])('rejects %s, naming the path', (_label, dateTime, path) => {
      expect(() => parseFormDefinition(range(dateTime))).toThrow(
        `items[0].${path}`,
      );
    });

    it('keeps a capacity and its waitlist', () => {
      const read = (dateTime: unknown) =>
        (parseFormDefinition(range(dateTime)).items[0] as FormQuestion)
          .dateTime;
      expect(read({ ...ok, capacity: 1 })).toEqual({ ...ok, capacity: 1 });
      expect(read({ ...ok, capacity: 1000, waitlist: true })).toEqual({
        ...ok,
        capacity: 1000,
        waitlist: true,
      });
      // false is the default, so it is not stored.
      expect(read({ ...ok, capacity: 2, waitlist: false })).toEqual({
        ...ok,
        capacity: 2,
      });
    });

    it('drops a waitlist without a capacity', () => {
      expect(
        (
          parseFormDefinition(range({ ...ok, waitlist: true }))
            .items[0] as FormQuestion
        ).dateTime,
      ).toEqual(ok);
    });

    it('caps how many questions may take a seat capacity at publish', () => {
      const capped = (n: number) => ({
        title: 'Slots',
        items: Array.from({ length: n }, (_, i) => ({
          id: `q${i}`,
          kind: 'question',
          type: 'datetime',
          title: `Q${i}`,
          required: false,
          dateTime: { ...ok, capacity: 2 },
        })),
      });
      expect(() =>
        parseFormDefinition(capped(MAX_CAPACITY_QUESTIONS), {
          requireQuestion: true,
        }),
      ).not.toThrow();
      expect(() =>
        parseFormDefinition(capped(MAX_CAPACITY_QUESTIONS + 1), {
          requireQuestion: true,
        }),
      ).toThrow(`items[${MAX_CAPACITY_QUESTIONS}].dateTime.capacity`);
      // A draft read keeps it.
      expect(() =>
        parseFormDefinition(capped(MAX_CAPACITY_QUESTIONS + 1)),
      ).not.toThrow();
    });

    it('refuses to publish an end before the start, but reads it', () => {
      const reversed = { ...ok, start: '2026-03-10', end: '2026-03-09' };
      expect(() => parseFormDefinition(range(reversed))).not.toThrow();
      expect(() =>
        parseFormDefinition(range(reversed), { requireQuestion: true }),
      ).toThrow('items[0].dateTime.end');
    });

    it('refuses to publish a span with none of its weekdays, but reads it', () => {
      // 2026-03-02 is a Monday; the span ends Wednesday.
      const empty = {
        ...ok,
        start: '2026-03-02',
        end: '2026-03-04',
        weekdays: [0, 6],
      };
      // A draft read (GET .../definition, PUT) keeps it: the builder warns.
      expect(() => parseFormDefinition(range(empty))).not.toThrow();
      expect(() =>
        parseFormDefinition(range(empty), { requireQuestion: true }),
      ).toThrow('items[0].dateTime.weekdays');
    });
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
    expect(grid(ws)).toEqual([['Timestamp (UTC)', 'Name', 'Colors']]);
    const bound = formTabMeta(root, tabId, FORM)!;
    expect(bound.meta).toEqual({
      formId: FORM,
      columns: { qname: storedAxisOrder(ws, 'column')![1], qcolor: storedAxisOrder(ws, 'column')![2] },
      timestampColId: storedAxisOrder(ws, 'column')![0],
      headerRowId: storedAxisOrder(ws, 'row')![0],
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
      ['Timestamp (UTC)', 'Name', 'Colors'],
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
    expect(grid(ws)[0]).toEqual(['Timestamp (UTC)', 'Name', 'Colors']);
    expect(grid(ws)[1].slice(1)).toEqual(['A', 'Blue']);
  });

  it('recreates a deleted response column instead of writing into nothing', () => {
    const { tabId } = createResponseTab(root, FORM, [NAME, COLOR]);
    const { meta, ws } = formTabMeta(root, tabId, FORM)!;
    // A user deletes the Name and Timestamp columns.
    const nameCol = meta.columns.qname;
    ws.colOrder = storedAxisOrder(ws, 'column')!.filter(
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
      ['Colors', 'Timestamp (UTC)', 'Name'],
      ['Red', '2026-12-18 09:30:05', 'Ann'],
    ]);
  });

  it('widens the Timestamp and question columns it creates', () => {
    const { tabId } = createResponseTab(root, FORM, [NAME, COLOR]);
    const { meta, ws } = formTabMeta(root, tabId, FORM)!;
    // Keyed by 1-based position, as the grid reads `colWidths`.
    expect(ws.colWidths).toEqual({
      '1': TIMESTAMP_COLUMN_WIDTH,
      '2': QUESTION_COLUMN_WIDTH,
      '3': QUESTION_COLUMN_WIDTH,
    });
    const timestampCol = meta.timestampColId;
    // The user deletes the Timestamp column (the grid shifts the width keys
    // down with it) and narrows Name.
    ws.colOrder = storedAxisOrder(ws, 'column')!.filter((c) => c !== timestampCol);
    ws.colWidths = { '1': 80, '2': QUESTION_COLUMN_WIDTH };
    // A width the user set survives an apply; only new columns get one.
    apply(meta, ws, definition([NAME, COLOR, { ...NAME, id: 'qnew' }]), [
      { seq: 1, answers: { qname: 'A' }, submittedAt: new Date() },
    ]);
    expect(widthOf(ws, meta.columns.qname)).toBe(80);
    expect(widthOf(ws, meta.columns.qcolor)).toBe(QUESTION_COLUMN_WIDTH);
    expect(widthOf(ws, meta.columns.qnew)).toBe(QUESTION_COLUMN_WIDTH);
    expect(meta.timestampColId).not.toBe(timestampCol);
    expect(widthOf(ws, meta.timestampColId)).toBe(TIMESTAMP_COLUMN_WIDTH);
  });

  it('moves widths an earlier build keyed by column id onto positions', () => {
    const { tabId } = createResponseTab(root, FORM, [NAME, COLOR]);
    const { meta, ws } = formTabMeta(root, tabId, FORM)!;
    ws.colWidths = {
      [meta.timestampColId]: TIMESTAMP_COLUMN_WIDTH,
      [meta.columns.qname]: QUESTION_COLUMN_WIDTH,
      '3': 90,
      [meta.columns.qcolor]: QUESTION_COLUMN_WIDTH,
      'c-gone': 50,
    };
    expect(repairColumnWidthKeys(ws)).toBe(4);
    // A position the user already sized wins over the stale id entry.
    expect(ws.colWidths).toEqual({
      '1': TIMESTAMP_COLUMN_WIDTH,
      '2': QUESTION_COLUMN_WIDTH,
      '3': 90,
    });
    expect(repairColumnWidthKeys(ws)).toBe(0);
    // Every write path repairs, through the header sync.
    ws.colWidths[meta.columns.qname] = 70;
    syncHeaderTitles(meta, ws, definition([NAME, COLOR]));
    expect(Object.keys(ws.colWidths).sort()).toEqual(['1', '2', '3']);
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
    ws.colOrder = [storedAxisOrder(ws, 'column')![0], storedAxisOrder(ws, 'column')![2], storedAxisOrder(ws, 'column')![1]];
    ws.cells[createWorksheetCellKey(storedAxisOrder(ws, 'row')![0], meta.columns.qcolor)] = {
      v: 'Favorite colors',
    };
    const page = readResponses(meta, ws, def, 0, 50);
    expect(page.columns).toEqual([
      { key: 'timestamp', title: 'Timestamp (UTC)' },
      { key: 'qcolor', title: 'Favorite colors' },
      { key: 'qname', title: 'Name' },
    ]);
    expect(page.total).toBe(2);
    expect(page.rows).toEqual([
      [formatTimestamp(new Date(0)), '', 'A'],
      [formatTimestamp(new Date(0)), 'Red', 'B'],
    ]);
    // Each row's sheet id rides alongside, parallel to `rows`.
    expect(page.rowIds).toEqual([storedAxisOrder(ws, 'row')![1], storedAxisOrder(ws, 'row')![2]]);
    const second = readResponses(meta, ws, def, 1, 1);
    expect(second.rows).toEqual([[formatTimestamp(new Date(0)), 'Red', 'B']]);
    expect(second.rowIds).toEqual([storedAxisOrder(ws, 'row')![2]]);
    // The anchor column is a live one: the leftmost bound column.
    expect(page.anchorColId).toBe(meta.timestampColId);
    expect(ws.colOrder).toContain(page.anchorColId);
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
      ['Timestamp (UTC)', 'Name', 'Colors'],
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
    ws.colOrder = storedAxisOrder(ws, 'column')!.filter((c) => c !== meta.columns.qcolor);
    applySubmissions(meta, ws, definition([NAME]), [
      { seq: 1, display, submittedAt: new Date(0) },
    ]);
    expect(grid(ws)).toEqual([
      ['Timestamp (UTC)', 'Name', 'Colors'],
      ['1970-01-01 00:00:00', 'Ann', 'Red'],
    ]);
  });
});

describe('slot booking display', () => {
  const WHEN: FormQuestion = {
    id: 'qwhen',
    kind: 'question',
    type: 'datetime',
    title: 'When',
    required: true,
    dateTime: { from: '09:00', to: '18:00', step: 30, capacity: 1 },
  };
  const def = definition([WHEN]);
  const answers = { qwhen: '2026-12-23 14:30' };

  it('freezes a waitlist position apart from the value', () => {
    expect(
      buildDisplay(def, answers, {
        qwhen: { status: 'waitlisted', position: 2 },
      }),
    ).toEqual([
      {
        questionId: 'qwhen',
        title: 'When',
        value: '2026-12-23 14:30',
        waitlist: 2,
      },
    ]);
    expect(
      buildDisplay(def, answers, { qwhen: { status: 'confirmed' } }),
    ).toEqual([
      { questionId: 'qwhen', title: 'When', value: '2026-12-23 14:30' },
    ]);
  });

  it.each([
    [undefined, '2026-12-23 14:30 (waitlist 2)'],
    ['ko' as const, '2026-12-23 14:30 (대기 2번)'],
  ])('labels a waitlisted slot in the tab locale (%s)', (locale, cell) => {
    const root = createSpreadsheetDocument();
    const { tabId } = createResponseTab(root, FORM, [WHEN], undefined, locale);
    const { meta, ws } = formTabMeta(root, tabId, FORM)!;
    applySubmissions(meta, ws, def, [
      {
        seq: 1,
        submittedAt: new Date(0),
        display: buildDisplay(def, answers, { qwhen: { status: 'confirmed' } }),
      },
      {
        seq: 2,
        submittedAt: new Date(0),
        display: buildDisplay(def, answers, {
          qwhen: { status: 'waitlisted', position: 2 },
        }),
      },
    ]);
    expect(
      grid(ws)
        .slice(1)
        .map((row) => row[1]),
    ).toEqual(['2026-12-23 14:30', cell]);
  });
});

describe('timestamp time zone', () => {
  const at = new Date('2026-12-18T20:30:05.123Z');
  const zoned = (items: FormDefinition['items'], timeZone?: string) => {
    const def = definition(items);
    if (timeZone) def.settings.timeZone = timeZone;
    return def;
  };

  it('formats in the form time zone, or UTC without a usable one', () => {
    expect(formatTimestamp(at, 'Asia/Seoul')).toBe('2026-12-19 05:30:05');
    expect(formatTimestamp(at)).toBe('2026-12-18 20:30:05');
    expect(formatTimestamp(at, 'Not/AZone')).toBe('2026-12-18 20:30:05');
    expect(
      formatTimestamp(new Date('2026-12-18T15:00:00Z'), 'Asia/Seoul'),
    ).toBe('2026-12-19 00:00:00');
  });

  it('writes rows in Asia/Seoul (+9h) under a plain Timestamp header', () => {
    const root = createSpreadsheetDocument();
    const { tabId } = createResponseTab(root, FORM, [NAME], 'Asia/Seoul');
    const { meta, ws } = formTabMeta(root, tabId, FORM)!;
    apply(meta, ws, zoned([NAME], 'Asia/Seoul'), [
      { seq: 1, answers: { qname: 'Ann' }, submittedAt: at },
    ]);
    expect(grid(ws)).toEqual([
      ['Timestamp', 'Name'],
      ['2026-12-19 05:30:05', 'Ann'],
    ]);
  });

  it('labels the header UTC with no zone', () => {
    const root = createSpreadsheetDocument();
    const { tabId } = createResponseTab(root, FORM, [NAME]);
    const { meta, ws } = formTabMeta(root, tabId, FORM)!;
    apply(meta, ws, zoned([NAME]), [
      { seq: 1, answers: { qname: 'Ann' }, submittedAt: at },
    ]);
    expect(grid(ws)).toEqual([
      ['Timestamp (UTC)', 'Name'],
      ['2026-12-18 20:30:05', 'Ann'],
    ]);
    expect(readResponses(meta, ws, zoned([NAME]), 0, 10).columns[0]).toEqual({
      key: 'timestamp',
      title: 'Timestamp (UTC)',
    });
  });

  it('relabels the header through the sync when the zone changes', () => {
    const root = createSpreadsheetDocument();
    const { tabId } = createResponseTab(root, FORM, [NAME]);
    const { meta, ws } = formTabMeta(root, tabId, FORM)!;
    expect(syncHeaderTitles(meta, ws, zoned([NAME], 'Asia/Seoul'))).toBe(1);
    expect(grid(ws)[0]).toEqual(['Timestamp', 'Name']);
    expect(syncHeaderTitles(meta, ws, zoned([NAME], 'Asia/Seoul'))).toBe(0);
    expect(syncHeaderTitles(meta, ws, zoned([NAME]))).toBe(1);
    expect(grid(ws)[0]).toEqual(['Timestamp (UTC)', 'Name']);
    const cell =
      ws.cells[createWorksheetCellKey(meta.headerRowId, meta.timestampColId)];
    expect(cell.s).toEqual({ b: true });
  });

  it('keeps a Timestamp header the user renamed', () => {
    const root = createSpreadsheetDocument();
    const { tabId } = createResponseTab(root, FORM, [NAME]);
    const { meta, ws } = formTabMeta(root, tabId, FORM)!;
    ws.cells[createWorksheetCellKey(meta.headerRowId, meta.timestampColId)].v =
      'Submitted';
    expect(syncHeaderTitles(meta, ws, zoned([NAME], 'Asia/Seoul'))).toBe(0);
    expect(grid(ws)[0]).toEqual(['Submitted', 'Name']);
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
    expect(grid(ws)[0]).toEqual(['Timestamp (UTC)', 'Full name', 'Colors']);
    const cell =
      ws.cells[createWorksheetCellKey(storedAxisOrder(ws, 'row')![0], meta.columns.qname)];
    expect(cell.s).toEqual({ b: true });
    // Unchanged titles write nothing.
    expect(syncHeaderTitles(meta, ws, renamed)).toBe(0);
  });

  it('syncs headers on every apply, even with no new rows', () => {
    const { meta, ws } = formTabMeta(root, tabId, FORM)!;
    apply(meta, ws, definition([{ ...NAME, title: 'Who' }, COLOR]), []);
    expect(grid(ws)[0]).toEqual(['Timestamp (UTC)', 'Who', 'Colors']);
  });

  it('never writes headers once the header row is deleted', () => {
    const { meta, ws } = formTabMeta(root, tabId, FORM)!;
    apply(meta, ws, definition([NAME, COLOR]), [
      { seq: 1, answers: { qname: 'Ann' }, submittedAt: new Date(0) },
    ]);
    storedAxisOrder(ws, 'row')!.shift(); // the user deletes row 1
    expect(
      syncHeaderTitles(meta, ws, definition([{ ...NAME, title: 'X' }])),
    ).toBe(0);
    expect(grid(ws)[0][1]).toBe('Ann');
    // With no header, every row reads as a response.
    expect(readResponses(meta, ws, null, 0, 10).total).toBe(1);
  });
});

describe('yorkieDocBytes', () => {
  it('sums live and gc sizes, and answers null when size is unreadable', () => {
    expect(
      yorkieDocBytes({
        getDocSize: () => ({
          live: { data: 3, meta: 4 },
          gc: { data: 1, meta: 2 },
        }),
      }),
    ).toBe(10);
    expect(yorkieDocBytes({})).toBeNull();
    expect(
      yorkieDocBytes({
        getDocSize: () => {
          throw new Error('detached');
        },
      }),
    ).toBeNull();
  });
});

describe('sheet labels by locale', () => {
  it('writes Korean labels and relabels its own Timestamp in either language', () => {
    const root = createSpreadsheetDocument();
    const { tabId, name } = createResponseTab(
      root,
      FORM,
      [NAME],
      undefined,
      'ko',
    );
    expect(name).toBe('설문 응답');
    const { meta, ws } = formTabMeta(root, tabId, FORM)!;
    expect(meta.locale).toBe('ko');
    expect(grid(ws)[0]).toEqual(['타임스탬프 (UTC)', 'Name']);
    // Setting a time zone relabels the server-written header in the tab's language.
    const zoned = definition([NAME]);
    zoned.settings.timeZone = 'Asia/Seoul';
    syncHeaderTitles(meta, ws, zoned);
    expect(grid(ws)[0][0]).toBe('타임스탬프');
  });

  it('names an untitled question in the tab language', () => {
    const root = createSpreadsheetDocument();
    const untitled = { ...NAME, id: 'qblank', title: '  ' };
    const { tabId } = createResponseTab(
      root,
      FORM,
      [untitled],
      undefined,
      'ko',
    );
    const { ws } = formTabMeta(root, tabId, FORM)!;
    expect(grid(ws)[0][1]).toBe('제목 없는 질문');
  });

  it('keeps English for tabs made before locale existed', () => {
    const root = createSpreadsheetDocument();
    const { tabId, name } = createResponseTab(root, FORM, [NAME]);
    expect(name).toBe('Form responses');
    expect(formTabMeta(root, tabId, FORM)!.meta.locale).toBeUndefined();
  });
});

/** `axisVersion: 2`; see docs/design/sheets/sparse-axis.md. */
describe('response tab on a sparse worksheet', () => {
  const at = new Date('2026-12-18T09:30:05.123Z');

  const shift = (
    ws: Worksheet,
    axis: 'row' | 'column',
    index: number,
    count: number,
  ) =>
    applyWorksheetShift({
      ws,
      axis,
      index,
      count,
      normalizeCell: normalizeStoredCell,
    });

  /** A tab whose form is bound to numbered ids: header in row 3, B:C. */
  function boundTab() {
    const ws = createWorksheet({ axisVersion: 2 });
    writeWorksheetCell(ws, parseRef('B3'), { v: 'Timestamp (UTC)' });
    writeWorksheetCell(ws, parseRef('C3'), { v: 'Old title' });
    const meta: Parameters<typeof applySubmissions>[0] = {
      formId: FORM,
      columns: { qname: 'c_3' },
      timestampColId: 'c_2',
      headerRowId: 'r_3',
      lastAppliedSeq: 0,
    };
    const text = (ref: string) => getWorksheetCell(ws, parseRef(ref))?.v;
    return { ws, meta, text };
  }

  it('syncs the header, appends below it and reads the rows back', () => {
    const { ws, meta, text } = boundTab();
    const def = definition([NAME, COLOR]);
    const result = apply(meta, ws, def, [
      { seq: 1, answers: { qname: 'Ann', qcolor: ['r'] }, submittedAt: at },
      { seq: 2, answers: { qname: 'Bo' }, submittedAt: at },
    ]);
    expect(result).toEqual({ lastAppliedSeq: 2, appended: 2 });
    // Only the two responses and the new column are stored on the axes.
    expect(ws.rowAxis).toHaveLength(2);
    expect(ws.colAxis).toHaveLength(1);
    expect(['B3', 'C3', 'D3'].map(text)).toEqual([
      'Timestamp (UTC)',
      'Name',
      'Colors',
    ]);
    expect(['B4', 'C4', 'D4'].map(text)).toEqual([
      '2026-12-18 09:30:05',
      'Ann',
      'Red',
    ]);
    expect(text('C5')).toBe('Bo');
    // Keyed by the column's position, not by where its token is stored.
    expect(ws.colWidths).toEqual({ '4': QUESTION_COLUMN_WIDTH });

    const page = readResponses(meta, ws, def, 0, 10);
    expect(page.columns.map((c) => c.title)).toEqual([
      'Timestamp (UTC)',
      'Name',
      'Colors',
    ]);
    expect(page.rows.map((r) => r.slice(1))).toEqual([
      ['Ann', 'Red'],
      ['Bo', ''],
    ]);
    expect(page.anchorColId).toBe('c_2');
    expect(page.total).toBe(2);
  });

  it('follows the header row, and rebinds a deleted column', () => {
    const { ws, meta, text } = boundTab();
    shift(ws, 'row', 1, 2);
    shift(ws, 'column', 3, -1);
    apply(meta, ws, definition([NAME]), [
      { seq: 1, answers: { qname: 'Ann' }, submittedAt: at },
    ]);
    expect(meta.columns.qname).not.toBe('c_3');
    expect(text('C5')).toBe('Name');
    expect(text('C6')).toBe('Ann');
  });

  it('treats a deleted header row as gone', () => {
    const { ws, meta } = boundTab();
    shift(ws, 'row', 3, -1);
    expect(syncHeaderTitles(meta, ws, definition([NAME]))).toBe(0);
    expect(Object.keys(ws.cells)).toEqual([]);
  });

  it('moves id-keyed widths onto the resolved position', () => {
    const { ws } = boundTab();
    ws.colWidths = { c_3: 210, c_9999999999999999: 5 };
    expect(repairColumnWidthKeys(ws)).toBe(2);
    expect(ws.colWidths).toEqual({ '3': 210 });
  });
});
