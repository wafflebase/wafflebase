import { concat, encodePngWithin, inflate, type Picture } from './bitmap';
import { decodeBmp } from './dib';
import { playEmf } from './emf';
import { sniffForeign, type ForeignFormat } from './sniff';
import { base64 } from './gdi';
import { playPict } from './pict';
import { decodeTiff, type Mosaic } from './tiff';
import { playWmf } from './wmf';

/** Largest file we unpack or decode, and largest PNG we make: the host accepts 10 MB. */
const MAX_FILE_BYTES = 64 * 1024 * 1024;
const MAX_PNG_BYTES = 10 * 1024 * 1024;

export type Converted =
  | { kind: 'bitmap'; bytes: Uint8Array; mime: string }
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
    return kind === 'emf' || kind === 'wmf' || kind === 'pict' ? convertPicture(inner, kind) : undefined;
  }
  if (format === 'emf' || format === 'wmf' || format === 'pict') {
    const drawing = await { emf: playEmf, wmf: playWmf, pict: playPict }[format](file);
    return drawing && {
      kind: 'svg',
      bytes: new TextEncoder().encode(drawing.svg),
      partial: drawing.unsupported > 0,
    };
  }
  const picture: Picture | Mosaic = format === 'tiff' ? await decodeTiff(file) : decodeBmp(file);
  if ('pieces' in picture) {
    const { width, height, pieces } = picture;
    // One piece the host shows as it is.
    if (pieces.length === 1 && pieces[0].picture.width === width && pieces[0].picture.height === height) {
      return { kind: 'bitmap', bytes: pieces[0].picture.bytes, mime: pieces[0].picture.mime };
    }
    return { kind: 'svg', bytes: mosaicSvg(picture), partial: false };
  }
  if ('bytes' in picture) return { kind: 'bitmap', bytes: picture.bytes, mime: picture.mime };
  const bytes = await encodePngWithin(picture, MAX_PNG_BYTES);
  return bytes && { kind: 'bitmap', bytes, mime: 'image/png' };
}

function mosaicSvg({ width, height, pieces }: Mosaic): Uint8Array {
  const text = new TextEncoder();
  return concat([
    text.encode(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    ),
    ...pieces.flatMap(({ x, y, picture }) => [
      text.encode(`<image x="${x}" y="${y}" width="${picture.width}" height="${picture.height}" href="data:${picture.mime};base64,`),
      text.encode(`${base64(picture.bytes)}"/>`),
    ]),
    text.encode('</svg>'),
  ]);
}
