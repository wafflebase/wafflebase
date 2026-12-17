import type { Folder } from "@/types/documents";
import { locationLabel } from "@/app/documents/document-list-utils";
import { analyticsMessages } from "./messages";

/**
 * Where a document sits, as the documents search shows it ("Home / A / B").
 * The root reads as Home; a folder this list does not know (not loaded yet,
 * or just moved) reads as an em dash rather than a wrong path.
 */
export function folderLabel(
  folders: readonly Folder[] | undefined,
  folderId: string | null,
): string {
  // The workspace root, as the documents list's breadcrumb names it.
  const rootLabel = analyticsMessages().home;
  if (!folderId) return rootLabel;
  // The walk `folder-path.ts` does, repeated here on purpose: importing it
  // would give that module a second lazy importer, and Rollup would hoist
  // it into a chunk of its own (the build sits at its chunk-count cap).
  const byId = new Map((folders ?? []).map((f) => [f.id, f]));
  const names: string[] = [];
  const seen = new Set<string>();
  let cursor: string | null = folderId;
  while (cursor && !seen.has(cursor)) {
    const folder = byId.get(cursor);
    // A folder this list does not know: no path rather than a wrong one.
    if (!folder) return "—";
    seen.add(cursor);
    names.unshift(folder.name);
    cursor = folder.parentId;
  }
  return locationLabel([rootLabel, ...names]);
}
