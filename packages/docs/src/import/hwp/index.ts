/**
 * Hangul word-processor import: `.hwpx` (OWPML), `.hwp` (HWP 5.0 binary,
 * including distribution/배포용 documents) and legacy `.hwp` (HWP 3.x).
 *
 * Ported rhwp (MIT) code and the Hancom notice: see
 * `THIRD_PARTY_NOTICES.md` in this directory.
 *
 * Three format readers decode into one `HwpDocument` IR (`ir.ts`); one
 * mapper (`hwp-to-document.ts`) turns that into a Docs `Document`.
 *
 * 본 제품은 한글과컴퓨터의 한글 문서 파일(.hwp) 공개 문서를 참고하여 개발하였습니다.
 * (Notice required by the Hancom HWP 5.0 file-format specification licence.)
 *
 * DOM note: the HWPX reader uses the global `DOMParser`, exactly like
 * `DocxImporter`; Node callers install `@xmldom/xmldom` first (the CLI's
 * `dom-polyfill.ts`). Nothing here touches Canvas — image conversion that
 * needs a canvas is injected through `HwpImportOptions.convertImage`.
 */
import type { Document } from '../../model/types.js';
import type { ImageUploader } from '../docx-importer.js';
import type { HwpDocument, HwpFormat } from './ir.js';
import { DEFAULT_HWP_LIMITS, HwpImportError, type HwpLimits, type HwpReadContext } from './limits.js';
import { HwpImportReport } from './report.js';
import { readHwpx } from './hwpx/index.js';
import { readHwp5 } from './hwp5/index.js';
import { readHwp3 } from './hwp3/index.js';
import { mapHwpToDocument, type ImageConverter } from './hwp-to-document.js';

export type { HwpFormat } from './ir.js';
export type { ImageConverter } from './hwp-to-document.js';
export { HwpImportError } from './limits.js';
export type { HwpImportErrorCode, HwpLimits } from './limits.js';
export { HwpImportReport } from './report.js';
export type { HwpNotice, HwpNoticeKind } from './report.js';

export interface HwpImportOptions {
  /** Upload callback for embedded images; images are skipped when absent. */
  imageUploader?: ImageUploader;
  /** Image upload progress, same contract as `DocxImporter.import`. */
  onProgress?: (done: number, total: number) => void;
  /**
   * Re-encode images the editor cannot show directly (BMP, TIFF) to PNG.
   * The browser passes an OffscreenCanvas-based converter. Where it is left
   * out (Node) or returns nothing, an uncompressed BMP is still converted; the
   * others are skipped (and counted in the report).
   */
  convertImage?: ImageConverter;
  /** Override individual safety limits (tests, CLI flags). */
  limits?: Partial<HwpLimits>;
}

export interface HwpImportResult {
  document: Document;
  report: HwpImportReport;
  format: HwpFormat;
}

const CFB_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04];
const HWP3_SIGNATURE = 'HWP Document File V3.00';

function startsWith(bytes: Uint8Array, magic: number[]): boolean {
  if (bytes.byteLength < magic.length) return false;
  return magic.every((b, i) => bytes[i] === b);
}

/**
 * Identify a Hangul file by its leading bytes (never by extension — users
 * rename files). Returns `null` for anything else. The readers still
 * validate the container (CFB FileHeader signature, HWPX `mimetype`).
 */
export function sniffHwpFormat(buffer: ArrayBuffer): HwpFormat | null {
  const head = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 32));
  if (startsWith(head, CFB_MAGIC)) return 'hwp5';
  if (startsWith(head, ZIP_MAGIC)) return 'hwpx';
  let ascii = '';
  for (let i = 0; i < Math.min(head.byteLength, HWP3_SIGNATURE.length); i++) {
    ascii += String.fromCharCode(head[i]);
  }
  if (ascii === HWP3_SIGNATURE) return 'hwp3';
  return null;
}

/** Decode a Hangul file into the IR without mapping it (tests, CLI dumps). */
export async function readHwpDocument(
  buffer: ArrayBuffer,
  ctx: HwpReadContext,
): Promise<HwpDocument> {
  const format = sniffHwpFormat(buffer);
  switch (format) {
    case 'hwpx':
      return readHwpx(buffer, ctx);
    case 'hwp5':
      return readHwp5(buffer, ctx);
    case 'hwp3':
      return readHwp3(buffer, ctx);
    default:
      throw new HwpImportError('invalid', 'Not a Hangul (.hwp/.hwpx) document');
  }
}

export function createHwpReadContext(limits?: Partial<HwpLimits>): HwpReadContext {
  return {
    report: new HwpImportReport(),
    limits: { ...DEFAULT_HWP_LIMITS, ...limits },
    totalBytes: 0,
  };
}

export class HwpImporter {
  /**
   * Import a `.hwp` / `.hwpx` file into a Docs `Document`.
   * Throws `HwpImportError` for unreadable, encrypted or over-limit files.
   */
  static async import(buffer: ArrayBuffer, options: HwpImportOptions = {}): Promise<HwpImportResult> {
    const ctx = createHwpReadContext(options.limits);
    const ir = await readHwpDocument(buffer, ctx);
    const document = await mapHwpToDocument(ir, {
      report: ctx.report,
      imageUploader: options.imageUploader,
      onProgress: options.onProgress,
      convertImage: options.convertImage,
      limits: ctx.limits,
    });
    return { document, report: ctx.report, format: ir.format };
  }
}
