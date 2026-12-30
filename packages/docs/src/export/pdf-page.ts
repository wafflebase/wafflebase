import {
  PDFFont, PDFHexString, PDFImage, PDFName, PDFNumber, PDFOperator, PDFOperatorNames, PDFPage, rgb,
  beginText, endText, popGraphicsState, pushGraphicsState,
  setCharacterSqueeze, setFillingColor, setFontAndSize, setTextMatrix,
} from 'pdf-lib';

const fontKeys = new WeakMap<PDFPage, Map<PDFFont, PDFName>>();

/** The name of `font` in the resources of `page`, one for all of its uses. */
function fontKeyOf(page: PDFPage, font: PDFFont): PDFName {
  let keys = fontKeys.get(page);
  if (!keys) fontKeys.set(page, keys = new Map());
  let key = keys.get(font);
  if (!key) keys.set(font, key = page.node.newFontDictionary(font.name, font.ref));
  return key;
}

const isFinitePoint = (value: unknown): boolean =>
  typeof value === 'number' ? Number.isFinite(value)
    : value === null || typeof value !== 'object' || value instanceof PDFFont || value instanceof PDFImage
      || Object.values(value).every(isFinitePoint);

/**
 * Make `page` leave out what has no place on it. A canvas ignores a call with a
 * number that is not one; pdf-lib throws, which costs the whole export, or
 * writes `Infinity`, which costs the page.
 */
export function skipUnplaceable(page: PDFPage): PDFPage {
  for (const name of ['drawText', 'drawLine', 'drawRectangle', 'drawEllipse', 'drawImage'] as const) {
    const draw = page[name] as (...args: unknown[]) => void;
    page[name] = (...args: unknown[]) => {
      if (isFinitePoint(args[args.length - 1])) draw.apply(page, args);
    };
  }
  const push = page.pushOperators;
  // A path without its rectangle would clip everything away, so all of a call
  // goes but what saves and restores the state, which other calls count on.
  page.pushOperators = (...operators) =>
    push.apply(page, operators.some((op) => /NaN|Infinity/.test(op.toString()))
      ? operators.filter((op) => /^[qQ]$/.test(op.toString())) : operators);
  // pdf-lib gives a font another name each time a page goes back to it.
  page.setFont = (font) => {
    Object.assign(page, { font, fontKey: fontKeyOf(page, font) });
  };
  return page;
}

interface Glyph { code: string; width: number }
const glyphs = new WeakMap<PDFFont, Map<string, Glyph>>();

/** The code of `char` in `font` and its advance in em; shaped once each. */
function glyphOf(font: PDFFont, char: string): Glyph {
  let known = glyphs.get(font);
  if (!known) glyphs.set(font, known = new Map());
  let glyph = known.get(char);
  if (!glyph) {
    glyph = { code: font.encodeText(char).asString(), width: font.widthOfTextAtSize(char, 1) };
    known.set(char, glyph);
  }
  return glyph;
}

/** Half: what a letter as wide as an em needs in a half-width face. */
const NARROWEST = 0.5;

/** Latin words are fitted as one, anything else by the character: the letters of an old Hangul syllable, and marks with theirs. */
const CELL = /[!-~]+(?!\p{M})|(?:[\u1100-\u115F\uA960-\uA97C]+[\u1160-\u11A7\uD7B0-\uD7C6]*[\u11A8-\u11FF\uD7CB-\uD7FB]*|[\uAC00-\uD7A3][\u1160-\u11FF\uD7B0-\uD7FB]*|.)\p{M}*/gsu;

/**
 * Where a glyph `drawn` wide goes in its `room`: in the middle, except that a
 * bracket too wide for it keeps the side its ink is on.
 */
function inset(char: string, room: number, drawn: number): number {
  if (!char.trim()) return 0;
  if (room < drawn && /\p{Ps}/u.test(char)) return room - drawn;
  if (room < drawn && /\p{Pe}/u.test(char)) return 0;
  return (room - drawn) / 2;
}

/**
 * Draw `text` with every character where the layout has it: `offsets[i]` is the
 * right edge of `text[i]`, in points from `x`. The embedded face may have other
 * widths than the one that was measured. A Latin word is narrowed when it is
 * too wide and gets what is left between its letters; for another character see
 * `inset`. The `letterSpacing` that follows a character is not its room.
 */
export function drawPlacedText(
  page: PDFPage,
  text: string,
  opts: { x: number; y: number; size: number; font: PDFFont; color: ReturnType<typeof rgb> },
  offsets: readonly number[],
  charScale: number,
  letterSpacing: number,
): void {
  const { x, y, size, font, color } = opts;
  if (![x, y, size, charScale, ...offsets].every(Number.isFinite) || size <= 0 || charScale <= 0) return;
  const shown: PDFOperator[] = [];
  let parts: Array<PDFHexString | PDFNumber> = [];
  let codes = '';
  let pen = 0;
  let scale = 1;
  const endPart = () => {
    if (codes) parts.push(PDFHexString.of(codes));
    codes = '';
  };
  const endStretch = () => {
    endPart();
    if (parts.length > 0) {
      shown.push(PDFOperator.of(PDFOperatorNames.ShowTextAdjusted, [page.doc.context.obj(parts)]));
    }
    parts = [];
  };
  const rescale = (next: number) => {
    if (next === scale) return;
    endStretch();
    shown.push(setCharacterSqueeze(next * 100));
    scale = next;
  };
  const show = (char: string, at: number) => {
    const { code, width } = glyphOf(font, char);
    // What one unit of a `TJ` adjustment moves the pen by.
    const unit = (size * scale) / 1000;
    const gap = Math.round((pen - at) / unit);
    if (gap !== 0) {
      endPart();
      parts.push(PDFNumber.of(gap));
      pen -= gap * unit;
    }
    codes += code;
    pen += width * size * scale;
  };
  for (const { 0: cell, index } of text.matchAll(CELL)) {
    const from = index > 0 ? offsets[index - 1] : 0;
    const room = offsets[index + cell.length - 1] - from;
    const chars = Array.from(cell);
    const whole = cell[0] > '~' || cell === ' ' || chars.some((char) => char > '~');
    const drawn = (whole ? glyphOf(font, cell).width : chars.reduce((sum, char) => sum + glyphOf(font, char).width, 0)) * size * charScale;
    if (whole) {
      rescale(charScale);
      show(cell, from + inset(cell, room - letterSpacing, drawn));
      continue;
    }
    const own = room - letterSpacing * chars.length;
    const narrower = own < drawn ? Math.max(own / drawn, NARROWEST) : 1;
    rescale(charScale * narrower);
    const spread = (room - drawn * narrower) / chars.length;
    let at = from;
    for (const char of chars) {
      show(char, at);
      at += glyphOf(font, char).width * size * scale + spread;
    }
  }
  endStretch();

  page.pushOperators(
    pushGraphicsState(),
    beginText(),
    setFillingColor(color),
    setFontAndSize(fontKeyOf(page, font), size),
    setTextMatrix(1, 0, 0, 1, x, y),
    ...shown,
    endText(),
    popGraphicsState(),
  );
}
