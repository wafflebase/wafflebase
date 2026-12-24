import { SYMBOL_FONT } from '@wafflebase/docs';
import { describe, expect, it } from 'vitest';
import { readSymbolText } from '../../../src/import/pptx/symbol-fonts';

/**
 * Between them, what Noto Sans Symbols 2, Noto Sans Symbols and Noto Sans Math
 * (2025) have from U+2000 on without letters, as listed in their `cmap`s.
 */
const HAVE = new Set(
  `
2000-200B 2010 2013-201A 201C-201E 2020-2022 2025-2026 202F 2032-203A 203C 2040 2043-2044 2047 2050 2057 205F
20AC 20D0-20F0 2102 2107 210A-2113 2115 2118-211D 2122 2124 2126-2129 212B-212D 212F-2138 213C-214B 2160-2183
2185-2188 218A-218B 2190-23B9 23BE-23EA 23ED-23EF 23F1-2426 2440-244A 2460-2500 2506 250C 2510 2514 2518 2550
2571-2572 2577 2580 2584 2588 258C 2590-2593 25A0-2704 2706-2709 270B-2727 2729-274B 274D 274F-2753 2756-2794
2798-27AF 27B1-27BE 27C0-2B73 2B76-2B95 2B97-2BFF 1F000-1F02B 1F030-1F093 1F0A0-1F0AE 1F0B1-1F0BF 1F0C1-1F0CF
1F0D1-1F0F5 1F100-1F190 1F19B-1F1AD 1F30D-1F30F 1F315 1F31C 1F321-1F32C 1F336 1F378 1F37D 1F393-1F39F 1F3A7
1F3AC-1F3AE 1F3C2 1F3C4 1F3C6 1F3CA-1F3CE 1F3D4-1F3E0 1F3ED 1F3F1-1F3F3 1F3F5-1F3F7 1F408 1F415 1F41F 1F426
1F43F 1F441-1F442 1F446-1F449 1F44C-1F44E 1F453 1F46A 1F47D 1F4A3 1F4B0 1F4B3 1F4B9 1F4BB 1F4BF 1F4C8-1F4CB
1F4DA 1F4DF 1F4E4-1F4E6 1F4EA-1F4ED 1F4F7 1F4F9-1F4FB 1F4FD-1F4FE 1F503 1F507-1F50A 1F50D 1F512-1F513
1F53E-1F54A 1F54F-1F579 1F57B-1F594 1F597-1F5A3 1F5A5-1F5FA 1F610 1F650-1F67F 1F687 1F68D 1F691 1F694 1F698
1F6AD 1F6B2 1F6B9-1F6BA 1F6BC 1F6C6-1F6CB 1F6CD-1F6CF 1F6D3-1F6D7 1F6E0-1F6EA 1F6F0-1F6F3 1F6F7-1F6FC
1F700-1F776 1F77B-1F7D9 1F7E0-1F7EB 1F800-1F80B 1F810-1F847 1F850-1F859 1F860-1F887 1F890-1F8AD 1F8B0-1F8B1
`
    .trim()
    .split(/\s+/)
    .flatMap((range) => {
      const [from, to = from] = range.split('-').map((hex) => parseInt(hex, 16));
      return Array.from({ length: to - from + 1 }, (_, i) => from + i);
    }),
);

const FONTS = ['Wingdings', 'Wingdings 2', 'Wingdings 3', 'Webdings', 'Symbol'];
const codes = Array.from({ length: 0xff - 0x20 }, (_, i) => String.fromCharCode(0xf021 + i));

describe('characters of the symbol fonts', () => {
  it.each(FONTS)('%s: each has a font we serve, or is reported', (font) => {
    const lost: string[] = [];
    let read = 0;
    for (const code of codes) {
      const { text, complete, rare } = readSymbolText(code, font);
      if (!complete) continue;
      read++;
      expect(text).not.toBe(code);
      if (rare && !HAVE.has(text.codePointAt(0)!)) lost.push(text);
    }
    expect(lost).toEqual([]);
    expect(read).toBeGreaterThan(180);
  });

  it('tells apart what ordinary fonts have', () => {
    expect(readSymbolText('n', 'Wingdings').rare).toBe(false);
    expect(readSymbolText('J', 'Wingdings').rare).toBe(true);
    expect(SYMBOL_FONT).toBe('Noto Sans Symbols 2');
  });
});
