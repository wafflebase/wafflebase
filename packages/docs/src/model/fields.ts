/**
 * Field lists: where the answers of a fillable document go, and what each one
 * means (docs/design/docs/docs-fillable-forms.md).
 *
 * A *line* is one paragraph as fixed text and gaps in turn. Joining its parts
 * gives exactly the paragraph of the blank document, so a gap is found by its
 * whole line, never by the label next to it. A *field* is one answer and the
 * gaps ("slots") it goes into. The list never holds an answer: values are read
 * back from the document.
 *
 * DOM-free: exported from the node entry.
 */

export interface FieldListSource {
  /** "정보공개 청구서" */
  name: string;
  /** The rule the form belongs to, with its number. */
  law: string;
  /** Revision date printed on the form, else its rule's, `YYYY-MM-DD`. */
  revised: string;
  /** Where the official file is. */
  url: string;
  /** When a person last compared the two, `YYYY-MM-DD`. */
  checkedAt: string;
}

/** Fixed text, or a gap with the text the blank document has there. */
export type LinePart = string | { gap: string };

export interface FieldLine {
  /** Block id of the paragraph; paragraphs inside table cells included. */
  block: string;
  parts: LinePart[];
  /** Point size of the values written into this line. */
  fontSize: number;
}

/** The `gap`-th gap (0-based) of the line named `line`. */
export interface FieldSlot {
  line: string;
  gap: number;
}

export interface FieldBase {
  /** `[a-z][a-z0-9_]*`, unique in the list. */
  id: string;
  label: string;
  group?: string;
  help?: string;
  required?: boolean;
  /** Only the person may write it: the fill refuses it, the list hides it. */
  personOnly?: boolean;
  /** Accepts a corporate registration number (same shape as a resident's). */
  corporateNumber?: boolean;
}

/** `slots` always lists copies: every entry gets the same answer. */
export type Field = FieldBase &
  (
    | { type: 'text'; slots: FieldSlot[]; multiline?: boolean; pattern?: string }
    | { type: 'date'; slots: { y: FieldSlot; m: FieldSlot; d: FieldSlot }[] }
    | {
        type: 'choice';
        multiple?: boolean;
        mark: 'check' | 'strike-others';
        /** What `check` writes; √ unless the form asks for another sign. */
        symbol?: string;
        options: { value: string; slots: FieldSlot[] }[];
      }
    | {
        type: 'digits';
        slots: FieldSlot[][];
        align: 'left' | 'right';
        exact?: boolean;
      }
    | {
        type: 'rows';
        columns: { id: string; label: string }[];
        rows: Record<string, FieldSlot[]>[];
      }
  );

export interface FieldList {
  version: 1;
  source: FieldListSource;
  /** Page count of the blank document. */
  pages: number;
  lines: Record<string, FieldLine>;
  fields: Field[];
  /**
   * Groups of field ids of which the form needs at least one answer, such as
   * phone or mobile. Left out when there is none: a server from before this key
   * refuses a list that has it.
   */
  atLeastOne?: string[][];
}

/** text, date (`YYYY-MM-DD`), digits: string. choice: string or string[]. */
export type FieldValue = string | string[] | Record<string, string>[];

export type FieldProblemCode = 'MISSING' | 'CHANGED' | 'UNREADABLE';

export interface FieldProblem {
  field: string;
  code: FieldProblemCode;
  message: string;
}

/** What `docs_list_fields` answers for one field. */
export interface FieldState {
  id: string;
  label: string;
  type: Field['type'];
  group?: string;
  help?: string;
  required?: boolean;
  personOnly?: boolean;
  multiple?: boolean;
  multiline?: boolean;
  options?: string[];
  columns?: { id: string; label: string }[];
  maxRows?: number;
  /** Digits: number of cells. */
  length?: number;
  /** Null while blank or unreadable. Absent on a person-only field. */
  value?: FieldValue | null;
  /** Person-only fields: null when the field has no slot to look at. */
  filled?: boolean | null;
}

export type FillErrorCode =
  | 'UNKNOWN_FIELD'
  | 'UNKNOWN_OPTION'
  | 'BAD_VALUE'
  | 'TOO_MANY_ROWS'
  | 'WRONG_LENGTH'
  | 'PERSON_ONLY'
  | 'ALREADY_FILLED'
  | 'FIELD_BROKEN'
  | 'OVERFLOW';

/** Names the field, never the value: messages reach logs. */
export interface FillError {
  field: string;
  code: FillErrorCode;
  message: string;
}

/** Replacement of `[start, end)` of one paragraph's text. */
export interface FillSpan {
  start: number;
  end: number;
  text: string;
  /** Point size of `text`; the replaced text's own style otherwise. */
  fontSize?: number;
  /** Width of the characters of `text` (`InlineStyle.charScale`); the replaced text's own otherwise. */
  charScale?: number;
  /** Set or clear strikethrough on `text`. */
  strikethrough?: boolean;
}

export interface FillEdit {
  block: string;
  /** The paragraph's text when the plan was made; a mismatch aborts the write. */
  expected: string;
  /** Ascending, not overlapping. */
  spans: FillSpan[];
  /** Set `BlockStyle.keepWords`: an answer would be cut inside a word without it. */
  keepWords?: true;
}

export interface FillOptions {
  clear?: string[];
  overwrite?: boolean;
  allowOverflow?: boolean;
}

export interface FillPlan {
  edits: FillEdit[];
  filled: string[];
  shrunk: { field: string; from: number; to: number }[];
  missingRequired: string[];
  /** Groups of `FieldList.atLeastOne` without any answer; absent when there is none. */
  missingOneOf?: string[][];
  /** Person-only fields that are not filled. */
  personOnly: string[];
  /** Pages after the fill. */
  pages: number;
}

export type FillOutcome =
  | { ok: true; plan: FillPlan }
  | { ok: false; errors: FillError[] };
