// @vitest-environment dom-free
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as q from "@/app/documents/upload-queue";

const flush = () => new Promise((r) => setTimeout(r, 0));

async function run(imagesSkipped: number) {
  const deps = {
    importDocx: vi.fn(async (f: File) => ({
      doc: { blocks: [] },
      fileName: f.name,
      imagesSkipped,
    })),
    createDoc: vi.fn(async () => ({ id: "d1", title: "a", type: "doc" })),
    getDocumentPath: () => "/p",
    applyContent: vi.fn(async () => {}),
  };
  const [item] = q.enqueue([new File([new Uint8Array([1])], "a.docx")], "ws1");
  q.startUploads(undefined, deps as never);
  for (let i = 0; i < 4; i++) await flush();
  return q.getSnapshot().find((i) => i.id === item.id)!;
}

describe("upload-queue DOCX import", () => {
  beforeEach(() => q.__resetForTest());

  it("finishes with a warning naming the images left out", async () => {
    const item = await run(2);
    expect(item.status).toBe("done");
    expect(item.warning).toContain("2");
  });

  it("finishes without one when every image came through", async () => {
    const item = await run(0);
    expect(item.status).toBe("done");
    expect(item.warning).toBeUndefined();
  });
});
