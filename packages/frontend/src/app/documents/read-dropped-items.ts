import type { DroppedFolder, DroppedItems } from "./dropped-tree";

/**
 * A drop, taken out of its `DataTransfer` while the event is still being
 * dispatched. Browsers empty `DataTransferItemList` once the handler returns,
 * so anything read after an `await` must come from this snapshot.
 *
 * `entries` is the folder-aware path (Chrome, Edge, Firefox, Safari all
 * expose `webkitGetAsEntry`); `files` is the flat fallback, which cannot see
 * inside folders.
 */
export type CapturedDrop =
  | { entries: FileSystemEntry[] }
  | { files: File[] };

/** OS bookkeeping files nobody means to upload. */
const JUNK_NAMES = new Set(["Thumbs.db", "desktop.ini"]);

function isSkipped(name: string): boolean {
  return name.startsWith(".") || JUNK_NAMES.has(name);
}

/**
 * Without entries a dropped folder still shows up in `dt.files` as a
 * zero-type pseudo-file whose size is a block multiple. Only names without an
 * extension are dropped, so a real extensionless empty file is the worst case
 * of a false positive.
 */
function isDirectoryPseudoFile(file: File): boolean {
  return (
    file.type === "" && file.size % 4096 === 0 && !/\.[^.]+$/.test(file.name)
  );
}

/**
 * Sync part: MUST be called inside the drop handler before any await (the
 * DataTransferItemList empties after the event). Returns a thunk-free
 * snapshot; then call readDroppedItems on it.
 */
export function captureDrop(dt: DataTransfer | null | undefined): CapturedDrop {
  if (!dt) return { files: [] };
  const items = dt.items ? Array.from(dt.items) : [];
  if (items.length > 0 && typeof items[0].webkitGetAsEntry === "function") {
    const entries: FileSystemEntry[] = [];
    for (const item of items) {
      if (item.kind !== "file") continue;
      const entry = item.webkitGetAsEntry();
      if (entry) entries.push(entry);
    }
    if (entries.length > 0) return { entries };
  }
  const files = Array.from(dt.files ?? []).filter(
    (f) => !isDirectoryPseudoFile(f),
  );
  return { files };
}

function readFile(entry: FileSystemFileEntry): Promise<File | null> {
  return new Promise((resolve) => {
    entry.file(resolve, () => resolve(null));
  });
}

function readBatch(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  return new Promise((resolve, reject) => {
    reader.readEntries(resolve, reject);
  });
}

/**
 * `readEntries` hands back at most 100 entries per call in Chrome, so it is
 * called until it returns an empty batch. A read error keeps what was read
 * so far rather than losing the whole folder.
 */
async function readAllEntries(
  dir: FileSystemDirectoryEntry,
): Promise<FileSystemEntry[]> {
  const reader = dir.createReader();
  const all: FileSystemEntry[] = [];
  for (;;) {
    let batch: FileSystemEntry[];
    try {
      batch = await readBatch(reader);
    } catch {
      break;
    }
    if (batch.length === 0) break;
    all.push(...batch);
  }
  return all;
}

const byName = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name);

/** Reads a set of sibling entries into the same shape as a folder's body. */
async function readEntries(entries: FileSystemEntry[]): Promise<DroppedItems> {
  const files: File[] = [];
  const folders: DroppedFolder[] = [];
  for (const entry of entries) {
    if (isSkipped(entry.name)) continue;
    if (entry.isFile) {
      const file = await readFile(entry as FileSystemFileEntry);
      if (file) files.push(file);
    } else if (entry.isDirectory) {
      const children = await readAllEntries(entry as FileSystemDirectoryEntry);
      folders.push({ name: entry.name, ...(await readEntries(children)) });
    }
  }
  files.sort(byName);
  folders.sort(byName);
  return { files, folders };
}

/**
 * Walks a captured drop into a folder tree. Hidden and OS junk entries are
 * left out at every level, and a file that fails to read is skipped so one
 * bad file does not cancel the rest of the drop.
 */
export async function readDroppedItems(
  captured: CapturedDrop,
): Promise<DroppedItems> {
  if ("files" in captured) {
    const files = captured.files.filter((f) => !isSkipped(f.name));
    return { files, folders: [] };
  }
  return readEntries(captured.entries);
}
