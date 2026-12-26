import type { NoteViewMode } from "@wafflebase/notes";

/**
 * The mode a phone opens a note in. Reading comes first there: a note with
 * text opens on its preview, and an empty one, with nothing to read, on the
 * source. A mode stored in this browser wins when a phone can show it; Split,
 * the default when nothing is stored, it cannot.
 */
export function openingPhoneMode(
  stored: NoteViewMode,
  isEmpty: boolean,
): NoteViewMode {
  if (stored !== "both") return stored;
  return isEmpty ? "edit" : "view";
}

/** Whether the note in `root` has no text yet. */
export function isEmptyNote(root: { content?: unknown } | undefined): boolean {
  return String(root?.content ?? "").trim() === "";
}
