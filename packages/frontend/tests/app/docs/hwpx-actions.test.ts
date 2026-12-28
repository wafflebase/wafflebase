// @vitest-environment dom-free
import { afterEach, describe, expect, it, vi } from "vitest";
import { Doc } from "@wafflebase/docs";
import * as utils from "@/app/docs/export-utils";
import * as hwpActions from "@/app/docs/hwp-actions";
import { exportHwpxAndDownload } from "@/app/docs/hwpx-actions";

afterEach(() => vi.restoreAllMocks());

function docWithImage(src: string) {
  const { document } = Doc.create();
  document.blocks[0].inlines = [
    { text: "before", style: {} },
    { text: "\uFFFC", style: { image: { src, width: 10, height: 10 } } },
  ];
  return document;
}

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);

/** What the export downloads when the picture is served as `type`. */
async function exportImage(type: string, bytes: Uint8Array) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(bytes as BodyInit, { headers: { "Content-Type": type } })),
  );
  vi.spyOn(utils, "downloadBlob").mockImplementation(() => {});
  try {
    return await exportHwpxAndDownload(docWithImage("https://example.com/a"), "Plan");
  } finally {
    vi.unstubAllGlobals();
  }
}

describe("exportHwpxAndDownload", () => {
  it("passes a picture Hangul opens through, without converting it", async () => {
    const convert = vi.spyOn(hwpActions, "browserImageConverter");
    expect(await exportImage("image/png", PNG)).toBeUndefined();
    expect(convert).not.toHaveBeenCalled();
  });

  it("writes a WebP picture as PNG", async () => {
    const convert = vi
      .spyOn(hwpActions, "browserImageConverter")
      .mockResolvedValue({ bytes: PNG, mime: "image/png" } as never);
    expect(await exportImage("image/webp", new Uint8Array([1, 2]))).toBeUndefined();
    expect(convert).toHaveBeenCalledWith(new Uint8Array([1, 2]), "image/webp");
  });

  it("counts a picture that can't be converted", async () => {
    vi.spyOn(hwpActions, "browserImageConverter").mockResolvedValue(null as never);
    expect(await exportImage("image/webp", new Uint8Array([1, 2]))).toMatch(/1 image/);
  });

  it("leaves out a picture it can't fetch and says so, instead of failing", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 404 })));
    const download = vi.spyOn(utils, "downloadBlob").mockImplementation(() => {});
    try {
      const notice = await exportHwpxAndDownload(
        docWithImage("https://example.com/gone.png"),
        "Plan",
      );
      expect(notice).toMatch(/1 image/);
      expect(download).toHaveBeenCalledWith(expect.any(Blob), "Plan.hwpx");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
