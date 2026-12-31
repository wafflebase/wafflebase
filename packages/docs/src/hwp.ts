// `@wafflebase/docs/hwp` — Hangul (.hwp / .hwpx / HWP 3.x) import, .hwpx export.
//
// A separate entry, not part of `src/index.ts`: the importer (three format
// readers, a CFB container reader, AES for distribution documents, Johab
// tables) and the exporter are only needed when someone uploads or downloads
// a Hangul file. Shipping them in the main browser entry would put them in the
// shared editor chunk every docs, slides and board session downloads. The
// frontend imports this subpath lazily from `hwp-actions.ts` and
// `hwpx-actions.ts`. Node consumers (the CLI) also get the same API from
// `src/node.ts`.
export {
  HwpImporter,
  HwpImportError,
  HwpImportReport,
  sniffHwpFormat,
} from './import/hwp/index.js';
export type {
  HwpFormat,
  HwpImportOptions,
  HwpImportResult,
  HwpImportErrorCode,
  HwpNotice,
  HwpNoticeKind,
  ImageConverter as HwpImageConverter,
} from './import/hwp/index.js';

// WMF / EMF → PNG (browser: needs OffscreenCanvas). Hangul files embed
// charts and clip art as metafiles; pass this to `convertImage` for the
// `image/wmf` / `image/emf` MIME types. Kept out of `src/node.ts`.
export { rasterizeMetafile } from './import/hwp/metafile/index.js';
export type { RasterizeOptions as MetafileRasterizeOptions } from './import/hwp/metafile/index.js';

// The simple ones as SVG, for a host without a canvas (the CLI).
export { drawingSvg, type DrawingSvg } from './import/hwp/metafile/svg.js';

// Document → .hwpx.
export { HwpxExporter, HwpxExportReport } from './export/hwpx/index.js';
export type { HwpxExportResult, HwpxNotice, HwpxNoticeKind } from './export/hwpx/index.js';
