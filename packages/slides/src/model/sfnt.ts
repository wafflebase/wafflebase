/** Format facts and embedding permission read from a TrueType / OpenType file. */
export interface SfntInfo {
  mime: 'font/ttf' | 'font/otf';
  /** OS/2 `usWeightClass`. */
  weight: number;
  italic: boolean;
  /** OS/2 `fsType`: the font's own embedding declaration. */
  fsType: number;
}

const SFNT_TRUETYPE = 0x00010000;
const SFNT_TRUE = 0x74727565; // 'true'
const SFNT_OTTO = 0x4f54544f; // 'OTTO'
const TAG_OS2 = 0x4f532f32; // 'OS/2'
/** Bytes of OS/2 version 0, the smallest table that holds every field read. */
const OS2_MIN_LENGTH = 78;

const FS_RESTRICTED = 0x0002;
const FS_PREVIEW_PRINT = 0x0004;
const FS_BITMAP_ONLY = 0x0200;

/**
 * Read an sfnt's header, or `null` when it is not a well-formed single font
 * with an OS/2 table. Every table must lie inside the file, so untrusted
 * bytes cannot cause an out-of-range read here. This is a gate, not a full
 * font validation: the browser sanitizes the file again before using it.
 */
export function inspectSfnt(bytes: Uint8Array): SfntInfo | null {
  if (bytes.length < 12) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = view.getUint32(0);
  if (magic !== SFNT_TRUETYPE && magic !== SFNT_TRUE && magic !== SFNT_OTTO) return null;
  const tables = view.getUint16(4);
  if (tables === 0 || 12 + tables * 16 > bytes.length) return null;

  let os2 = -1;
  for (let i = 0; i < tables; i++) {
    const record = 12 + i * 16;
    const offset = view.getUint32(record + 8);
    const length = view.getUint32(record + 12);
    if (offset + length > bytes.length) return null;
    if (view.getUint32(record) === TAG_OS2) {
      // Exactly one: with two, another reader may pick the one not checked here.
      if (os2 >= 0 || length < OS2_MIN_LENGTH) return null;
      os2 = offset;
    }
  }
  if (os2 < 0) return null;
  return {
    mime: magic === SFNT_OTTO ? 'font/otf' : 'font/ttf',
    weight: view.getUint16(os2 + 4),
    fsType: view.getUint16(os2 + 8),
    italic: (view.getUint16(os2 + 62) & 1) !== 0,
  };
}

/**
 * Whether `fsType` lets a font travel with an editable document. Refuses
 * restricted, preview & print and bitmap-only fonts; allows installable (0),
 * editable (0x0008) and no-subsetting (0x0100, the whole file is kept).
 */
export function isEmbeddableFsType(fsType: number): boolean {
  return (fsType & (FS_RESTRICTED | FS_PREVIEW_PRINT | FS_BITMAP_ONLY)) === 0;
}
