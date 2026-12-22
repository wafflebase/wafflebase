/**
 * HWP 5.0 container: a Compound File Binary (OLE2) holding `FileHeader`,
 * `DocInfo`, `BodyText/SectionN` (or `ViewText/SectionN`), `BinData/*`…
 *
 * FileHeader (256 bytes, never compressed):
 *   0–31  signature "HWP Document File" (NUL padded)
 *   32–35 version: revision, build, minor, major
 *   36–39 flags: bit0 compressed, bit1 password, bit2 distribution,
 *         bit4 DRM …
 *
 * Reference: Hancom "한글 문서 파일 구조 5.0" rev 1.3, §3.
 * Ported from rhwp (MIT) `src/parser/header.rs`, `cfb_reader.rs`.
 */
import CFB from 'cfb';
import type { CFB$Container, CFB$Entry } from 'cfb';
import { HwpImportError, type HwpReadContext } from '../limits.js';

export const HWP5_SIGNATURE = 'HWP Document File';

export const FILE_HEADER_FLAG = {
  COMPRESSED: 0x01,
  PASSWORD: 0x02,
  DISTRIBUTION: 0x04,
  SCRIPT: 0x08,
  DRM: 0x10,
} as const;

export interface Hwp5FileHeader {
  /** `major.minor.build.revision`, e.g. `5.1.0.1`. */
  version: string;
  /** Version as a comparable number: major<<24 | minor<<16 | build<<8 | revision. */
  versionNumber: number;
  flags: number;
  compressed: boolean;
  distribution: boolean;
}

export interface Hwp5Container {
  header: Hwp5FileHeader;
  /** Stream bytes by path relative to the root (`DocInfo`, `BodyText/Section0`). */
  stream(path: string): Uint8Array | undefined;
  /** Stream paths directly under `storage` (e.g. `BinData`). */
  list(storage: string): string[];
}

export function parseFileHeader(data: Uint8Array): Hwp5FileHeader {
  if (data.byteLength < 40) throw new HwpImportError('invalid', 'HWP FileHeader too short');
  let sig = '';
  for (let i = 0; i < HWP5_SIGNATURE.length; i++) sig += String.fromCharCode(data[i]);
  if (sig !== HWP5_SIGNATURE) throw new HwpImportError('invalid', 'Not an HWP 5.0 document');
  const [revision, build, minor, major] = [data[32], data[33], data[34], data[35]];
  const flags = (data[36] | (data[37] << 8) | (data[38] << 16) | (data[39] << 24)) >>> 0;
  return {
    version: `${major}.${minor}.${build}.${revision}`,
    versionNumber: ((major << 24) | (minor << 16) | (build << 8) | revision) >>> 0,
    flags,
    compressed: (flags & FILE_HEADER_FLAG.COMPRESSED) !== 0,
    distribution: (flags & FILE_HEADER_FLAG.DISTRIBUTION) !== 0,
  };
}

function toBytes(content: unknown): Uint8Array {
  if (content instanceof Uint8Array) return content;
  if (Array.isArray(content)) return Uint8Array.from(content as number[]);
  return new Uint8Array(0);
}

/**
 * Open the CFB container and validate the FileHeader. Throws
 * `HwpImportError('invalid')` for a corrupt container or wrong signature,
 * `'encrypted'` for password/DRM-protected files and `'limit'` for an
 * absurd entry count.
 */
export function openHwp5Container(buffer: ArrayBuffer, ctx: HwpReadContext): Hwp5Container {
  let cfb: CFB$Container;
  try {
    cfb = CFB.parse(new Uint8Array(buffer));
  } catch (e) {
    throw new HwpImportError('invalid', `Corrupt HWP container: ${(e as Error)?.message ?? e}`);
  }
  if (cfb.FileIndex.length > ctx.limits.maxEntries) {
    throw new HwpImportError('limit', 'Too many entries in HWP container');
  }

  // Map root-relative paths → entries. FullPaths look like
  // "Root Entry/BodyText/Section0"; keep exact case and a lower-case alias.
  const exact = new Map<string, CFB$Entry>();
  const folded = new Map<string, CFB$Entry>();
  for (let i = 0; i < cfb.FullPaths.length; i++) {
    const entry = cfb.FileIndex[i];
    if (!entry || entry.type !== 2) continue; // streams only
    const full = cfb.FullPaths[i];
    const slash = full.indexOf('/');
    const rel = (slash >= 0 ? full.slice(slash + 1) : full).replace(/\/+$/, '');
    if (!exact.has(rel)) exact.set(rel, entry);
    const lower = rel.toLowerCase();
    if (!folded.has(lower)) folded.set(lower, entry);
  }
  const lookup = (path: string) => exact.get(path) ?? folded.get(path.toLowerCase());

  const headerEntry = lookup('FileHeader');
  if (!headerEntry) throw new HwpImportError('invalid', 'HWP FileHeader missing');
  const header = parseFileHeader(toBytes(headerEntry.content));
  if (header.flags & FILE_HEADER_FLAG.PASSWORD) {
    throw new HwpImportError('encrypted', 'Password-protected HWP document');
  }
  if (header.flags & FILE_HEADER_FLAG.DRM) {
    throw new HwpImportError('encrypted', 'DRM-protected HWP document');
  }

  return {
    header,
    stream(path) {
      const entry = lookup(path);
      return entry ? toBytes(entry.content) : undefined;
    },
    list(storage) {
      const prefix = `${storage.toLowerCase()}/`;
      const out: string[] = [];
      for (const rel of exact.keys()) {
        const lower = rel.toLowerCase();
        if (lower.startsWith(prefix) && !lower.slice(prefix.length).includes('/')) out.push(rel);
      }
      return out;
    },
  };
}
