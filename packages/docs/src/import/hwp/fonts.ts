/**
 * Hangul font face → editor `fontFamily`.
 *
 * HWP documents name Hancom faces (함초롬바탕, 한컴바탕, HY신명조…) that no
 * browser has. The editor resolves `fontFamily` through `view/fonts.ts`,
 * whose Korean chains end in Noto Sans/Serif KR (web fonts the editor loads).
 * So:
 * - a face the editor already knows with Korean coverage (맑은 고딕, 바탕,
 *   Nanum Gothic…) or any Latin face (Arial, Times New Roman…) is kept
 *   verbatim — the renderer's fallback chain handles it;
 * - a known Hancom/Windows Korean face maps to the closest-width face the
 *   editor loads eagerly: Noto Serif KR (명조/바탕 family) or Gothic A1
 *   (고딕/굴림 family);
 * - the fixed-pitch 돋움체 and 굴림체 are kept too: their chain has a web face
 *   with the same half-em digits and marks (`Nanum Gothic Coding`);
 * - 돋움 is kept because layout knows its widths by that name
 *   (`view/word-widths.ts`); it is painted in a Gothic A1 with 1 em syllables;
 * - an unknown Hangul-named face is classified by its name (명조/바탕/궁서
 *   → serif, anything else → sans).
 *
 * Why these two: Hangul lays Hancom faces out with 1 em syllables and a
 * half-em space, so every web substitute runs narrower and lines wrap later
 * than in Hangul. Among the eagerly loaded faces, Noto Serif KR (0.966 em
 * syllables) is the widest serif and Gothic A1 (0.961 em) the widest sans,
 * which keeps substituted lines closest to Hangul's. Measurements:
 * `docs/design/docs/docs-hwp-import.md`, "Font substitution".
 */
import { isKoreanCapableFamily } from '../../view/fonts.js';

export const KOREAN_SERIF_FAMILY = 'Noto Serif KR';
export const KOREAN_SANS_FAMILY = 'Gothic A1';

/** Explicit table for the faces HWP files name most often. */
const HANGUL_FONT_MAP: Record<string, string> = {
  함초롬바탕: KOREAN_SERIF_FAMILY,
  '함초롬바탕 확장': KOREAN_SERIF_FAMILY,
  한컴바탕: KOREAN_SERIF_FAMILY,
  '한컴 바탕': KOREAN_SERIF_FAMILY,
  신명조: KOREAN_SERIF_FAMILY,
  HY신명조: KOREAN_SERIF_FAMILY,
  'HY견명조': KOREAN_SERIF_FAMILY,
  견명조: KOREAN_SERIF_FAMILY,
  'HY중명조': KOREAN_SERIF_FAMILY,
  'HY그래픽': KOREAN_SANS_FAMILY,
  명조: KOREAN_SERIF_FAMILY,
  궁서: KOREAN_SERIF_FAMILY,
  궁서체: KOREAN_SERIF_FAMILY,
  바탕체: KOREAN_SERIF_FAMILY,
  'HCR Batang': KOREAN_SERIF_FAMILY,
  'Hamchorom Batang': KOREAN_SERIF_FAMILY,
  함초롬돋움: KOREAN_SANS_FAMILY,
  '함초롬돋움 확장': KOREAN_SANS_FAMILY,
  한컴돋움: KOREAN_SANS_FAMILY,
  '한컴 돋움': KOREAN_SANS_FAMILY,
  굴림: KOREAN_SANS_FAMILY,
  중고딕: KOREAN_SANS_FAMILY,
  견고딕: KOREAN_SANS_FAMILY,
  HY견고딕: KOREAN_SANS_FAMILY,
  HY중고딕: KOREAN_SANS_FAMILY,
  HY헤드라인M: KOREAN_SANS_FAMILY,
  HY태고딕: KOREAN_SANS_FAMILY,
  태고딕: KOREAN_SANS_FAMILY,
  'HCR Dotum': KOREAN_SANS_FAMILY,
  'Hamchorom Dotum': KOREAN_SANS_FAMILY,
  Gulim: KOREAN_SANS_FAMILY,
};

const HANGUL_RE = /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af]/;
const SERIF_HINT_RE = /명조|바탕|궁서|batang|myeongjo|gungsuh/i;

/** Map one HWP face name onto the family the editor stores. */
export function mapHwpFontName(name: string | undefined): string | undefined {
  const trimmed = name?.trim();
  if (!trimmed) return undefined;
  // Own keys only: a face named `constructor` must not reach the prototype.
  const explicit = Object.prototype.hasOwnProperty.call(HANGUL_FONT_MAP, trimmed) ? HANGUL_FONT_MAP[trimmed] : undefined;
  if (explicit) return explicit;
  if (isKoreanCapableFamily(trimmed)) return trimmed;
  if (!HANGUL_RE.test(trimmed)) {
    // A Latin-named face. Hancom/Windows Korean faces with Latin names are
    // covered above; anything else (Arial, Times New Roman, brand fonts) is
    // kept — the editor's chain appends a Korean fallback.
    return trimmed;
  }
  return SERIF_HINT_RE.test(trimmed) ? KOREAN_SERIF_FAMILY : KOREAN_SANS_FAMILY;
}

/** Faces without Hangul that the editor has, or has another of the same widths for. */
const WESTERN = /^(?:Arial|Calibri(?: Light)?|Cambria|Consolas|Courier New|Georgia|Helvetica|Tahoma|Times New Roman|Verdana)$/;

export const isWesternFont = (name: string | undefined) => WESTERN.test(name?.trim() ?? '');

/**
 * Heavy display faces (헤드라인, 견고딕, 견명조, 태고딕): Hangul draws them
 * black-weight even when the char shape is not bold, but they map onto a
 * regular-weight web family. The style mapper marks their runs bold so the
 * weight survives the substitution.
 */
const HEAVY_FACE_RE = /헤드라인|견고딕|견명조|태고딕/;

/** Whether `name` is a heavy Hancom display face. */
export function isHeavyHwpFont(name: string | undefined): boolean {
  return !!name && HEAVY_FACE_RE.test(name);
}
