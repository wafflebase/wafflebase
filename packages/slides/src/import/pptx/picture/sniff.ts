export type ForeignFormat = 'tiff' | 'bmp' | 'emf' | 'wmf' | 'pict' | 'gzip';

/** The format of a picture that must be converted first, by content. */
export function sniffForeign(file: Uint8Array): ForeignFormat | undefined {
  if (file.length < 18) return undefined;
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const head = view.getUint32(0);
  if (head === 0x49492a00 || head === 0x4d4d002a) return 'tiff';
  if (head >>> 16 === 0x424d) return 'bmp';
  if (head >>> 16 === 0x1f8b) return 'gzip';
  // EMR_HEADER, with " EMF" as its signature.
  if (head === 0x01000000 && file.length >= 88 && view.getUint32(40) === 0x20454d46) return 'emf';
  // The placeable header, or a plain one: in memory or on disk, 9 words long.
  if (head === 0xd7cdc69a || head === 0x01000900 || head === 0x02000900) return file.length >= 24 ? 'wmf' : undefined;
  return pictStart(file) === undefined ? undefined : 'pict';
}

/**
 * Where a PICT begins: files have 512 bytes of the program's own before it. It
 * is told by the version, after a size and a box that is not empty.
 */
export function pictStart(file: Uint8Array): number | undefined {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  return [512, 0].find((at) => {
    if (file.length < at + 14) return false;
    const [t, l, b, r] = [2, 4, 6, 8].map((o) => view.getInt16(at + o));
    const version = view.getUint16(at + 10);
    return t < b && l < r && (version === 0x1101 || (version === 0x11 && view.getUint16(at + 12) === 0x2ff));
  });
}

const SIGNATURES: ReadonlyArray<readonly [mime: string, bytes: readonly number[]]> = [
  ['image/png', [0x89, 0x50, 0x4e, 0x47]],
  ['image/jpeg', [0xff, 0xd8, 0xff]],
  ['image/gif', [0x47, 0x49, 0x46, 0x38]],
];

/** The type of a picture every browser shows, by content. */
export function sniffShown(file: Uint8Array): string | undefined {
  const isWebp = [0x52, 0x49, 0x46, 0x46].every((v, i) => file[i] === v) && [0x57, 0x45, 0x42, 0x50].every((v, i) => file[8 + i] === v);
  return isWebp ? 'image/webp' : SIGNATURES.find(([, magic]) => magic.every((v, i) => file[i] === v))?.[0];
}
