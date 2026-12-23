import type { DroppedFolder } from "./dropped-tree";

/** Injected so the walk can be tested without the network or upload queue. */
export interface UploadFolderTreeDeps {
  createFolder: (
    workspaceId: string,
    payload: { name: string; parentId: string | null },
  ) => Promise<{ id: string }>;
  enqueue: (
    files: File[],
    workspaceId: string,
    folderId: string | null,
  ) => void;
}

export interface UploadFolderTreeResult {
  foldersCreated: number;
  filesEnqueued: number;
  /**
   * Names (slash-joined path from the dropped root, e.g. "Q4/raw") of
   * folders that could not be created; their subtrees were skipped.
   */
  failedFolders: string[];
  /** Files that were not queued: under failed folders, or rejected by enqueue. */
  skippedFiles: number;
}

/**
 * Caps in-flight folder creations across the whole tree, so a wide drop
 * does not fire hundreds of POSTs at once.
 */
const MAX_CONCURRENT_CREATES = 4;

function countFiles(folder: DroppedFolder): number {
  return folder.folders.reduce((n, c) => n + countFiles(c), folder.files.length);
}

function createLimiter(limit: number) {
  let active = 0;
  const waiting: Array<() => void> = [];
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (active >= limit) {
      await new Promise<void>((resolve) => waiting.push(resolve));
    } else {
      active++;
    }
    try {
      return await task();
    } finally {
      // Hand the slot straight to the next waiter so `active` never dips
      // and lets an unrelated caller jump the queue.
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  };
}

/**
 * Recreates dropped folders under `parentId` and queues each folder's
 * files as soon as that folder exists, so uploads start while deeper
 * levels are still being created. A folder that fails to create takes
 * its subtree with it (there is no parent to put it in), but the rest of
 * the drop carries on; failures are reported, never thrown, so the caller
 * can summarise them in one toast.
 */
export async function uploadFolderTree(
  folders: DroppedFolder[],
  workspaceId: string,
  parentId: string | null,
  deps: UploadFolderTreeDeps,
): Promise<UploadFolderTreeResult> {
  const result: UploadFolderTreeResult = {
    foldersCreated: 0,
    filesEnqueued: 0,
    failedFolders: [],
    skippedFiles: 0,
  };
  const limit = createLimiter(MAX_CONCURRENT_CREATES);

  const visit = async (
    folder: DroppedFolder,
    parent: string | null,
    path: string,
  ): Promise<void> => {
    let id: string;
    try {
      ({ id } = await limit(() =>
        deps.createFolder(workspaceId, { name: folder.name, parentId: parent }),
      ));
    } catch {
      result.failedFolders.push(path);
      result.skippedFiles += countFiles(folder);
      return;
    }
    result.foldersCreated++;
    if (folder.files.length > 0) {
      try {
        deps.enqueue(folder.files, workspaceId, id);
        result.filesEnqueued += folder.files.length;
      } catch {
        result.skippedFiles += folder.files.length;
      }
    }
    await Promise.all(
      folder.folders.map((child) => visit(child, id, `${path}/${child.name}`)),
    );
  };

  await Promise.all(folders.map((f) => visit(f, parentId, f.name)));
  return result;
}
