/**
 * Hand-built IR fixtures for the HWP mapper tests.
 */
import {
  defaultCharShape,
  defaultParaShape,
  emptyFontFaces,
  type HwpBinData,
  type HwpCharShape,
  type HwpControl,
  type HwpDocument,
  type HwpInline,
  type HwpParagraph,
  type HwpParaShape,
  type HwpSection,
  type HwpTableCell,
} from '../../../src/import/hwp/ir.js';
import { DEFAULT_HWP_LIMITS } from '../../../src/import/hwp/limits.js';
import { HwpImportReport } from '../../../src/import/hwp/report.js';
import { mapHwpToDocument, type MapOptions } from '../../../src/import/hwp/hwp-to-document.js';

export const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
export const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
export const BMP_BYTES = (() => {
  const b = new Uint8Array(40);
  b[0] = 0x42;
  b[1] = 0x4d;
  b[14] = 40; // BITMAPINFOHEADER, 2 × 1 px
  b[18] = 2;
  b[22] = 1;
  return b;
})();
export const WMF_BYTES = new Uint8Array([0xd7, 0xcd, 0xc6, 0x9a, 0, 0, 0, 0]);

export function makeDoc(overrides: Partial<HwpDocument> = {}): HwpDocument {
  const fontFaces = emptyFontFaces();
  fontFaces[0] = [{ name: '함초롬바탕' }];
  fontFaces[1] = [{ name: 'Arial' }];
  return {
    format: 'hwpx',
    version: '1.4',
    fontFaces,
    charShapes: [defaultCharShape()],
    paraShapes: [defaultParaShape()],
    styles: [{ name: '바탕글', kind: 'para', paraShapeId: 0, charShapeId: 0 }],
    borderFills: [],
    numberings: [],
    bullets: [],
    binData: new Map(),
    sections: [section([])],
    ...overrides,
  };
}

export function section(paragraphs: HwpParagraph[], extra: Partial<HwpSection> = {}): HwpSection {
  return { headers: [], footers: [], paragraphs, ...extra };
}

export function para(inlines: HwpInline[], extra: Partial<HwpParagraph> = {}): HwpParagraph {
  return { paraShapeId: 0, styleId: 0, inlines, ...extra };
}

export function text(t: string, charShapeId = 0, href?: string): HwpInline {
  return href ? { kind: 'text', charShapeId, text: t, href } : { kind: 'text', charShapeId, text: t };
}

export function control(c: HwpControl): HwpInline {
  return { kind: 'control', control: c };
}

export function charShape(patch: Partial<HwpCharShape>): HwpCharShape {
  return { ...defaultCharShape(), ...patch };
}

export function paraShape(patch: Partial<HwpParaShape>): HwpParaShape {
  return { ...defaultParaShape(), ...patch };
}

export function cell(
  row: number,
  col: number,
  content: string,
  extra: Partial<HwpTableCell> = {},
): HwpTableCell {
  return {
    row,
    col,
    rowSpan: 1,
    colSpan: 1,
    width: 7200,
    height: 1000,
    verticalAlign: 'top',
    paragraphs: [para([text(content)])],
    ...extra,
  };
}

export function bin(bytes: Uint8Array, ext = 'png', kind: HwpBinData['kind'] = 'embedding'): HwpBinData {
  return { ext, kind, load: async () => bytes };
}

export async function run(
  ir: HwpDocument,
  options: Partial<MapOptions> = {},
): Promise<{ doc: Awaited<ReturnType<typeof mapHwpToDocument>>; report: HwpImportReport }> {
  const report = options.report ?? new HwpImportReport();
  const doc = await mapHwpToDocument(ir, { limits: DEFAULT_HWP_LIMITS, ...options, report });
  return { doc, report };
}

export function blockText(b: { inlines: { text: string }[] }): string {
  return b.inlines.map((i) => i.text).join('');
}
