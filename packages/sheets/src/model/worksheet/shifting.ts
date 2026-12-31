import { ErrValue, extractTokens } from '../../formula/formula';
import { isUnboundedRange, parseARef, parseColumnLabel, parseRef, toASref, toColumnLabel, toSref } from '../core/coordinates';
import { ARef, Axis, Cell, Grid, Ref, Sref } from '../core/types';

/**
 * `remapIndex` maps an old 1-based index to its new position after moving
 * `count` items starting at `src` to before `dst`.
 *
 * - Items in [src, src+count) → destination block
 * - Items between shift forward or backward to fill the gap
 * - Items outside the affected range are unchanged
 */
export function remapIndex(
  i: number,
  src: number,
  count: number,
  dst: number,
): number {
  const srcEnd = src + count;

  if (dst <= src) {
    // Moving backward: source block goes to dst, items in [dst, src) shift forward
    if (i >= src && i < srcEnd) {
      return dst + (i - src);
    }
    if (i >= dst && i < src) {
      return i + count;
    }
    return i;
  }

  // Moving forward: source block goes to dst-count, items in [srcEnd, dst) shift backward
  if (i >= src && i < srcEnd) {
    return dst - count + (i - src);
  }
  if (i >= srcEnd && i < dst) {
    return i - count;
  }
  return i;
}

/**
 * `moveRef` remaps a Ref using `remapIndex` for the given axis.
 */
export function moveRef(
  ref: Ref,
  axis: Axis,
  src: number,
  count: number,
  dst: number,
): Ref {
  if (axis === 'row') {
    return { r: remapIndex(ref.r, src, count, dst), c: ref.c };
  }
  return { r: ref.r, c: remapIndex(ref.c, src, count, dst) };
}

/**
 * `rewriteReferences` puts every row and column number of the references in a
 * formula through `map`, and keeps the `$` markers. A whole column (`A:A`), a
 * whole row (`1:1`) or an open end (`A2:A`) has only one of the two. A `null`
 * makes the whole reference `#REF!`. References to other sheets stay as they are.
 */
function rewriteReferences(
  formula: string,
  map: (axis: Axis, index: number, isAbsolute: boolean) => number | null,
): string {
  const rewrite = (endpoint: string): string | null => {
    const [, column, row] = /^(\$?[A-Za-z]+)?(\$?\d+)?$/.exec(endpoint)!;
    let result = '';
    for (const [axis, part] of [['column', column], ['row', row]] as const) {
      if (!part) continue;
      const mark = part.startsWith('$') ? '$' : '';
      const text = part.slice(mark.length);
      const index = map(
        axis,
        axis === 'row' ? Number(text) : parseColumnLabel(text.toUpperCase()),
        mark !== '',
      );
      if (index === null) return null;
      result += mark + (axis === 'row' ? index : toColumnLabel(index));
    }
    return result;
  };

  let result = '=';
  for (const { type, text } of extractTokens(formula)) {
    if (type !== 'REFERENCE' || text.includes('!')) {
      result += text;
      continue;
    }
    const endpoints = text.split(':').map(rewrite);
    result += endpoints.includes(null) ? ErrValue.REF : endpoints.join(':');
  }
  return result;
}

/**
 * `moveFormula` remaps all cell references in a formula string
 * after moving `count` rows/columns from `src` to before `dst`.
 */
export function moveFormula(
  formula: string,
  axis: Axis,
  src: number,
  count: number,
  dst: number,
): string {
  return rewriteReferences(formula, (at, i) =>
    at === axis ? remapIndex(i, src, count, dst) : i,
  );
}

/**
 * `moveGrid` remaps all cell keys and their formulas after moving
 * `count` rows/columns from `src` to before `dst`.
 */
export function moveGrid(
  grid: Grid,
  axis: Axis,
  src: number,
  count: number,
  dst: number,
): Grid {
  const newGrid: Grid = new Map();

  for (const [sref, cell] of grid) {
    const ref = parseRef(sref);
    const newRef = moveRef(ref, axis, src, count, dst);
    const newSref = toSref(newRef);

    let newCell: Cell;
    if (cell.f) {
      newCell = {
        ...cell,
        f: moveFormula(cell.f, axis, src, count, dst),
      };
    } else {
      newCell = { ...cell };
    }

    newGrid.set(newSref, newCell);
  }

  return newGrid;
}

/**
 * `moveDimensionMap` remaps dimension size keys after moving
 * `count` items from `src` to before `dst`.
 */
export function moveDimensionMap<T = number>(
  map: Map<number, T>,
  src: number,
  count: number,
  dst: number,
): Map<number, T> {
  const newMap = new Map<number, T>();

  for (const [i, size] of map) {
    newMap.set(remapIndex(i, src, count, dst), size);
  }

  return newMap;
}

/**
 * `relocateFormula` adjusts all cell references in a formula by the given
 * row and column deltas. Used when copy-pasting formulas to a new location.
 * Returns a formula with `#REF!` if any reference goes below row 1 or column 1.
 */
export function relocateFormula(
  formula: string,
  deltaRow: number,
  deltaCol: number,
): string {
  return rewriteReferences(formula, (axis, i, isAbsolute) => {
    if (isAbsolute) return i;
    const moved = i + (axis === 'row' ? deltaRow : deltaCol);
    return moved < 1 ? null : moved;
  });
}

/**
 * `applyAbsMarkers` copies the absolute markers from an ARef onto a plain Sref.
 */
function applyAbsMarkers(aref: ARef, sref: Sref): Sref {
  const parsed = parseRef(sref);
  return toASref({
    ...parsed,
    ...(aref.absCol ? { absCol: true } : {}),
    ...(aref.absRow ? { absRow: true } : {}),
  });
}

/**
 * `redirectFormula` rewrites cell references in a formula using an explicit
 * old->new mapping. Used when cut-pasting cells so that other formulas
 * pointing at the moved cells are updated to the new locations.
 *
 * Range references (e.g. `A1:B3`) are only redirected when both endpoints
 * appear in the map. Cross-sheet references are never redirected.
 */
export function redirectFormula(
  formula: string,
  refMap: Map<Sref, Sref>,
): string {
  const tokens = extractTokens(formula);

  let result = '=';
  for (const token of tokens) {
    if (token.type === 'REFERENCE') {
      const text = token.text;
      if (text.includes('!')) {
        // Cross-sheet ref — don't redirect
        result += text;
      } else if (isUnboundedRange(text)) {
        // Only some of its cells move, so it stays.
        result += text;
      } else if (text.includes(':')) {
        const [startStr, endStr] = text.split(':');
        const startARef = parseARef(startStr.toUpperCase());
        const endARef = parseARef(endStr.toUpperCase());
        const startSref = toSref(startARef);
        const endSref = toSref(endARef);
        const newStart = refMap.get(startSref);
        const newEnd = refMap.get(endSref);
        if (newStart && newEnd) {
          result += applyAbsMarkers(startARef, newStart) + ':' + applyAbsMarkers(endARef, newEnd);
        } else {
          result += text;
        }
      } else {
        const aref = parseARef(text.toUpperCase());
        const sref = toSref(aref);
        const newSref = refMap.get(sref);
        result += newSref ? applyAbsMarkers(aref, newSref) : text;
      }
    } else {
      result += token.text;
    }
  }

  return result;
}

/**
 * `shiftIndex` shifts a 1-based row or column number.
 * Returns `null` if it falls in a deleted zone.
 *
 * - Insert (count > 0): numbers at >= index shift by +count
 * - Delete (count < 0): numbers in [index, index+|count|) → null;
 *   numbers at >= index+|count| shift by count
 */
function shiftIndex(i: number, index: number, count: number): number | null {
  if (i < index) return i;
  if (count < 0 && i < index - count) return null;
  return i + count;
}

/**
 * `shiftRef` shifts a Ref along the given axis, as `shiftIndex` does.
 * Returns `null` if the ref falls in a deleted zone.
 */
export function shiftRef(
  ref: Ref,
  axis: Axis,
  index: number,
  count: number,
): Ref | null {
  const shifted = shiftIndex(axis === 'row' ? ref.r : ref.c, index, count);
  if (shifted === null) return null;
  return axis === 'row' ? { r: shifted, c: ref.c } : { r: ref.r, c: shifted };
}

/**
 * `shiftSref` shifts a string ref (Sref) along the given axis.
 * Returns `null` if the ref falls in a deleted zone.
 */
export function shiftSref(
  sref: Sref,
  axis: Axis,
  index: number,
  count: number,
): Sref | null {
  const aref = parseARef(sref);
  const shifted = shiftRef(aref, axis, index, count);
  if (!shifted) return null;
  return toASref({
    ...shifted,
    ...(aref.absCol ? { absCol: true } : {}),
    ...(aref.absRow ? { absRow: true } : {}),
  });
}

/**
 * `shiftFormula` shifts all cell references in a formula string.
 * Handles range refs (e.g. A1:B3) by shifting each endpoint.
 * Replaces deleted refs with #REF!.
 */
export function shiftFormula(
  formula: string,
  axis: Axis,
  index: number,
  count: number,
): string {
  // Insert/delete shifts even absolute refs (Excel behavior).
  return rewriteReferences(formula, (at, i) =>
    at === axis ? shiftIndex(i, index, count) : i,
  );
}

/**
 * `shiftDimensionMap` shifts keys in a dimension size map (row heights or column widths)
 * when rows/columns are inserted or deleted.
 * Uses the same insert/delete logic as shiftRef.
 */
export function shiftDimensionMap<T = number>(
  map: Map<number, T>,
  index: number,
  count: number,
): Map<number, T> {
  const newMap = new Map<number, T>();

  for (const [i, size] of map) {
    if (count > 0) {
      // Insert: shift keys at or after index
      if (i >= index) {
        newMap.set(i + count, size);
      } else {
        newMap.set(i, size);
      }
    } else {
      // Delete: count < 0
      const absCount = Math.abs(count);
      if (i >= index && i < index + absCount) {
        // In deleted zone — drop it
      } else if (i >= index + absCount) {
        newMap.set(i + count, size);
      } else {
        newMap.set(i, size);
      }
    }
  }

  return newMap;
}

/**
 * `shiftGrid` shifts all cells in a grid along the given axis.
 * Returns a new Map with shifted keys and updated formulas.
 */
export function shiftGrid(
  grid: Grid,
  axis: Axis,
  index: number,
  count: number,
): Grid {
  const newGrid: Grid = new Map();

  for (const [sref, cell] of grid) {
    const newSref = shiftSref(sref, axis, index, count);
    if (newSref === null) {
      // Cell is in the deleted zone — skip it
      continue;
    }

    let newCell: Cell;
    if (cell.f) {
      newCell = {
        ...cell,
        f: shiftFormula(cell.f, axis, index, count),
      };
    } else {
      newCell = { ...cell };
    }

    newGrid.set(newSref, newCell);
  }

  return newGrid;
}

/**
 * `shiftColumnLabel` shifts a column label (e.g. "B") when columns are
 * inserted or deleted. Returns `null` if the column falls in a deleted zone.
 */
export function shiftColumnLabel(
  label: string,
  index: number,
  count: number,
): string | null {
  const col = parseColumnLabel(label);
  const shifted = shiftRef({ r: 1, c: col }, 'column', index, count);
  if (!shifted) return null;
  return toColumnLabel(shifted.c);
}

/**
 * `shiftA1Range` shifts an A1-notation range string (e.g. "A1:D10") when
 * rows or columns are inserted or deleted.
 *
 * Unlike formula references (which become #REF! on partial deletion),
 * data ranges clamp to the surviving boundary so that charts/pivots
 * keep referencing as much of the original data as possible.
 *
 * Returns `null` only when the entire range is deleted.
 */
export function shiftA1Range(
  range: string,
  axis: Axis,
  index: number,
  count: number,
): string | null {
  const parts = range.split(':');
  if (parts.length !== 2) return range;

  let start = shiftRef(parseRef(parts[0]), axis, index, count);
  let end = shiftRef(parseRef(parts[1]), axis, index, count);

  if (count < 0) {
    // Clamp deleted endpoints to the deletion boundary.
    if (!start) {
      start = axis === 'row'
        ? { r: index, c: parseRef(parts[0]).c }
        : { r: parseRef(parts[0]).r, c: index };
    }
    if (!end) {
      // End was in the deleted zone — clamp to index-1.
      const orig = parseRef(parts[1]);
      const clamped = axis === 'row'
        ? { r: index - 1, c: orig.c }
        : { r: orig.r, c: index - 1 };
      // If clamped value < 1, the entire range was before/in the deleted zone.
      if ((axis === 'row' ? clamped.r : clamped.c) < 1) return null;
      end = clamped;
    }

    // After clamping, if start > end the entire range was deleted.
    const sv = axis === 'row' ? start.r : start.c;
    const ev = axis === 'row' ? end.r : end.c;
    if (sv > ev) return null;
  }

  if (!start || !end) return null;
  return toSref(start) + ':' + toSref(end);
}

/**
 * `moveColumnLabel` remaps a column label when columns are moved.
 */
export function moveColumnLabel(
  label: string,
  src: number,
  count: number,
  dst: number,
): string {
  const col = parseColumnLabel(label);
  const moved = moveRef({ r: 1, c: col }, 'column', src, count, dst);
  return toColumnLabel(moved.c);
}

/**
 * `moveA1Range` remaps an A1-notation range string when rows or columns
 * are moved.
 */
export function moveA1Range(
  range: string,
  axis: Axis,
  src: number,
  count: number,
  dst: number,
): string {
  const parts = range.split(':');
  if (parts.length !== 2) return range;

  const start = moveRef(parseRef(parts[0]), axis, src, count, dst);
  const end = moveRef(parseRef(parts[1]), axis, src, count, dst);

  // Normalize: when a move splits the range, endpoints can cross over.
  const normStart = {
    r: Math.min(start.r, end.r),
    c: Math.min(start.c, end.c),
  };
  const normEnd = {
    r: Math.max(start.r, end.r),
    c: Math.max(start.c, end.c),
  };
  return toSref(normStart) + ':' + toSref(normEnd);
}
