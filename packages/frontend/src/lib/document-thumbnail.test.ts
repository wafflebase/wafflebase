import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { HttpError } from "@/api/http-error";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { Document } from "@/types/documents";
import {
  BACKFILL_MAX_BYTES,
  LG_EDGE,
  LG_MAX_BYTES,
  SM_MAX_BYTES,
  __resetForTest,
  applyToCache,
  backfillBlobThumbnail,
  backfillThumbnailFrom,
  backfillThumbnailFromPdf,
  fitWithin,
  makeRenditions,
  publishThumbnail,
  thumbnailFromLocalFile,
} from "./document-thumbnail";

/**
 * jsdom has no 2D context and no `toBlob`, so every canvas this module makes
 * is a stub that records its size and answers `toBlob` per `encode`. What is
 * under test is the sizing, fallback and scheduling logic, not a rasterizer.
 */
type Encode = (type: string, quality?: number) => Blob | null;

const made: HTMLCanvasElement[] = [];

function fakeCanvas(width = 0, height = 0, encode?: Encode) {
  const canvas = {
    width,
    height,
    getContext: () => ({
      drawImage: vi.fn(),
      fillRect: vi.fn(),
      fillStyle: "",
      imageSmoothingEnabled: false,
      imageSmoothingQuality: "low",
      getImageData: (_x: number, _y: number, w: number, h: number) => ({
        data: new Uint8ClampedArray(w * h * 4).fill(200),
      }),
    }),
    toBlob: (cb: BlobCallback, type: string, quality?: number) =>
      cb((encode ?? defaultEncode)(type, quality)),
  };
  return canvas as unknown as HTMLCanvasElement;
}

let defaultEncode: Encode;

function webpOf(size: number): Blob {
  return new Blob([new Uint8Array(size)], { type: "image/webp" });
}

beforeEach(() => {
  made.length = 0;
  defaultEncode = (type) => new Blob([new Uint8Array(10)], { type });
  const real = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation(((tag: string) => {
    if (tag !== "canvas") return real(tag);
    const canvas = fakeCanvas(0, 0, (type, quality) => defaultEncode(type, quality));
    made.push(canvas);
    return canvas;
  }) as typeof document.createElement);
  __resetForTest();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("fitWithin", () => {
  it("shrinks the longest edge to the limit and keeps the aspect ratio", () => {
    expect(fitWithin(4000, 3000, 800)).toEqual({ width: 800, height: 600 });
    expect(fitWithin(1000, 1600, 160)).toEqual({ width: 100, height: 160 });
  });

  it("never enlarges a picture already within the limit", () => {
    expect(fitWithin(120, 40, 160)).toEqual({ width: 120, height: 40 });
  });

  it("never rounds a side down to zero", () => {
    expect(fitWithin(10_000, 3, 100)).toEqual({ width: 100, height: 1 });
  });
});

describe("makeRenditions", () => {
  it("makes an 800px lg, a 160px sm and a base64 ThumbHash", async () => {
    const result = await makeRenditions(fakeCanvas(1600, 1000));
    expect(result).not.toBeNull();
    expect(result!.lg.type).toBe("image/webp");
    expect(result!.sm.type).toBe("image/webp");
    expect(result!.hash).toMatch(/^[A-Za-z0-9+/]+=*$/);
    expect(result!.hash.length).toBeLessThanOrEqual(64);
    const sizes = made.map((c) => `${c.width}x${c.height}`);
    expect(sizes).toContain("800x500");
    expect(sizes).toContain("160x100");
    expect(sizes).toContain("100x63");
  });

  it("halves a large source in steps before the final draw", async () => {
    await makeRenditions(fakeCanvas(6400, 4000));
    const sizes = made.map((c) => `${c.width}x${c.height}`);
    expect(sizes.slice(0, 3)).toEqual(["3200x2000", "1600x1000", "800x500"]);
  });

  it("returns null for an empty source", async () => {
    expect(await makeRenditions(fakeCanvas(0, 0))).toBeNull();
  });

  it("lowers WebP quality until a rendition fits its byte limit", async () => {
    const qualities: number[] = [];
    defaultEncode = (type, quality) => {
      if (type !== "image/webp") return null;
      qualities.push(quality!);
      return webpOf(quality! > 0.5 ? LG_MAX_BYTES + 1 : 1000);
    };
    const result = await makeRenditions(fakeCanvas(1600, 1000));
    expect(result!.lg.size).toBe(1000);
    expect(qualities).toContain(0.45);
  });

  it("falls back to PNG when the browser quietly cannot encode WebP", async () => {
    // Safari answers a WebP request with a PNG rather than null.
    defaultEncode = (type) =>
      new Blob([new Uint8Array(10)], {
        type: type === "image/webp" ? "image/png" : type,
      });
    const result = await makeRenditions(fakeCanvas(400, 400));
    expect(result!.sm.type).toBe("image/png");
  });

  it("decodes a large photo straight to the lg size", async () => {
    const decode = vi.fn(
      (_blob: Blob, options?: { resizeWidth?: number; resizeHeight?: number }) =>
        Promise.resolve({
          width: options?.resizeWidth ?? 8000,
          height: options?.resizeHeight ?? 6000,
          close: vi.fn(),
        }),
    );
    vi.stubGlobal("createImageBitmap", decode);
    try {
      __resetForTest({
        probe: () => Promise.resolve({ width: 8000, height: 6000 }),
      });
      const result = await makeRenditions(new Blob([new Uint8Array(4)]));
      expect(result).not.toBeNull();
      expect(decode).toHaveBeenCalledTimes(1);
      expect(decode.mock.calls[0][1]).toMatchObject({
        resizeWidth: LG_EDGE,
        resizeHeight: 600,
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("falls back to a full decode when resizing is unsupported", async () => {
    const decode = vi.fn((_blob: Blob, options?: object) =>
      options
        ? Promise.reject(new TypeError("unsupported"))
        : Promise.resolve({ width: 1600, height: 1000, close: vi.fn() }),
    );
    vi.stubGlobal("createImageBitmap", decode);
    try {
      __resetForTest({
        probe: () => Promise.resolve({ width: 1600, height: 1000 }),
      });
      expect(await makeRenditions(new Blob([new Uint8Array(4)]))).not.toBeNull();
      expect(decode).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("falls back to JPEG when PNG is too large", async () => {
    defaultEncode = (type) =>
      type === "image/png"
        ? new Blob([new Uint8Array(SM_MAX_BYTES + 1)], { type })
        : type === "image/jpeg"
          ? new Blob([new Uint8Array(10)], { type })
          : null;
    const result = await makeRenditions(fakeCanvas(400, 400));
    expect(result!.sm.type).toBe("image/jpeg");
  });
});

describe("publishThumbnail", () => {
  it("uploads the renditions and resolves to the new state", async () => {
    const upload = vi.fn().mockResolvedValue({
      thumbnailVersion: "v1",
      thumbnailHash: "h",
    });
    __resetForTest({ upload });
    const state = await publishThumbnail("d1", fakeCanvas(200, 100));
    expect(state).toEqual({ thumbnailVersion: "v1", thumbnailHash: "h" });
    expect(upload).toHaveBeenCalledWith(
      "d1",
      expect.objectContaining({ hash: expect.any(String) }),
    );
  });

  it("never throws, and stops asking once the server refuses", async () => {
    const upload = vi.fn().mockRejectedValue(new HttpError("Forbidden", 403));
    __resetForTest({ upload });
    expect(await publishThumbnail("d1", fakeCanvas(10, 10))).toBeNull();
    expect(await publishThumbnail("d1", fakeCanvas(10, 10))).toBeNull();
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it("retries after a transient failure", async () => {
    const upload = vi.fn().mockRejectedValue(new HttpError("Unavailable", 503));
    __resetForTest({ upload });
    await publishThumbnail("d1", fakeCanvas(10, 10));
    await publishThumbnail("d1", fakeCanvas(10, 10));
    expect(upload).toHaveBeenCalledTimes(2);
  });
});

describe("applyToCache", () => {
  it("patches the document in every cached list and leaves others alone", () => {
    const client = new QueryClient();
    const a = { id: "a", type: "image", title: "A" };
    const b = { id: "b", type: "pdf", title: "B" };
    const folders = [{ id: "a", name: "not a document" }];
    client.setQueryData(["workspaces", "w", "documents", "root"], [a, b]);
    client.setQueryData(["workspaces", "w", "folders"], folders);
    client.setQueryData(["workspaces", "w", "documents", "search", {}], {
      q: "x",
      documents: [a],
    });
    client.setQueryData(["document", "a"], a);

    const state = { thumbnailVersion: "v", thumbnailHash: "h" };
    applyToCache(client, "a", state);

    const list = client.getQueryData<Array<typeof a>>([
      "workspaces", "w", "documents", "root",
    ]);
    expect(list![0]).toMatchObject(state);
    expect(list![1]).toBe(b);
    expect(client.getQueryData(["workspaces", "w", "folders"])).toBe(folders);
    expect(
      client.getQueryData<{ documents: Array<typeof a> }>([
        "workspaces", "w", "documents", "search", {},
      ])!.documents[0],
    ).toMatchObject(state);
    expect(client.getQueryData(["document", "a"])).toMatchObject(state);
  });
});

describe("backfillBlobThumbnail", () => {
  const doc = (id: string, patch: Partial<Document> = {}): Document => ({
    id,
    title: id,
    type: "image",
    description: "",
    createdAt: "",
    workspaceId: "w",
    ...patch,
  });

  function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((r) => (resolve = r));
    return { promise, resolve };
  }

  const upload = vi.fn();
  beforeEach(() => {
    upload.mockReset().mockResolvedValue({
      thumbnailVersion: "v",
      thumbnailHash: "h",
    });
  });

  it("shares one attempt between concurrent callers", async () => {
    const render = vi.fn().mockResolvedValue(fakeCanvas(20, 20));
    __resetForTest({ upload, render });
    const [first, second] = await Promise.all([
      backfillBlobThumbnail(doc("a")),
      backfillBlobThumbnail(doc("a")),
    ]);
    expect(render).toHaveBeenCalledTimes(1);
    expect(first).toEqual(second);
  });

  it("runs at most two at once across documents", async () => {
    const gates = [deferred<HTMLCanvasElement | null>(), deferred<HTMLCanvasElement | null>(), deferred<HTMLCanvasElement | null>()];
    let n = 0;
    const render = vi.fn(() => gates[n++].promise);
    __resetForTest({ upload, render });
    const all = ["a", "b", "c"].map((id) => backfillBlobThumbnail(doc(id)));
    await Promise.resolve();
    await Promise.resolve();
    expect(render).toHaveBeenCalledTimes(2);
    gates[0].resolve(null);
    await vi.waitFor(() => expect(render).toHaveBeenCalledTimes(3));
    gates[1].resolve(null);
    gates[2].resolve(null);
    await Promise.all(all);
  });

  it("remembers a failure for the session instead of retrying", async () => {
    const render = vi.fn().mockRejectedValue(new Error("corrupt"));
    __resetForTest({ upload, render });
    expect(await backfillBlobThumbnail(doc("a"))).toBeNull();
    expect(await backfillBlobThumbnail(doc("a"))).toBeNull();
    expect(render).toHaveBeenCalledTimes(1);
  });

  it("skips documents that need no backfill", async () => {
    const render = vi.fn().mockResolvedValue(fakeCanvas(20, 20));
    __resetForTest({ upload, render });
    await backfillBlobThumbnail(doc("a", { thumbnailVersion: "v0" }));
    await backfillBlobThumbnail(doc("b", { type: "doc" }));
    await backfillBlobThumbnail(doc("c", { fileSize: BACKFILL_MAX_BYTES + 1 }));
    expect(render).not.toHaveBeenCalled();
  });

  it("takes a queued attempt off the queue when its caller aborts", async () => {
    const gates = [deferred<HTMLCanvasElement | null>(), deferred<HTMLCanvasElement | null>()];
    let n = 0;
    const render = vi.fn(() => gates[n++]?.promise ?? Promise.resolve(null));
    __resetForTest({ upload, render });
    const busy = ["a", "b"].map((id) => backfillBlobThumbnail(doc(id)));
    const interest = new AbortController();
    const queued = backfillBlobThumbnail(doc("c"), interest.signal);
    interest.abort();
    expect(await queued).toBeNull();
    gates[0].resolve(null);
    gates[1].resolve(null);
    await Promise.all(busy);
    expect(render).toHaveBeenCalledTimes(2);
    // Not remembered as a failure: asked again, it runs.
    await backfillBlobThumbnail(doc("c"));
    expect(render).toHaveBeenCalledTimes(3);
  });

  it("passes an abort signal on to the download", async () => {
    const render = vi.fn().mockResolvedValue(null);
    __resetForTest({ upload, render });
    const interest = new AbortController();
    await backfillBlobThumbnail(doc("a"), interest.signal);
    expect(render).toHaveBeenCalledWith(expect.anything(), expect.any(AbortSignal));
  });

  it("keeps a shared attempt running while another caller still wants it", async () => {
    const gate = deferred<HTMLCanvasElement | null>();
    const render = vi.fn<
      (doc: Document, signal?: AbortSignal) => Promise<HTMLCanvasElement | null>
    >(() => gate.promise);
    __resetForTest({ upload, render });
    const left = new AbortController();
    const stayed = new AbortController();
    void backfillBlobThumbnail(doc("a"), left.signal);
    const second = backfillBlobThumbnail(doc("a"), stayed.signal);
    await vi.waitFor(() => expect(render).toHaveBeenCalledTimes(1));
    // The first tile scrolls away; the second is still on screen.
    left.abort();
    expect(render.mock.calls[0][1]!.aborted).toBe(false);
    gate.resolve(fakeCanvas(20, 20));
    expect(await second).toEqual({ thumbnailVersion: "v", thumbnailHash: "h" });
    expect(render).toHaveBeenCalledTimes(1);
  });

  it("cancels a shared attempt once every caller has lost interest", async () => {
    const render = vi.fn(
      (_doc: Document, signal?: AbortSignal) =>
        new Promise<HTMLCanvasElement | null>((_resolve, reject) =>
          signal?.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          ),
        ),
    );
    __resetForTest({ upload, render });
    const one = new AbortController();
    const two = new AbortController();
    const first = backfillBlobThumbnail(doc("a"), one.signal);
    void backfillBlobThumbnail(doc("a"), two.signal);
    await vi.waitFor(() => expect(render).toHaveBeenCalledTimes(1));
    one.abort();
    two.abort();
    expect(render.mock.calls[0][1]!.aborted).toBe(true);
    expect(await first).toBeNull();
    // Not remembered: back in view, it is asked afresh.
    void backfillBlobThumbnail(doc("a"), new AbortController().signal);
    await vi.waitFor(() => expect(render).toHaveBeenCalledTimes(2));
  });

  it("queues every on-screen request rather than turning any away", async () => {
    const gate = deferred<HTMLCanvasElement | null>();
    const render = vi.fn(() => gate.promise);
    __resetForTest({ upload, render });
    const ids = Array.from({ length: 20 }, (_, i) => `d${i}`);
    const all = ids.map((id) => backfillBlobThumbnail(doc(id)));
    await vi.waitFor(() => expect(render).toHaveBeenCalledTimes(2));
    gate.resolve(null);
    await Promise.all(all);
    expect(render).toHaveBeenCalledTimes(ids.length);
  });

  it("lets a list backfill join an upload's local-file attempt", async () => {
    const render = vi.fn().mockResolvedValue(fakeCanvas(20, 20));
    const encoding = deferred<HTMLCanvasElement | null>();
    const renderPdf = vi.fn(() => encoding.promise);
    __resetForTest({ upload, render, renderPdf });
    const file = new Blob([new Uint8Array(8)], { type: "application/pdf" });
    const local = thumbnailFromLocalFile("a", file, "pdf");
    // The list refreshes while the upload's preview is still being made.
    const listed = backfillBlobThumbnail(doc("a", { type: "pdf" }));
    encoding.resolve(fakeCanvas(20, 20));
    expect(await listed).toEqual(await local);
    expect(renderPdf).toHaveBeenCalledTimes(1);
    expect(render).not.toHaveBeenCalled();
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it("skips a local file too large to preview", async () => {
    const renderPdf = vi.fn();
    __resetForTest({ upload, renderPdf });
    const big = { size: BACKFILL_MAX_BYTES + 1 } as Blob;
    expect(await thumbnailFromLocalFile("a", big, "pdf")).toBeNull();
    expect(renderPdf).not.toHaveBeenCalled();
  });

  it("forgets a PDF render the viewer cut short by closing", async () => {
    __resetForTest({ upload });
    const closed = {
      loadingTask: { destroyed: true },
      getPage: () => Promise.reject(new Error("Worker was destroyed")),
    } as unknown as PDFDocumentProxy;
    expect(await backfillThumbnailFromPdf("a", closed)).toBeNull();
    const open = {
      loadingTask: { destroyed: false },
      getPage: () =>
        Promise.resolve({
          getViewport: () => ({ width: 100, height: 100 }),
          render: () => ({ promise: Promise.resolve() }),
        }),
    } as unknown as PDFDocumentProxy;
    expect(await backfillThumbnailFromPdf("a", open)).toEqual({
      thumbnailVersion: "v",
      thumbnailHash: "h",
    });
  });

  it("remembers a PDF that fails to render while still open", async () => {
    __resetForTest({ upload });
    const broken = {
      loadingTask: { destroyed: false },
      getPage: vi.fn(() => Promise.reject(new Error("bad page"))),
    };
    const pdf = broken as unknown as PDFDocumentProxy;
    expect(await backfillThumbnailFromPdf("a", pdf)).toBeNull();
    expect(await backfillThumbnailFromPdf("a", pdf)).toBeNull();
    expect(broken.getPage).toHaveBeenCalledTimes(1);
  });

  it("shares its memory with a viewer that already holds the picture", async () => {
    const render = vi.fn().mockResolvedValue(fakeCanvas(20, 20));
    __resetForTest({ upload, render });
    await backfillThumbnailFrom("a", fakeCanvas(20, 20));
    await backfillBlobThumbnail(doc("a"));
    expect(render).not.toHaveBeenCalled();
    expect(upload).toHaveBeenCalledTimes(1);
  });
});
