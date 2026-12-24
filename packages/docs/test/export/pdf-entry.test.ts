// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

const loaded = vi.hoisted(() => ({ pdfLib: false }));
vi.mock('pdf-lib', async (original) => {
  loaded.pdfLib = true;
  return original();
});

describe('PdfExporter of the browser entry', () => {
  it('loads the PDF engine with the first export, not with the editor', async () => {
    const { PdfExporter, createEmptyBlock } = await import('../../src/index.js');
    expect(loaded.pdfLib).toBe(false);
    const measurer = { measureWidth: (text: string) => text.length * 8 };
    const blob = await PdfExporter.export({ blocks: [createEmptyBlock()] }, { measurer });
    expect(loaded.pdfLib).toBe(true);
    expect(blob.type).toBe('application/pdf');
    expect(blob.size).toBeGreaterThan(500);
  }, 30_000);
});
