import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const rasterizeMetafile = vi.fn();
vi.mock("@wafflebase/docs/hwp", () => ({
  HwpImporter: { import: vi.fn() },
  rasterizeMetafile: (...args: unknown[]) => rasterizeMetafile(...args),
}));
vi.mock("./export-utils", () => ({ docsImageUploader: vi.fn() }));

const { browserImageConverter } = await import("./hwp-actions");

describe("browserImageConverter", () => {
  beforeEach(() => rasterizeMetafile.mockReset());

  it("routes WMF and EMF through the metafile rasterizer", async () => {
    const png = new Uint8Array([0x89, 0x50]);
    rasterizeMetafile.mockResolvedValueOnce(png).mockResolvedValueOnce(undefined);
    const bytes = new Uint8Array([1, 2, 3]);
    expect(await browserImageConverter(bytes, "image/wmf")).toEqual({
      bytes: png,
      mime: "image/png",
    });
    expect(await browserImageConverter(bytes, "image/emf")).toBeUndefined();
    expect(rasterizeMetafile.mock.calls.map((c) => c[1])).toEqual([
      "wmf",
      "emf",
    ]);
  });

  describe("bitmaps", () => {
    afterEach(() => vi.unstubAllGlobals());

    function stubDecoder(decode: (blob: Blob) => Promise<unknown>) {
      const drawn: unknown[][] = [];
      const canvases: { width: number; height: number }[] = [];
      const blobTypes: (string | undefined)[] = [];
      const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
      class FakeOffscreenCanvas {
        constructor(
          public width: number,
          public height: number,
        ) {
          canvases.push({ width, height });
        }
        getContext(kind: string) {
          expect(kind).toBe("2d");
          return { drawImage: (...args: unknown[]) => drawn.push(args) };
        }
        async convertToBlob(opts?: { type?: string }) {
          blobTypes.push(opts?.type);
          return new Blob([png], { type: "image/png" });
        }
      }
      const createImageBitmap = vi.fn(decode);
      vi.stubGlobal("createImageBitmap", createImageBitmap);
      vi.stubGlobal("OffscreenCanvas", FakeOffscreenCanvas);
      return { createImageBitmap, drawn, canvases, blobTypes, png };
    }

    it("re-encodes a decoded bitmap as PNG", async () => {
      const bitmap = { width: 3, height: 2, close: vi.fn() };
      const stub = stubDecoder(async () => bitmap);
      const bmp = new Uint8Array([0x42, 0x4d, 1, 2, 3]);

      const out = await browserImageConverter(bmp, "image/bmp");

      expect(out?.mime).toBe("image/png");
      expect(Array.from(out!.bytes)).toEqual(Array.from(stub.png));
      // The source bytes went to the decoder as a typed Blob.
      const blob = stub.createImageBitmap.mock.calls[0][0] as Blob;
      expect(blob.type).toBe("image/bmp");
      expect(new Uint8Array(await blob.arrayBuffer())).toEqual(bmp);
      // Canvas sized to the bitmap, drawn at the origin, encoded as PNG.
      expect(stub.canvases).toEqual([{ width: 3, height: 2 }]);
      expect(stub.drawn).toEqual([[bitmap, 0, 0]]);
      expect(stub.blobTypes).toEqual(["image/png"]);
      expect(bitmap.close).toHaveBeenCalledOnce();
      expect(rasterizeMetafile).not.toHaveBeenCalled();
    });

    it("encodes only the cropped window when asked to crop", async () => {
      const bitmap = { width: 200, height: 100, close: vi.fn() };
      const stub = stubDecoder(async () => bitmap);
      const out = await browserImageConverter(
        new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
        "image/png",
        { left: 0.1, top: 0, right: 0, bottom: 0.25 },
      );
      expect(out?.mime).toBe("image/png");
      expect(stub.canvases).toEqual([{ width: 180, height: 75 }]);
      expect(stub.drawn).toEqual([[bitmap, 20, 0, 180, 75, 0, 0, 180, 75]]);
      expect(bitmap.close).toHaveBeenCalledOnce();
    });

    it("resolves undefined when the browser cannot decode the bitmap", async () => {
      const stub = stubDecoder(async () => {
        throw new DOMException("bad image", "InvalidStateError");
      });
      expect(
        await browserImageConverter(new Uint8Array([1]), "image/tiff"),
      ).toBeUndefined();
      expect(stub.createImageBitmap).toHaveBeenCalledOnce();
      expect(stub.drawn).toEqual([]);
    });

    it("does not send metafiles to createImageBitmap", async () => {
      const stub = stubDecoder(async () => ({ width: 1, height: 1, close() {} }));
      rasterizeMetafile.mockResolvedValueOnce(new Uint8Array([9]));
      expect(await browserImageConverter(new Uint8Array([1]), "image/emf")).toEqual({
        bytes: new Uint8Array([9]),
        mime: "image/png",
      });
      expect(stub.createImageBitmap).not.toHaveBeenCalled();
    });

    it("resolves undefined without createImageBitmap", async () => {
      vi.stubGlobal("createImageBitmap", undefined);
      expect(
        await browserImageConverter(new Uint8Array([1]), "image/bmp"),
      ).toBeUndefined();
    });
  });
});
