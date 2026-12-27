import { afterEach, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => [] as string[]);
vi.mock("@/components/text-formatting/font-catalog", () => ({
  ensureFontLink: async (family: string) => void calls.push(`link ${family}`),
}));
vi.mock("@/app/docs/export-utils", () => ({
  docsImageFetcher: undefined,
  downloadBlob: () => {},
  safeFilename: (title: string) => title,
}));
vi.mock("@wafflebase/docs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@wafflebase/docs")>()),
  CanvasTextMeasurer: class {},
  PdfExporter: { export: async () => void calls.push("export") },
}));

// What the export loads on demand, here so that the time it takes is not the test's.
import "@wafflebase/docs";
import "@/components/text-formatting/font-files.data";
import { exportPdfAndDownload } from "@/app/docs/pdf-actions";
import type { Document } from "@wafflebase/docs";

afterEach(() => {
  Reflect.deleteProperty(document, "fonts");
  calls.length = 0;
});

it("loads both weights of a substitute font before measuring", async () => {
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: {
      load: async (font: string) => {
        await new Promise((resolve) => setTimeout(resolve));
        calls.push(font);
        // A weight that cannot load does not stop the export.
        if (font.startsWith("700")) throw new Error("offline");
        return [];
      },
    },
  });
  const text = (fontFamily: string) => ({
    id: fontFamily, type: "paragraph", style: {}, inlines: [{ text: "x", style: { fontFamily } }],
  });
  await exportPdfAndDownload(
    { blocks: [text("Arial")], header: { blocks: [text("Calibri")], marginFromEdge: 48 } } as unknown as Document,
    "t",
  );
  expect(calls).toEqual(["link Carlito", '400 16px "Carlito"', '700 16px "Carlito"', "export"]);
});
