import {
  documentRoute,
  type DocumentRouteType,
} from "@wafflebase/core/document-link";
import { formatDistanceToNow } from "date-fns";

import type { DateDisplayFormat } from "@/lib/date-format-preference";
import { splitMatches } from "@/lib/search-matches";
import type { Document, DocumentType, Folder } from "@/types/documents";

/**
 * Pure search/sort helpers for the documents list. Extracted from the table
 * component so the filtering and ordering rules can be unit-tested without a
 * DOM.
 */

/**
 * Whether a document matches the free-text search box, by title
 * (NFC-normalized, case-insensitive). Empty query matches everything.
 * Filtering by document type is handled separately by the type menu, so a
 * title search stays precise instead of flooding on type-name collisions.
 */
export function matchesSearch(
  doc: Pick<Document, "title">,
  query: string,
): boolean {
  const search = query.normalize("NFC").toLowerCase().trim();
  if (!search) return true;
  const title = String(doc.title ?? "")
    .normalize("NFC")
    .toLowerCase();
  return title.includes(search);
}

/**
 * `title` split around each occurrence of `query` for highlighting: the
 * odd-indexed parts are the matches. Both sides are NFC so a title stored
 * decomposed (a macOS file name) still shows the match the server found.
 */
export function titleMatchParts(title: string, query: string): string[] {
  return splitMatches(
    String(title ?? "").normalize("NFC"),
    query.normalize("NFC"),
  );
}

/**
 * A folder path short enough for one line: deep paths keep the root and
 * the two nearest folders, since the end of the path is what tells
 * results apart and plain truncation would cut exactly that.
 */
export function locationLabel(names: readonly string[]): string {
  if (names.length <= 4) return names.join(" / ");
  return [names[0], "…", ...names.slice(-2)].join(" / ");
}

/**
 * The ids of `rootId` and every folder under it — the folders a search
 * narrowed to "In <folder>" covers. Cycle-safe like `folderPath`.
 */
export function folderSubtreeIds(
  folders: readonly Folder[],
  rootId: string,
): Set<string> {
  const children = new Map<string, string[]>();
  for (const f of folders) {
    if (!f.parentId) continue;
    const list = children.get(f.parentId) ?? [];
    list.push(f.id);
    children.set(f.parentId, list);
  }
  const ids = new Set<string>([rootId]);
  const stack = [rootId];
  while (stack.length > 0) {
    for (const child of children.get(stack.pop()!) ?? []) {
      if (ids.has(child)) continue;
      ids.add(child);
      stack.push(child);
    }
  }
  return ids;
}

/**
 * Whether a document passes the active type filter. An empty selection
 * means "all types".
 */
export function matchesTypes(
  doc: Pick<Document, "type">,
  types: ReadonlySet<DocumentType>,
): boolean {
  return types.size === 0 || types.has(doc.type);
}

/**
 * The value used for the "Last modified" column: Yorkie's `updatedAt`,
 * falling back to `createdAt` when the server had no Yorkie record.
 */
export function lastModified(
  doc: Pick<Document, "updatedAt" | "createdAt">,
): string {
  return doc.updatedAt ?? doc.createdAt;
}

/**
 * Compare two ISO date strings chronologically. Undefined/empty/unparseable
 * values sort oldest, and the comparator always returns a real number so the
 * sort stays stable even on malformed input.
 */
export function compareDates(
  a: string | undefined,
  b: string | undefined,
): number {
  return toEpoch(a) - toEpoch(b);
}

function toEpoch(value: string | undefined): number {
  if (!value) return 0;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? 0 : ms;
}

/**
 * Render a relative timestamp (e.g. "3 days ago"). Guards against invalid or
 * missing dates — `formatDistanceToNow` throws a RangeError on an invalid
 * Date, which would blank the whole list — returning an em dash instead.
 */
export function formatRelativeTime(value: string | undefined): string {
  const date = parseDate(value);
  if (!date) return NO_DATE;
  return formatDistanceToNow(date, { includeSeconds: true, addSuffix: true });
}

/** The placeholder shown for a missing or unparseable date. */
export const NO_DATE = "—";

/**
 * Parse an ISO date string, returning null for missing or unparseable input.
 * Both `formatDistanceToNow` and `Intl.DateTimeFormat` throw a RangeError on
 * an invalid Date, and one malformed row must not blank the whole list.
 */
function parseDate(value: string | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Render an absolute calendar date in the user's locale, e.g. "Jul 25, 2026"
 * — or "Jul 25" when the date falls in the current calendar year, since the
 * year is then just noise in a list of mostly-recent documents.
 *
 * The locale is left to the runtime (`undefined`), which resolves to the
 * browser's locale. The app has no language setting of its own, so that *is*
 * the user's locale; if one is ever added, this is the single place to thread
 * it through.
 *
 * `now` is injectable so the year-omission rule is testable without
 * depending on the wall clock.
 */
export function formatExactDate(
  value: string | undefined,
  now: Date = new Date(),
): string {
  const date = parseDate(value);
  if (!date) return NO_DATE;
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  }).format(date);
}

/**
 * Render the full localized date *and* time, e.g. "Jul 25, 2026, 3:30 PM".
 * Used as the tooltip on every date cell so the exact timestamp is reachable
 * whichever display format is active.
 */
export function formatFullDateTime(value: string | undefined): string {
  const date = parseDate(value);
  if (!date) return NO_DATE;
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

/**
 * Render a date cell's visible text for the user's chosen display format.
 * Purely presentational — sorting always compares the raw values through
 * `compareDates`, so the order never depends on the format.
 */
export function formatListDate(
  value: string | undefined,
  format: DateDisplayFormat,
  now?: Date,
): string {
  return format === "exact"
    ? formatExactDate(value, now)
    : formatRelativeTime(value);
}

/**
 * Maps a document to its editor/viewer route by type. The type → letter
 * table is `@wafflebase/core/document-link`'s, which the chat's link
 * grammar on both ends is built from; `satisfies DocumentRouteType` makes a
 * new type without a route a compile error rather than a sheet link. A
 * missing type (older rows), or one the server knows and this build does
 * not, opens as a sheet, the original document type.
 *
 * Looked up through `documentRoute`, which reads only the table's own keys:
 * `type` reaches here from the wire (a chat ref's is a plain string), and a
 * bare index would answer `"constructor"` with `Object`'s function.
 */
export function getDocumentPath(doc: {
  id: number | string;
  type?: DocumentType;
}): string {
  const type = (doc.type ?? "sheet") satisfies DocumentRouteType;
  return `/${documentRoute(type) ?? "s"}/${doc.id}`;
}

/**
 * Whether this document's content is a stored blob rather than a CRDT — the
 * types that have a `fileId`, can be downloaded, and open at `/f/:id`.
 * Mirrors `isBlobBacked` in the backend's document-file-id.util.ts.
 */
export function isBlobBacked(type: DocumentType | undefined): boolean {
  return type === "pdf" || type === "image" || type === "file";
}
