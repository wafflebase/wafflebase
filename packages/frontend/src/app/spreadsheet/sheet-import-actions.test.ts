import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  XlsxDrawingObjectInput,
  XlsxImportOptions,
} from "@wafflebase/sheets";

const mocks = vi.hoisted(() => ({
  importXlsxWorkbook: vi.fn(),
  parseXlsxDrawingObject: vi.fn(),
  docsImageUploader: vi.fn(),
}));

vi.mock("@wafflebase/sheets", () => ({
  importXlsxWorkbook: mocks.importXlsxWorkbook,
  getUniqueTabName: (
    _tabs: Record<string, unknown>,
    preferred: string,
    fallback: string,
  ) => preferred || fallback,
}));

vi.mock("@wafflebase/slides", () => ({
  parseXlsxDrawingObject: mocks.parseXlsxDrawingObject,
}));

vi.mock("@/app/docs/export-utils", () => ({
  docsImageUploader: mocks.docsImageUploader,
}));

import { importXlsx } from "./sheet-import-actions";

const SHEET = {
  name: "S1",
  worksheet: {},
  cellCount: 0,
  rowCount: 0,
  columnCount: 0,
};

function drawingInput(): XlsxDrawingObjectInput {
  return {
    objectXml: "<xdr:sp/>",
    drawingPartPath: "xl/drawings/drawing1.xml",
    rels: new Map(),
    readBytes: async () => undefined,
    width: 100,
    height: 50,
  };
}

/** The options the importer was handed on its (first) call. */
function passedOptions(): Required<XlsxImportOptions> {
  return mocks.importXlsxWorkbook.mock.calls[0][1];
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.importXlsxWorkbook.mockReset();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  mocks.importXlsxWorkbook.mockResolvedValue([SHEET]);
});

describe("importXlsx drawings", () => {
  it("passes both a drawing parser and an image uploader", async () => {
    await importXlsx(new File([new Uint8Array([1])], "Book.xlsx"));

    expect(mocks.importXlsxWorkbook).toHaveBeenCalledOnce();
    const options = passedOptions();
    expect(typeof options.parseDrawingObject).toBe("function");
    expect(typeof options.uploadImage).toBe("function");
  });

  it("parses drawing objects with the slides DrawingML adapter", async () => {
    const element = { type: "shape", id: "e1" };
    mocks.parseXlsxDrawingObject.mockResolvedValue(element);
    await importXlsx(new File([new Uint8Array([1])], "Book.xlsx"));

    const input = drawingInput();
    await expect(passedOptions().parseDrawingObject(input)).resolves.toBe(
      element,
    );
    expect(mocks.parseXlsxDrawingObject).toHaveBeenCalledWith(input);
  });

  it("drops one drawing object instead of failing when parsing throws", async () => {
    mocks.parseXlsxDrawingObject.mockRejectedValue(new Error("bad xml"));
    await importXlsx(new File([new Uint8Array([1])], "Book.xlsx"));

    await expect(
      passedOptions().parseDrawingObject(drawingInput()),
    ).resolves.toBeNull();
  });

  it("uploads pictures as a typed blob and returns the stored URL", async () => {
    mocks.docsImageUploader.mockResolvedValue("https://api/images/abc");
    await importXlsx(new File([new Uint8Array([1])], "Book.xlsx"));

    const url = await passedOptions().uploadImage(
      new Uint8Array([0x89, 0x50]),
      "image/png",
    );

    expect(url).toBe("https://api/images/abc");
    const [blob, filename] = mocks.docsImageUploader.mock.calls[0];
    expect(blob).toBeInstanceOf(Blob);
    expect((blob as Blob).type).toBe("image/png");
    expect(filename).toBe("image.png");
  });

  it("falls back to a drawing-free import when the drawing pass throws", async () => {
    mocks.importXlsxWorkbook
      .mockRejectedValueOnce(new Error("upload failed"))
      .mockResolvedValueOnce([SHEET]);

    const { document } = await importXlsx(
      new File([new Uint8Array([1])], "Book.xlsx"),
    );

    expect(document.tabs["tab-1"].name).toBe("S1");
    expect(mocks.importXlsxWorkbook).toHaveBeenCalledTimes(2);
    // The retry asks for no drawings at all.
    expect(mocks.importXlsxWorkbook.mock.calls[1][1]).toBeUndefined();
  });

  it("still surfaces a workbook the plain import cannot read either", async () => {
    mocks.importXlsxWorkbook.mockRejectedValue(new Error("not a zip"));

    await expect(
      importXlsx(new File([new Uint8Array([1])], "Book.xlsx")),
    ).rejects.toThrow("not a zip");
  });
});
