import { describe, expect, it } from 'vitest';
import {
  PDFContentStream, PDFDocument, PDFHexString, StandardFonts, clip, endPath, popGraphicsState, pushGraphicsState, rectangle, rgb,
  type PDFFont, type PDFPage,
} from 'pdf-lib';
import { drawPlacedText, skipUnplaceable } from '../../src/export/pdf-page.js';

const WIDTHS: Record<string, number> = { m: 0.9, i: 0.3, ' ': 0.25, '\u3010': 1, '\u3011': 1 };
/** A face whose characters are coded as themselves, 0.8 em wide by default. */
const face = {
  name: 'Face',
  ref: undefined,
  encodeText: (text: string) => PDFHexString.of(text.codePointAt(0)!.toString(16).padStart(4, '0')),
  widthOfTextAtSize: (text: string, size: number) => (WIDTHS[text] ?? 0.8) * size,
} as unknown as PDFFont;

/** Where each character was drawn from, and how narrow, at ten points. */
function placed(text: string, offsets: number[], charScale = 1, letterSpacing = 0) {
  const out: Array<{ char: string; x: number; scale: number }> = [];
  const page = {
    node: { newFontDictionary: () => 'F' },
    doc: { context: { obj: (parts: unknown[]) => ({ toString: () => parts.join(' '), clone() { return this; } }) } },
    pushOperators: (...operators: unknown[]) => {
      let x = 0;
      let scale = 1;
      for (const line of operators.map(String)) {
        if (line.endsWith(' Tz')) scale = parseFloat(line) / 100;
        if (!line.endsWith(' TJ')) continue;
        for (const [, hex, gap] of line.matchAll(/<([0-9a-f]+)>|(-?[\d.]+)/g)) {
          if (gap) x -= (Number(gap) / 100) * scale;
          for (const [code] of (hex ?? '').matchAll(/.{4}/g)) {
            const char = String.fromCodePoint(parseInt(code, 16));
            out.push({ char, x, scale });
            x += (WIDTHS[char] ?? 0.8) * 10 * scale;
          }
        }
      }
    },
  } as unknown as PDFPage;
  drawPlacedText(page, text, { x: 0, y: 0, size: 10, font: face, color: rgb(0, 0, 0) }, offsets, charScale, letterSpacing);
  return out;
}

describe('drawPlacedText', () => {
  it('shapes the letters of an old Hangul syllable, and a mark with its letter, as one', () => {
    const shaped: string[] = [];
    const encodeText = face.encodeText;
    face.encodeText = (text) => { shaped.push(text); return encodeText(text); };
    placed('\u1100\u1161\u1102\u1161\u11ABe\u0301가', [4, 8, 12, 16, 20, 24, 24, 34]);
    face.encodeText = encodeText;
    expect(shaped).toEqual(['\u1100\u1161', '\u1102\u1161\u11AB', 'e\u0301', '가']);
  });

  it('shapes a syllable with an old final, whose other letters are composed, as one', () => {
    const shaped: string[] = [];
    const encodeText = face.encodeText;
    face.encodeText = (text) => { shaped.push(text); return encodeText(text); };
    placed('\uB4C0\u11F0나', [10, 10, 20]);
    face.encodeText = encodeText;
    expect(shaped).toEqual(['\uB4C0\u11F0', '나']);
  });

  it('centres a character in the room the layout gave it', () => {
    const [ga, na] = placed('가나', [10, 24]);
    expect(ga.x).toBeCloseTo(1, 1);
    expect(na.x).toBeCloseTo(13, 1);
  });

  it('leaves the letter spacing after the character out of its room', () => {
    expect(placed('가나', [12, 24], 1, 2)[1].x).toBeCloseTo(13, 1);
  });

  it('narrows a Latin word that is wider than its room, so letters do not overlap', () => {
    // Half-width letters of 5 points for ones of 9.
    const [first, second] = placed('mm', [5, 10]);
    expect(first.scale).toBeCloseTo(10 / 18, 3);
    expect(second.x).toBeCloseTo(5, 1);
  });

  it('spreads a Latin word that is narrower than its room', () => {
    const [first, second] = placed('ii', [5, 10]);
    expect([first.x, first.scale, second.scale]).toEqual([0, 1, 1]);
    expect(second.x).toBeCloseTo(5, 1);
  });

  it('narrows no further than half, also without any room', () => {
    expect(placed('mm', [2, 4], 1, 2)[0].scale).toBe(0.5);
  });

  it('goes back to the scale of the run after a narrowed word', () => {
    expect(placed('m가', [4, 14], 0.8).map((c) => c.scale)).toEqual([expect.closeTo(0.8 * (4 / 7.2), 3), 0.8]);
  });

  it('keeps the ink of a bracket off the text it holds', () => {
    const [open, , close] = placed('\u3010가\u3011', [6, 16, 22]);
    // The ink is in the inner half of a bracket as wide as an em.
    expect(open.x).toBeCloseTo(-4, 1);
    expect(close.x).toBeCloseTo(16, 1);
  });

  it('draws nothing where the layout has no number', () => {
    expect(placed('가', [NaN])).toEqual([]);
    expect(placed('가', [10], 0)).toEqual([]);
  });
});

describe('skipUnplaceable', () => {
  it('leaves out a call with a number that is not one, as a canvas does', async () => {
    const doc = await PDFDocument.create();
    const page = skipUnplaceable(doc.addPage());
    const font = await doc.embedFont(StandardFonts.Helvetica);
    expect(() => {
      page.drawText('a', { x: NaN, y: 0, size: 10, font });
      page.drawRectangle({ x: 0, y: 0, width: Infinity, height: 1 });
      page.drawLine({ start: { x: 0, y: NaN }, end: { x: 1, y: 1 } });
    }).not.toThrow();
    expect(page.node.Contents()).toBeUndefined();
    page.drawText('a', { x: 0, y: 0, size: 10, font });
    expect(page.node.Contents()).toBeDefined();
  });

  it('leaves out the whole path of a clip that has no place, and keeps the state in balance', async () => {
    const page = skipUnplaceable((await PDFDocument.create()).addPage());
    page.pushOperators(pushGraphicsState(), rectangle(0, 0, NaN, 1), clip(), endPath());
    page.pushOperators(popGraphicsState());
    page.drawLine({ start: { x: 0, y: 0 }, end: { x: 1, y: 1 }, dashArray: [NaN, 2] });
    const written = (page.node.Contents() as unknown as { get(i: number): never }).get(0);
    expect((page.doc.context.lookup(written) as PDFContentStream).getContentsString().trim().split(/\s+/)).toEqual(['q', 'Q']);
  });

  it('names a font once a page, however often the page goes back to it', async () => {
    const doc = await PDFDocument.create();
    const page = skipUnplaceable(doc.addPage());
    const fonts = [await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.TimesRoman)];
    for (let i = 0; i < 6; i++) page.drawText('a', { font: fonts[i % 2] });
    expect(page.node.normalizedEntries().Font.keys()).toHaveLength(2);
  });
});
