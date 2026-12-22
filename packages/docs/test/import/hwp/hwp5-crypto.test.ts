import { describe, expect, it } from 'vitest';
import { aes128EcbDecrypt, aes128EcbEncrypt } from '../../../src/import/hwp/hwp5/crypto.js';
import {
  decryptViewText,
  distributionKey,
  msvcRand,
  xorDistributeDocData,
} from '../../../src/import/hwp/hwp5/distribution.js';
import { HwpImportError } from '../../../src/import/hwp/limits.js';
import { encryptViewText } from './helpers/hwp5-builder.js';

const hex = (s: string) => Uint8Array.from(s.match(/../g)!.map((b) => parseInt(b, 16)));
const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

describe('AES-128 ECB', () => {
  it('matches the FIPS-197 Appendix C.1 vector', () => {
    const key = hex('000102030405060708090a0b0c0d0e0f');
    const pt = hex('00112233445566778899aabbccddeeff');
    const ct = aes128EcbEncrypt(pt, key);
    expect(toHex(ct)).toBe('69c4e0d86a7b0430d8cdb78070b4c55a');
    expect(toHex(aes128EcbDecrypt(ct, key))).toBe(toHex(pt));
  });

  it('matches the FIPS-197 Appendix B vector', () => {
    const key = hex('2b7e151628aed2a6abf7158809cf4f3c');
    const ct = hex('3925841d02dc09fbdc118597196a0b32');
    expect(toHex(aes128EcbDecrypt(ct, key))).toBe('3243f6a8885a308d313198a2e0370734');
  });

  it('round-trips multiple blocks and drops a trailing partial block', () => {
    const key = hex('000102030405060708090a0b0c0d0e0f');
    const pt = Uint8Array.from({ length: 48 }, (_, i) => i * 7);
    const ct = aes128EcbEncrypt(pt, key);
    expect(aes128EcbDecrypt(ct, key)).toEqual(pt);
    const withTail = new Uint8Array(53);
    withTail.set(ct);
    expect(aes128EcbDecrypt(withTail, key)).toEqual(pt);
  });
});

describe('distribution decryption', () => {
  it('reproduces the MS Visual C rand() sequence', () => {
    const rand = msvcRand(1);
    expect([rand(), rand(), rand(), rand(), rand()]).toEqual([41, 18467, 6334, 26500, 19169]);
  });

  it('XORs the record with the run-length keystream, keeping the seed', () => {
    const data = new Uint8Array(256);
    data.set([1, 0, 0, 0]); // seed = 1
    const out = xorDistributeDocData(data);
    // seed 1: rand() = 41 → byte 0x29, rand() = 18467 → count (18467 & 15) + 1 = 4
    expect(Array.from(out.subarray(0, 4))).toEqual([1, 0, 0, 0]);
    // First run (indices 0..3) uses 41 but skips the seed bytes; index 4 starts run 2:
    // rand() = 6334 → 0xBE, rand() = 26500 → (26500 & 15) + 1 = 5.
    expect(Array.from(out.subarray(4, 9))).toEqual([0xbe, 0xbe, 0xbe, 0xbe, 0xbe]);
    expect(xorDistributeDocData(out)).toEqual(data);
  });

  it('extracts the key at 4 + (seed & 0x0f)', () => {
    const decoded = Uint8Array.from({ length: 256 }, (_, i) => i);
    decoded[0] = 0x13; // offset 4 + 3 = 7
    expect(Array.from(distributionKey(decoded))).toEqual(Array.from({ length: 16 }, (_, i) => i + 7));
  });

  it('decrypts a ViewText stream built with a known key', () => {
    const key = hex('00112233445566778899aabbccddeeff');
    const plain = Uint8Array.from({ length: 32 }, (_, i) => 255 - i);
    for (const seed of [0, 1, 0xdeadbeef, 0x7fffffff]) {
      const raw = encryptViewText(plain, seed, key);
      expect(decryptViewText(raw)).toEqual(plain);
    }
  });

  it('rejects a ViewText stream without distribution data', () => {
    expect(() => decryptViewText(new Uint8Array(300))).toThrow(HwpImportError);
  });
});
