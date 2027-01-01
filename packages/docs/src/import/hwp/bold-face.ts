/**
 * Which of the two fonts called 휴먼명조 a file was laid out with.
 *
 * Hangul widens its own outline fonts (HFT) when it makes them bold, and not
 * TrueType ones. 휴먼명조 comes as both, files do not say reliably which one the
 * author's machine had, and the difference is a syllable in twenty. The lines
 * the file records tell: those too long for widened letters were set with plain
 * ones, and those that ended while a plain syllable still fitted with wide ones.
 */
import { hangulFaceEm, syllableEm } from '../../view/hangul-faces.js';
import { HWP_LANGS, type HwpCharShape, type HwpControl, type HwpDocument, type HwpParagraph } from './ir.js';

const HANGUL = HWP_LANGS.indexOf('hangul');
const LATIN = HWP_LANGS.indexOf('latin');
const SYMBOL = HWP_LANGS.indexOf('symbol');

/** Space of every face, and the fixed-width one, in em. */
const SPACE_EM = 0.5;
const FIXED_SPACE_EM = 0.25;
const SYLLABLE = /^[\uAC00-\uD7A3\u4E00-\u9FFF]$/;
/** Rounding of the recorded lines (HWPUNIT). */
const TOLERANCE = 50;

/** Width of a character (HWPUNIT) and what bold adds to it; `undefined` where a face is not known. */
type Advance = readonly [width: number, widening: number];

/** The face that is ambiguous, when `cs` is a bold run in it. */
export function boldFaceInDoubt(ir: HwpDocument, cs: HwpCharShape): string | undefined {
  const name = ir.fontFaces[HANGUL]?.[cs.fontIds[HANGUL]]?.name?.trim();
  return cs.bold && name === '휴먼명조' ? name : undefined;
}

function advanceOf(ir: HwpDocument, cs: HwpCharShape, char: string): Advance | undefined {
  const size = (cs.height * (cs.relSizes[HANGUL] || 100)) / 100;
  // Hangul applies 장평 and 자간 to the width of each character.
  const scale = (size * ((cs.ratios[HANGUL] ?? 100) + (cs.spacings[HANGUL] ?? 0))) / 100;
  if (char === ' ' || char === '\u2007') {
    return cs.useFontSpace ? undefined : [(char === ' ' ? SPACE_EM : FIXED_SPACE_EM) * scale, 0];
  }
  const name = (slot: number) => ir.fontFaces[slot]?.[cs.fontIds[slot]]?.name?.trim() ?? '';
  const faces = { hangul: name(HANGUL), latin: name(LATIN) || name(HANGUL), symbol: name(SYMBOL) || name(HANGUL) };
  const inDoubt = boldFaceInDoubt(ir, cs) !== undefined;
  const em = (bold: boolean) => (SYLLABLE.test(char) ? syllableEm(faces.hangul, bold) : hangulFaceEm(char, { ...faces, bold }));
  const [plain, wide] = [em(false), em(inDoubt)];
  return plain === undefined || wide === undefined ? undefined : [plain * scale, (wide - plain) * scale];
}

/** Every paragraph of a text in reading order, with those in its tables and boxes. */
export function eachParagraph(paragraphs: readonly HwpParagraph[], visit: (p: HwpParagraph) => void): void {
  const inside = (control: HwpControl): void => {
    if (control.kind === 'table') for (const cell of control.cells) eachParagraph(cell.paragraphs, visit);
    else if (control.kind === 'shape') {
      eachParagraph(control.textParagraphs ?? [], visit);
      control.children?.forEach(inside);
    }
  };
  for (const p of paragraphs) {
    visit(p);
    for (const inline of p.inlines) if (inline.kind === 'control') inside(inline.control);
  }
}

/** Lines of `p` that only plain letters fit (negative) less those only wide ones end. */
function balanceOf(ir: HwpDocument, p: HwpParagraph): number {
  const { lines } = p;
  const inDoubt = (id: number) => !!ir.charShapes[id] && boldFaceInDoubt(ir, ir.charShapes[id]) !== undefined;
  if (!lines || !p.inlines.some((i) => i.kind === 'text' && inDoubt(i.charShapeId))) return 0;
  // Lines that do not follow one another are no record, and would read the text once each.
  if (lines.some(({ start }, k) => k > 0 && start < lines[k - 1].start)) return 0;
  const shapes = p.inlines.flatMap((i) => (i.kind === 'text' ? Array.from({ length: i.text.length }, () => ir.charShapes[i.charShapeId]) : [undefined]));
  const text = p.inlines.map((i) => (i.kind === 'text' ? i.text : '\n')).join('');
  const ps = ir.paraShapes[p.paraShapeId];
  let balance = 0;
  lines.forEach(({ start, width: room }, k) => {
    const end = lines[k + 1]?.start ?? text.length;
    // The record has the line without the indent of the paragraph.
    room -= Math.max(0, k === 0 ? ps?.indent ?? 0 : -(ps?.indent ?? 0));
    let last = end;
    while (last > start && ' \n'.includes(text[last - 1])) last--;
    const line = text.slice(start, last);
    let [plain, widening, spaces, tracking] = [0, 0, 0, 0];
    const add = (at: number): boolean => {
      const cs = shapes[at];
      const advance = cs && advanceOf(ir, cs, text[at]);
      if (!cs || !advance) return false;
      plain += advance[0];
      widening += advance[1];
      if (text[at] === ' ') spaces += advance[0];
      // The last character has no 자간 after it.
      tracking = (cs.height * (cs.spacings[HANGUL] ?? 0)) / 100;
      return true;
    };
    for (let i = 0; i < line.length; i++) if (!add(start + i)) return;
    if (widening === 0) return;
    const left = (width: number) => room - width + tracking + (spaces * (ps?.condense ?? 0)) / 100;
    if (left(plain) < -TOLERANCE) return; // The record is of an older text.
    if (left(plain + widening) < -TOLERANCE) balance--;
    else if (ps?.breakHangul && end < text.length && SYLLABLE.test(text[end]) && line.length === end - start
      && add(end) && left(plain) > TOLERANCE && left(plain + widening) < 0) balance++;
  });
  return balance;
}

/**
 * The faces of `ir` whose bold runs Hangul did not widen. A file without any
 * recorded line, as our own export writes, is taken at its word.
 */
export function plainBoldFaces(ir: HwpDocument): Set<string> {
  const plain = new Set<string>();
  if (!ir.charShapes.some((cs) => boldFaceInDoubt(ir, cs))) return plain;
  let balance = 0;
  let recorded = false;
  for (const section of ir.sections) {
    eachParagraph(section.paragraphs, (p) => {
      recorded ||= p.laidOut !== undefined;
      balance += balanceOf(ir, p);
    });
  }
  const told = recorded ? balance < 0
    : ir.charShapes.every((cs) => !boldFaceInDoubt(ir, cs) || !ir.fontFaces[HANGUL][cs.fontIds[HANGUL]].hft);
  if (told) plain.add('휴먼명조');
  return plain;
}
