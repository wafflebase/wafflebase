import { encodePngWithin, inflate } from './bitmap';
import { decodeBmp } from './dib';
import { playEmf } from './emf';
import { sniffForeign, type ForeignFormat } from './sniff';
import { decodeTiff } from './tiff';
import { playWmf } from './wmf';

/** Largest file we unpack or decode, and largest PNG we make: the host accepts 10 MB. */
const MAX_FILE_BYTES = 64 * 1024 * 1024;
const MAX_PNG_BYTES = 10 * 1024 * 1024;

export type Converted =
  | { kind: 'png'; bytes: Uint8Array }
  /** A drawing for the host's SVG rasterizer. `partial` when some of it is missing. */
  | { kind: 'svg'; bytes: Uint8Array; partial: boolean };

/**
 * Turn a picture browsers do not show into one they do. The file is untrusted:
 * every decoder bounds its records, points and pixels, and may throw.
 * `undefined` for a file with nothing we can draw.
 */
export async function convertPicture(file: Uint8Array, format: ForeignFormat): Promise<Converted | undefined> {
  if (file.length > MAX_FILE_BYTES) return undefined;
  if (format === 'gzip') {
    // `.emz` and `.wmz`.
    const inner = await inflate(file, 'gzip', MAX_FILE_BYTES);
    const kind = sniffForeign(inner);
    return kind === 'emf' || kind === 'wmf' ? convertPicture(inner, kind) : undefined;
  }
  if (format === 'emf' || format === 'wmf') {
    const drawing = await (format === 'emf' ? playEmf(file) : playWmf(file));
    return drawing && {
      kind: 'svg',
      bytes: new TextEncoder().encode(drawing.svg),
      partial: drawing.unsupported > 0,
    };
  }
  const bitmap = format === 'tiff' ? await decodeTiff(file) : decodeBmp(file);
  const bytes = await encodePngWithin(bitmap, MAX_PNG_BYTES);
  return bytes && { kind: 'png', bytes };
}
