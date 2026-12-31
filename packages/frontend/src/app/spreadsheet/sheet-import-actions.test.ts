// @vitest-environment dom-free
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  XlsxDrawingObjectInput,
  XlsxImportOptions,
} from "@wafflebase/sheets";

const mocks = vi.hoisted(() => ({
  importXlsxWorkbook: vi.fn(),
  parseXlsxDrawingObject: vi.fn(),
  uploadImageFile: vi.fn(),
}));

vi.mock("@wafflebase/sheets", () => ({
  importXlsxWorkbook: mocks.importXlsxWorkbook,
  importedSheetTabId: (index: number) => `tab-${index + 1}`,
  getUniqueTabName: (
    _tabs: Record<string, unknown>,
    preferred: string,
    fallback: string,
  ) => preferred || fallback,
}));

vi.mock("@wafflebase/slides", () => ({
  parseXlsxDrawingObject: mocks.parseXlsxDrawingObject,
}));

vi.mock("./image-upload", () => ({
  uploadImageFile: mocks.uploadImageFile,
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

describe("importXlsx charts", () => {
  it("counts the charts that were left out of every sheet", async () => {
    const skipped = { name: "Chart 1", reason: "type" };
    mocks.importXlsxWorkbook.mockResolvedValue([
      { ...SHEET, skippedCharts: [skipped, skipped] },
      SHEET,
      { ...SHEET, skippedCharts: [skipped] },
    ]);
    const file = new File([new Uint8Array([1])], "Book.xlsx");
    expect((await importXlsx(file)).skippedCharts).toBe(3);

    mocks.importXlsxWorkbook.mockResolvedValue([SHEET]);
    expect(await importXlsx(file)).not.toHaveProperty("skippedCharts");
  });
});

describe("importXlsx formatting", () => {
  it("counts the rules and links that were left out of every sheet", async () => {
    mocks.importXlsxWorkbook.mockResolvedValue([
      { ...SHEET, skippedConditionalFormats: 2, skippedHyperlinks: 1 },
      { ...SHEET, skippedConditionalFormats: 1 },
    ]);
    const file = new File([new Uint8Array([1])], "Book.xlsx");
    expect(await importXlsx(file)).toMatchObject({
      skippedConditionalFormats: 3,
      skippedHyperlinks: 1,
    });

    mocks.importXlsxWorkbook.mockResolvedValue([SHEET]);
    const full = await importXlsx(file);
    expect(full).not.toHaveProperty("skippedConditionalFormats");
    expect(full).not.toHaveProperty("skippedHyperlinks");
  });
});

describe("importXlsx left-out counts", () => {
  it.each([
    "skippedFormulas",
    "skippedDataValidations",
    "skippedFilters",
    "skippedComments",
  ])("adds up %s, and leaves it out at none", async (field) => {
    mocks.importXlsxWorkbook.mockResolvedValue([
      { ...SHEET, [field]: 2 },
      { ...SHEET, [field]: 3 },
    ]);
    const file = new File([new Uint8Array([1])], "Book.xlsx");
    expect(await importXlsx(file)).toHaveProperty(field, 5);

    mocks.importXlsxWorkbook.mockResolvedValue([SHEET]);
    expect(await importXlsx(file)).not.toHaveProperty(field);
  });
});

describe("importXlsx drawings", () => {
  it("passes a drawing parser and, with a workspace, an image uploader", async () => {
    await importXlsx(new File([new Uint8Array([1])], "Book.xlsx"), {
      workspaceId: "ws-1",
    });

    expect(mocks.importXlsxWorkbook).toHaveBeenCalledOnce();
    const options = passedOptions();
    expect(typeof options.parseDrawingObject).toBe("function");
    expect(typeof options.uploadImage).toBe("function");
  });

  it("skips pictures when no workspace is named", async () => {
    await importXlsx(new File([new Uint8Array([1])], "Book.xlsx"));

    expect(typeof passedOptions().parseDrawingObject).toBe("function");
    expect(passedOptions().uploadImage).toBeUndefined();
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

  it("uploads pictures to the workspace image route", async () => {
    mocks.uploadImageFile.mockResolvedValue({
      id: "abc",
      url: "https://api/v1/workspaces/ws-1/images/abc",
      width: 3,
      height: 2,
    });
    await importXlsx(new File([new Uint8Array([1])], "Book.xlsx"), {
      workspaceId: "ws-1",
    });

    const url = await passedOptions().uploadImage(
      new Uint8Array([0x89, 0x50]),
      "image/png",
    );

    expect(url).toBe("https://api/v1/workspaces/ws-1/images/abc");
    const [file, workspaceId] = mocks.uploadImageFile.mock.calls[0];
    expect(file).toBeInstanceOf(File);
    expect((file as File).type).toBe("image/png");
    expect((file as File).name).toBe("image.png");
    expect(workspaceId).toBe("ws-1");
  });

  it("still surfaces a workbook the plain import cannot read either", async () => {
    mocks.importXlsxWorkbook.mockRejectedValue(new Error("not a zip"));

    await expect(
      importXlsx(new File([new Uint8Array([1])], "Book.xlsx")),
    ).rejects.toThrow("not a zip");
  });
});
