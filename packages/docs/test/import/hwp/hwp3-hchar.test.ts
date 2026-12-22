import { describe, it, expect } from 'vitest';
import { decodeHchar, decodeKchar, decodeHcharArray } from '../../../src/import/hwp/hwp3/hchar.js';
import { johabEncode } from './helpers/hwp3-builder.js';

describe('HWP 3.x hchar decoding', () => {
  it('decodes known johab syllables', () => {
    expect(decodeHchar(0x8861)).toBe('가');
    expect(decodeHchar(0xd065)).toBe('한');
    expect(decodeHchar(0x8b69)).toBe('글');
  });

  it('round-trips every modern Hangul syllable', () => {
    for (let cp = 0xac00; cp <= 0xd7a3; cp++) {
      const ch = String.fromCharCode(cp);
      expect(decodeHchar(johabEncode(ch))).toBe(ch);
    }
  });

  it('passes ASCII through', () => {
    expect(decodeHchar(0x41)).toBe('A');
    expect(decodeHchar(0x20)).toBe(' ');
  });

  it('decodes lone jamo to compatibility jamo', () => {
    expect(decodeHchar(0x8841)).toBe('ㄱ'); // 초성 only
    expect(decodeHchar(0x8461)).toBe('ㅏ'); // 중성 only
    expect(decodeHchar(0x8442)).toBe('ㄱ'); // 종성 only
    expect(decodeHchar(0x8441)).toBe('\u3000');
  });

  it('rejects the reserved 종성 index instead of inventing a syllable', () => {
    expect(decodeHchar(0x8000 | (2 << 10) | (3 << 5) | 0)).not.toBe('가');
  });

  it('expands 아래아 syllables to conjoining jamo', () => {
    expect(decodeHchar(0xd3c5)).toBe('ᄒᆞᆫ');
  });

  it('decodes johab symbol and Hanja areas through KS X 1001', () => {
    expect(decodeHchar(0xd968)).toBe('※'); // KS X 1001 0xA1D8
    expect(decodeHchar(0xe031)).toBe('伽'); // first Hanja
  });

  it('decodes Hancom private codes', () => {
    expect(decodeHchar(0x4f5d)).toBe('債');
    expect(decodeHchar(0x4222)).toBe('權');
    expect(decodeHchar(0x3446)).toBe('→');
    expect(decodeHchar(0x3590)).toBe('Ⅰ');
    expect(decodeHchar(0x36e7)).toBe('①');
    expect(decodeHchar(0x00fc)).toBe('ü');
    expect(decodeHchar(0x0081)).toBe('\u201c');
    expect(decodeHchar(0x3013)).toBe('┌');
    expect(decodeHchar(0x301e)).toBe('┏');
    expect(decodeHchar(0x37c0)).toBe('한');
  });

  it('returns empty for unmapped private codes', () => {
    expect(decodeHchar(0x0085)).toBe('');
    expect(decodeHchar(0x2059)).toBe('');
  });

  it('decodes kchar byte strings and hchar arrays', () => {
    expect(decodeKchar(new Uint8Array([0x41, 0x88, 0x61, 0x42, 0, 0x43]))).toBe('A가B');
    expect(decodeHcharArray(new Uint8Array([0x61, 0x88, 0x41, 0x00, 0x00, 0x00]))).toBe('가A');
  });
});
