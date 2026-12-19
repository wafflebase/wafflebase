import type {
  FormAnswers,
  FormBooking,
  FormDefinition,
  FormQuestion,
  FormResponsesPage,
} from '@wafflebase/core/forms';
import { formatFormAnswer, formQuestions } from '@wafflebase/core/forms';
import {
  appendWorksheetColumns,
  appendWorksheetRows,
  createWorksheet,
  createWorksheetCellKey,
  generateTabId,
  getUniqueTabName,
  readWorksheetRowEntriesByColumnIds,
  safeWorksheetRecordKeys,
} from '@wafflebase/sheets';
import { isLocale, type Locale } from '@wafflebase/core/i18n';
import { isValidTimeZone } from './form-definition';
import type {
  Cell,
  SpreadsheetDocument,
  TabMeta,
  Worksheet,
} from '@wafflebase/sheets';

/**
 * The response tab, as plain functions over a spreadsheet root. They mutate
 * (inside `doc.update`) or read a root the way `yorkie/tab-ops.ts` does, so
 * they run unchanged on a Yorkie proxy and on a plain object in unit tests.
 *
 * Every write goes through `appendWorksheetRows` / `appendWorksheetColumns`,
 * which mint fresh axis ids instead of resolving numeric indices: a response
 * never lands on an existing row, whatever people do to the tab meanwhile.
 */

/**
 * The words the server itself writes into a response sheet, per locale. The
 * question headers are the author's own titles; only these are ours. The
 * locale is chosen once, when the tab is created (`FormTabMeta.locale`), so
 * later rewrites stay in the language the sheet started in.
 */
export const SHEET_TEXT = {
  en: {
    tabName: 'Form responses',
    sheetSuffix: 'Responses',
    timestamp: 'Timestamp',
    timestampUtc: 'Timestamp (UTC)',
    untitledQuestion: 'Untitled question',
    /** After a waitlisted slot; `{n}` is the queue position. */
    waitlist: '(waitlist {n})',
  },
  ko: {
    tabName: '설문 응답',
    sheetSuffix: '응답',
    timestamp: '타임스탬프',
    timestampUtc: '타임스탬프 (UTC)',
    untitledQuestion: '제목 없는 질문',
    waitlist: '(대기 {n}번)',
  },
} as const satisfies Record<Locale, Record<string, string>>;

export const RESPONSE_TAB_NAME = SHEET_TEXT.en.tabName;
/** The Timestamp header when the form names a time zone. */
export const TIMESTAMP_HEADER = SHEET_TEXT.en.timestamp;
/** The Timestamp header when it does not: the values are UTC, so say so. */
export const TIMESTAMP_UTC_HEADER = SHEET_TEXT.en.timestampUtc;

/** Every Timestamp label the server may have written, in any locale. */
const OUR_TIMESTAMP_LABELS: ReadonlySet<string> = new Set(
  Object.values(SHEET_TEXT).flatMap((t) => [t.timestamp, t.timestampUtc]),
);

/** The sheet text for a stored or requested locale; English otherwise. */
export function sheetText(locale: unknown) {
  return isLocale(locale) ? SHEET_TEXT[locale] : SHEET_TEXT.en;
}

/** "<form title> (<suffix>)" for a sheet created to hold a form's responses. */
export function responseSheetTitle(formTitle: string, locale: unknown): string {
  return `${formTitle} (${sheetText(locale).sheetSuffix})`;
}
/** `FormResponsesPage.columns[].key` of the timestamp column. */
export const TIMESTAMP_KEY = 'timestamp';

/** `tabs[tabId].form`: binds a tab to a form by axis id, not by position. */
export type FormTabMeta = {
  formId: string;
  /** Question id → column id. Kept for deleted questions, too. */
  columns: Record<string, string>;
  timestampColId: string;
  /**
   * The header row, by id. Headers are rewritten only while this row is still
   * in the tab: if the user deleted it, the first row is a response, and a
   * rename must not overwrite an answer.
   */
  headerRowId: string;
  /** Highest submission seq already written to this tab. */
  lastAppliedSeq: number;
  /**
   * Language of the server-written labels (tab name, Timestamp, untitled
   * question), chosen at creation. Absent on tabs made before it existed,
   * which read as English.
   */
  locale?: Locale;
};

type FormTab = TabMeta & { form?: FormTabMeta };

const HEADER_STYLE = { b: true };

/**
 * Column widths, in px, set when a column is bound: the default (100px)
 * clips a `YYYY-MM-DD HH:MM:SS` timestamp and most question titles. Only
 * new columns get one, so a width the user set is never overwritten.
 */
export const TIMESTAMP_COLUMN_WIDTH = 160;
export const QUESTION_COLUMN_WIDTH = 200;

/**
 * The working budget `FormStatus.capacity` measures a linked sheet against:
 * the CSV importer's, well under Yorkie's 10 MiB per-document cap, so the
 * author is warned while the sheet can still be edited.
 */
export const FORM_SHEET_BUDGET_BYTES = 8_000_000;

/** The size Yorkie's per-document cap checks: live and gc, data and meta. */
export function yorkieDocBytes(doc: {
  getDocSize?(): {
    live: { data: number; meta: number };
    gc: { data: number; meta: number };
  };
}): number | null {
  // Capacity is advisory: a size that cannot be read must never fail the
  // write it rides along with, so this answers null instead of throwing.
  try {
    const size = doc.getDocSize?.();
    if (!size) return null;
    const { live, gc } = size;
    return live.data + live.meta + gc.data + gc.meta;
  } catch {
    return null;
  }
}

/**
 * Gives each of `colIds` `width`. `colWidths` is keyed by the column's
 * 1-based position, as the grid reads it, not by its axis id.
 */
function setColumnWidths(ws: Worksheet, colIds: string[], width: number) {
  ws.colWidths ??= {};
  // Detached: `indexOf` through a Yorkie array proxy is not a reliable
  // lookup (see comments.controller.ts).
  const order = Array.from(ws.colOrder ?? []);
  for (const colId of colIds) {
    const index = order.indexOf(colId);
    if (index >= 0) ws.colWidths[String(index + 1)] = width;
  }
}

/**
 * Moves widths an earlier build keyed by column id onto the column's
 * position, and drops any other key that is not a position. The grid
 * parses every key as a number, so one id key blanked the whole tab.
 */
export function repairColumnWidthKeys(ws: Worksheet): number {
  const widths = ws.colWidths;
  if (!widths) return 0;
  const order = Array.from(ws.colOrder ?? []);
  let repaired = 0;
  for (const key of safeWorksheetRecordKeys(widths)) {
    if (/^[1-9]\d*$/.test(key)) continue;
    const index = order.indexOf(key);
    const position = String(index + 1);
    if (index >= 0 && widths[position] === undefined) {
      widths[position] = widths[key];
    }
    delete widths[key];
    repaired++;
  }
  return repaired;
}

/** The form's usable time zone, or undefined for UTC. */
function zoneOf(definition: FormDefinition | null | undefined) {
  const zone = definition?.settings?.timeZone;
  return isValidTimeZone(zone) ? zone : undefined;
}

/** The Timestamp header for `definition`: labeled UTC unless it names a zone. */
export function timestampHeader(
  definition: FormDefinition | null | undefined,
  locale?: unknown,
): string {
  const t = sheetText(locale);
  return zoneOf(definition) ? t.timestamp : t.timestampUtc;
}

/** The tab's form meta when the tab exists and belongs to `formId`. */
export function formTabMeta(
  root: Partial<SpreadsheetDocument> | undefined,
  tabId: string,
  formId: string,
): { meta: FormTabMeta; ws: Worksheet } | null {
  const tabs = root?.tabs;
  const sheets = root?.sheets;
  if (!tabs || !sheets) return null;
  // Real-key membership, as `findWorksheet` explains: a Yorkie proxy answers
  // inherited names (`toJSON`, ...) with functions.
  if (!safeWorksheetRecordKeys(tabs).includes(tabId)) return null;
  if (!safeWorksheetRecordKeys(sheets).includes(tabId)) return null;
  const meta = (tabs[tabId] as FormTab).form;
  if (!meta || meta.formId !== formId) return null;
  return { meta, ws: sheets[tabId] };
}

/**
 * Adds a "Form responses" tab: a bold, frozen header row with the Timestamp
 * (`Timestamp`, or `Timestamp (UTC)` without a valid `timeZone`) and one
 * column per question, and the meta that binds it to `formId`.
 */
export function createResponseTab(
  root: SpreadsheetDocument,
  formId: string,
  questions: FormQuestion[],
  timeZone?: string,
  locale?: Locale,
): { tabId: string; name: string } {
  const text = sheetText(locale);
  root.tabs ??= {};
  root.tabOrder ??= [];
  root.sheets ??= {};
  const tabId = generateTabId();
  const name = getUniqueTabName(root.tabs, text.tabName, text.tabName);
  root.tabs[tabId] = { id: tabId, name, type: 'sheet' };
  root.tabOrder.push(tabId);
  root.sheets[tabId] = createWorksheet({ frozenRows: 1 });
  // Re-read through the root: on a Yorkie proxy the assigned plain object
  // becomes a CRDT object, and writes must go to that, not the original.
  const ws = root.sheets[tabId];

  const colIds = appendWorksheetColumns(ws, questions.length + 1);
  setColumnWidths(ws, colIds.slice(0, 1), TIMESTAMP_COLUMN_WIDTH);
  setColumnWidths(ws, colIds.slice(1), QUESTION_COLUMN_WIDTH);
  const header: Record<string, Cell> = {
    [colIds[0]]: {
      v: isValidTimeZone(timeZone) ? text.timestamp : text.timestampUtc,
      s: HEADER_STYLE,
    },
  };
  const columns: Record<string, string> = {};
  questions.forEach((q, i) => {
    const colId = colIds[i + 1];
    columns[q.id] = colId;
    header[colId] = { v: headerTitle(q, locale), s: HEADER_STYLE };
  });
  const [headerRowId] = appendWorksheetRows(ws, [header]);

  const meta: FormTabMeta = {
    formId,
    columns,
    timestampColId: colIds[0],
    headerRowId,
    lastAppliedSeq: 0,
    ...(isLocale(locale) && { locale }),
  };
  (root.tabs[tabId] as FormTab).form = meta;
  return { tabId, name };
}

function headerTitle(question: FormQuestion, locale?: unknown): string {
  return question.title.trim() || sheetText(locale).untitledQuestion;
}

/** The header row's id while it is still in the tab. */
function liveHeaderRow(meta: FormTabMeta, ws: Worksheet): string | undefined {
  const id = meta.headerRowId;
  return id && (ws.rowOrder ?? []).includes(id) ? id : undefined;
}

/**
 * Sets each bound column's header cell to its question's current title, so a
 * rename in the builder reaches the sheet, and the Timestamp header to
 * `Timestamp` or `Timestamp (UTC)` as the form's time zone says. Only cells
 * whose text differs are written (the cell's style is kept). Columns of
 * questions no longer in the definition keep their header text, and so does
 * a Timestamp header the user renamed to anything else. Returns the number
 * of cells written.
 */
export function syncHeaderTitles(
  meta: FormTabMeta,
  ws: Worksheet,
  definition: FormDefinition,
): number {
  repairColumnWidthKeys(ws);
  const rowId = liveHeaderRow(meta, ws);
  if (!rowId) return 0;
  let written = 0;
  if ((ws.colOrder ?? []).includes(meta.timestampColId)) {
    const key = createWorksheetCellKey(rowId, meta.timestampColId);
    const existing = ws.cells[key];
    const title = timestampHeader(definition, meta.locale);
    // Ours in any locale; a header the user renamed is left alone.
    const ours = !existing || OUR_TIMESTAMP_LABELS.has(String(existing.v));
    if (ours && existing?.v !== title) {
      if (existing) existing.v = title;
      else ws.cells[key] = { v: title, s: HEADER_STYLE };
      written++;
    }
  }
  for (const question of formQuestions(definition)) {
    const colId = meta.columns[question.id];
    if (!colId) continue;
    const title = headerTitle(question, meta.locale);
    const key = createWorksheetCellKey(rowId, colId);
    const existing = ws.cells[key];
    if (existing?.v === title) continue;
    if (existing) existing.v = title;
    else ws.cells[key] = { v: title, s: HEADER_STYLE };
    written++;
  }
  return written;
}

/**
 * Binds a fresh column, at the right, to every question that has none yet
 * and to every question (and the Timestamp) whose bound column a user
 * deleted: writing to a deleted column's id would key cells no column shows,
 * so those answers would silently vanish. A rebound Timestamp gets its
 * header here; question headers come from `syncHeaderTitles`. Called only
 * under the materializer's per-sheet lock: two writers adding a column for
 * the same question would leave one of them orphaned.
 */
function bindMissingColumns(
  meta: FormTabMeta,
  ws: Worksheet,
  definition: FormDefinition,
): void {
  const live = new Set(ws.colOrder ?? []);
  const missing = formQuestions(definition).filter((q) => {
    const colId = meta.columns[q.id];
    return !colId || !live.has(colId);
  });
  const timestampGone = !live.has(meta.timestampColId);
  const count = missing.length + (timestampGone ? 1 : 0);
  if (count === 0) return;
  const colIds = appendWorksheetColumns(ws, count);
  if (timestampGone) {
    meta.timestampColId = colIds.shift()!;
    setColumnWidths(ws, [meta.timestampColId], TIMESTAMP_COLUMN_WIDTH);
    const rowId = liveHeaderRow(meta, ws);
    if (rowId) {
      ws.cells[createWorksheetCellKey(rowId, meta.timestampColId)] = {
        v: timestampHeader(definition, meta.locale),
        s: HEADER_STYLE,
      };
    }
  }
  setColumnWidths(ws, colIds, QUESTION_COLUMN_WIDTH);
  missing.forEach((q, i) => {
    meta.columns[q.id] = colIds[i];
  });
}

/**
 * One answer as the sheet will show it, frozen at submit time against the
 * publication it was validated with (`FormSubmission.display`). Applying it
 * later never consults the then-current definition, so an option or question
 * deleted in between still lands as the respondent saw it.
 */
export type FormDisplayEntry = {
  questionId: string;
  /** The question's header title at submit time. */
  title: string;
  /** `formatFormAnswer` output: option labels, not ids. */
  value: string;
  /**
   * Queue position of a waitlisted slot booking. Kept apart from `value` so
   * the sheet labels it in the response tab's own language when applied.
   */
  waitlist?: number;
};

/**
 * The frozen display of `answers`, in question order, blanks omitted, with
 * each waitlisted booking's queue position.
 */
export function buildDisplay(
  definition: FormDefinition,
  answers: FormAnswers,
  bookings: Record<string, FormBooking> = {},
): FormDisplayEntry[] {
  const display: FormDisplayEntry[] = [];
  for (const question of formQuestions(definition)) {
    if (!Object.prototype.hasOwnProperty.call(answers, question.id)) continue;
    const value = formatFormAnswer(question, answers[question.id]);
    if (value === '') continue;
    const booking = bookings[question.id];
    display.push({
      questionId: question.id,
      // The author's title as written; an untitled question is named in the
      // response tab's own language when its column is bound.
      title: question.title.trim(),
      value,
      ...(booking?.status === 'waitlisted' && { waitlist: booking.position }),
    });
  }
  return display;
}

/** A pending submission as the materializer hands it over. */
export type PendingSubmission = {
  seq: number;
  display: FormDisplayEntry[];
  submittedAt: Date;
};

/**
 * Binds a fresh column, at the right, to every answered question that has no
 * live column after `bindMissingColumns` — a question deleted from the
 * definition before its answers were applied, or whose column was deleted
 * after it left the definition — with the frozen title as its header. Without
 * it, those accepted answers would be dropped.
 */
function bindOrphanColumns(
  meta: FormTabMeta,
  ws: Worksheet,
  submissions: PendingSubmission[],
): void {
  const live = new Set(ws.colOrder ?? []);
  const orphans = new Map<string, string>();
  for (const submission of submissions) {
    for (const entry of submission.display) {
      const colId = meta.columns[entry.questionId];
      if ((colId && live.has(colId)) || orphans.has(entry.questionId)) continue;
      orphans.set(entry.questionId, entry.title);
    }
  }
  if (orphans.size === 0) return;
  const colIds = appendWorksheetColumns(ws, orphans.size);
  setColumnWidths(ws, colIds, QUESTION_COLUMN_WIDTH);
  const rowId = liveHeaderRow(meta, ws);
  [...orphans].forEach(([questionId, title], i) => {
    meta.columns[questionId] = colIds[i];
    if (rowId) {
      ws.cells[createWorksheetCellKey(rowId, colIds[i])] = {
        v: title || sheetText(meta.locale).untitledQuestion,
        s: HEADER_STYLE,
      };
    }
  });
}

const zoneFormats = new Map<string, Intl.DateTimeFormat>();

/**
 * `YYYY-MM-DD HH:MM:SS` in `timeZone` (the form's `settings.timeZone`), or
 * in UTC when it is absent or not a zone Intl knows: a form the sheet's date
 * parsing reads as a date-time, and one that sorts as text. The header says
 * which (see {@link timestampHeader}).
 */
export function formatTimestamp(at: Date, timeZone?: string): string {
  if (!isValidTimeZone(timeZone)) {
    return at.toISOString().replace('T', ' ').slice(0, 19);
  }
  let format = zoneFormats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    zoneFormats.set(timeZone, format);
  }
  const part: Record<string, string> = {};
  for (const { type, value } of format.formatToParts(at)) part[type] = value;
  return `${part.year}-${part.month}-${part.day} ${part.hour}:${part.minute}:${part.second}`;
}

/**
 * Appends the submissions above the tab's `lastAppliedSeq` as rows, then
 * advances `lastAppliedSeq`. First it binds a column to any question that has
 * none and syncs every bound header to its current title; then it binds a
 * column, titled from the frozen display, to any answered question that has
 * no live column (deleted since submit). Cell values are the frozen display,
 * never re-formatted. `submissions` must be in seq order.
 *
 * Returns the seq the tab now records: every submission at or below it is in
 * the sheet, including ones a crashed earlier run wrote before it could mark
 * them applied.
 */
export function applySubmissions(
  meta: FormTabMeta,
  ws: Worksheet,
  definition: FormDefinition,
  submissions: PendingSubmission[],
): { lastAppliedSeq: number; appended: number } {
  bindMissingColumns(meta, ws, definition);
  syncHeaderTitles(meta, ws, definition);
  const fresh = submissions.filter((s) => s.seq > meta.lastAppliedSeq);
  if (fresh.length === 0) {
    return { lastAppliedSeq: meta.lastAppliedSeq, appended: 0 };
  }

  bindOrphanColumns(meta, ws, fresh);
  const zone = zoneOf(definition);

  const rows = fresh.map((submission) => {
    const row: Record<string, Cell> = {
      [meta.timestampColId]: {
        v: formatTimestamp(submission.submittedAt, zone),
      },
    };
    for (const entry of submission.display) {
      const colId = meta.columns[entry.questionId];
      if (colId && entry.value !== '') {
        row[colId] = { v: displayValue(entry, meta.locale) };
      }
    }
    return row;
  });
  appendWorksheetRows(ws, rows);
  const lastAppliedSeq = fresh[fresh.length - 1].seq;
  meta.lastAppliedSeq = lastAppliedSeq;
  return { lastAppliedSeq, appended: rows.length };
}

/**
 * What a cell shows for `entry`: the answer, then a waitlisted booking's
 * queue position in the tab's language ("2026-12-23 14:30 (waitlist 2)").
 */
export function displayValue(entry: FormDisplayEntry, locale?: Locale): string {
  if (entry.waitlist === undefined) return entry.value;
  const label = sheetText(locale).waitlist.replace(
    '{n}',
    String(entry.waitlist),
  );
  return `${entry.value} ${label}`;
}

/**
 * The tab's responses: `Timestamp` then each bound question column, in sheet
 * column order, with the header row's text as titles, and each row's sheet
 * row id in `rowIds`. Rows are read by column
 * id below the header, so user columns and moved columns are handled.
 */
export function readResponses(
  meta: FormTabMeta,
  ws: Worksheet,
  definition: FormDefinition | null,
  offset: number,
  limit: number,
): FormResponsesPage {
  const titles = new Map(
    (definition ? formQuestions(definition) : []).map((q) => [q.id, q.title]),
  );
  const colOrder = ws.colOrder ?? [];
  const position = (colId: string) => {
    const index = colOrder.indexOf(colId);
    return index === -1 ? Number.MAX_SAFE_INTEGER : index;
  };
  const headerRowId = liveHeaderRow(meta, ws);
  const headerText = (colId: string) =>
    headerRowId
      ? (ws.cells?.[createWorksheetCellKey(headerRowId, colId)]?.v ?? '')
      : '';

  const bound = [
    {
      key: TIMESTAMP_KEY,
      colId: meta.timestampColId,
      fallback: timestampHeader(definition, meta.locale),
    },
    ...Object.entries(meta.columns).map(([questionId, colId]) => ({
      key: questionId,
      colId,
      fallback: titles.get(questionId) ?? '',
    })),
  ]
    // A column the user deleted is gone from `colOrder`; it has no cells.
    .filter((c) => colOrder.includes(c.colId))
    .sort((a, b) => position(a.colId) - position(b.colId));

  // Responses are appended below the header; without one, every row is data.
  const fromRow = headerRowId
    ? (ws.rowOrder ?? []).indexOf(headerRowId) + 2
    : 1;
  const entries = readWorksheetRowEntriesByColumnIds(
    ws,
    bound.map((c) => c.colId),
    fromRow,
  );
  const page = entries.slice(offset, offset + limit);
  return {
    columns: bound.map((c) => ({
      key: c.key,
      title: headerText(c.colId) || c.fallback,
    })),
    rows: page.map((e) => e.values),
    // Parallel to `rows`, so a client can open one response's row.
    rowIds: page.map((e) => e.rowId),
    // A sheet row anchor resolves its column through `colOrder`, so it needs
    // a column that is really there: the leftmost bound one.
    anchorColId: bound[0]?.colId ?? null,
    total: entries.length,
  };
}
