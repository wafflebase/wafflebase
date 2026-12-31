'use strict';

// Renders one Korean document through the built backend's real render thread,
// with the fonts on disk (`PDF_FONT_DIR`, or `pnpm backend fonts:pdf`). Jest
// runs the TypeScript sources, so nothing else starts `render.worker.js`.
//
// Usage (after `pnpm backend build`, from packages/backend, or inside the
// image, also with `--network none`):
//   node test/smoke-docs-render.cjs [output.pdf]

const { writeFileSync } = require('node:fs');
const {
  WorkerDocsRenderer,
} = require('../dist/docs-render/worker-docs-renderer');

const TEXT = '정보공개 청구서 Wafflebase 2026';

async function main() {
  const renderer = new WorkerDocsRenderer();
  try {
    const run = { text: TEXT, style: { fontFamily: 'Batang', bold: true } };
    const doc = {
      blocks: [{ id: 'b1', type: 'paragraph', inlines: [run], style: {} }],
    };
    const pdf = await renderer.exportPdf(doc, 'Smoke');
    const head = Buffer.from(pdf.bytes.subarray(0, 5)).toString();
    if (head !== '%PDF-' || pdf.pages !== 1 || pdf.problems.length > 0) {
      throw new Error(
        `Unexpected result: ${head} ${pdf.pages} page(s) ${pdf.problems}`,
      );
    }
    if (process.argv[2]) writeFileSync(process.argv[2], pdf.bytes);
    console.log(`ok  one page, ${pdf.bytes.byteLength} bytes`);
  } finally {
    await renderer.onModuleDestroy();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
