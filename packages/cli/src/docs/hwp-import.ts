import './dom-polyfill.js';
import { extname } from 'node:path';
import type { Document, ImageUploader } from '@wafflebase/docs';
import {
  drawingSvg,
  HwpImporter,
  HwpImportError,
  sniffHwpFormat,
  type HwpFormat,
  type HwpNotice,
} from '@wafflebase/docs/hwp';
import { createSvgRasterizer } from '../slides/svg-rasterizer.js';
import { inlineBase64Uploader } from './docx-import.js';

export interface CliHwpImportOptions {
  /** Override the default base64 uploader — primarily for tests. */
  imageUploader?: ImageUploader;
}

export interface CliHwpImportResult {
  document: Document;
  format: HwpFormat;
  /** Non-zero lossy-conversion counters, in display order. */
  notices: HwpNotice[];
}

/**
 * Parse a Hangul `.hwp` / `.hwpx` byte buffer into a `Document` using the
 * editor's `HwpImporter`. Images become inline `data:` URLs exactly like the
 * DOCX path. Node has no canvas, so of what a browser converts only simple
 * drawings (lines, arrows, plain shapes) are drawn, through an SVG, and
 * uncompressed BMPs, by the importer. TIFF and other metafile images are
 * skipped and counted in the notices.
 *
 * Every importer failure is wrapped in `InvalidHwpError` so the command
 * prints the documented `INVALID_HWP` / `ENCRYPTED_HWP` envelope instead of
 * leaking parser internals.
 */
export async function importHwp(
  buf: Uint8Array,
  opts: CliHwpImportOptions = {},
): Promise<CliHwpImportResult> {
  const arrayBuf = toArrayBuffer(buf);
  const rasterize = createSvgRasterizer();
  try {
    const { document, report, format } = await HwpImporter.import(arrayBuf, {
      imageUploader: opts.imageUploader ?? inlineBase64Uploader,
      convertImage: async (bytes, mime) => {
        const drawing = drawingSvg(bytes, mime);
        return drawing && rasterize({ ...drawing, svg: new TextEncoder().encode(drawing.svg) }).catch(() => undefined);
      },
    });
    return { document, format, notices: report.notices() };
  } catch (e) {
    if (e instanceof HwpImportError && e.code === 'encrypted') {
      throw new InvalidHwpError(
        'ENCRYPTED_HWP',
        'Password-protected Hangul documents cannot be imported',
      );
    }
    const message = e instanceof Error ? e.message : String(e);
    throw new InvalidHwpError('INVALID_HWP', message);
  }
}

export class InvalidHwpError extends Error {
  readonly code: 'INVALID_HWP' | 'ENCRYPTED_HWP';
  constructor(code: 'INVALID_HWP' | 'ENCRYPTED_HWP', message: string) {
    super(message);
    this.name = 'InvalidHwpError';
    this.code = code;
  }
}

/**
 * Whether `docs import` should treat these bytes as a Hangul document rather
 * than a .docx. Bytes win where they are unambiguous — a CFB container or the
 * HWP 3 signature is never a .docx — so a renamed file or stdin still routes
 * correctly. A zip is ambiguous (HWPX and DOCX are both zips): it is HWPX
 * when its first entry is the OWPML `mimetype`, otherwise the extension
 * decides. Non-zip bytes with a `.hwp`/`.hwpx` name still go to the Hangul
 * importer so the user gets `INVALID_HWP`, not `INVALID_DOCX`.
 */
export function isHwpInput(buf: Uint8Array, file: string): boolean {
  const format = sniffHwpFormat(toArrayBuffer(buf));
  if (format === 'hwp5' || format === 'hwp3') return true;
  if (format === 'hwpx' && zipStartsWithMimetype(buf)) return true;
  const ext = file === '-' ? '' : extname(file).toLowerCase();
  return ext === '.hwp' || ext === '.hwpx';
}

/** First local file header's name is `mimetype` (OCF/OWPML convention). */
function zipStartsWithMimetype(buf: Uint8Array): boolean {
  if (buf.byteLength < 30 + 8) return false;
  const nameLen = buf[26] | (buf[27] << 8);
  if (nameLen !== 8) return false;
  return Buffer.from(buf.subarray(30, 38)).toString('latin1') === 'mimetype';
}

function toArrayBuffer(buf: Uint8Array): ArrayBuffer {
  return buf.buffer.slice(
    buf.byteOffset,
    buf.byteOffset + buf.byteLength,
  ) as ArrayBuffer;
}
