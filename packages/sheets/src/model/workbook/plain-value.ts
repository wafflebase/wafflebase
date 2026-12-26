import { safeWorksheetRecordEntries } from './worksheet-record';

/**
 * A deep copy of `value` made of plain objects and arrays. One read from the
 * document is a proxy, and assigning that under another key would store its
 * JSON as a string. An array of the document fails `Array.isArray` but can be
 * iterated, which no object can. Fields that are `undefined` are left out,
 * since the document would store them as `null`.
 */
export function toPlainValue<T>(value: T): T {
  if (typeof value !== 'object' || value === null) return value;
  const { [Symbol.iterator]: iterate } = value as Partial<Iterable<unknown>>;
  if (typeof iterate === 'function') {
    return Array.from(value as unknown as Iterable<unknown>, toPlainValue) as T;
  }
  return Object.fromEntries(
    safeWorksheetRecordEntries(value as Record<string, unknown>)
      .filter(([, child]) => child !== undefined)
      .map(([key, child]) => [key, toPlainValue(child)]),
  ) as T;
}
