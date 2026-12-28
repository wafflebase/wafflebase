import { parseRef } from '../model/core/coordinates';
import type { Cell, MergeSpan } from '../model/core/types';
import { formatValue } from '../model/worksheet/format';
import { buildMergeCoverMap } from '../model/worksheet/merging';
import type { Worksheet } from '../model/workbook/worksheet-document';
import { getWorksheetEntries } from '../model/workbook/worksheet-grid';
import { safeWorksheetRecordEntries } from '../model/workbook/worksheet-record';
import { RowStyleResolver } from './row-styles';
import { ExportPacer, type ExportProgress } from './yield';

export type CsvExportOptions = {
  /** Locale of the formatted values. Absent ⇒ the viewer's, as on the grid. */
  locale?: string;
  onProgress?: ExportProgress;
};

/** Without it Excel reads a UTF-8 CSV in the system code page. */
const ByteOrderMark = '\ufeff';

/**
 * Past this many fields, rows are not padded to the full width. One value far
 * out on both axes would otherwise ask for billions of commas.
 */
const MaxPaddedFields = 5_000_000;

// The guard of `packages/cli/src/output/csv.ts`, whose comments give the
// reason for each pattern. The CLI does not depend on this package.
const FORMULA_TRIGGER = /^[=+\-@]/;
const LEADING_WHITESPACE = /^[\s\ufeff]+/;
const PLAIN_NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;
const NEEDS_QUOTING = /[",\n\r\t]/;

function neutralizeFormula(text: string): string {
  const trimmed = text.replace(LEADING_WHITESPACE, '');
  if (!FORMULA_TRIGGER.test(trimmed) || PLAIN_NUMBER.test(trimmed)) return text;
  return `'${text}`;
}

function csvField(raw: string, shown: string): string {
  // A stored number is safe however it is formatted: `-$1,234.50` is not a
  // plain number, but nobody can put a payload behind it.
  const text = PLAIN_NUMBER.test(raw) ? shown : neutralizeFormula(shown);
  return NEEDS_QUOTING.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * One worksheet as CSV: a line per row from A1 to the last cell that shows
 * something, with the text the grid shows.
 */
export async function exportWorksheetCsv(
  ws: Worksheet,
  options: CsvExportOptions = {},
): Promise<string> {
  const { coverToAnchor } = buildMergeCoverMap(
    safeWorksheetRecordEntries<MergeSpan>(ws.merges),
  );
  const rows = new Map<number, Array<[number, Cell]>>();
  let lastRow = 0;
  let lastCol = 0;
  let count = 0;
  for (const [sref, cell] of getWorksheetEntries(ws)) {
    if (!cell.v || coverToAnchor.has(sref)) continue;
    const { r, c } = parseRef(sref);
    const row = rows.get(r);
    if (row) row.push([c, cell]);
    else rows.set(r, [[c, cell]]);
    lastRow = Math.max(lastRow, r);
    lastCol = Math.max(lastCol, c);
    count += 1;
  }

  const pacer = new ExportPacer(count, options.onProgress);
  const styles = new RowStyleResolver(ws);
  const padded = lastRow * lastCol <= MaxPaddedFields;
  const emptyLine = padded ? ','.repeat(Math.max(0, lastCol - 1)) : '';
  const lines: string[] = [];
  let next = 1;
  for (const [r, cells] of [...rows].sort((a, b) => a[0] - b[0])) {
    for (; next < r; next++) lines.push(emptyLine);
    next = r + 1;
    styles.enter(r);
    let line = '';
    let col = 1;
    for (const [c, cell] of cells.sort((a, b) => a[0] - b[0])) {
      line += ','.repeat(c - col);
      col = c;
      const style = styles.at(r, c, cell.s);
      const shown = formatValue(cell.v!, style.nf, style.dp, {
        locale: options.locale,
        currency: style.cu,
      });
      line += csvField(cell.v!, shown);
      const pause = pacer.advance(1);
      if (pause) await pause;
    }
    if (padded) line += ','.repeat(lastCol - col);
    lines.push(line);
  }
  pacer.finish();
  return ByteOrderMark + lines.map((line) => `${line}\r\n`).join('');
}
