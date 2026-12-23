// @vitest-environment dom-free
import { describe, expect, it } from "vitest";

import {
  captureDrop,
  readDroppedItems,
} from "@/app/documents/read-dropped-items";
import type { DroppedItems } from "@/app/documents/dropped-tree";

type FakeEntry = FileSystemEntry;

function fileEntry(name: string, opts: { fail?: boolean } = {}): FakeEntry {
  return {
    name,
    isFile: true,
    isDirectory: false,
    file(success: (f: File) => void, error?: (e: Error) => void) {
      if (opts.fail) error?.(new Error("unreadable"));
      else success(new File([name], name, { type: "text/plain" }));
    },
  } as unknown as FakeEntry;
}

/** A directory whose reader hands out children `batchSize` at a time. */
function dirEntry(
  name: string,
  children: FakeEntry[],
  opts: { batchSize?: number; failAfter?: number } = {},
): FakeEntry {
  const batchSize = opts.batchSize ?? 100;
  return {
    name,
    isFile: false,
    isDirectory: true,
    createReader() {
      let offset = 0;
      let calls = 0;
      return {
        readEntries(
          success: (e: FakeEntry[]) => void,
          error?: (e: Error) => void,
        ) {
          if (opts.failAfter !== undefined && calls >= opts.failAfter) {
            error?.(new Error("read failed"));
            return;
          }
          calls += 1;
          const batch = children.slice(offset, offset + batchSize);
          offset += batch.length;
          success(batch);
        },
      };
    },
  } as unknown as FakeEntry;
}

function fakeDataTransfer(entries: FakeEntry[]): DataTransfer {
  const items = entries.map((e) => ({
    kind: "file",
    webkitGetAsEntry: () => e,
  }));
  return { items, files: [] } as unknown as DataTransfer;
}

async function readTree(entries: FakeEntry[]): Promise<DroppedItems> {
  return readDroppedItems(captureDrop(fakeDataTransfer(entries)));
}

/** Names-only view of a tree, for readable assertions. */
type Shape = { files: string[]; folders: Record<string, Shape> };
function shape(items: DroppedItems): Shape {
  return {
    files: items.files.map((f) => f.name),
    folders: Object.fromEntries(items.folders.map((f) => [f.name, shape(f)])),
  };
}

describe("readDroppedItems", () => {
  it("walks a nested tree, sorted by name", async () => {
    const tree = await readTree([
      dirEntry("Project", [
        fileEntry("b.txt"),
        dirEntry("sub", [fileEntry("deep.md"), dirEntry("empty", [])]),
        fileEntry("a.txt"),
      ]),
    ]);
    expect(shape(tree)).toEqual({
      files: [],
      folders: {
        Project: {
          files: ["a.txt", "b.txt"],
          folders: {
            sub: {
              files: ["deep.md"],
              folders: { empty: { files: [], folders: {} } },
            },
          },
        },
      },
    });
    expect(tree.folders[0].folders.map((f) => f.name)).toEqual(["sub"]);
  });

  it("keeps calling readEntries past the 100-entry batch limit", async () => {
    const children = Array.from({ length: 250 }, (_, i) =>
      fileEntry(`f${String(i).padStart(3, "0")}.txt`),
    );
    const tree = await readTree([dirEntry("Big", children)]);
    const files = tree.folders[0].files.map((f) => f.name);
    expect(files).toHaveLength(250);
    expect(files[0]).toBe("f000.txt");
    expect(files[249]).toBe("f249.txt");
  });

  it("skips hidden and OS junk entries at every level", async () => {
    const tree = await readTree([
      fileEntry(".DS_Store"),
      dirEntry(".git", [fileEntry("HEAD")]),
      fileEntry("keep.txt"),
      dirEntry("Photos", [
        fileEntry("Thumbs.db"),
        fileEntry("desktop.ini"),
        fileEntry(".hidden"),
        dirEntry(".cache", [fileEntry("x")]),
        fileEntry("cat.png"),
      ]),
    ]);
    expect(shape(tree)).toEqual({
      files: ["keep.txt"],
      folders: { Photos: { files: ["cat.png"], folders: {} } },
    });
  });

  it("skips a file that fails to read", async () => {
    const tree = await readTree([
      dirEntry("Docs", [fileEntry("ok.txt"), fileEntry("bad.txt", { fail: true })]),
    ]);
    expect(shape(tree).folders.Docs.files).toEqual(["ok.txt"]);
  });

  it("keeps what was read when a directory read fails midway", async () => {
    const children = Array.from({ length: 150 }, (_, i) =>
      fileEntry(`f${String(i).padStart(3, "0")}.txt`),
    );
    const tree = await readTree([
      dirEntry("Partial", children, { failAfter: 1 }),
    ]);
    expect(tree.folders[0].files).toHaveLength(100);
  });

  it("separates loose files from folders", async () => {
    const tree = await readTree([
      fileEntry("z.txt"),
      dirEntry("B", [fileEntry("b1.txt")]),
      fileEntry("a.txt"),
      dirEntry("A", [fileEntry("a1.txt")]),
    ]);
    expect(shape(tree)).toEqual({
      files: ["a.txt", "z.txt"],
      folders: {
        A: { files: ["a1.txt"], folders: {} },
        B: { files: ["b1.txt"], folders: {} },
      },
    });
    expect(tree.folders.map((f) => f.name)).toEqual(["A", "B"]);
  });
});

describe("captureDrop", () => {
  it("ignores non-file items and null entries", () => {
    const entry = fileEntry("a.txt");
    const dt = {
      items: [
        { kind: "string", webkitGetAsEntry: () => entry },
        { kind: "file", webkitGetAsEntry: () => null },
        { kind: "file", webkitGetAsEntry: () => entry },
      ],
      files: [],
    } as unknown as DataTransfer;
    expect(captureDrop(dt)).toEqual({ entries: [entry] });
  });

  it("returns an empty drop for a missing DataTransfer", async () => {
    expect(await readDroppedItems(captureDrop(null))).toEqual({
      files: [],
      folders: [],
    });
  });

  it("falls back to dt.files, dropping directory pseudo-files", async () => {
    const dirPseudo = new File([new Uint8Array(4096)], "MyFolder");
    const emptyDirPseudo = new File([], "Other");
    const real = new File(["hi"], "notes.txt", { type: "text/plain" });
    const noTypeWithExt = new File([new Uint8Array(4096)], "data.bin");
    const dt = {
      files: [dirPseudo, emptyDirPseudo, real, noTypeWithExt],
    } as unknown as DataTransfer;

    const captured = captureDrop(dt);
    const items = await readDroppedItems(captured);
    expect(items.files.map((f) => f.name)).toEqual(["notes.txt", "data.bin"]);
    expect(items.folders).toEqual([]);
  });
});
