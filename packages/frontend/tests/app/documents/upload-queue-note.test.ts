// @vitest-environment dom-free
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as q from "@/app/documents/upload-queue";

function makeDeps() {
  return {
    uploadFile: vi.fn(),
    createDoc: vi.fn(async (_ws: unknown, p: { title: string; type: string }) => ({
      id: "note-1",
      title: p.title,
      type: p.type,
    })),
    getDocumentPath: (d: { id: string; type: string }) => `/${d.type}/${d.id}`,
    applyContent: vi.fn(async (): Promise<unknown> => ({})),
    sleep: vi.fn(async () => {}),
  };
}

const current = (id: string) => q.getSnapshot().find((i) => i.id === id)!;

async function settled(id: string) {
  await vi.waitFor(() =>
    expect(["done", "error"]).toContain(current(id).status),
  );
  return current(id);
}

async function run(
  name: string,
  parts: BlobPart[],
  deps: ReturnType<typeof makeDeps>,
) {
  const [item] = q.enqueue([new File(parts, name)], "ws1", "folder-1");
  q.startUploads(undefined, deps as never);
  return settled(item.id);
}

describe("upload queue: markdown notes", () => {
  beforeEach(() => q.__resetForTest());

  it.each([
    ["회의록.md", "회의록"],
    ["release.v2.markdown", "release.v2"],
  ])("turns %s into a note, not a stored file", async (name, title) => {
    const deps = makeDeps();
    const item = await run(name, ["# 안녕\n"], deps);

    expect(item.status).toBe("done");
    expect(item.docPath).toBe("/note/note-1");
    expect(deps.uploadFile).not.toHaveBeenCalled();
    expect(deps.createDoc).toHaveBeenCalledWith("ws1", {
      title,
      type: "note",
      folderId: "folder-1",
    });
    expect(deps.applyContent).toHaveBeenCalledWith("note-1", {
      type: "note",
      markdown: "# 안녕\n",
    });
  });

  it("drops a BOM and normalises CRLF and CR to LF", async () => {
    const deps = makeDeps();
    await run("a.md", [new Uint8Array([0xef, 0xbb, 0xbf]), "a\r\nb\rc\n\r\n"], deps);
    expect(deps.applyContent).toHaveBeenCalledWith("note-1", {
      type: "note",
      markdown: "a\nb\nc\n\n",
    });
  });

  it("makes an empty note from an empty file", async () => {
    const deps = makeDeps();
    expect((await run("empty.md", [], deps)).status).toBe("done");
    expect(deps.applyContent).toHaveBeenCalledWith("note-1", {
      type: "note",
      markdown: "",
    });
  });

  // "한글" in CP949, what an older Korean Windows editor writes.
  const cp949 = new File([new Uint8Array([0xc7, 0xd1, 0xb1, 0xdb])], "old.md");
  const big = new File(["x"], "big.md");
  Object.defineProperty(big, "size", { value: 5 * 1024 * 1024 });

  it.each([
    ["not UTF-8", cp949],
    ["too large for a note", big],
  ])("stores a file that is %s, and says so", async (_why, file) => {
    const deps = makeDeps();
    deps.uploadFile.mockResolvedValue({ id: "blob-1", size: 4, mimeType: "" });
    // Rejecting once covers a retry, which re-enters as a plain file.
    deps.createDoc.mockRejectedValueOnce(new Error("offline"));
    const [item] = q.enqueue([file], "ws1");
    q.startUploads(undefined, deps as never);
    expect((await settled(item.id)).status).toBe("error");

    q.retry(item.id);
    const done = await settled(item.id);
    expect(done.status).toBe("done");
    expect(done.warning).toMatch(/Saved as a file/);
    expect(done.docPath).toMatch(/^\/file\//);
    expect(deps.uploadFile).toHaveBeenCalledTimes(1);
    expect(deps.createDoc).toHaveBeenLastCalledWith(
      "ws1",
      expect.objectContaining({ title: file.name, type: "file", fileId: "blob-1" }),
    );
    expect(deps.applyContent).not.toHaveBeenCalled();
  });

  it("reuses the created note when a failed write is retried", async () => {
    const deps = makeDeps();
    deps.applyContent.mockRejectedValueOnce(new Error("offline"));
    const failed = await run("a.md", ["x"], deps);
    expect(failed.status).toBe("error");

    q.retry(failed.id);
    expect((await settled(failed.id)).status).toBe("done");
    expect(deps.createDoc).toHaveBeenCalledTimes(1);
    expect(deps.applyContent).toHaveBeenCalledTimes(2);
  });

  it("says so when a retry finds the note already edited", async () => {
    const deps = makeDeps();
    deps.applyContent.mockResolvedValueOnce({
      droppedConnectors: 0,
      keptExisting: true,
    });
    const item = await run("a.md", ["x"], deps);
    expect(item.status).toBe("done");
    expect(item.warning).toMatch(/already has other text/);
  });

  it("reuses the created note when a rate-limited write re-enters", async () => {
    const deps = makeDeps();
    deps.applyContent.mockRejectedValueOnce(
      Object.assign(new Error("slow down"), { status: 429 }),
    );
    expect((await run("a.md", ["x"], deps)).status).toBe("done");
    expect(deps.sleep).toHaveBeenCalledTimes(1);
    expect(deps.createDoc).toHaveBeenCalledTimes(1);
    expect(deps.applyContent).toHaveBeenCalledTimes(2);
  });
});
