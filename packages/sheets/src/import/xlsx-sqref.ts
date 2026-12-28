import { parseRef, toRange } from '../model/core/coordinates';
import type { Range } from '../model/core/types';

const RangeRef = /^\$?[A-Z]{1,3}\$?[1-9]\d{0,6}(?::\$?[A-Z]{1,3}\$?[1-9]\d{0,6})?$/;

/**
 * The ranges of a `ref` or `sqref`, which a space separates. Undefined when it
 * names none or one of them is not a block of cells.
 */
export function parseSqref(sqref: string): Range[] | undefined {
  const parts = sqref.split(/\s+/).filter(Boolean);
  if (parts.length === 0 || !parts.every((part) => RangeRef.test(part))) {
    return undefined;
  }
  return parts.map((part) => {
    const [from, to = from] = part.split(':').map(parseRef);
    return toRange(from, to);
  });
}
