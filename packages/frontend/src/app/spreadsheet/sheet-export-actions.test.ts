import JSZip from "jszip";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createWorksheet,
  importXlsxWorkbook,
  type SheetShape,
  type SpreadsheetDocument,
  type Worksheet,
} from "@wafflebase/sheets";
import * as utils from "@/app/docs/export-utils";
import { setImageUrlResolver } from "./image-cache";
import { browserCodec } from "./image-downscale";
import { exportXlsxAndDownload } from "./sheet-export-actions";
import { parseDrawingObjectWithSlides } from "./xlsx-drawing-parser";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const place = { anchor: "B2", offsetX: 3, offsetY: 4, width: 200, height: 100 };

const withImage = (src: string): Partial<Worksheet> => ({
  images: {
    i: { id: "i", src, ...place, originalWidth: 1, originalHeight: 1 },
  },
});

async function exportSheet(overrides: Partial<Worksheet>) {
  const root: SpreadsheetDocument = {
    tabs: { s: { id: "s", name: "Plan", type: "sheet" } },
    tabOrder: ["s"],
    sheets: { s: createWorksheet(overrides) },
  };
  const download = vi.spyOn(utils, "downloadBlob").mockImplementation(() => {});
  const report = await exportXlsxAndDownload(root, "Plan");
  const bytes = await download.mock.calls[0][0].arrayBuffer();
  return { report, bytes, zip: await JSZip.loadAsync(bytes) };
}

function serve(type: string, bytes: Uint8Array, status = 200) {
  const fetch = vi.fn(
    async () =>
      new Response(bytes as BodyInit, {
        status,
        headers: { "Content-Type": type },
      }),
  );
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

describe("exportXlsxAndDownload", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    setImageUrlResolver(null);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("writes an image Excel shows as it is, fetched as the viewer may", async () => {
    setImageUrlResolver((src) => `${src}?token=t`);
    const fetch = serve("image/png", PNG);
    const decode = vi.spyOn(browserCodec, "decode");
    const { report, zip } = await exportSheet(withImage("https://a.test/i"));
    expect(report.images).toBe(0);
    expect(await zip.file("xl/media/image1.png")!.async("uint8array")).toEqual(
      PNG,
    );
    // A public image cannot be read with cookies.
    expect(fetch).toHaveBeenCalledWith(
      "https://a.test/i?token=t",
      expect.objectContaining({
        credentials: "omit",
        signal: expect.any(AbortSignal),
      }),
    );
    expect(decode).not.toHaveBeenCalled();
  });

  it("sends cookies for an image of our own", async () => {
    const fetch = serve("image/png", PNG);
    await exportSheet(withImage(`${window.location.origin}/images/i`));
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining("/images/i"),
      expect.objectContaining({ credentials: "include" }),
    );
  });

  it("goes by the bytes of an image, not by the type it is sent with", async () => {
    const decode = vi.spyOn(browserCodec, "decode");
    serve("application/octet-stream", PNG);
    const { report } = await exportSheet(withImage("https://a.test/i"));
    expect(report.images).toBe(0);
    expect(decode).not.toHaveBeenCalled();
  });

  it("converts a WebP image to PNG", async () => {
    serve("image/webp", new Uint8Array([1, 2]));
    const close = vi.fn();
    vi.spyOn(browserCodec, "decode").mockResolvedValue({
      width: 8,
      height: 6,
      close,
    });
    const encode = vi
      .spyOn(browserCodec, "encode")
      .mockResolvedValue(new Blob([PNG as BlobPart], { type: "image/png" }));
    const { report, zip } = await exportSheet(withImage("https://a.test/i"));
    expect(report.images).toBe(0);
    expect(zip.file("xl/media/image1.png")).not.toBeNull();
    expect(encode.mock.calls[0].slice(1, 4)).toEqual([8, 6, "image/png"]);
    expect(close).toHaveBeenCalled();
  });

  it("counts an image it cannot fetch or convert", async () => {
    serve("image/png", PNG, 403);
    expect((await exportSheet(withImage("https://a.test/i"))).report.images).toBe(1);
    vi.restoreAllMocks();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    serve("image/webp", new Uint8Array([1]));
    vi.spyOn(browserCodec, "decode").mockRejectedValue(new Error("no"));
    expect((await exportSheet(withImage("https://a.test/i"))).report.images).toBe(1);
  });

  it("writes a shape at the size it was resized to", async () => {
    const color = { kind: "srgb", value: "#4472C4" };
    const shape: SheetShape = {
      id: "s",
      ...place,
      name: "Box",
      element: {
        id: "e",
        type: "shape",
        frame: { x: 0, y: 0, w: 50, h: 50, rotation: 0 },
        data: { kind: "ellipse", fill: color },
      },
    };
    const { report, bytes } = await exportSheet({ shapes: { s: shape } });
    expect(report.shapes).toBe(0);
    const [plan] = await importXlsxWorkbook(bytes, {
      parseDrawingObject: parseDrawingObjectWithSlides,
    });
    const [back] = Object.values(plan.worksheet.shapes ?? {});
    expect(back).toMatchObject({ ...place, name: "Box" });
    expect(back.element).toMatchObject({
      type: "shape",
      frame: { w: 200, h: 100 },
      data: { kind: "ellipse", fill: color },
    });
  });

  it("keeps the members of a group in their places", async () => {
    const member = (id: string, x: number) => ({
      id,
      type: "shape",
      frame: { x, y: 0, w: 40, h: 50, rotation: 0 },
      data: { kind: "rect" },
    });
    const shape: SheetShape = {
      id: "s",
      ...place,
      element: {
        id: "g",
        type: "group",
        frame: { x: 0, y: 0, w: 100, h: 50, rotation: 0 },
        data: { children: [member("a", 0), member("b", 60)] },
      },
    };
    const { bytes } = await exportSheet({ shapes: { s: shape } });
    const [plan] = await importXlsxWorkbook(bytes, {
      parseDrawingObject: parseDrawingObjectWithSlides,
    });
    const [back] = Object.values(plan.worksheet.shapes ?? {});
    expect(back).toMatchObject(place);
    const { refSize, children } = back.element.data as {
      refSize: { w: number; h: number };
      children: Array<{ frame: { x: number; w: number } }>;
    };
    expect(children.map(({ frame }) => frame.x / refSize.w)).toEqual([0, 0.6]);
    expect(children[1].frame.w / refSize.w).toBeCloseTo(0.4);
  });

  it("counts a shape without a usable element", async () => {
    const shape = { id: "s", ...place, element: {} } as unknown as SheetShape;
    expect((await exportSheet({ shapes: { s: shape } })).report.shapes).toBe(1);
  });
});
