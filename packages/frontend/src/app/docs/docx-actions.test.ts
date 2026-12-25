// @vitest-environment dom-free
import { describe, expect, it, vi } from "vitest";

const importer = vi.hoisted(() => vi.fn());
const convert = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@wafflebase/docs", async (original) => ({
  ...(await original<object>()),
  DocxImporter: { import: importer },
}));
vi.mock("./hwp-actions", () => ({ browserImageConverter: convert }));

import { importDocx } from "./docx-actions";

describe("importDocx", () => {
  it("hands images to the shared converter and counts the skipped ones", async () => {
    importer.mockImplementation(async (_buf, _upload, _progress, options) => {
      await options.convertImage(new Uint8Array([1]), "image/wmf");
      options.onImageSkipped();
      return { blocks: [] };
    });
    const out = await importDocx(new File([new Uint8Array([1])], "a.docx"));
    expect(convert).toHaveBeenCalledWith(new Uint8Array([1]), "image/wmf");
    expect(out).toEqual({ doc: { blocks: [] }, fileName: "a.docx", imagesSkipped: 1 });
  });
});
