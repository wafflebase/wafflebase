import {
  listAxis,
  makeWorksheetSparse,
  outgrowsDenseAxis,
} from "@wafflebase/sheets";
import type { Document } from "@yorkie-js/sdk";
import type { SpreadsheetDocument } from "@/types/worksheet";
import type { UserPresence } from "@/types/users";

/**
 * Whether every open tab on the document can read a sparse worksheet. One that
 * predates the format reads its cells as empty, and would save that into the
 * formulas and pivots of other sheets. API clients publish no user, and only
 * their writes to the worksheet itself matter, which fail.
 */
function peersReadSparse(
  doc: Document<SpreadsheetDocument, UserPresence>,
): boolean {
  return doc
    .getOthersPresences()
    .every(
      ({ presence }) =>
        presence?.username === undefined || presence.readsSparseAxis === true,
    );
}

/**
 * Prepares a worksheet for a write to `row` or `col`. When that lands too far
 * below its order to list every row on the way, the worksheet becomes sparse.
 * A change of its own, ahead of the write, so that the write can be undone and
 * the switch cannot. While a peer cannot read the format, every row is listed
 * as before, however slow.
 */
export function makeRoomFor(
  doc: Document<SpreadsheetDocument, UserPresence>,
  tabId: string,
  row: number,
  col: number,
): void {
  const ws = doc.getRoot().sheets?.[tabId];
  if (
    !ws ||
    (!outgrowsDenseAxis(ws, "row", row) &&
      !outgrowsDenseAxis(ws, "column", col))
  ) {
    return;
  }
  const sparse = peersReadSparse(doc);
  doc.update((root) => {
    const target = root.sheets[tabId];
    if (sparse) {
      makeWorksheetSparse(target);
    } else {
      listAxis(target, "row", row);
      listAxis(target, "column", col);
    }
  });
}
