'use strict';

// Fills and exports one made-up form through the built backend's real render
// thread, with the fonts on disk (`PDF_FONT_DIR`, or `pnpm backend fonts:pdf`). Jest
// runs the TypeScript sources, so nothing else starts `render.worker.js`.
//
// Usage (after `pnpm backend build`, from packages/backend, or inside the
// image, also with `--network none`):
//   node test/smoke-docs-render.cjs [output.pdf]

const assert = require('node:assert/strict');
const { writeFileSync } = require('node:fs');
const { applyFillEdits } = require('@wafflebase/docs');
const {
  WorkerDocsRenderer,
} = require('../dist/docs-render/worker-docs-renderer');

const style = { fontFamily: '바탕', fontSize: 10 };
const cell = (id, text) => ({
  blocks: [
    {
      id,
      type: 'paragraph',
      inlines: [{ text, style }],
      // As in a form imported from Hangul, which alone uses the symbol fonts.
      style: { marginTop: 0, marginBottom: 0, hangulWidths: true },
    },
  ],
  style: {},
});
/** The form with `answer` in its blank. No bundled font has U+8FD9. */
const form = (answer) => ({
  blocks: [
    {
      id: 'table',
      type: 'table',
      inlines: [],
      style: {},
      tableData: {
        columnWidths: [0.2, 0.8],
        rows: [{ cells: [cell('label', '접수 ➔ 처리 这'), cell('a', answer)] }],
      },
    },
  ],
});
const LIST = {
  version: 1,
  source: {
    name: 'Smoke form',
    law: 'Test rule',
    revised: '2026-01-02',
    url: 'https://example.com/form',
    checkedAt: '2026-12-31',
  },
  pages: 1,
  lines: { a: { block: 'a', parts: [{ gap: '' }], fontSize: 10 } },
  fields: [
    { id: 'a', label: '내용', type: 'text', slots: [{ line: 'a', gap: 0 }] },
  ],
};
// Too wide for its cell at 10 pt, so the layout has to be measured.
const ANSWER = '가나다라마바사아자차'.repeat(6);

async function main() {
  const renderer = new WorkerDocsRenderer();
  try {
    const fill = await renderer.planFill(form(''), LIST, { a: ANSWER }, {});
    assert.equal(fill.ok, true);
    assert.equal(fill.plan.pages, 1);
    assert.equal(fill.plan.shrunk[0]?.field, 'a');

    const filled = applyFillEdits(form(''), fill.plan.edits);
    const pdf = await renderer.exportPdf(filled, 'Smoke');
    assert.equal(Buffer.from(pdf.bytes.subarray(0, 5)).toString(), '%PDF-');
    assert.equal(pdf.pages, 1);
    assert.deepEqual(pdf.problems, ['No font has these characters: 这']);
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
