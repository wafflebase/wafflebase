import { ErrValue } from '../formula/formula';
import { parseColumnLabel, toColumnLabel } from '../model/core/coordinates';
import type { Ref } from '../model/core/types';

const MAX_COLUMN = 16384;
const MAX_ROW = 1048576;

/** A cell, or a whole column (no row) or row (no column) of a range. */
type Endpoint = {
  c?: number;
  r?: number;
  absCol: boolean;
  absRow: boolean;
};

/** Text to copy, or the one or two endpoints of a reference to move. */
type Part = string | Endpoint[];

type Master = { ref: Ref; formula: string; parts?: Part[] };

/**
 * The pieces of a formula, as a file writes it. The lexer of our own grammar
 * would misread some of it: `LOG10(`, `A1:INDEX(` and the column of `T[Q1]`
 * come out as references. A missing end quote or bracket is accepted, so that
 * no text makes the expression backtrack.
 */
const Pieces =
  /"(?:[^"]|"")*"?|'(?:[^']|'')*'?|\[(?:'[\s\S]|[^[\]']|\[(?:'[\s\S]|[^[\]'])*\]?)*\]?|[\p{L}\p{M}\p{N}_.$\\?]+|[\s\S]/gu;

function parseEndpoint(text: string | undefined): Endpoint | undefined {
  const match = /^(?:(\$?)([A-Za-z]{1,3}))?(?:(\$?)([1-9]\d{0,6}))?$/.exec(
    text ?? '',
  );
  if (!match || !match[0]) return undefined;
  const c = match[2] ? parseColumnLabel(match[2]) : undefined;
  const r = match[4] ? Number(match[4]) : undefined;
  // Past the last column or row it is a name: `ZZZ1` is a valid one.
  if ((c ?? 1) > MAX_COLUMN || (r ?? 1) > MAX_ROW) return undefined;
  return { c, r, absCol: match[1] === '$', absRow: match[3] === '$' };
}

function parseParts(formula: string): Part[] {
  const pieces = formula.match(Pieces) ?? [];
  const parts: Part[] = [];
  // Before these a word is the name of a function or of a sheet.
  const isName = (i: number) => {
    let next = i + 1;
    // The one function named like a cell. After a cell, a space before `(` is
    // the operator for what two ranges have in common.
    if (/^log10$/i.test(pieces[i] ?? '')) {
      while (/^\s$/.test(pieces[next] ?? '')) next += 1;
    }
    return pieces[next] === '(' || pieces[next] === '!';
  };
  for (let i = 0; i < pieces.length; i++) {
    const from = isName(i) ? undefined : parseEndpoint(pieces[i]);
    if (from) {
      const to =
        pieces[i + 1] === ':' && !isName(i + 2)
          ? parseEndpoint(pieces[i + 2])
          : undefined;
      if (to && !from.c === !to.c && !from.r === !to.r) {
        parts.push([from, to]);
        i += 2;
        continue;
      }
      if (from.c && from.r) {
        parts.push([from]);
        continue;
      }
    }
    const last = parts.length - 1;
    if (typeof parts[last] === 'string') parts[last] += pieces[i];
    else parts.push(pieces[i]);
  }
  return parts;
}

function moveReference(ends: Endpoint[], rows: number, columns: number): string {
  let text = '';
  for (const { c, r, absCol, absRow } of ends) {
    if (text) text += ':';
    if (c !== undefined) {
      const column = absCol ? c : c + columns;
      if (column < 1 || column > MAX_COLUMN) return ErrValue.REF;
      text += (absCol ? '$' : '') + toColumnLabel(column);
    }
    if (r !== undefined) {
      const row = absRow ? r : r + rows;
      if (row < 1 || row > MAX_ROW) return ErrValue.REF;
      text += (absRow ? '$' : '') + row;
    }
  }
  return text;
}

/**
 * The shared formulas of one sheet. Excel writes a filled formula once, on its
 * master cell, and the other cells only name its index. Each gets the text of
 * the master with the relative references moved by its distance from it.
 *
 * `relocateFormula` does the same for a paste, but leaves references to other
 * sheets where they are, and does not take whole columns and rows.
 */
export class SharedFormulas {
  private readonly current = new Map<string, Master>();
  private readonly first = new Map<string, Master>();

  /**
   * `budget` is the text all sheets may write: a small file can repeat one
   * long formula in a million cells.
   */
  constructor(private readonly budget: { chars: number }) {}

  /**
   * Adds the formula of a cell that carries its text. An index can be used
   * again by a later master, which has a range; without one the cell just
   * repeats a formula that is already known.
   */
  define(si: string, ref: Ref, formula: string, hasRange: boolean): void {
    if (!hasRange && this.current.has(si)) return;
    const master = { ref, formula };
    this.current.set(si, master);
    if (!this.first.has(si)) this.first.set(si, master);
  }

  /** The formula of a cell that only names an index, by the last master. */
  expand(si: string | null, ref: Ref): string | undefined {
    return this.move(this.current.get(si ?? ''), ref);
  }

  /** The same for a cell that came before every master of its index. */
  expandFirst(si: string | null, ref: Ref): string | undefined {
    return this.move(this.first.get(si ?? ''), ref);
  }

  private move(master: Master | undefined, ref: Ref): string | undefined {
    if (!master) return undefined;
    if (this.budget.chars < master.formula.length) {
      // Spent for good, so that no cell falls back to a shorter, wrong master.
      this.budget.chars = 0;
      return undefined;
    }
    master.parts ??= parseParts(master.formula);
    const rows = ref.r - master.ref.r;
    const columns = ref.c - master.ref.c;
    let formula = '';
    for (const part of master.parts) {
      formula +=
        typeof part === 'string' ? part : moveReference(part, rows, columns);
    }
    this.budget.chars -= formula.length;
    return formula;
  }
}
