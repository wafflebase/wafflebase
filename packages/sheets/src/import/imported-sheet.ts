import type { Worksheet } from '../model/workbook/worksheet-document';

/**
 * Format-neutral worksheet output shared by file importers.
 */
export type ImportedSheet = {
  name: string;
  worksheet: Worksheet;
  cellCount: number;
  rowCount: number;
  columnCount: number;
};

/**
 * The id of the tab the document is given for the imported sheet at `index`.
 * Charts name the tab they read, so whoever builds the document uses it.
 */
export function importedSheetTabId(index: number): string {
  return `tab-${index + 1}`;
}
