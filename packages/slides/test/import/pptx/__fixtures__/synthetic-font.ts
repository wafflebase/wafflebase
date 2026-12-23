/** Tiny synthetic sfnt / EOT byte arrays; no real font is involved. */

export interface SfntOptions {
  otf?: boolean;
  fsType?: number;
  weight?: number;
  italic?: boolean;
  /** Omit the OS/2 table. */
  noOs2?: boolean;
}

/** An sfnt with one table: a 96-byte `OS/2` (or an empty-ish `cmap`). */
export function buildSfnt(opts: SfntOptions = {}): Uint8Array {
  const out = new Uint8Array(12 + 16 + 96);
  const v = new DataView(out.buffer);
  v.setUint32(0, opts.otf ? 0x4f54544f : 0x00010000);
  v.setUint16(4, 1);
  out.set(new TextEncoder().encode(opts.noOs2 ? 'cmap' : 'OS/2'), 12);
  v.setUint32(20, 28);
  v.setUint32(24, 96);
  v.setUint16(28 + 4, opts.weight ?? 400);
  v.setUint16(28 + 8, opts.fsType ?? 0);
  v.setUint16(28 + 62, opts.italic ? 1 : 0);
  return out;
}

export interface EotOptions {
  flags?: number;
  fsType?: number;
  magic?: number;
  version?: number;
  /** Overrides the declared FontDataSize. */
  fontDataSize?: number;
}

/** Wrap `font` in an EOT v2.2 header with empty name strings. */
export function buildEot(font: Uint8Array, opts: EotOptions = {}): Uint8Array {
  const header = 120;
  const out = new Uint8Array(header + font.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, out.length, true);
  v.setUint32(4, opts.fontDataSize ?? font.length, true);
  v.setUint32(8, opts.version ?? 0x00020002, true);
  v.setUint32(12, opts.flags ?? 0, true);
  v.setUint16(32, opts.fsType ?? 0, true);
  v.setUint16(34, opts.magic ?? 0x504c, true);
  out.set(font, header);
  return out;
}
