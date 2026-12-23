/**
 * What a whole-window drop delivered, after any dropped folders were walked.
 * Loose `files` land in the folder being viewed; each `DroppedFolder` is
 * recreated there with its contents.
 */
export interface DroppedItems {
  files: File[];
  folders: DroppedFolder[];
  /** Files or folders the browser failed to read; they are not in the tree. */
  unreadable: number;
  /**
   * The drop holds more than `MAX_DROP_ENTRIES` files and folders. The walk
   * stopped there, so the tree is partial and must not be uploaded.
   */
  overLimit: boolean;
}

export interface DroppedFolder {
  name: string;
  files: File[];
  folders: DroppedFolder[];
}

/**
 * The most files and folders one drop may bring in; a larger drop is refused
 * whole. Folders count too: each one is a request of its own, and the walk
 * stops at this budget, which is also what bounds a symlink cycle.
 */
export const MAX_DROP_ENTRIES = 500;
