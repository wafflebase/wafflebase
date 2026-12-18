import yorkie from '@yorkie-js/sdk';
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
import {
  applySubmissions,
  buildDisplay,
  createResponseTab,
  formTabMeta,
  readResponses,
  QUESTION_COLUMN_WIDTH,
  repairColumnWidthKeys,
  syncHeaderTitles,
  TIMESTAMP_COLUMN_WIDTH,
  type FormTabMeta,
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

/**
 * The response-tab functions against a live Yorkie CRDT root — the only shape
 * production sees — rather than a plain object. A local `Document` needs no
 * server: `update` applies to the local root, which is what the materializer's
 * `doc.update` does before it syncs.
 */

const FORM = 'form-1';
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
  type: 'choice',
  title: 'Color',
  required: false,
  options: [{ id: 'r', label: 'Red' }],
};

function definition(items: FormQuestion[]): FormDefinition {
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

type Root = SpreadsheetDocument;

function newDoc() {
  const doc = new yorkie.Document<Root>(`sheet-${Math.random()}`);
  doc.update((root) => {
    Object.assign(root, createSpreadsheetDocument());
  });
  return doc;
}

/** The plain JSON of the document, as a reader on another client sees it. */
function json(doc: ReturnType<typeof newDoc>): Root {
  return JSON.parse(doc.toJSON()) as Root;
}

function headerAndRows(root: Root, tabId: string): string[][] {
  const ws = root.sheets[tabId];
  return ws.rowOrder.map((r) =>
    ws.colOrder.map((c) => ws.cells[createWorksheetCellKey(r, c)]?.v ?? ''),
  );
}

describe('response tab on a Yorkie root', () => {
  it('creates, applies, syncs headers and reads back through CRDT proxies', () => {
    const doc = newDoc();
    let tabId = '';
    doc.update((root) => {
      tabId = createResponseTab(root, FORM, [NAME]).tabId;
    });

    // A second update finds the meta through the proxy (real-key lookup).
    doc.update((root) => {
      const bound = formTabMeta(root, tabId, FORM);
      expect(bound).not.toBeNull();
      expect(formTabMeta(root, 'toJSON', FORM)).toBeNull();
      const result = apply(
        bound!.meta,
        bound!.ws,
        definition([{ ...NAME, title: 'Full name' }, COLOR]),
        [
          {
            seq: 1,
            answers: { qname: 'Ann', qcolor: 'r' },
            submittedAt: new Date('2026-12-18T01:02:03Z'),
          },
          { seq: 2, answers: { qname: 'Bo' }, submittedAt: new Date(0) },
        ],
      );
      expect(result).toEqual({ lastAppliedSeq: 2, appended: 2 });
    });

    const root = json(doc);
    const meta = (root.tabs[tabId] as { form?: FormTabMeta }).form!;
    expect(meta.lastAppliedSeq).toBe(2);
    // Keyed by 1-based position, as the grid reads `colWidths`.
    const { colWidths: widths, colOrder } = root.sheets[tabId];
    const at = (colId: string) => String(colOrder.indexOf(colId) + 1);
    expect(widths[at(meta.timestampColId)]).toBe(TIMESTAMP_COLUMN_WIDTH);
    expect(widths[at(meta.columns.qname)]).toBe(QUESTION_COLUMN_WIDTH);
    expect(widths[at(meta.columns.qcolor)]).toBe(QUESTION_COLUMN_WIDTH);
    expect(Object.keys(widths).sort()).toEqual(['1', '2', '3']);
    expect(Object.keys(meta.columns).sort()).toEqual(['qcolor', 'qname']);
    expect(headerAndRows(root, tabId)).toEqual([
      ['Timestamp (UTC)', 'Full name', 'Color'],
      ['2026-12-18 01:02:03', 'Ann', 'Red'],
      ['1970-01-01 00:00:00', 'Bo', ''],
    ]);
    // The header keeps its bold style through the rename.
    expect(
      root.sheets[tabId].cells[
        createWorksheetCellKey(meta.headerRowId, meta.columns.qname)
      ].s,
    ).toEqual({ b: true });
  });

  it('replays idempotently and renames headers in place', () => {
    const doc = newDoc();
    let tabId = '';
    doc.update((root) => {
      tabId = createResponseTab(root, FORM, [NAME]).tabId;
    });
    const batch = [
      { seq: 1, answers: { qname: 'A' }, submittedAt: new Date(0) },
    ];
    for (let i = 0; i < 2; i++) {
      doc.update((root) => {
        const bound = formTabMeta(root, tabId, FORM)!;
        apply(bound.meta, bound.ws, definition([NAME]), batch);
      });
    }
    let written = -1;
    doc.update((root) => {
      const bound = formTabMeta(root, tabId, FORM)!;
      written = syncHeaderTitles(
        bound.meta,
        bound.ws,
        definition([{ ...NAME, title: 'Who' }]),
      );
    });
    expect(written).toBe(1);
    expect(headerAndRows(json(doc), tabId)).toEqual([
      ['Timestamp (UTC)', 'Who'],
      ['1970-01-01 00:00:00', 'A'],
    ]);

    // Reading responses straight off the proxy root, outside an update.
    const bound = formTabMeta(doc.getRoot(), tabId, FORM)!;
    const page = readResponses(bound.meta, bound.ws, null, 0, 10);
    expect(page.columns.map((c) => c.title)).toEqual([
      'Timestamp (UTC)',
      'Who',
    ]);
    expect(page.rows).toEqual([['1970-01-01 00:00:00', 'A']]);
  });
});

describe('column widths on a Yorkie root', () => {
  it('repairs id-keyed widths through the CRDT proxy', () => {
    const doc = newDoc();
    let tabId = '';
    doc.update((root) => {
      tabId = createResponseTab(root, FORM, [NAME, COLOR]).tabId;
    });
    // What the earlier build left: widths keyed by column id.
    doc.update((root) => {
      const { meta, ws } = formTabMeta(root, tabId, FORM)!;
      ws.colWidths = {
        [meta.timestampColId]: TIMESTAMP_COLUMN_WIDTH,
        [meta.columns.qname]: QUESTION_COLUMN_WIDTH,
        [meta.columns.qcolor]: QUESTION_COLUMN_WIDTH,
      };
    });
    doc.update((root) => {
      expect(repairColumnWidthKeys(formTabMeta(root, tabId, FORM)!.ws)).toBe(3);
    });
    expect(json(doc).sheets[tabId].colWidths).toEqual({
      '1': TIMESTAMP_COLUMN_WIDTH,
      '2': QUESTION_COLUMN_WIDTH,
      '3': QUESTION_COLUMN_WIDTH,
    });
  });

  it('keeps a width set past the responses on its column', () => {
    const doc = newDoc();
    let tabId = '';
    doc.update((root) => {
      tabId = createResponseTab(root, FORM, [NAME]).tabId;
    });
    // The grid grew colOrder (as selection coverage does) and the user
    // widened column D, which holds no data.
    doc.update((root) => {
      const { ws } = formTabMeta(root, tabId, FORM)!;
      ws.colOrder.push('cx');
      ws.colOrder.push('cy');
      ws.colWidths['4'] = 333;
    });
    doc.update((root) => {
      const { meta, ws } = formTabMeta(root, tabId, FORM)!;
      apply(meta, ws, definition([NAME, COLOR]), [
        { seq: 1, answers: { qname: 'A' }, submittedAt: new Date(0) },
      ]);
    });
    const root = json(doc);
    const { colOrder, colWidths } = root.sheets[tabId];
    expect(colOrder.slice(3)).toEqual(['cx', 'cy']);
    expect(colWidths[String(colOrder.indexOf('cy') + 1)]).toBe(333);
    const meta = (root.tabs[tabId] as { form?: FormTabMeta }).form!;
    expect(colWidths[String(colOrder.indexOf(meta.columns.qcolor) + 1)]).toBe(
      QUESTION_COLUMN_WIDTH,
    );
  });
});

describe('yorkieDocBytes', () => {
  it('sums live and gc, data and meta, and grows with each write', () => {
    const doc = newDoc();
    const before = yorkieDocBytes(doc) ?? 0;
    const { live, gc } = doc.getDocSize();
    expect(before).toBe(live.data + live.meta + gc.data + gc.meta);
    doc.update((root) => {
      createResponseTab(root, FORM, [NAME, COLOR]);
    });
    expect(yorkieDocBytes(doc)).toBeGreaterThan(before);
  });
});
