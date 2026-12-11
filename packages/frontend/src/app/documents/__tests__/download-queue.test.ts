import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import JSZip from "jszip";

const fetchWithAuth = vi.hoisted(() => vi.fn());
vi.mock("@/api/auth", () => ({ fetchWithAuth }));

import * as q from "@/app/documents/download-queue";

type Marked = { __WAFFLEBASE_DESKTOP__?: unknown };

const bytes = (n: number, fill = 1) => new Uint8Array(n).fill(fill);

/** A file response streamed in `chunks`, like the backend's file endpoint. */
function fileResponse(
  chunks: Uint8Array[],
  opts: { type?: string; length?: boolean } = {},
): Response {
  const size = chunks.reduce((sum, c) => sum + c.byteLength, 0);
  const headers: Record<string, string> = {
    "Content-Type": opts.type ?? "application/pdf",
  };
  if (opts.length !== false) headers["Content-Length"] = String(size);
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(c);
      controller.close();
    },
  });
  return new Response(body, { headers });
}

/** A response whose chunks the test pushes by hand. */
function controlledResponse(length?: number) {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
    },
  });
  const headers: Record<string, string> = { "Content-Type": "application/pdf" };
  if (length !== undefined) headers["Content-Length"] = String(length);
  return { response: new Response(body, { headers }), controller };
}

const doc = (id: string, title = `${id}.pdf`) => ({ id, title });
const byTitle = (title: string) =>
  q.getSnapshot().find((it) => it.doc.title === title)!;
const tick = () => new Promise((r) => setTimeout(r, 0));

let clicks: Array<{ href: string; download: string }>;
let blobsByUrl: Map<string, Blob>;
let urlSeq: number;

beforeEach(() => {
  q.__resetForTest();
  fetchWithAuth.mockReset();
  clicks = [];
  blobsByUrl = new Map();
  urlSeq = 0;
  URL.createObjectURL = vi.fn((blob: Blob) => {
    const url = `blob:test/${++urlSeq}`;
    blobsByUrl.set(url, blob);
    return url;
  }) as typeof URL.createObjectURL;
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(
    function (this: HTMLAnchorElement) {
      clicks.push({ href: this.getAttribute("href")!, download: this.download });
    },
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  delete (window as Marked).__WAFFLEBASE_DESKTOP__;
});

describe("download queue — browser", () => {
  it("saves a single file directly and ends done with its byte count", async () => {
    fetchWithAuth.mockResolvedValueOnce(fileResponse([bytes(3), bytes(4)]));
    const statuses: string[] = [];
    q.subscribe(() => statuses.push(q.getSnapshot()[0]?.status));

    await q.downloadDocuments([{ id: "a", title: "report", fileId: "k.pdf" }]);

    const [item] = q.getSnapshot();
    expect(item).toMatchObject({ status: "done", loaded: 7, total: 7 });
    expect(item.fileName).toBe("report.pdf");
    expect(clicks).toEqual([{ href: "blob:test/1", download: "report.pdf" }]);
    expect(statuses[0]).toBe("pending");
    expect(statuses).toContain("downloading");
    expect(statuses).toContain("saving");
    // No shell confirmed anything, so the row does not claim where it landed.
    expect(item.confirmed).toBeUndefined();
  });

  it("names the file from the response MIME when the title has no extension", async () => {
    fetchWithAuth.mockResolvedValueOnce(
      fileResponse([bytes(1)], { type: "image/png; charset=binary" }),
    );
    await q.downloadDocuments([{ id: "a", title: "shot" }]);
    expect(clicks[0].download).toBe("shot.png");
  });

  it("reports streamed progress against Content-Length, throttled", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { response, controller } = controlledResponse(30);
    fetchWithAuth.mockResolvedValueOnce(response);
    const done = q.downloadDocuments([doc("a")]);
    await vi.advanceTimersByTimeAsync(0);
    expect(q.getSnapshot()[0]).toMatchObject({
      status: "downloading",
      loaded: 0,
      total: 30,
    });

    let renders = 0;
    const unsubscribe = q.subscribe(() => (renders += 1));
    for (let i = 0; i < 3; i += 1) controller.enqueue(bytes(5));
    await vi.advanceTimersByTimeAsync(0);
    // Three chunks inside one interval produce no render yet…
    expect(renders).toBe(0);
    await vi.advanceTimersByTimeAsync(100);
    // …and then exactly one, carrying the sum.
    expect(renders).toBe(1);
    expect(q.getSnapshot()[0].loaded).toBe(15);
    unsubscribe();

    controller.enqueue(bytes(15));
    controller.close();
    await done;
    expect(q.getSnapshot()[0]).toMatchObject({
      status: "done",
      loaded: 30,
      total: 30,
    });
  });

  it("leaves the total unknown without Content-Length until the body ends", async () => {
    const { response, controller } = controlledResponse();
    fetchWithAuth.mockResolvedValueOnce(response);
    const done = q.downloadDocuments([doc("a")]);
    await tick();
    controller.enqueue(bytes(8));
    await vi.waitFor(() =>
      expect(q.getSnapshot()[0]).toMatchObject({ loaded: 8, total: 0 }),
    );
    controller.close();
    await done;
    expect(q.getSnapshot()[0]).toMatchObject({ loaded: 8, total: 8 });
  });

  it("zips two or more files into one save", async () => {
    fetchWithAuth
      .mockResolvedValueOnce(fileResponse([bytes(2, 7)]))
      .mockResolvedValueOnce(fileResponse([bytes(3, 8)]))
      .mockResolvedValueOnce(fileResponse([bytes(4, 9)]));

    await q.downloadDocuments([doc("a"), doc("b"), doc("b2", "a.pdf")]);

    expect(clicks).toHaveLength(1);
    expect(clicks[0].download).toBe("Wafflebase-3-files.zip");
    expect(q.getSnapshot().every((it) => it.bundled)).toBe(true);
    for (const it of q.getSnapshot()) {
      expect(it).toMatchObject({
        status: "done",
        zipName: "Wafflebase-3-files.zip",
      });
    }
    const zip = await JSZip.loadAsync(blobsByUrl.get(clicks[0].href)!);
    // A repeated name gets a suffix rather than overwriting the first entry.
    expect(Object.keys(zip.files).sort()).toEqual(["a (2).pdf", "a.pdf", "b.pdf"]);
    expect(Array.from(await zip.file("b.pdf")!.async("uint8array"))).toEqual([8, 8, 8]);
  });

  it("zips what arrived, keeps failures retryable, and retries one file directly", async () => {
    fetchWithAuth
      .mockResolvedValueOnce(fileResponse([bytes(1)]))
      .mockResolvedValueOnce(new Response("gone", { status: 404 }))
      .mockResolvedValueOnce(fileResponse([bytes(1)]));

    await q.downloadDocuments([doc("a"), doc("b"), doc("c")]);

    expect(clicks.map((c) => c.download)).toEqual(["Wafflebase-2-files.zip"]);
    expect(byTitle("b.pdf")).toMatchObject({
      status: "error",
      reason: "This file no longer exists.",
    });
    expect(byTitle("a.pdf").status).toBe("done");

    fetchWithAuth.mockResolvedValueOnce(fileResponse([bytes(2)]));
    await q.retry(byTitle("b.pdf").id);

    expect(byTitle("b.pdf")).toMatchObject({ status: "done", reason: undefined });
    expect(byTitle("b.pdf").zipName).toBeUndefined();
    expect(clicks.map((c) => c.download)).toEqual([
      "Wafflebase-2-files.zip",
      "b.pdf",
    ]);
  });

  it("saves a lone survivor of a batch directly instead of zipping one file", async () => {
    fetchWithAuth
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(fileResponse([bytes(1)]));

    await q.downloadDocuments([doc("a"), doc("b")]);

    expect(clicks.map((c) => c.download)).toEqual(["b.pdf"]);
    expect(byTitle("a.pdf")).toMatchObject({
      status: "error",
      reason: "Couldn't download this file. Check your connection and retry.",
    });
  });

  it("clears done rows and dismisses one row", async () => {
    fetchWithAuth
      .mockResolvedValueOnce(fileResponse([bytes(1)]))
      .mockResolvedValueOnce(new Response("", { status: 500 }));
    await q.downloadDocuments([doc("a")]);
    await q.downloadDocuments([doc("b")]);

    q.clearFinished();
    expect(q.getSnapshot().map((it) => it.doc.id)).toEqual(["b"]);
    q.dismissItem(q.getSnapshot()[0].id);
    expect(q.getSnapshot()).toEqual([]);
  });
});

describe("download queue — desktop/iOS shell", () => {
  const finish = (url: string, success: boolean) =>
    window.dispatchEvent(
      new CustomEvent(q.SHELL_DOWNLOAD_EVENT, { detail: { url, success } }),
    );

  it("saves each file on its own, done on click, without downloadEvents", async () => {
    (window as Marked).__WAFFLEBASE_DESKTOP__ = { platform: "macos" };
    fetchWithAuth
      .mockResolvedValueOnce(fileResponse([bytes(1)]))
      .mockResolvedValueOnce(fileResponse([bytes(1)]));

    await q.downloadDocuments([doc("a"), doc("b")]);

    expect(clicks.map((c) => c.download).sort()).toEqual(["a.pdf", "b.pdf"]);
    expect(q.getSnapshot().every((it) => it.status === "done")).toBe(true);
    expect(q.getSnapshot().every((it) => !it.confirmed)).toBe(true);
  });

  it("holds a row in saving until the shell reports its own URL", async () => {
    (window as Marked).__WAFFLEBASE_DESKTOP__ = {
      platform: "macos",
      downloadEvents: true,
    };
    fetchWithAuth.mockResolvedValueOnce(fileResponse([bytes(1)]));
    const done = q.downloadDocuments([doc("a")]);
    await vi.waitFor(() => expect(clicks).toHaveLength(1));
    expect(q.getSnapshot()[0].status).toBe("saving");

    // Another download's report does not settle this row.
    finish("blob:test/999", true);
    await tick();
    expect(q.getSnapshot()[0].status).toBe("saving");
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();

    finish(clicks[0].href, true);
    await done;
    expect(q.getSnapshot()[0]).toMatchObject({ status: "done", confirmed: true });
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(clicks[0].href);
  });

  it("marks a save the shell reports as failed an error, retryable", async () => {
    (window as Marked).__WAFFLEBASE_DESKTOP__ = { downloadEvents: true };
    fetchWithAuth.mockResolvedValueOnce(fileResponse([bytes(1)]));
    const done = q.downloadDocuments([doc("a")]);
    await vi.waitFor(() => expect(clicks).toHaveLength(1));
    finish(clicks[0].href, false);
    await done;
    expect(q.getSnapshot()[0]).toMatchObject({
      status: "error",
      reason: "Couldn't save this file. Retry.",
    });

    fetchWithAuth.mockResolvedValueOnce(fileResponse([bytes(1)]));
    const retried = q.retry(q.getSnapshot()[0].id);
    await vi.waitFor(() => expect(clicks).toHaveLength(2));
    finish(clicks[1].href, true);
    await retried;
    expect(q.getSnapshot()[0]).toMatchObject({ status: "done", confirmed: true });
  });

  it("reports a save the shell never confirms as an error, not as saved", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    (window as Marked).__WAFFLEBASE_DESKTOP__ = {
      platform: "macos",
      downloadEvents: true,
    };
    fetchWithAuth.mockResolvedValueOnce(fileResponse([bytes(1)]));
    const done = q.downloadDocuments([doc("a")]);
    await vi.advanceTimersByTimeAsync(59_000);
    expect(q.getSnapshot()[0].status).toBe("saving");
    await vi.advanceTimersByTimeAsync(1_000);
    await done;
    expect(q.getSnapshot()[0]).toMatchObject({
      status: "error",
      reason: "Couldn't confirm the save. Check your files before retrying.",
    });
  });

  it("zips a batch in the Windows shell, whose WebView2 gates multiple downloads", async () => {
    (window as Marked).__WAFFLEBASE_DESKTOP__ = { platform: "windows" };
    fetchWithAuth
      .mockResolvedValueOnce(fileResponse([bytes(1)]))
      .mockResolvedValueOnce(fileResponse([bytes(1)]));

    await q.downloadDocuments([doc("a"), doc("b")]);

    expect(clicks.map((c) => c.download)).toEqual(["Wafflebase-2-files.zip"]);
  });
  it("settles a zipped batch on the shell's report for the zip", async () => {
    (window as Marked).__WAFFLEBASE_DESKTOP__ = {
      platform: "windows",
      downloadEvents: true,
    };
    fetchWithAuth
      .mockResolvedValueOnce(fileResponse([bytes(1)]))
      .mockResolvedValueOnce(fileResponse([bytes(1)]));
    const done = q.downloadDocuments([doc("a"), doc("b")]);
    await vi.waitFor(() => expect(clicks).toHaveLength(1));
    expect(q.getSnapshot().every((it) => it.status === "saving")).toBe(true);

    finish(clicks[0].href, false);
    await done;
    for (const it of q.getSnapshot()) {
      expect(it).toMatchObject({
        status: "error",
        reason: "Couldn't save this file. Retry.",
      });
    }
  });
});

describe("download queue — large browser batches", () => {
  it("saves a batch past the part size as several zips", async () => {
    q.__setZipPartBytesForTest(4);
    fetchWithAuth
      .mockResolvedValueOnce(fileResponse([bytes(2)]))
      .mockResolvedValueOnce(fileResponse([bytes(2)]))
      .mockResolvedValueOnce(fileResponse([bytes(2)]))
      .mockResolvedValueOnce(fileResponse([bytes(2)]));

    await q.downloadDocuments([doc("a"), doc("b"), doc("c"), doc("d")]);

    expect(clicks.map((c) => c.download)).toEqual([
      "Wafflebase-2-files.zip",
      "Wafflebase-2-files-part-2.zip",
    ]);
    expect(q.getSnapshot().every((it) => it.status === "done")).toBe(true);
  });

  it("saves later parts when saving an earlier lone-file part throws", async () => {
    q.__setZipPartBytesForTest(1);
    let first = true;
    vi.mocked(HTMLAnchorElement.prototype.click).mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      if (first) {
        first = false;
        throw new Error("click failed");
      }
      clicks.push({ href: this.getAttribute("href")!, download: this.download });
    });
    fetchWithAuth
      .mockResolvedValueOnce(fileResponse([bytes(1)]))
      .mockResolvedValueOnce(fileResponse([bytes(1)]));

    await q.downloadDocuments([doc("a"), doc("b")]);

    expect(q.getSnapshot().map((it) => it.status).sort()).toEqual([
      "done",
      "error",
    ]);
    expect(clicks).toHaveLength(1);
  });

  it("keeps a title with a slash one zip entry, not a folder", async () => {
    fetchWithAuth
      .mockResolvedValueOnce(fileResponse([bytes(1)]))
      .mockResolvedValueOnce(fileResponse([bytes(1)]));

    await q.downloadDocuments([doc("a", "../Q3/report.pdf"), doc("b")]);

    const zip = await JSZip.loadAsync(blobsByUrl.get(clicks[0].href)!);
    expect(Object.keys(zip.files).sort()).toEqual([".._Q3_report.pdf", "b.pdf"]);
  });
});

describe("download queue — finished batches", () => {
  it("drops a cleanly saved batch after a moment", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    fetchWithAuth.mockResolvedValueOnce(fileResponse([bytes(1)]));
    await q.downloadDocuments([doc("a")]);
    expect(q.getSnapshot()[0].status).toBe("done");

    await vi.advanceTimersByTimeAsync(7_999);
    expect(q.getSnapshot()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(q.getSnapshot()).toEqual([]);
  });

  it("keeps a batch with a failure until it is dismissed", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    fetchWithAuth
      .mockResolvedValueOnce(fileResponse([bytes(1)]))
      .mockResolvedValueOnce(new Response("", { status: 404 }));
    await q.downloadDocuments([doc("a"), doc("b")]);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(q.getSnapshot().map((it) => it.status).sort()).toEqual([
      "done",
      "error",
    ]);
  });
});
