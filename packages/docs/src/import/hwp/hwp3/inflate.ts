import { HwpImportError, trackBytes, type HwpReadContext } from '../limits.js';
import { inflateRaw } from '../hwp5/inflate.js';

/**
 * Inflate an HWP 3.x body. HWP 3.x compresses everything after the info
 * block with **raw deflate** (rhwp uses `flate2::DeflateDecoder`).
 *
 * Shares the HWP 5 decoder (`inflateRaw`): output is capped at
 * `maxStreamBytes` while streaming, then accounted with `trackBytes`.
 * Writers leave bytes after the deflate end marker; the decoder keeps the
 * full stream before them — the embedded pictures live at the very end of
 * the body, so a lost tail would silently drop every image.
 */
export async function inflateHwp3Body(data: Uint8Array, ctx: HwpReadContext): Promise<Uint8Array> {
  let out: Uint8Array;
  try {
    out = await inflateRaw(data, ctx.limits.maxStreamBytes);
  } catch (err) {
    if (err instanceof HwpImportError && err.code === 'limit') throw err;
    throw new HwpImportError('invalid', 'Could not decompress HWP 3.x body');
  }
  if (out.byteLength === 0) throw new HwpImportError('invalid', 'Could not decompress HWP 3.x body');
  trackBytes(ctx, out.byteLength, data.byteLength);
  return out;
}
