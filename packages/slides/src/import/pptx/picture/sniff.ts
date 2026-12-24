export type ForeignFormat = 'tiff' | 'bmp' | 'emf' | 'wmf' | 'gzip';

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
  return undefined;
}
