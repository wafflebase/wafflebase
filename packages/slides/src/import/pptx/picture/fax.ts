/**
 * Fax compression: Group 3 with and without a line above (ITU-T T.4) and Group 4
 * (T.6), as TIFF holds them. Codes are written as in the standards' tables.
 */

const WHITE = (
  '00110101 000111 0111 1000 1011 1100 1110 1111 10011 10100 00111 01000 001000 000011 110100 110101 101010 101011 ' +
  '0100111 0001100 0001000 0010111 0000011 0000100 0101000 0101011 0010011 0100100 0011000 00000010 00000011 00011010 ' +
  '00011011 00010010 00010011 00010100 00010101 00010110 00010111 00101000 00101001 00101010 00101011 00101100 00101101 ' +
  '00000100 00000101 00001010 00001011 01010010 01010011 01010100 01010101 00100100 00100101 01011000 01011001 01011010 ' +
  '01011011 01001010 01001011 00110010 00110011 00110100 ' +
  // 64, 128, … 1728
  '11011 10010 010111 0110111 00110110 00110111 01100100 01100101 01101000 01100111 011001100 011001101 011010010 ' +
  '011010011 011010100 011010101 011010110 011010111 011011000 011011001 011011010 011011011 010011000 010011001 ' +
  '010011010 011000 010011011'
).split(' ');
const BLACK = (
  '0000110111 010 11 10 011 0011 0010 00011 000101 000100 0000100 0000101 0000111 00000100 00000111 000011000 ' +
  '0000010111 0000011000 0000001000 00001100111 00001101000 00001101100 00000110111 00000101000 00000010111 00000011000 ' +
  '000011001010 000011001011 000011001100 000011001101 000001101000 000001101001 000001101010 000001101011 000011010010 ' +
  '000011010011 000011010100 000011010101 000011010110 000011010111 000001101100 000001101101 000011011010 000011011011 ' +
  '000001010100 000001010101 000001010110 000001010111 000001100100 000001100101 000001010010 000001010011 000000100100 ' +
  '000000110111 000000111000 000000100111 000000101000 000001011000 000001011001 000000101011 000000101100 000001011010 ' +
  '000001100110 000001100111 ' +
  '0000001111 000011001000 000011001001 000001011011 000000110011 000000110100 000000110101 0000001101100 0000001101101 ' +
  '0000001001010 0000001001011 0000001001100 0000001001101 0000001110010 0000001110011 0000001110100 0000001110101 ' +
  '0000001110110 0000001110111 0000001010010 0000001010011 0000001010100 0000001010101 0000001011010 0000001011011 ' +
  '0000001100100 0000001100101'
).split(' ');
/** 1792, 1856, … 2560, of either color. */
const LONG = (
  '00000001000 00000001100 00000001101 000000010010 000000010011 000000010100 000000010101 000000010110 000000010111 ' +
  '000000011100 000000011101 000000011110 000000011111'
).split(' ');
/** How a line differs from the one above: pass, horizontal, and vertical by -3 to 3. */
const MODES = '0001 001 0000010 000010 010 1 011 000011 0000011'.split(' ');

const LONGEST = 13;

/** For every 13 bits: the code they start with, as `value << 4 | length`. */
function table(codes: ReadonlyArray<readonly [code: string, value: number]>): Int32Array {
  const out = new Int32Array(1 << LONGEST).fill(-1);
  for (const [code, value] of codes) {
    const from = parseInt(code, 2) << (LONGEST - code.length);
    out.fill((value << 4) | code.length, from, from + (1 << (LONGEST - code.length)));
  }
  return out;
}
const runs = (codes: string[]): Int32Array =>
  table([
    ...codes.map((code, i) => [code, i < 64 ? i : (i - 63) * 64] as const),
    ...LONG.map((code, i) => [code, 1792 + i * 64] as const),
  ]);

let tables: { runs: [Int32Array, Int32Array]; modes: Int32Array } | undefined;

export interface FaxOptions {
  /** 2: Group 3 with no line ends, 3: Group 3, 4: Group 4. */
  compression: number;
  /** Of Group 3: lines may follow from the one above. */
  twoDimensional: boolean;
}

/** Unpack rows of one bit per pixel, 1 is black. What is missing at the end stays white. */
export function unpackFax(bytes: Uint8Array, width: number, rows: number, options: FaxOptions): Uint8Array {
  tables ??= { runs: [runs(WHITE), runs(BLACK)], modes: table(MODES.map((code, i) => [code, i])) };
  const { compression } = options;
  const stride = Math.ceil(width / 8);
  const out = new Uint8Array(stride * rows);
  const end = bytes.length * 8;
  let bit = 0;

  const peek = (count: number): number => {
    const at = bit >> 3;
    const word = ((bytes[at] ?? 0) << 16) | ((bytes[at + 1] ?? 0) << 8) | (bytes[at + 2] ?? 0);
    return (word >> (24 - count - (bit & 7))) & ((1 << count) - 1);
  };
  const code = (from: Int32Array): number => {
    const found = from[peek(LONGEST)];
    if (found < 0) return -1;
    bit += found & 15;
    return found >> 4;
  };
  const run = (black: number): number => {
    let total = 0;
    for (;;) {
      const length = code(tables!.runs[black]);
      if (length < 0) return -1;
      total += length;
      if (length < 64 || total > width) return total;
    }
  };
  /** Skip to after a line end: eleven zeros or more and a one. */
  const lineEnd = (): boolean => {
    const start = bit;
    while (bit < end && peek(1) === 0) bit++;
    if (bit < end && bit - start >= 11) {
      bit++;
      return true;
    }
    if (bit < end) bit = start;
    return false;
  };

  /** Where the color changes, for the line above and this one. */
  let above = [width, width];
  for (let y = 0; y < rows && bit < end; y++) {
    let flat = compression !== 4;
    if (compression === 2) bit = (bit + 7) & ~7;
    if (compression === 3) {
      if (lineEnd() && options.twoDimensional) {
        flat = peek(1) === 1;
        bit++;
      }
    }
    const line: number[] = [];
    let x = 0;
    let black = 0;
    let b = 0;
    /** The change above that is right of `x` and to the other color. */
    const next = (): number => {
      while (b > 0 && above[b - 1] > x) b--;
      while (b < above.length && (above[b] <= x && (x > 0 || line.length > 0) || (b & 1) !== black)) b++;
      return above[b] ?? width;
    };
    let broken = false;
    while (x < width) {
      if (flat) {
        const length = run(black);
        if (length < 0) broken = true;
        else {
          x = Math.min(width, x + length);
          line.push(x);
          black ^= 1;
        }
      } else {
        const mode = code(tables.modes);
        const b1 = next();
        if (mode === 0) x = above[b + 1] ?? width;
        else if (mode === 1) {
          for (let i = 0; i < 2 && !broken; i++) {
            const length = run(black ^ i);
            if (length < 0) broken = true;
            else line.push((x = Math.min(width, x + length)));
          }
        } else if (mode > 1 && b1 + mode - 5 >= x) {
          x = Math.min(width, b1 + mode - 5);
          line.push(x);
          black ^= 1;
        } else broken = true;
      }
      if (broken) break;
    }
    for (let i = 0; i < line.length; i += 2) {
      const to = Math.min(width, line[i + 1] ?? (broken ? line[i] : width));
      for (let p = line[i]; p < to; p++) out[y * stride + (p >> 3)] |= 0x80 >> (p & 7);
    }
    if (broken) {
      // Only Group 3 has line ends to go on from.
      if (compression !== 3) break;
      // Find the next line by its end.
      while (bit < end && !lineEnd()) bit++;
      bit = Math.max(0, bit - 12);
    }
    above = line;
  }
  return out;
}
