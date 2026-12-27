import type { Block, Document as DocsDocument } from "@wafflebase/docs";
import { docsImageFetcher, downloadBlob, safeFilename } from "./export-utils";

/** Every font family the text of `doc` names. */
function familiesOf(doc: DocsDocument, regions: Block[]): Set<string> {
  const families = new Set<string>();
  const visit = (blocks: Block[]): void => {
    for (const block of blocks) {
      for (const { style } of block.inlines) if (style.fontFamily) families.add(style.fontFamily);
      for (const row of block.tableData?.rows ?? []) for (const cell of row.cells) visit(cell.blocks);
    }
  };
  visit([...doc.blocks, ...regions]);
  return families;
}

/**
 * Export the given Document as a PDF file and trigger a browser download.
 *
 * The PDF module (~200 KB gzipped: pdf-lib + fontkit + Noto fonts at runtime)
 * is loaded lazily via dynamic import so the initial app bundle stays
 * unaffected. If finer-grained code-splitting is needed later, we can add a
 * dedicated `@wafflebase/docs/pdf-exporter` sub-path export instead of going
 * through the package main entry.
 */
export async function exportPdfAndDownload(
  doc: DocsDocument,
  title: string,
  onProgress?: (done: number, total: number, phase: string) => void,
  metadata?: { title?: string; author?: string },
): Promise<void> {
  // Dynamic import keeps pdf-lib + fontkit out of the initial bundle.
  const { PdfExporter, CanvasTextMeasurer, metricTwin, regionsOf } = await import("@wafflebase/docs");
  // Curated-font TTF URL map (small) — loaded alongside the exporter so the
  // resolver lets the PDF embed the real face for any curated Google Font.
  const { FONT_FILES } = await import(
    "../../components/text-formatting/font-files.data"
  );
  // The export measures once, so a face it embeds in place of another has to be
  // there before: the canvas would measure whatever comes next in the chain.
  const { ensureFontLink } = await import("../../components/text-formatting/font-catalog");
  const twins = new Set([...familiesOf(doc, regionsOf(doc).flatMap(([, region]) => region.blocks))].map(metricTwin).filter((name) => name !== undefined));
  await Promise.all([...twins].map(async (twin) => {
    await ensureFontLink(twin);
    // Bold is a file of its own, with its own widths.
    await Promise.all(["400", "700"].map((weight) =>
      document.fonts?.load(`${weight} 16px "${twin}"`).catch(() => [])));
  }));
  // PdfExporter no longer falls back to an approximate measurer when the
  // browser canvas probe fails — every caller must supply one explicitly.
  // CanvasTextMeasurer owns its own OffscreenCanvas, so we don't have to
  // share the editor's visible ctx (which would be unsafe anyway).
  const blob = await PdfExporter.export(doc, {
    imageFetcher: docsImageFetcher,
    metadata: { title: metadata?.title ?? title, author: metadata?.author },
    measurer: new CanvasTextMeasurer(),
    // Own keys only: `family` is what a peer stored, `constructor` included.
    fontResolver: (family) => [family, metricTwin(family)]
      .map((name) => (name !== undefined && Object.prototype.hasOwnProperty.call(FONT_FILES, name) ? FONT_FILES[name] : undefined))
      .find((files) => files !== undefined),
    onProgress,
  });
  downloadBlob(blob, safeFilename(title, "pdf"));
}
