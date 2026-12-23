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
  /** Waits out a 429 backoff; injectable so tests need not wait. */
  sleep?: (ms: number) => Promise<void>;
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
 * Caps in-flight folder creations, so a wide drop does not fire hundreds of
 * POSTs at once. Shared by every drop in the tab (see `createLimit`).
 */
const MAX_CONCURRENT_CREATES = 4;

/**
 * Folder creates share the API's global rate-limit bucket with the uploads
 * the same drop starts, so a 429 is expected on a big drop. It is retried
 * like the upload queue does (Retry-After, else 1s doubling to 15s) rather
 * than abandoning the folder's whole subtree.
 */
const MAX_RATE_RETRIES = 6;

function rateLimitBackoffMs(err: unknown, attempt: number): number | null {
  const status = (err as { status?: number } | null | undefined)?.status;
  if (status !== 429) return null;
  const retryAfter = (err as { retryAfterMs?: number }).retryAfterMs;
  if (typeof retryAfter === "number" && retryAfter >= 0) return retryAfter;
  return Math.min(1000 * 2 ** attempt, 15000);
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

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

/** One limiter for the tab, so overlapping drops still share the cap. */
const createLimit = createLimiter(MAX_CONCURRENT_CREATES);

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
  const sleep = deps.sleep ?? defaultSleep;
  const create = async (name: string, parent: string | null) => {
    for (let attempt = 0; ; attempt++) {
      try {
        // Only the request holds a slot: a backoff must not starve others.
        return await createLimit(() =>
          deps.createFolder(workspaceId, { name, parentId: parent }),
        );
      } catch (err) {
        const wait = rateLimitBackoffMs(err, attempt);
        if (wait === null || attempt >= MAX_RATE_RETRIES) throw err;
        await sleep(wait);
      }
    }
  };

  const visit = async (
    folder: DroppedFolder,
    parent: string | null,
    path: string,
  ): Promise<void> => {
    let id: string;
    try {
      ({ id } = await create(folder.name, parent));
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
