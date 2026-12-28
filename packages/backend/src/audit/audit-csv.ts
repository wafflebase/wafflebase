// The guard of `packages/sheets/src/export/csv-exporter.ts`: a document title
// or a client name is somebody else's text, and a spreadsheet would run one
// that starts like a formula.
const FORMULA_TRIGGER = /^[=+\-@]/;
const LEADING_WHITESPACE = /^[\s\ufeff]+/;
const PLAIN_NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;
const NEEDS_QUOTING = /[",\n\r\t]/;

/** Without it Excel reads a UTF-8 CSV in the system code page. */
export const CSV_BYTE_ORDER_MARK = '\ufeff';

function csvField(value: unknown): string {
  const raw =
    value === null || value === undefined
      ? ''
      : typeof value === 'object'
        ? JSON.stringify(value)
        : String(value as string | number | boolean);
  const trimmed = raw.replace(LEADING_WHITESPACE, '');
  const text =
    FORMULA_TRIGGER.test(trimmed) && !PLAIN_NUMBER.test(trimmed)
      ? `'${raw}`
      : raw;
  return NEEDS_QUOTING.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function csvLine(values: unknown[]): string {
  return `${values.map(csvField).join(',')}\r\n`;
}
