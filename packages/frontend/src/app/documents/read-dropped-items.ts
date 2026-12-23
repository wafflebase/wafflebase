import {
  MAX_DROP_ENTRIES,
  type DroppedFolder,
  type DroppedItems,
} from './dropped-tree';

/**
 * A drop, taken out of its `DataTransfer` while the event is still being
 * dispatched. Browsers empty `DataTransferItemList` once the handler returns,
 * so anything read after an `await` must come from this snapshot.
 *
 * `entries` is the folder-aware path (Chrome, Edge, Firefox, Safari all
 * expose `webkitGetAsEntry`); `files` is the flat fallback, which cannot see
 * inside folders.
 */
export type CapturedDrop = { entries: FileSystemEntry[] } | { files: File[] };

/** OS bookkeeping files nobody means to upload. */
const JUNK_NAMES = new Set(['Thumbs.db', 'desktop.ini']);

function isSkipped(name: string): boolean {
  return name.startsWith('.') || JUNK_NAMES.has(name);
}

/**
 * Sync part: MUST be called inside the drop handler before any await (the
 * DataTransferItemList empties after the event). Returns a thunk-free
 * snapshot; then call readDroppedItems on it.
 */
export function captureDrop(dt: DataTransfer | null | undefined): CapturedDrop {
  if (!dt) return { files: [] };
  const items = dt.items ? Array.from(dt.items) : [];
  if (items.length > 0 && typeof items[0].webkitGetAsEntry === 'function') {
    const entries: FileSystemEntry[] = [];
    for (const item of items) {
      if (item.kind !== 'file') continue;
      const entry = item.webkitGetAsEntry();
      if (entry) entries.push(entry);
    }
    if (entries.length > 0) return { entries };
  }
  // No entries API: a dropped folder still appears here as a pseudo-file.
  // It is kept rather than guessed at (any size/type test also matches real
  // extensionless files); the queue then fails it visibly, never silently.
  return { files: Array.from(dt.files ?? []) };
}

/** Resolves to null on a read error, including one thrown synchronously. */
function readFile(entry: FileSystemFileEntry): Promise<File | null> {
  return new Promise<File | null>((resolve) => {
    entry.file(resolve, () => resolve(null));
  }).catch(() => null);
}

function readBatch(
  reader: FileSystemDirectoryReader,
): Promise<FileSystemEntry[]> {
  return new Promise((resolve, reject) => {
    reader.readEntries(resolve, reject);
  });
}

/**
 * `readEntries` hands back at most 100 entries per call in Chrome, so it is
 * called until it returns an empty batch. A read error keeps what was read
 * so far rather than losing the whole folder, and reports it incomplete.
 */
async function readAllEntries(
  dir: FileSystemDirectoryEntry,
  budget: number,
): Promise<{ children: FileSystemEntry[]; complete: boolean }> {
  const reader = dir.createReader();
  const children: FileSystemEntry[] = [];
  let counted = 0;
  for (;;) {
    // Past the budget the caller refuses the drop anyway, so stop listing:
    // one folder with a million children must not be enumerated in full.
    if (counted > budget) return { children, complete: true };
    let batch: FileSystemEntry[];
    try {
      batch = await readBatch(reader);
    } catch {
      return { children, complete: false };
    }
    if (batch.length === 0) return { children, complete: true };
    children.push(...batch);
    counted += batch.filter((e) => !isSkipped(e.name)).length;
  }
}

const byName = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name);

/** Thrown to unwind the walk once the drop has used up its entry budget. */
class OverLimit extends Error {}

interface WalkState {
  entries: number;
  unreadable: number;
}

/**
 * Reads a set of sibling entries into the same shape as a folder's body.
 * Every file and folder spends one unit of the drop's budget before it is
 * read, so a huge tree (or a symlink cycle, which looks like an endless one)
 * is refused after at most `MAX_DROP_ENTRIES` reads, not after the whole
 * thing is in memory. Hidden and OS junk entries are skipped only inside
 * folders: something the user dropped by name was meant to be uploaded.
 */
async function readEntries(
  entries: FileSystemEntry[],
  state: WalkState,
  nested: boolean,
): Promise<Pick<DroppedItems, 'files' | 'folders'>> {
  const files: File[] = [];
  const folders: DroppedFolder[] = [];
  for (const entry of entries) {
    if (nested && isSkipped(entry.name)) continue;
    if (++state.entries > MAX_DROP_ENTRIES) throw new OverLimit();
    if (entry.isFile) {
      const file = await readFile(entry as FileSystemFileEntry);
      if (file) files.push(file);
      else state.unreadable++;
    } else if (entry.isDirectory) {
      const { children, complete } = await readAllEntries(
        entry as FileSystemDirectoryEntry,
        MAX_DROP_ENTRIES - state.entries,
      );
      if (!complete) state.unreadable++;
      folders.push({
        name: entry.name,
        ...(await readEntries(children, state, true)),
      });
    }
  }
  files.sort(byName);
  folders.sort(byName);
  return { files, folders };
}

/**
 * Walks a captured drop into a folder tree. A file or folder that fails to
 * read is counted in `unreadable` rather than cancelling the rest, so the
 * caller can say what was left out.
 */
export async function readDroppedItems(
  captured: CapturedDrop,
): Promise<DroppedItems> {
  if ('files' in captured) {
    const overLimit = captured.files.length > MAX_DROP_ENTRIES;
    return {
      files: overLimit ? [] : captured.files,
      folders: [],
      unreadable: 0,
      overLimit,
    };
  }
  const state: WalkState = { entries: 0, unreadable: 0 };
  try {
    const tree = await readEntries(captured.entries, state, false);
    return { ...tree, unreadable: state.unreadable, overLimit: false };
  } catch (err) {
    if (!(err instanceof OverLimit)) throw err;
    return { files: [], folders: [], unreadable: 0, overLimit: true };
  }
}
