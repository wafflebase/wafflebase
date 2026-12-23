/**
 * What a whole-window drop delivered, after any dropped folders were walked.
 * Loose `files` land in the folder being viewed; each `DroppedFolder` is
 * recreated there with its contents.
 */
export interface DroppedItems {
  files: File[];
  folders: DroppedFolder[];
}

export interface DroppedFolder {
  name: string;
  files: File[];
  folders: DroppedFolder[];
}

/** The most files one drop may bring in; a larger drop is refused whole. */
export const MAX_FOLDER_DROP_FILES = 500;

/** Every file in the drop, loose and nested. */
export function countDroppedFiles(items: DroppedItems): number {
  const inFolder = (f: DroppedFolder): number =>
    f.files.length + f.folders.reduce((n, c) => n + inFolder(c), 0);
  return items.files.length + items.folders.reduce((n, f) => n + inFolder(f), 0);
}
