// @vitest-environment dom-free
import { describe, it, expect, beforeEach, vi } from "vitest";
import { DEFAULT_LOCALE, setLocale } from "@wafflebase/core/i18n";
import { ImportReport } from "@wafflebase/slides";
import * as q from "@/app/documents/upload-queue";

function file(name: string): File {
  return new File([new Uint8Array([1])], name);
}
const flush = () => new Promise((r) => setTimeout(r, 0));

describe("upload-queue worker", () => {
  beforeEach(() => q.__resetForTest());

  it("processes a mixed batch of supported extensions to done", async () => {
    const deps = {
      importSheetFile: vi.fn(async (f: File) => ({
        document: { tabOrder: ["t"] },
        fileName: f.name,
      })),
      importDocx: vi.fn(async (f: File) => ({ doc: {}, fileName: f.name })),
      importPptxFile: vi.fn(async (f: File) => ({
        document: {},
        report: { summary: () => "" },
        fileName: f.name,
      })),
      uploadFile: vi.fn(async () => ({ id: "file1" })),
      createDoc: vi.fn(async (_ws, p) => ({
        id: "d" + p.title,
        title: p.title,
        type: p.type,
      })),
      getDocumentPath: (d: { id: string }) => `/path/${d.id}`,
      applyContent: vi.fn(async () => {}),
    };
    q.enqueue([file("a.xlsx"), file("b.png"), file("c.pdf")], "ws1");
    q.startUploads(undefined, deps as never);
    await flush();
    await flush();
    await flush();

    const snap = q.getSnapshot();
    expect(snap.find((i) => i.fileName === "a.xlsx")?.status).toBe("done");
    expect(snap.find((i) => i.fileName === "c.pdf")?.status).toBe("done");
    expect(snap.find((i) => i.fileName === "b.png")?.status).toBe("done");
    // xlsx + png + pdf all create a document now.
    expect(deps.createDoc).toHaveBeenCalledTimes(3);
    // Content is applied only for the parsed sheet; the png and pdf store
    // their bytes server-side at create time.
    expect(deps.applyContent).toHaveBeenCalledTimes(1);
    // docId = "d" + stripExt("a.xlsx") = "d" + "a" = "da"
    expect(deps.applyContent).toHaveBeenCalledWith(
      "da",
      expect.objectContaining({ type: "sheet" }),
    );
  });

  it("makes image and PDF previews from the local file, before finishing", async () => {
    const order: string[] = [];
    const deps = {
      uploadFile: vi.fn(async () => ({ id: "file1" })),
      createDoc: vi.fn(async (_ws, p) => ({
        id: "d" + p.title,
        title: p.title,
        type: p.type,
      })),
      getDocumentPath: (d: { id: string }) => `/path/${d.id}`,
      publishThumbnail: vi.fn<(id: string, file: File, kind: string) => void>(
        (id) => {
          order.push(`thumb:${id}`);
        },
      ),
    };
    q.enqueue([file("b.png"), file("c.pdf"), file("d.zip")], "ws1");
    q.startUploads((item) => order.push(`done:${item.fileName}`), deps as never);
    await flush();
    await flush();
    await flush();

    expect(deps.publishThumbnail.mock.calls.map((c) => [c[0], c[2]])).toEqual([
      ["db.png", "image"],
      ["dc.pdf", "pdf"],
    ]);
    // Registered before the list refresh `finish` triggers.
    expect(order.indexOf("thumb:db.png")).toBeLessThan(order.indexOf("done:b.png"));
    expect(order.indexOf("thumb:dc.pdf")).toBeLessThan(order.indexOf("done:c.pdf"));
  });

  it("imports JSON as a sheet and strips its extension from the title", async () => {
    const deps = {
      importSheetFile: vi.fn(async (f: File) => ({
        document: { tabOrder: ["tab-1"] },
        fileName: f.name,
      })),
      importDocx: vi.fn(),
      importPptxFile: vi.fn(),
      uploadFile: vi.fn(),
      createDoc: vi.fn(async (_ws, p) => ({
        id: "json-doc",
        title: p.title,
        type: p.type,
      })),
      getDocumentPath: () => "/path/json-doc",
      applyContent: vi.fn(async () => {}),
    };
    const json = new File(['{"name":"Alice"}'], "people.JSON");

    q.enqueue([json], "ws1");
    q.startUploads(undefined, deps as never);
    await flush();
    await flush();

    expect(deps.importSheetFile).toHaveBeenCalledWith(json, { workspaceId: "ws1" });
    expect(deps.createDoc).toHaveBeenCalledWith(
      "ws1",
      expect.objectContaining({ title: "people", type: "sheet" }),
    );
    expect(deps.applyContent).toHaveBeenCalledWith(
      "json-doc",
      expect.objectContaining({ type: "sheet" }),
    );
  });

  it("does not create a backend document when JSON parsing fails", async () => {
    const deps = {
      importSheetFile: vi.fn(async () => {
        throw new Error("Invalid NDJSON at line 2");
      }),
      importDocx: vi.fn(),
      importPptxFile: vi.fn(),
      uploadFile: vi.fn(),
      createDoc: vi.fn(),
      getDocumentPath: () => "/unused",
      applyContent: vi.fn(),
    };

    q.enqueue([new File(["broken"], "events.ndjson")], "ws1");
    q.startUploads(undefined, deps as never);
    await flush();
    await flush();

    expect(q.getSnapshot()[0]).toMatchObject({
      status: "error",
      reason: "Invalid NDJSON at line 2",
    });
    expect(deps.createDoc).not.toHaveBeenCalled();
    expect(deps.applyContent).not.toHaveBeenCalled();
  });

  it("creates dropped documents in the folder the list is viewing", async () => {
    const deps = {
      importSheetFile: vi.fn(async (f: File) => ({
        document: { tabOrder: ["t"] },
        fileName: f.name,
      })),
      importDocx: vi.fn(),
      importPptxFile: vi.fn(),
      uploadFile: vi.fn(async () => ({ id: "blob-1" })),
      createDoc: vi.fn(async (_ws, p) => ({
        id: "d" + p.title,
        title: p.title,
        type: p.type,
      })),
      getDocumentPath: (d: { id: string }) => `/path/${d.id}`,
      applyContent: vi.fn(async () => {}),
    };
    // Enqueue while viewing folder "folder-7": the created document must land
    // in that folder, not the workspace root.
    q.enqueue([file("a.xlsx"), file("c.pdf")], "ws1", "folder-7");
    q.startUploads(undefined, deps as never);
    await flush();
    await flush();
    await flush();

    expect(deps.createDoc).toHaveBeenCalledWith(
      "ws1",
      expect.objectContaining({ type: "sheet", folderId: "folder-7" }),
    );
    expect(deps.createDoc).toHaveBeenCalledWith(
      "ws1",
      expect.objectContaining({ type: "pdf", folderId: "folder-7" }),
    );
  });

  it("uploads an image blob and creates an image document", async () => {
    const deps = {
      importSheetFile: vi.fn(),
      importDocx: vi.fn(),
      importPptxFile: vi.fn(),
      uploadFile: vi.fn(async () => ({ id: "img-1" })),
      createDoc: vi.fn(async (_ws, p) => ({
        id: "d" + p.title,
        title: p.title,
        type: p.type,
      })),
      getDocumentPath: (d: { id: string }) => `/path/${d.id}`,
      applyContent: vi.fn(async () => {}),
    };
    q.enqueue([file("cat.png")], "ws1");
    q.startUploads(undefined, deps as never);
    await flush();
    await flush();
    expect(deps.uploadFile).toHaveBeenCalledTimes(1);
    expect(deps.createDoc).toHaveBeenCalledWith(
      "ws1",
      expect.objectContaining({ type: "image", fileId: "img-1" }),
    );
    expect(deps.applyContent).not.toHaveBeenCalled();
  });

  it("uploads an unknown extension as a file document", async () => {
    const deps = {
      importSheetFile: vi.fn(),
      importDocx: vi.fn(),
      importPptxFile: vi.fn(),
      uploadFile: vi.fn(async () => ({
        id: "blob-1.zip",
        size: 4096,
        mimeType: "application/zip",
      })),
      createDoc: vi.fn(async () => ({ id: "doc-1", type: "file" })),
      getDocumentPath: (d: { id: string }) => `/path/${d.id}`,
      applyContent: vi.fn(async () => {}),
    };
    const [item] = q.enqueue([file("archive.zip")]);
    q.startUploads(undefined, deps as never);
    await flush();
    await flush();

    expect(deps.uploadFile).toHaveBeenCalledTimes(1);
    expect(deps.createDoc).toHaveBeenCalledWith(undefined, {
      title: "archive.zip",
      type: "file",
      fileId: "blob-1.zip",
      fileSize: 4096,
      mimeType: "application/zip",
    });
    expect(deps.applyContent).not.toHaveBeenCalled();
    expect(q.getSnapshot().find((i) => i.id === item.id)?.status).toBe("done");
  });

  it("keeps a regex-special extension in the title", async () => {
    // "c++" built a `RegExp(\\.c++$)` under an older stripExt, which throws
    // "Nothing to repeat" — the raw error text used to leak as the
    // user-facing failure reason instead of the upload succeeding.
    //
    // The title is now also the *only* place this extension survives: the
    // backend's `safeExtension` rejects `c++`, so the blob is stored under a
    // bare uuid and the download filename has nothing to re-append.
    const deps = {
      importSheetFile: vi.fn(),
      importDocx: vi.fn(),
      importPptxFile: vi.fn(),
      uploadFile: vi.fn(async () => ({
        id: "blob-1.c++",
        size: 10,
        mimeType: "text/x-c",
      })),
      createDoc: vi.fn(async () => ({ id: "doc-1", type: "file" })),
      getDocumentPath: (d: { id: string }) => `/path/${d.id}`,
      applyContent: vi.fn(async () => {}),
    };
    const [item] = q.enqueue([file("main.c++")]);
    q.startUploads(undefined, deps as never);
    await flush();
    await flush();

    expect(deps.createDoc).toHaveBeenCalledWith(
      undefined,
      expect.objectContaining({ title: "main.c++" }),
    );
    expect(q.getSnapshot().find((i) => i.id === item.id)?.status).toBe("done");
  });

  it("still strips the extension for a converted (non-blob) upload", async () => {
    // An imported .xlsx becomes a native sheet, so its title is "budget", not
    // "budget.xlsx". Only blob types are the file and keep the extension.
    const deps = {
      importSheetFile: vi.fn(async (f: File) => ({
        document: { tabOrder: ["t"] },
        fileName: f.name,
      })),
      importDocx: vi.fn(),
      importPptxFile: vi.fn(),
      uploadFile: vi.fn(),
      createDoc: vi.fn(async (_ws, p) => ({
        id: "d" + p.title,
        title: p.title,
        type: p.type,
      })),
      getDocumentPath: (d: { id: string }) => `/path/${d.id}`,
      applyContent: vi.fn(async () => {}),
    };
    q.enqueue([file("budget.xlsx")], "ws1");
    q.startUploads(undefined, deps as never);
    await flush();
    await flush();
    await flush();

    expect(deps.createDoc).toHaveBeenCalledWith(
      "ws1",
      expect.objectContaining({ type: "sheet", title: "budget" }),
    );
  });

  it("keeps a dotfile's full name", async () => {
    const deps = {
      importSheetFile: vi.fn(),
      importDocx: vi.fn(),
      importPptxFile: vi.fn(),
      uploadFile: vi.fn(async () => ({
        id: "blob-1",
        size: 5,
        mimeType: "text/plain",
      })),
      createDoc: vi.fn(async () => ({ id: "doc-1", type: "file" })),
      getDocumentPath: (d: { id: string }) => `/path/${d.id}`,
      applyContent: vi.fn(async () => {}),
    };
    const [item] = q.enqueue([file(".env")]);
    q.startUploads(undefined, deps as never);
    await flush();
    await flush();

    expect(deps.createDoc).toHaveBeenCalledWith(
      undefined,
      expect.objectContaining({ title: ".env" }),
    );
    expect(q.getSnapshot().find((i) => i.id === item.id)?.status).toBe("done");
  });

  it("retries a rate-limited (429) image upload with backoff", async () => {
    const rateLimited = Object.assign(new Error("Too Many Requests"), {
      status: 429,
    });
    let calls = 0;
    const deps = {
      importSheetFile: vi.fn(),
      importDocx: vi.fn(),
      importPptxFile: vi.fn(),
      uploadFile: vi.fn(async () => {
        calls += 1;
        if (calls === 1) throw rateLimited;
        return { id: "img-1" };
      }),
      createDoc: vi.fn(async (_ws, p) => ({
        id: "d" + p.title,
        title: p.title,
        type: p.type,
      })),
      getDocumentPath: (d: { id: string }) => `/path/${d.id}`,
      applyContent: vi.fn(async () => {}),
      sleep: vi.fn(async () => {}),
    };
    q.enqueue([file("cat.png")], "ws1");
    q.startUploads(undefined, deps as never);
    await flush();
    await flush();
    await flush();
    const snap = q.getSnapshot();
    expect(deps.uploadFile).toHaveBeenCalledTimes(2); // failed once, retried
    expect(deps.sleep).toHaveBeenCalledTimes(1);
    expect(snap.find((i) => i.fileName === "cat.png")?.status).toBe("done");
  });

  it("marks the item error after 429 retries are exhausted", async () => {
    const rateLimited = Object.assign(new Error("Too Many Requests"), {
      status: 429,
    });
    const deps = {
      importSheetFile: vi.fn(),
      importDocx: vi.fn(),
      importPptxFile: vi.fn(),
      uploadFile: vi.fn(async () => {
        throw rateLimited; // always 429
      }),
      createDoc: vi.fn(async (_ws, p) => ({
        id: "d" + p.title,
        title: p.title,
        type: p.type,
      })),
      getDocumentPath: (d: { id: string }) => `/path/${d.id}`,
      applyContent: vi.fn(async () => {}),
      sleep: vi.fn(async () => {}),
    };
    q.enqueue([file("cat.png")], "ws1");
    q.startUploads(undefined, deps as never);
    // Flush enough microtask turns for all 6 backoff attempts to settle.
    for (let i = 0; i < 10; i++) await flush();
    const snap = q.getSnapshot();
    expect(deps.sleep).toHaveBeenCalledTimes(6); // MAX_RATE_RETRIES
    expect(deps.uploadFile).toHaveBeenCalledTimes(7); // initial + 6 retries
    expect(snap.find((i) => i.fileName === "cat.png")?.status).toBe("error");
  });

  it("honors Retry-After (retryAfterMs) for the backoff delay", async () => {
    const rateLimited = Object.assign(new Error("Too Many Requests"), {
      status: 429,
      retryAfterMs: 1234,
    });
    let calls = 0;
    const deps = {
      importSheetFile: vi.fn(),
      importDocx: vi.fn(),
      importPptxFile: vi.fn(),
      uploadFile: vi.fn(async () => {
        calls += 1;
        if (calls === 1) throw rateLimited;
        return { id: "img-1" };
      }),
      createDoc: vi.fn(async (_ws, p) => ({
        id: "d" + p.title,
        title: p.title,
        type: p.type,
      })),
      getDocumentPath: (d: { id: string }) => `/path/${d.id}`,
      applyContent: vi.fn(async () => {}),
      sleep: vi.fn(async () => {}),
    };
    q.enqueue([file("cat.png")], "ws1");
    q.startUploads(undefined, deps as never);
    for (let i = 0; i < 6; i++) await flush();
    expect(deps.sleep).toHaveBeenCalledWith(1234); // header value, not exp fallback
    expect(q.getSnapshot().find((i) => i.fileName === "cat.png")?.status).toBe(
      "done",
    );
  });

  it("retries a 429 on createDoc without re-uploading the blob", async () => {
    const rateLimited = Object.assign(new Error("Too Many Requests"), {
      status: 429,
    });
    let createCalls = 0;
    const deps = {
      importSheetFile: vi.fn(),
      importDocx: vi.fn(),
      importPptxFile: vi.fn(),
      uploadFile: vi.fn(async () => ({ id: "img-1" })),
      createDoc: vi.fn(async (_ws, p) => {
        createCalls += 1;
        if (createCalls === 1) throw rateLimited;
        return { id: "d" + p.title, title: p.title, type: p.type };
      }),
      getDocumentPath: (d: { id: string }) => `/path/${d.id}`,
      applyContent: vi.fn(async () => {}),
      sleep: vi.fn(async () => {}),
    };
    q.enqueue([file("cat.png")], "ws1");
    q.startUploads(undefined, deps as never);
    await flush();
    await flush();
    await flush();
    await flush();
    const snap = q.getSnapshot();
    expect(deps.uploadFile).toHaveBeenCalledTimes(1); // blob NOT re-uploaded
    expect(deps.createDoc).toHaveBeenCalledTimes(2); // failed once, retried
    expect(snap.find((i) => i.fileName === "cat.png")?.status).toBe("done");
  });

  it("marks an item error when its importer throws and keeps others going", async () => {
    const deps = {
      importDocx: vi.fn(async () => {
        throw new Error("corrupt");
      }),
      importSheetFile: vi.fn(async (f: File) => ({
        document: { tabOrder: ["t"] },
        fileName: f.name,
      })),
      importPptxFile: vi.fn(),
      uploadFile: vi.fn(),
      createDoc: vi.fn(async (_ws, p) => ({
        id: "d",
        title: p.title,
        type: p.type,
      })),
      getDocumentPath: () => "/p",
      applyContent: vi.fn(async () => {}),
    };
    q.enqueue([file("bad.docx"), file("ok.xlsx")], "ws1");
    q.startUploads(undefined, deps as never);
    await flush();
    await flush();
    await flush();

    const snap = q.getSnapshot();
    expect(snap.find((i) => i.fileName === "bad.docx")?.status).toBe("error");
    expect(snap.find((i) => i.fileName === "bad.docx")?.reason).toContain(
      "corrupt",
    );
    expect(snap.find((i) => i.fileName === "ok.xlsx")?.status).toBe("done");
  });

  it("says what a workbook lost", async () => {
    const deps = {
      importSheetFile: vi.fn(async (f: File) => ({
        document: { tabOrder: ["t"] },
        fileName: f.name,
        skippedCharts: 2,
        skippedConditionalFormats: 3,
        skippedHyperlinks: 1,
        skippedFormulas: 4,
        skippedDataValidations: 5,
        skippedFilters: 6,
        skippedComments: 7,
      })),
      createDoc: vi.fn(async (_ws, p) => ({
        id: "d",
        title: p.title,
        type: p.type,
      })),
      getDocumentPath: () => "/p",
      applyContent: vi.fn(async () => {}),
    };
    q.enqueue([file("report.xlsx")], "ws1");
    q.startUploads(undefined, deps as never);
    await flush();
    await flush();

    const item = q.getSnapshot().find((i) => i.fileName === "report.xlsx");
    expect(item?.status).toBe("done");
    expect(item?.warning).toBe(
      "2 chart(s) that sheets can't show skipped, " +
        "3 conditional formatting rule(s) that sheets don't have skipped, " +
        "1 link(s) that cells can't keep skipped, " +
        "4 formula(s) kept as values, " +
        "5 data validation rule(s) that sheets don't have skipped, " +
        "6 filter condition(s) that sheets don't have skipped, " +
        "7 comment(s) skipped",
    );
  });

  it("never runs more than MAX_CONCURRENCY importers at once", async () => {
    let active = 0;
    let maxActive = 0;
    const releases: Array<() => void> = [];
    const deps = {
      importSheetFile: vi.fn(async (f: File) => {
        active++;
        maxActive = Math.max(maxActive, active);
        await new Promise<void>((resolve) => releases.push(resolve));
        active--;
        return { document: { tabOrder: ["t"] }, fileName: f.name };
      }),
      importDocx: vi.fn(),
      importPptxFile: vi.fn(),
      uploadFile: vi.fn(),
      createDoc: vi.fn(async (_ws, p) => ({
        id: "d" + p.title,
        title: p.title,
        type: p.type,
      })),
      getDocumentPath: (d: { id: string }) => `/path/${d.id}`,
      applyContent: vi.fn(async () => {}),
    };
    q.enqueue([file("a.xlsx"), file("b.xlsx"), file("c.xlsx")], "ws1");
    q.startUploads(undefined, deps as never);

    // Synchronously (no flush needed): pump() claims slots up to the cap in
    // one tick, so exactly MAX_CONCURRENCY importers should have started and
    // be parked on their un-resolved promise, with the 3rd item still queued.
    expect(releases.length).toBe(2);
    expect(active).toBe(2);
    expect(maxActive).toBe(2);
    let snap = q.getSnapshot();
    expect(snap.find((i) => i.fileName === "c.xlsx")?.status).toBe("pending");

    // Release the first two importers; this should free a slot for the 3rd
    // item's importer to start, but the cap must never be exceeded.
    releases.shift()!();
    releases.shift()!();
    await flush();
    await flush();

    expect(maxActive).toBe(2); // never exceeded the cap, even after refill
    expect(releases.length).toBe(1); // the 3rd item's importer is now parked

    releases.shift()!();
    await flush();
    await flush();

    snap = q.getSnapshot();
    expect(snap.every((i) => i.status === "done")).toBe(true);
    expect(deps.createDoc).toHaveBeenCalledTimes(3);
  });

  it("retrying after an apply failure reuses the created document (no duplicate createDoc)", async () => {
    let applyCalls = 0;
    const deps = {
      importSheetFile: vi.fn(async (f: File) => ({
        document: { tabOrder: ["t"] },
        fileName: f.name,
      })),
      importDocx: vi.fn(),
      importPptxFile: vi.fn(),
      uploadFile: vi.fn(),
      createDoc: vi.fn(async (_ws, p) => ({
        id: "doc-" + p.title,
        title: p.title,
        type: p.type,
      })),
      getDocumentPath: (d: { id: string }) => `/path/${d.id}`,
      applyContent: vi.fn(async () => {
        applyCalls++;
        if (applyCalls === 1) throw new Error("apply failed");
      }),
    };
    const [item] = q.enqueue([file("dup.xlsx")], "ws1");
    q.startUploads(undefined, deps as never);
    await flush();
    await flush();

    let snap = q.getSnapshot();
    let current = snap.find((i) => i.id === item.id);
    expect(current?.status).toBe("error");
    expect(current?.reason).toContain("apply failed");
    expect(deps.createDoc).toHaveBeenCalledTimes(1);
    const docIdAfterFirstAttempt = current?.docId;
    expect(docIdAfterFirstAttempt).toBeTruthy();

    q.retry(item.id);
    await flush();
    await flush();

    snap = q.getSnapshot();
    current = snap.find((i) => i.id === item.id);
    expect(current?.status).toBe("done");
    expect(deps.createDoc).toHaveBeenCalledTimes(1); // still just once, not 2
    expect(current?.docId).toBe(docIdAfterFirstAttempt); // same document reused
    expect(deps.applyContent).toHaveBeenCalledTimes(2); // 1st threw, 2nd succeeded
  });

  it("retrying a PDF whose createDoc failed does not re-upload the blob", async () => {
    let createCalls = 0;
    const deps = {
      importSheetFile: vi.fn(),
      importDocx: vi.fn(),
      importPptxFile: vi.fn(),
      uploadFile: vi.fn(async () => ({ id: "blob-1" })),
      createDoc: vi.fn(async (_ws, p) => {
        createCalls++;
        if (createCalls === 1) throw new Error("create failed");
        return { id: "doc-1", title: p.title, type: p.type };
      }),
      getDocumentPath: (d: { id: string }) => `/path/${d.id}`,
      applyContent: vi.fn(async () => {}),
    };
    const [item] = q.enqueue([file("a.pdf")], "ws1");
    q.startUploads(undefined, deps as never);
    await flush();
    await flush();

    let snap = q.getSnapshot();
    let current = snap.find((i) => i.id === item.id);
    expect(current?.status).toBe("error");
    expect(deps.uploadFile).toHaveBeenCalledTimes(1);
    expect(current?.fileId).toBe("blob-1"); // fileId persisted for resume

    q.retry(item.id);
    await flush();
    await flush();

    snap = q.getSnapshot();
    current = snap.find((i) => i.id === item.id);
    expect(current?.status).toBe("done");
    // The blob was uploaded exactly once across the failure + retry; the
    // second attempt reused the persisted fileId instead of orphaning a copy.
    expect(deps.uploadFile).toHaveBeenCalledTimes(1);
    expect(deps.createDoc).toHaveBeenCalledTimes(2);
  });

  it("retries fileSize/mimeType through a createDoc failure, not just fileId", async () => {
    // Regression for a bug where size/mimeType were local to the `if
    // (!fileId)` upload branch: on re-entry (fileId already persisted) they
    // were read as undefined and createDoc got NULLs for both.
    let createCalls = 0;
    const deps = {
      importSheetFile: vi.fn(),
      importDocx: vi.fn(),
      importPptxFile: vi.fn(),
      uploadFile: vi.fn(async () => ({
        id: "blob-1.zip",
        size: 2048,
        mimeType: "application/zip",
      })),
      createDoc: vi.fn(async (_ws, p) => {
        createCalls++;
        if (createCalls === 1) throw new Error("create failed");
        return { id: "doc-1", title: p.title, type: p.type };
      }),
      getDocumentPath: (d: { id: string }) => `/path/${d.id}`,
      applyContent: vi.fn(async () => {}),
    };
    const [item] = q.enqueue([file("archive.zip")], "ws1");
    q.startUploads(undefined, deps as never);
    await flush();
    await flush();

    let current = q.getSnapshot().find((i) => i.id === item.id);
    expect(current?.status).toBe("error");
    expect(current?.fileSize).toBe(2048); // persisted alongside fileId
    expect(current?.mimeType).toBe("application/zip");

    q.retry(item.id);
    await flush();
    await flush();

    current = q.getSnapshot().find((i) => i.id === item.id);
    expect(current?.status).toBe("done");
    expect(deps.uploadFile).toHaveBeenCalledTimes(1); // blob not re-uploaded
    expect(deps.createDoc).toHaveBeenLastCalledWith(
      "ws1",
      expect.objectContaining({
        fileId: "blob-1.zip",
        fileSize: 2048,
        mimeType: "application/zip",
      }),
    );
  });

  it("fires the settled callback on both done and error", async () => {
    const settled: Array<{ name: string; status: string }> = [];
    const deps = {
      importSheetFile: vi.fn(async (f: File) => ({
        document: { tabOrder: ["t"] },
        fileName: f.name,
      })),
      importDocx: vi.fn(async () => {
        throw new Error("boom");
      }),
      importPptxFile: vi.fn(),
      uploadFile: vi.fn(),
      createDoc: vi.fn(async (_ws, p) => ({
        id: "d" + p.title,
        title: p.title,
        type: p.type,
      })),
      getDocumentPath: (d: { id: string }) => `/path/${d.id}`,
      applyContent: vi.fn(async () => {}),
    };
    q.enqueue([file("ok.xlsx"), file("bad.docx")], "ws1");
    q.startUploads(
      (item) => settled.push({ name: item.fileName, status: item.status }),
      deps as never,
    );
    await flush();
    await flush();
    await flush();

    expect(settled).toContainEqual({ name: "ok.xlsx", status: "done" });
    expect(settled).toContainEqual({ name: "bad.docx", status: "error" });
  });

  it("dismissing an errored item that created a doc deletes the orphan", async () => {
    const deleteDoc = vi.fn(async () => {});
    const deps = {
      importSheetFile: vi.fn(async (f: File) => ({
        document: { tabOrder: ["t"] },
        fileName: f.name,
      })),
      importDocx: vi.fn(),
      importPptxFile: vi.fn(),
      uploadFile: vi.fn(),
      createDoc: vi.fn(async (_ws, p) => ({
        id: "doc-x",
        title: p.title,
        type: p.type,
      })),
      getDocumentPath: () => "/p",
      applyContent: vi.fn(async () => {
        throw new Error("apply failed");
      }),
      deleteDoc,
    };
    const [item] = q.enqueue([file("a.xlsx")], "ws1");
    q.startUploads(undefined, deps as never);
    await flush();
    await flush();

    const errored = q.getSnapshot().find((i) => i.id === item.id);
    expect(errored?.status).toBe("error");
    expect(errored?.docId).toBe("doc-x");

    q.dismissItem(item.id);
    expect(deleteDoc).toHaveBeenCalledWith("doc-x");
    expect(q.getSnapshot().find((i) => i.id === item.id)).toBeUndefined();
  });

  it("dismissing a pending item removes it without any remote delete", async () => {
    const deleteDoc = vi.fn(async () => {});
    q.startUploads(undefined, { deleteDoc } as never);
    const [item] = q.enqueue([file("x.zip")]); // not yet started, no docId
    q.dismissItem(item.id);
    expect(deleteDoc).not.toHaveBeenCalled();
    expect(q.getSnapshot()).toHaveLength(0);
  });

  it("surfaces a lossy PPTX import summary as a warning on the done item", async () => {
    const deps = {
      importSheetFile: vi.fn(),
      importDocx: vi.fn(),
      importPptxFile: vi.fn(async (f: File) => ({
        document: {},
        report: {
          hasNotices: () => true,
          summary: () => "2 fallbacks applied.",
        },
        fileName: f.name,
      })),
      uploadFile: vi.fn(),
      createDoc: vi.fn(async (_ws, p) => ({
        id: "d",
        title: p.title,
        type: p.type,
      })),
      getDocumentPath: () => "/p",
      applyContent: vi.fn(async () => {}),
    };
    const [item] = q.enqueue([file("deck.pptx")], "ws1");
    q.startUploads(undefined, deps as never);
    await flush();
    await flush();

    const current = q.getSnapshot().find((i) => i.id === item.id);
    expect(current?.status).toBe("done");
    expect(current?.warning).toBe("2 fallbacks applied.");
  });

  it("warns when a CSV import was stopped by the budget", async () => {
    // A file past the budget yields a partial sheet rather than an error, so
    // the row count has to reach the user rather than rows vanishing quietly.
    const deps = {
      importSheetFile: vi.fn(async (f: File) => ({
        document: { tabOrder: ["t"] },
        fileName: f.name,
        truncated: true,
        rowCount: 20000,
        skippedCharts: 2,
      })),
      importDocx: vi.fn(),
      importPptxFile: vi.fn(),
      uploadFile: vi.fn(),
      createDoc: vi.fn(async (_ws, p) => ({
        id: "d",
        title: p.title,
        type: p.type,
      })),
      getDocumentPath: () => "/p",
      applyContent: vi.fn(async () => {}),
    };
    const [item] = q.enqueue([file("big.csv")], "ws1");
    q.startUploads(undefined, deps as never);
    await flush();
    await flush();

    const current = q.getSnapshot().find((i) => i.id === item.id);
    expect(current?.status).toBe("done");
    // Formatted rather than spelled "20,000": the separator follows the
    // runner's locale, so a hardcoded comma fails wherever that is not en-US
    // (measured under LANG=de_DE, which produces "20.000").
    expect(current?.warning).toBe(
      `Only the first ${(20000).toLocaleString()} rows were imported. ` +
        "2 chart(s) that sheets can't show skipped",
    );
  });

  it("leaves an untruncated sheet import without a warning", async () => {
    // The other sheet formats report neither field, so an absent `truncated`
    // must read as "not truncated" rather than tripping the warning.
    const deps = {
      importSheetFile: vi.fn(async (f: File) => ({
        document: { tabOrder: ["t"] },
        fileName: f.name,
      })),
      importDocx: vi.fn(),
      importPptxFile: vi.fn(),
      uploadFile: vi.fn(),
      createDoc: vi.fn(async (_ws, p) => ({
        id: "d",
        title: p.title,
        type: p.type,
      })),
      getDocumentPath: () => "/p",
      applyContent: vi.fn(async () => {}),
    };
    const [item] = q.enqueue([file("small.csv")], "ws1");
    q.startUploads(undefined, deps as never);
    await flush();
    await flush();

    const current = q.getSnapshot().find((i) => i.id === item.id);
    expect(current?.status).toBe("done");
    expect(current?.warning).toBeUndefined();
  });

  describe("PPTX import notices", () => {
    async function importDeck(report: ImportReport) {
      const deps = {
        importPptxFile: vi.fn(async (f: File) => ({
          document: {},
          report,
          fileName: f.name,
        })),
        createDoc: vi.fn(async (_ws, p) => ({
          id: "d",
          title: p.title,
          type: p.type,
        })),
        getDocumentPath: () => "/p",
        applyContent: vi.fn(async () => {}),
      };
      const [item] = q.enqueue([file("deck.pptx")], "ws1");
      q.startUploads(undefined, deps as never);
      await flush();
      await flush();
      await flush();
      const current = q.getSnapshot().find((i) => i.id === item.id);
      expect(current?.status).toBe("done");
      return current?.warning;
    }

    it("leaves a clean import without a warning, in any language", async () => {
      setLocale("ko");
      try {
        expect(await importDeck(new ImportReport())).toBeUndefined();
      } finally {
        setLocale(DEFAULT_LOCALE);
      }
    });

    it("warns with the fallback summary in the UI language", async () => {
      const report = new ImportReport();
      report.skippedImages = 2;
      expect(await importDeck(report)).toBe("Imported with 2 image(s) skipped.");

      setLocale("ko");
      try {
        expect(await importDeck(report)).toBe(
          "가져오기 완료: 이미지 2개 건너뜀.",
        );
      } finally {
        setLocale(DEFAULT_LOCALE);
      }
    });
  });
});
