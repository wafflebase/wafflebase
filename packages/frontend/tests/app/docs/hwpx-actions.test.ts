import { afterEach, describe, expect, it, vi } from "vitest";
import { Doc } from "@wafflebase/docs";
import * as utils from "@/app/docs/export-utils";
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

describe("exportHwpxAndDownload", () => {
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
