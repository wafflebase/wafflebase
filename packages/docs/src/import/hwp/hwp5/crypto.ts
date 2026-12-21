/**
 * AES-128 in ECB mode, pure TypeScript. WebCrypto offers no ECB mode and
 * HWP distribution (배포용) documents encrypt `ViewText/SectionN` with
 * AES-128-ECB, so we carry a small table-driven implementation (FIPS-197).
 *
 * Only decryption is needed by the importer; encryption is exported for
 * tests that build encrypted fixtures.
 */

const SBOX = new Uint8Array(256);
const INV_SBOX = new Uint8Array(256);
const MUL2 = new Uint8Array(256);
const MUL3 = new Uint8Array(256);
const MUL9 = new Uint8Array(256);
const MUL11 = new Uint8Array(256);
const MUL13 = new Uint8Array(256);
const MUL14 = new Uint8Array(256);

function gmul(a: number, b: number): number {
  let p = 0;
  for (let i = 0; i < 8; i++) {
    if (b & 1) p ^= a;
    const hi = a & 0x80;
    a = (a << 1) & 0xff;
    if (hi) a ^= 0x1b;
    b >>= 1;
  }
  return p;
}

(function initTables() {
  // S-box: multiplicative inverse in GF(2^8) followed by the affine map.
  for (let x = 0; x < 256; x++) {
    let inv = 0;
    if (x !== 0) {
      for (let y = 1; y < 256; y++) {
        if (gmul(x, y) === 1) {
          inv = y;
          break;
        }
      }
    }
    let s = inv;
    for (let i = 1; i <= 4; i++) s ^= ((inv << i) | (inv >>> (8 - i))) & 0xff;
    s ^= 0x63;
    SBOX[x] = s;
    INV_SBOX[s] = x;
  }
  for (let x = 0; x < 256; x++) {
    MUL2[x] = gmul(x, 2);
    MUL3[x] = gmul(x, 3);
    MUL9[x] = gmul(x, 9);
    MUL11[x] = gmul(x, 11);
    MUL13[x] = gmul(x, 13);
    MUL14[x] = gmul(x, 14);
  }
})();

/** Expand a 16-byte key into 11 round keys (176 bytes). */
function expandKey(key: Uint8Array): Uint8Array {
  if (key.byteLength !== 16) throw new Error('AES-128 key must be 16 bytes');
  const w = new Uint8Array(176);
  w.set(key);
  let rcon = 1;
  for (let i = 16; i < 176; i += 4) {
    let t0 = w[i - 4];
    let t1 = w[i - 3];
    let t2 = w[i - 2];
    let t3 = w[i - 1];
    if (i % 16 === 0) {
      const tmp = t0;
      t0 = SBOX[t1] ^ rcon;
      t1 = SBOX[t2];
      t2 = SBOX[t3];
      t3 = SBOX[tmp];
      rcon = MUL2[rcon];
    }
    w[i] = w[i - 16] ^ t0;
    w[i + 1] = w[i - 15] ^ t1;
    w[i + 2] = w[i - 14] ^ t2;
    w[i + 3] = w[i - 13] ^ t3;
  }
  return w;
}

function addRoundKey(s: Uint8Array, w: Uint8Array, round: number): void {
  const o = round * 16;
  for (let i = 0; i < 16; i++) s[i] ^= w[o + i];
}

// State is column-major: s[c*4 + r].
function shiftRows(s: Uint8Array, inverse: boolean): void {
  const t = s.slice();
  for (let r = 1; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      const src = inverse ? (c - r + 4) % 4 : (c + r) % 4;
      s[c * 4 + r] = t[src * 4 + r];
    }
  }
}

function decryptBlock(s: Uint8Array, w: Uint8Array): void {
  addRoundKey(s, w, 10);
  for (let round = 9; round >= 0; round--) {
    shiftRows(s, true);
    for (let i = 0; i < 16; i++) s[i] = INV_SBOX[s[i]];
    addRoundKey(s, w, round);
    if (round === 0) break;
    for (let c = 0; c < 16; c += 4) {
      const a0 = s[c];
      const a1 = s[c + 1];
      const a2 = s[c + 2];
      const a3 = s[c + 3];
      s[c] = MUL14[a0] ^ MUL11[a1] ^ MUL13[a2] ^ MUL9[a3];
      s[c + 1] = MUL9[a0] ^ MUL14[a1] ^ MUL11[a2] ^ MUL13[a3];
      s[c + 2] = MUL13[a0] ^ MUL9[a1] ^ MUL14[a2] ^ MUL11[a3];
      s[c + 3] = MUL11[a0] ^ MUL13[a1] ^ MUL9[a2] ^ MUL14[a3];
    }
  }
}

function encryptBlock(s: Uint8Array, w: Uint8Array): void {
  addRoundKey(s, w, 0);
  for (let round = 1; round <= 10; round++) {
    for (let i = 0; i < 16; i++) s[i] = SBOX[s[i]];
    shiftRows(s, false);
    if (round !== 10) {
      for (let c = 0; c < 16; c += 4) {
        const a0 = s[c];
        const a1 = s[c + 1];
        const a2 = s[c + 2];
        const a3 = s[c + 3];
        s[c] = MUL2[a0] ^ MUL3[a1] ^ a2 ^ a3;
        s[c + 1] = a0 ^ MUL2[a1] ^ MUL3[a2] ^ a3;
        s[c + 2] = a0 ^ a1 ^ MUL2[a2] ^ MUL3[a3];
        s[c + 3] = MUL3[a0] ^ a1 ^ a2 ^ MUL2[a3];
      }
    }
    addRoundKey(s, w, round);
  }
}

function ecb(data: Uint8Array, key: Uint8Array, fn: (s: Uint8Array, w: Uint8Array) => void): Uint8Array {
  const w = expandKey(key);
  // A trailing partial block cannot be decrypted meaningfully; drop it.
  const len = data.byteLength - (data.byteLength % 16);
  const out = data.slice(0, len);
  const block = new Uint8Array(16);
  for (let i = 0; i < len; i += 16) {
    block.set(out.subarray(i, i + 16));
    fn(block, w);
    out.set(block, i);
  }
  return out;
}

/** AES-128-ECB decrypt. A trailing partial block (len % 16) is dropped. */
export function aes128EcbDecrypt(data: Uint8Array, key: Uint8Array): Uint8Array {
  return ecb(data, key, decryptBlock);
}

/** AES-128-ECB encrypt (test fixtures). A trailing partial block is dropped. */
export function aes128EcbEncrypt(data: Uint8Array, key: Uint8Array): Uint8Array {
  return ecb(data, key, encryptBlock);
}
