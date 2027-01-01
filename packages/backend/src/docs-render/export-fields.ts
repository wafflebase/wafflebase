import {
  missingOneOf,
  parseFieldList,
  readFieldStates,
} from '@wafflebase/docs';
import type { Document, FieldList, FieldState } from '@wafflebase/docs';

export interface ExportFields {
  /** Pages of the blank form; null for a document without a field list. */
  expectedPages: number | null;
  /** Ids of required fields with no answer yet. */
  missingRequired: string[];
  /** Groups of fields that need one answer and have none; absent without any. */
  missingOneOf?: string[][];
  /** Ids of fields only the person can fill, and that are not known filled. */
  personOnly: string[];
  problems: string[];
}

const NO_FIELDS: ExportFields = {
  expectedPages: null,
  missingRequired: [],
  personOnly: [],
  problems: [],
};

/**
 * What the export tool says about a form's fields. `fieldList` is the
 * document's `fieldList` column, null for an ordinary document.
 */
export function readExportFields(
  doc: Document,
  fieldList: unknown,
): ExportFields {
  if (fieldList === null || fieldList === undefined) return NO_FIELDS;
  let list: FieldList;
  try {
    list = parseFieldList(fieldList);
  } catch {
    // The PDF is still what the document looks like.
    return {
      ...NO_FIELDS,
      problems: ['The list of fields could not be read, so none was checked.'],
    };
  }
  const { fields, problems } = readFieldStates(doc, list);
  // A field nobody can read may well be filled; `problems` names it.
  const unreadable = new Set(problems.map((p) => p.field));
  return {
    expectedPages: list.pages,
    missingRequired: fields
      .filter(
        (f) =>
          f.required &&
          !f.personOnly &&
          !unreadable.has(f.id) &&
          isBlank(f.value),
      )
      .map((f) => f.id),
    ...missingOneOf(list, { fields, problems }),
    personOnly: fields
      .filter((f) => f.personOnly && !f.filled)
      .map((f) => f.id),
    problems: problems.map((p) => `${p.field}: ${p.message}`),
  };
}

const isBlank = (value: FieldState['value']) =>
  value === null || value === undefined || value.length === 0;
