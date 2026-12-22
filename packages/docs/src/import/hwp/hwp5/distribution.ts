/**
 * Distribution (배포용) document decryption.
 *
 * A distribution document stores its body in `ViewText/SectionN` instead
 * of `BodyText/SectionN`. Each such stream starts with a plain
 * HWPTAG_DISTRIBUTE_DOC_DATA record (256 bytes) followed by the section
 * stream encrypted with AES-128-ECB. The AES key is hidden inside the
 * 256-byte record:
 *
 *   1. seed = first 4 bytes (u32 LE)
 *   2. keystream from MS Visual C `srand(seed)` / `rand()`: odd calls give
 *      the byte (`rand() & 0xFF`), even calls the repeat count
 *      (`(rand() & 0x0F) + 1`); fill 256 bytes
 *   3. XOR the record with the keystream (the 4 seed bytes stay as-is)
 *   4. key = 16 bytes at offset `4 + (seed & 0x0F)`
 *
 * Reference: Hancom "한글 문서 파일 구조 - 배포용 문서" rev 1.2.
 * Ported from rhwp (MIT) `src/parser/crypto.rs`.
 */
import { HwpImportError } from '../limits.js';
import { TAG } from './records.js';
import { aes128EcbDecrypt } from './crypto.js';

export const DISTRIBUTE_DOC_DATA_SIZE = 256;

/** MS Visual C `rand()` sequence seeded with `srand(seed)`. */
export function msvcRand(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 214013) + 2531011) >>> 0;
    return (state >>> 16) & 0x7fff;
  };
}

/**
 * Undo the keystream XOR over a 256-byte DISTRIBUTE_DOC_DATA payload. The
 * operation is an involution, so tests use it to encode as well.
 */
export function xorDistributeDocData(data: Uint8Array): Uint8Array {
  if (data.byteLength < DISTRIBUTE_DOC_DATA_SIZE) {
    throw new HwpImportError('invalid', 'Distribution record too short');
  }
  const out = data.slice(0, DISTRIBUTE_DOC_DATA_SIZE);
  const seed = (out[0] | (out[1] << 8) | (out[2] << 16) | (out[3] << 24)) >>> 0;
  const rand = msvcRand(seed);
  let remaining = 0;
  let key = 0;
  for (let i = 0; i < DISTRIBUTE_DOC_DATA_SIZE; i++) {
    if (remaining === 0) {
      key = rand() & 0xff;
      remaining = (rand() & 0x0f) + 1;
    }
    if (i >= 4) out[i] ^= key;
    remaining--;
  }
  return out;
}

/** Extract the AES-128 key from a decoded (XOR-ed) distribution record. */
export function distributionKey(decoded: Uint8Array): Uint8Array {
  const offset = 4 + (decoded[0] & 0x0f);
  return decoded.slice(offset, offset + 16);
}

/**
 * Decrypt a raw `ViewText/SectionN` stream into the (possibly still
 * compressed) section stream.
 */
export function decryptViewText(raw: Uint8Array): Uint8Array {
  if (raw.byteLength < 4) throw new HwpImportError('invalid', 'Empty ViewText stream');
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const header = view.getUint32(0, true);
  const tag = header & 0x3ff;
  let size = (header >>> 20) & 0xfff;
  let pos = 4;
  if (size === 0xfff) {
    if (raw.byteLength < 8) throw new HwpImportError('invalid', 'Truncated ViewText stream');
    size = view.getUint32(4, true);
    pos = 8;
  }
  if (tag !== TAG.DISTRIBUTE_DOC_DATA || size < DISTRIBUTE_DOC_DATA_SIZE || pos + size > raw.byteLength) {
    throw new HwpImportError('invalid', 'ViewText stream lacks distribution data');
  }
  const key = distributionKey(xorDistributeDocData(raw.subarray(pos, pos + size)));
  return aes128EcbDecrypt(raw.subarray(pos + size), key);
}
