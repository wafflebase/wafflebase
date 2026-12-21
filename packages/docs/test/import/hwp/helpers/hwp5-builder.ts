/**
 * Test-only HWP 5.0 file builder: record encoder, payload writer and a CFB
 * writer (via `cfb`) that assembles FileHeader / DocInfo / BodyText (or
 * encrypted ViewText) / BinData streams.
 */
import CFB from 'cfb';
import { deflateRawSync } from 'node:zlib';
import { aes128EcbEncrypt } from '../../../../src/import/hwp/hwp5/crypto.js';
import { xorDistributeDocData } from '../../../../src/import/hwp/hwp5/distribution.js';
import { TAG } from '../../../../src/import/hwp/hwp5/records.js';

/** Encode one record (header + payload); sizes ≥ 0xFFF use the extended form. */
export function encodeRecord(tag: number, level: number, payload: Uint8Array): Uint8Array {
  const big = payload.byteLength >= 0xfff;
  const out = new Uint8Array((big ? 8 : 4) + payload.byteLength);
  const view = new DataView(out.buffer);
  const size = big ? 0xfff : payload.byteLength;
  view.setUint32(0, ((tag & 0x3ff) | ((level & 0x3ff) << 10) | (size << 20)) >>> 0, true);
  if (big) view.setUint32(4, payload.byteLength, true);
  out.set(payload, big ? 8 : 4);
  return out;
}

export function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.byteLength, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.byteLength;
  }
  return out;
}

/** Little-endian payload writer. */
export class PayloadWriter {
  private parts: number[] = [];

  u8(v: number): this {
    this.parts.push(v & 0xff);
    return this;
  }
  i8(v: number): this {
    return this.u8(v < 0 ? v + 256 : v);
  }
  u16(v: number): this {
    return this.u8(v).u8(v >>> 8);
  }
  i16(v: number): this {
    return this.u16(v & 0xffff);
  }
  u32(v: number): this {
    return this.u16(v & 0xffff).u16((v >>> 16) & 0xffff);
  }
  i32(v: number): this {
    return this.u32(v >>> 0);
  }
  bytes(b: ArrayLike<number>): this {
    for (let i = 0; i < b.length; i++) this.parts.push(b[i] & 0xff);
    return this;
  }
  /** UTF-16LE code units without a length prefix. */
  utf16(s: string): this {
    for (let i = 0; i < s.length; i++) this.u16(s.charCodeAt(i));
    return this;
  }
  /** HWP string: u16 length + UTF-16LE. */
  hwpString(s: string): this {
    return this.u16(s.length).utf16(s);
  }
  build(): Uint8Array {
    return Uint8Array.from(this.parts);
  }
}

export const payload = () => new PayloadWriter();

/** 256-byte FileHeader. */
export function fileHeader(flags: number, version: [number, number, number, number] = [5, 1, 0, 1]): Uint8Array {
  const out = new Uint8Array(256);
  const sig = 'HWP Document File';
  for (let i = 0; i < sig.length; i++) out[i] = sig.charCodeAt(i);
  const [major, minor, build, revision] = version;
  out.set([revision, build, minor, major], 32);
  new DataView(out.buffer).setUint32(36, flags >>> 0, true);
  return out;
}

/**
 * Encrypt a (possibly compressed) section stream as a distribution
 * `ViewText/SectionN`: DISTRIBUTE_DOC_DATA record + AES-128-ECB body.
 */
export function encryptViewText(stream: Uint8Array, seed = 0x12345678, key?: Uint8Array): Uint8Array {
  const decoded = new Uint8Array(256);
  for (let i = 0; i < 256; i++) decoded[i] = (i * 37 + 11) & 0xff;
  new DataView(decoded.buffer).setUint32(0, seed >>> 0, true);
  const offset = 4 + (decoded[0] & 0x0f);
  if (key) decoded.set(key, offset);
  const aesKey = decoded.slice(offset, offset + 16);
  const record = encodeRecord(TAG.DISTRIBUTE_DOC_DATA, 0, xorDistributeDocData(decoded));
  const padded = new Uint8Array(Math.ceil(stream.byteLength / 16) * 16);
  padded.set(stream);
  return concatBytes([record, aes128EcbEncrypt(padded, aesKey)]);
}

export interface BuildHwp5Options {
  docInfo: Uint8Array;
  sections: Uint8Array[];
  /** Deflate DocInfo/sections (FileHeader bit 0). Default true. */
  compressed?: boolean;
  /** BinData streams by file name (`BIN0001.png`), stored as given. */
  binData?: Record<string, Uint8Array>;
  /** Extra FileHeader flag bits (password, DRM…). */
  flags?: number;
  /** Store sections encrypted under ViewText (distribution document). */
  distribution?: boolean | { seed?: number };
  version?: [number, number, number, number];
  /** Section streams stored verbatim (no deflate/encryption), by index. */
  rawSections?: Record<number, Uint8Array>;
  /** Where sections go; defaults to ViewText for distribution, else BodyText. */
  storage?: 'BodyText' | 'ViewText';
}

export function deflate(bytes: Uint8Array): Uint8Array {
  return new Uint8Array(deflateRawSync(bytes));
}

export function buildHwp5(opts: BuildHwp5Options): ArrayBuffer {
  const compressed = opts.compressed ?? true;
  const distribution = !!opts.distribution;
  let flags = (opts.flags ?? 0) | (compressed ? 0x01 : 0) | (distribution ? 0x04 : 0);
  flags >>>= 0;
  const enc = (b: Uint8Array) => (compressed ? deflate(b) : b);

  const cfb = CFB.utils.cfb_new();
  CFB.utils.cfb_add(cfb, '/FileHeader', fileHeader(flags, opts.version));
  CFB.utils.cfb_add(cfb, '/DocInfo', enc(opts.docInfo));
  opts.sections.forEach((section, i) => {
    const storage = opts.storage ?? (distribution ? 'ViewText' : 'BodyText');
    const raw = opts.rawSections?.[i];
    if (raw) {
      CFB.utils.cfb_add(cfb, `/${storage}/Section${i}`, raw);
    } else if (storage === 'ViewText') {
      const seed = typeof opts.distribution === 'object' ? opts.distribution.seed : undefined;
      CFB.utils.cfb_add(cfb, `/ViewText/Section${i}`, encryptViewText(enc(section), seed));
    } else {
      CFB.utils.cfb_add(cfb, `/BodyText/Section${i}`, enc(section));
    }
  });
  for (const [name, bytes] of Object.entries(opts.binData ?? {})) {
    CFB.utils.cfb_add(cfb, `/BinData/${name}`, bytes);
  }
  const out = CFB.write(cfb, { type: 'buffer' }) as Uint8Array;
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer;
}

// ---------------------------------------------------------------------------
// DocInfo record payload helpers

export function idMappings(counts: { bin?: number; fonts?: number[] } = {}): Uint8Array {
  const w = payload().u32(counts.bin ?? 0);
  const fonts = counts.fonts ?? [0, 0, 0, 0, 0, 0, 0];
  for (let i = 0; i < 7; i++) w.u32(fonts[i] ?? 0);
  for (let i = 0; i < 9; i++) w.u32(0);
  return w.build();
}

export function faceName(name: string, altName?: string): Uint8Array {
  const w = payload().u8(altName ? 0x80 : 0).hwpString(name);
  if (altName) w.u8(1).hwpString(altName);
  return w.build();
}

/** Minimal DocInfo stream: ID_MAPPINGS + one font per language + 1 char/para shape + style. */
export function minimalDocInfo(extra: Uint8Array[] = []): Uint8Array {
  const recs = [encodeRecord(TAG.ID_MAPPINGS, 0, idMappings({ fonts: [1, 1, 1, 1, 1, 1, 1] }))];
  for (let i = 0; i < 7; i++) recs.push(encodeRecord(TAG.FACE_NAME, 1, faceName(`Font${i}`)));
  recs.push(...extra);
  return concatBytes(recs);
}
