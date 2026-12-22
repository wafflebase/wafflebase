// `@wafflebase/docs/hwp` — Hangul (.hwp / .hwpx / HWP 3.x) import.
//
// A separate entry, not part of `src/index.ts`: the importer (three format
// readers, a CFB container reader, AES for distribution documents, Johab
// tables) is only needed when someone uploads a Hangul file. Shipping it in
// the main browser entry would put it in the shared editor chunk every docs,
// slides and board session downloads. The frontend imports this subpath
// lazily from `hwp-actions.ts`. Node consumers (the CLI) also get the same
// API from `src/node.ts`.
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
