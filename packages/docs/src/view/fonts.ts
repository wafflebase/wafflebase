/**
 * Font registry — maps font family names to web-safe fallback chains
 * and handles on-demand font loading via the CSS Font Loading API.
 */

import { splitFontFace } from '../model/font-face.js';
import { SYMBOL_FONT, SYMBOL_FONTS } from '../model/symbol-font.js';

/**
 * A web face registered under a name of ours, because CSS cannot ask for one
 * weight or one scale of a family inside a list of families. The host makes it
 * from the stylesheet of the first of `sources` it serves.
 */
export interface DerivedFace {
  sources: readonly string[];
  /** The one weight to serve; both regular and bold when absent. */
  weight?: number;
  /** The face is bold by itself: bold text is painted in it as it is. */
  bold?: boolean;
  /** Percent of the drawn size: by weight of all characters or of Hangul, and of the space. */
  scale?: { all?: Readonly<Record<number, number>>; hangul?: Readonly<Record<number, number>>; space?: number };
}

// Scales bring the source to the widths of the named font, as PowerPoint's PDF
// files give them: syllables 1 em, spaces 0.352 em (Malgun) or 0.333 em.
const MALGUN_LATIN = 'Wafflebase Malgun Latin';
const GOTHIC = 'Wafflebase Gothic';
const HEAVY_GOTHIC = 'Wafflebase Heavy Gothic';
const HEAVY_MYEONGJO = 'Wafflebase Heavy Myeongjo';
const CALIBRI_LIGHT = 'Wafflebase Calibri Light';
/** Syllables of Gothic A1 are 0.94 to 1.02 em wide, growing with the weight. */
const GOTHIC_A1_EM = {
  100: 106.6, 200: 105.8, 300: 104.9, 400: 104.1, 500: 102.8, 600: 101.6, 700: 100.4, 800: 99.2, 900: 98.1,
};
const DERIVED = new Map<string, DerivedFace>([
  [MALGUN_LATIN, { sources: ['Open Sans'], scale: { all: { 400: 96.3, 700: 95.1 }, space: 135.5 } }],
  [GOTHIC, { sources: ['Gothic A1'], scale: { hangul: GOTHIC_A1_EM, space: 136.5 } }],
  [HEAVY_GOTHIC, { sources: ['Gothic A1'], weight: 800, scale: { hangul: GOTHIC_A1_EM, space: 136.5 } }],
  [HEAVY_MYEONGJO, { sources: ['Noto Serif KR'], weight: 900, scale: { hangul: { 900: 103.5 } } }],
  [CALIBRI_LIGHT, { sources: ['Open Sans'], weight: 300, scale: { all: { 300: 89.8 } } }],
]);

/** What the host has to register under `name`, if it is a name of ours. */
export function derivedFace(name: string): DerivedFace | undefined {
  return DERIVED.get(name);
}

const FONT_MAP: Record<string, string> = {
  // Korean families — every chain ends with a Noto KR safety net before
  // the generic so missing-glyph coverage is uniform (some catalog
  // faces, e.g. Nanum Gothic, lack a few rare Hangul codepoints that
  // Noto KR covers). The trailing Noto KR is also what
  // `stackContainsKoreanFamily` keys off when deciding whether to
  // double-append the script fallback, so keeping Korean entries
  // consistent here makes the capability set self-deriving.
  //
  // Windows and Hangul faces have syllables 1 em wide. Where they are missing
  // Gothic A1 (0.961 em, scaled to 1 em) and Noto Serif KR (0.966 em) are the
  // closest the editor loads; the fixed-pitch ones match Nanum Gothic Coding exactly. See
  // "Fonts the reader lacks" in docs-docx-import-export.md.
  '맑은 고딕': "'Malgun Gothic', 'Wafflebase Malgun Latin', 'Wafflebase Gothic', 'Gothic A1', 'Noto Sans KR', sans-serif",
  'Malgun Gothic': "'Malgun Gothic', 'Wafflebase Malgun Latin', 'Wafflebase Gothic', 'Gothic A1', 'Noto Sans KR', sans-serif",
  '굴림': "'Gulim', 'Wafflebase Gothic', 'Gothic A1', 'Noto Sans KR', sans-serif",
  'Gulim': "'Gulim', 'Wafflebase Gothic', 'Gothic A1', 'Noto Sans KR', sans-serif",
  '돋움': "'Dotum', 'Wafflebase Gothic', 'Gothic A1', 'Noto Sans KR', sans-serif",
  'Dotum': "'Dotum', 'Wafflebase Gothic', 'Gothic A1', 'Noto Sans KR', sans-serif",
  '굴림체': "'GulimChe', 'Nanum Gothic Coding', 'Noto Sans KR', sans-serif",
  'GulimChe': "'GulimChe', 'Nanum Gothic Coding', 'Noto Sans KR', sans-serif",
  '돋움체': "'DotumChe', 'Nanum Gothic Coding', 'Noto Sans KR', sans-serif",
  'DotumChe': "'DotumChe', 'Nanum Gothic Coding', 'Noto Sans KR', sans-serif",
  '바탕체': "'BatangChe', 'Noto Serif KR', serif",
  'BatangChe': "'BatangChe', 'Noto Serif KR', serif",
  '궁서': "'Gungsuh', 'Noto Serif KR', serif",
  'Gungsuh': "'Gungsuh', 'Noto Serif KR', serif",
  '궁서체': "'GungsuhChe', 'Noto Serif KR', serif",
  'GungsuhChe': "'GungsuhChe', 'Noto Serif KR', serif",
  '함초롬바탕': "'HCR Batang', 'Noto Serif KR', serif",
  'HCR Batang': "'HCR Batang', 'Noto Serif KR', serif",
  '함초롬돋움': "'HCR Dotum', 'Wafflebase Gothic', 'Gothic A1', 'Noto Sans KR', sans-serif",
  'HCR Dotum': "'HCR Dotum', 'Wafflebase Gothic', 'Gothic A1', 'Noto Sans KR', sans-serif",
  '바탕': "'Batang', 'Noto Serif KR', serif",
  'Batang': "'Batang', 'Noto Serif KR', serif",
  'Noto Sans KR': "'Noto Sans KR', sans-serif",
  'Noto Serif KR': "'Noto Serif KR', serif",
  'Nanum Gothic': "'Nanum Gothic', 'Noto Sans KR', sans-serif",
  'Nanum Myeongjo': "'Nanum Myeongjo', 'Noto Serif KR', serif",
  'Gothic A1': "'Gothic A1', 'Noto Sans KR', sans-serif",
  'Gowun Dodum': "'Gowun Dodum', 'Noto Sans KR', sans-serif",
  'Gowun Batang': "'Gowun Batang', 'Noto Serif KR', serif",
  'NanumGothic': "'NanumGothic', 'Nanum Gothic', 'Noto Sans KR', sans-serif",
  'NanumMyeongjo': "'NanumMyeongjo', 'Nanum Myeongjo', 'Noto Serif KR', serif",
  '나눔고딕': "'NanumGothic', 'Nanum Gothic', 'Noto Sans KR', sans-serif",
  '나눔명조': "'NanumMyeongjo', 'Nanum Myeongjo', 'Noto Serif KR', serif",
  // Open faces within 1 % of the widths: see "Fonts the reader lacks" in slides-fonts.md.
  '나눔바른고딕': "'NanumBarunGothic', 'IBM Plex Sans KR', 'Noto Sans KR', sans-serif",
  'NanumBarunGothic': "'NanumBarunGothic', 'IBM Plex Sans KR', 'Noto Sans KR', sans-serif",
  // The same designs under the names their own installers give them.
  '배달의민족 주아': "'BM JUA', 'Jua', 'Noto Sans KR', sans-serif",
  'BM JUA': "'BM JUA', 'Jua', 'Noto Sans KR', sans-serif",
  '배달의민족 도현': "'BM DoHyeon', 'Do Hyeon', 'Noto Sans KR', sans-serif",
  'BM DoHyeon': "'BM DoHyeon', 'Do Hyeon', 'Noto Sans KR', sans-serif",
  'DoHyeon': "'BM DoHyeon', 'Do Hyeon', 'Noto Sans KR', sans-serif",
  'HY헤드라인M': "'HYHeadLine M', 'Wafflebase Heavy Gothic', 'Gothic A1', 'Noto Sans KR', sans-serif",
  'Arial': "'Arial', sans-serif",
  'Arial Black': "'Arial Black', 'Archivo Black', 'Arial', sans-serif",
  'Helvetica': "'Helvetica', 'Arial', sans-serif",
  'Helvetica Neue': "'Helvetica Neue', 'Helvetica', 'Arial', sans-serif",
  'Roboto': "'Roboto', sans-serif",
  'Tahoma': "'Tahoma', sans-serif",
  'Verdana': "'Verdana', sans-serif",
  'Times New Roman': "'Times New Roman', 'Times', serif",
  'Georgia': "'Georgia', serif",
  // Open faces drawn to the same widths and line height.
  'Calibri': "'Calibri', 'Carlito', 'Arial', sans-serif",
  'Calibri Light': "'Calibri Light', 'Wafflebase Calibri Light', 'Calibri', 'Carlito', 'Arial', sans-serif",
  'Cambria': "'Cambria', 'Caladea', 'Georgia', serif",
  'Corbel': "'Corbel', 'Carlito', sans-serif",
  'Courier New': "'Courier New', 'Courier', monospace",
  'Consolas': "'Consolas', 'Anonymous Pro', monospace",
};

/** Microsoft's symbol fonts, which few systems have. */
const PICTURE_FONTS = new Set(['wingdings', 'wingdings 2', 'wingdings 3', 'webdings', 'symbol']);
const SYMBOL_CHAIN = SYMBOL_FONTS.map((f) => `'${f}'`).join(', ');

let onSymbolFonts: (() => void) | undefined;
/**
 * `load` runs whenever a chain with {@link SYMBOL_FONTS} is about to be used
 * for the first time, so that a page that shows none does not request them.
 */
export function setSymbolFontLoader(load: () => void): void {
  onSymbolFonts = load;
  // Chains resolved before now would never call it.
  RESOLVE_CACHE.clear();
}

/** Web fonts that stand in for others, so a document can need one that no menu pick loaded. */
export const SUBSTITUTE_FONTS = [
  'Carlito', 'Caladea', 'Nanum Gothic Coding', 'Anonymous Pro', 'Archivo Black', 'IBM Plex Sans KR', 'Jua', 'Do Hyeon',
] as const;

let onFontUsed: ((family: string) => void) | undefined;
/**
 * `load` runs for every family of a chain when it is first used, so that a
 * document opens in its own fonts. The host picks those it serves.
 */
export function setUsedFontLoader(load: (family: string) => void): void {
  onFontUsed = load;
  RESOLVE_CACHE.clear();
}

/** The open face with the widths of `family`, for hosts that embed files. */
export function metricTwin(family: string): string | undefined {
  const chain = fontFamilyCandidates(family);
  return ['Carlito', 'Caladea', 'Anonymous Pro', 'Archivo Black'].find((twin) => chain.includes(twin));
}

/** A Korean face by name: these ship under names in Hangul, or `HY…`. */
const KOREAN_NAME = /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af]|^HY[A-Z]/;
const KOREAN_SERIF_NAME = /명조|바탕|궁서|batang|myeong|gungsuh/i;

export function isKoreanFaceName(family: string): boolean {
  return KOREAN_NAME.test(family);
}

/** Whether `family` has Hangul: a face we know to, or one whose name says so. */
export function hasHangul(family: string): boolean {
  return isKoreanCapableFamily(family) || isKoreanFaceName(family)
    || NARROW_NAME.test(family) || EM_WIDE_NAME.test(family) || /^Apple SD Gothic|\bCJK KR\b/i.test(family);
}

/** Korean faces of Windows and Hancom under their English names. */
const EM_WIDE_NAME = /^(?:(?:batang|gulim|dotum|gungsuh)(?:che)?|malgun gothic|(?:hcr|haansoft) (?:batang|dotum))$/i;
const NARROW_NAME = /나눔|nanum/i;
/** Korean sans names of Windows, Hanyang and Hancom; those of other makers are about 0.9 em wide. */
const EM_WIDE_SANS_NAME = /^(?:HY|한양|휴먼|한컴|함초롬|신명|#|맑은|새?굴림|돋움|[중견태]?고딕$)/;

/** Hanyang's 견 ("extra") weights and headline faces, which are heavy as they are. */
const HEAVY_NAME = /견고딕|견명조|태고딕|태명조|헤드라인|^HY(?:Gothic|MyeongJo)-Extra$/i;

/**
 * How wide Hangul is in a Korean face: `'em'` for those of Windows, Hanyang
 * and Hancom, `'own'` for a narrower one that is painted as itself.
 * `undefined` for any other face, and for one whose width is not known here.
 */
export function hangulWidth(family: string | undefined): 'em' | 'own' | undefined {
  if (!family) return undefined;
  if (NARROW_NAME.test(family)) return FONT_MAP_INDEX.has(family.toLowerCase()) ? 'own' : undefined;
  return EM_WIDE_NAME.test(family) || isKoreanFaceName(family) ? 'em' : undefined;
}

/** Whether `family` is painted from a serif chain. */
export function isSerifFamily(family: string): boolean {
  if (SERIF_FONTS_INDEX.has(family.toLowerCase())) return true;
  const name = (FONT_MAP_INDEX.has(family.toLowerCase()) ? family : stripTypefaceSuffixes(family)).toLowerCase();
  return SERIF_FONTS_INDEX.has(name)
    || (!FONT_MAP_INDEX.has(name) && isKoreanFaceName(family) && KOREAN_SERIF_NAME.test(family));
}

const SERIF_FONTS = new Set([
  '바탕', 'Batang', '바탕체', 'BatangChe', '궁서', 'Gungsuh', '궁서체', 'GungsuhChe',
  '함초롬바탕', 'HCR Batang', 'NanumMyeongjo',
  'Noto Serif KR',
  'Nanum Myeongjo', 'Gowun Batang',
  'Times New Roman', 'Times', 'Georgia', 'Cambria',
]);

const MONOSPACE_FONTS = new Set(['Courier New', 'Courier', 'Consolas']);

/**
 * Lowercase-keyed view of FONT_MAP that holds both the canonical name
 * and its resolved chain. Lookups in `resolveFontFamily` are
 * case-insensitive so PPTX/DOCX inputs that vary the casing of the
 * canonical family ('gothic a1', 'GOTHIC A1') hit the same entry as
 * the PascalCase key. The case-insensitive suffix strip only takes us
 * halfway — without a case-insensitive lookup table the normalized
 * `'gothic a1'` would still miss `FONT_MAP['Gothic A1']`.
 */
const FONT_MAP_INDEX: ReadonlyMap<string, { canonical: string; stack: string }> = (() => {
  const map = new Map<string, { canonical: string; stack: string }>();
  for (const [key, stack] of Object.entries(FONT_MAP)) {
    map.set(key.toLowerCase(), { canonical: key, stack });
  }
  return map;
})();

const SERIF_FONTS_INDEX: ReadonlySet<string> = new Set(
  [...SERIF_FONTS].map((f) => f.toLowerCase()),
);
const MONOSPACE_FONTS_INDEX: ReadonlySet<string> = new Set(
  [...MONOSPACE_FONTS].map((f) => f.toLowerCase()),
);

/**
 * Families that already carry Korean glyph coverage — derived at module
 * init from FONT_MAP entries whose stack names a Noto KR face, plus
 * Noto Sans/Serif KR themselves. Stored lowercase so DOCX export's
 * `isKoreanCapableFamily` query and the in-chain de-dup check both
 * accept any casing the importer hands them.
 */
const KOREAN_CAPABLE_INDEX: ReadonlySet<string> = (() => {
  const set = new Set<string>(['noto sans kr', 'noto serif kr']);
  for (const [key, stack] of Object.entries(FONT_MAP)) {
    if (stack.includes("'Noto Sans KR'") || stack.includes("'Noto Serif KR'")) {
      set.add(key.toLowerCase());
    }
  }
  return set;
})();

/**
 * Weight / style suffixes a typeface name from PPTX/DOCX may carry that
 * we want to peel off before matching against the catalog. PowerPoint
 * stores each weight as a separate family name
 * (`"NanumSquare Neo OTF Bold"`, `"Gothic A1 Bold"`), but our catalog
 * is keyed on the canonical family (`"Gothic A1"`).
 *
 * Matching is case-insensitive so families written by LibreOffice
 * (`'Pretendard Semibold'`) and Google Slides (often lowercase) hit the
 * same catalog entry as PowerPoint's PascalCase. Italic / Oblique are
 * style axes, not weights, and are excluded — many real families ship
 * with `Italic` in the canonical family name (`Lucida Sans Italic`).
 */
const WEIGHTS: Record<string, number> = {
  ExtraBold: 800, ExtraLight: 200, UltraBold: 800, UltraLight: 200,
  SemiBold: 600, DemiBold: 600,
  Medium: 500, Regular: 400, Light: 300, Heavy: 900, Black: 900, Thin: 100,
  Bold: 700,
};
const WEIGHT_SUFFIXES = Object.keys(WEIGHTS);

const FORMAT_SUFFIXES = ['OTF', 'TTF'];

function stripTrailingSuffix(input: string, suffixes: readonly string[]): string | null {
  const lower = input.toLowerCase();
  for (const suffix of suffixes) {
    const candidate = ' ' + suffix;
    if (lower.endsWith(candidate.toLowerCase())) {
      return input.slice(0, -candidate.length);
    }
  }
  return null;
}

function stripTypefaceSuffixes(face: string): string {
  let trimmed = face.trim();
  // Peel trailing format and weight tokens until no rule matches. PPTX
  // emits combinations like `"NanumSquare Neo OTF Bold"`; PowerPoint and
  // Apple Keynote occasionally append three tokens (`X OTF Bold Light`,
  // for designer error). A `while (changed)` loop normalizes any depth
  // without a hardcoded pass count.
  while (true) {
    const formatStripped = stripTrailingSuffix(trimmed, FORMAT_SUFFIXES);
    if (formatStripped !== null) {
      trimmed = formatStripped;
      continue;
    }
    const weightStripped = stripTrailingSuffix(trimmed, WEIGHT_SUFFIXES);
    if (weightStripped !== null) {
      trimmed = weightStripped;
      continue;
    }
    break;
  }
  return trimmed;
}

/** The weight a family name ends in: 300 for "Roboto Light". */
function namedWeight(face: string): number | undefined {
  const name = face.trim().replace(/(?: (?:OTF|TTF|Regular))+$/i, '').toLowerCase();
  const suffix = WEIGHT_SUFFIXES.find((s) => name.endsWith(` ${s.toLowerCase()}`));
  return suffix && WEIGHTS[suffix] !== 400 ? WEIGHTS[suffix] : undefined;
}

/**
 * The names of the faces for "X Light", "X SemiBold": X in that weight, or the
 * stand-ins that have its widths. Bold text in one is emboldened unless the
 * weight is a bold one, as in PowerPoint.
 */
function weightFaces(families: readonly string[], weight: number): string[] {
  const standIns = families.filter((f) => DERIVED.has(f));
  // A document's font of the bare name of a stand-in would take over its faces.
  const own = families.slice(0, 1).filter((f) => !DERIVED.has(`Wafflebase ${f}`));
  return (standIns.length > 0 ? standIns : own).map((source) => {
    const name = `Wafflebase ${source.replace(/^Wafflebase /, '')} ${weight}`;
    DERIVED.set(name, {
      ...(DERIVED.get(source) ?? { sources: families }),
      weight,
      ...(weight >= 600 && { bold: true }),
    });
    return name;
  });
}

/**
 * Escape a font family name for use in a CSS single-quoted string.
 * The CSS spec requires backslashes and single quotes to be escaped.
 */
function escapeFontFamily(family: string): string {
  // Escape backslashes first, then single quotes.
  return family.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

/**
 * True when `family` (a raw face name) carries Korean glyph coverage,
 * either as a Noto KR face or via a FONT_MAP entry that ends in one.
 * `hasHangul` also takes faces we only know by name.
 */
export function isKoreanCapableFamily(family: string): boolean {
  if (KOREAN_CAPABLE_INDEX.has(family.toLowerCase())) return true;
  const normalized = stripTypefaceSuffixes(family);
  return (
    normalized !== family &&
    KOREAN_CAPABLE_INDEX.has(normalized.toLowerCase())
  );
}

function stackContainsKoreanFamily(stack: string): boolean {
  // The stack always carries canonical casing (FONT_MAP values use the
  // canonical family name), so substring search against the original
  // FONT_MAP keys is safe — no need to lowercase the stack.
  for (const family of KOREAN_CAPABLE_INDEX) {
    if (stack.toLowerCase().includes(`'${family}'`)) return true;
  }
  return false;
}

/**
 * Splice a Korean-capable family into `stack` right before the trailing
 * CSS generic so the browser's per-glyph font selection has a Korean
 * face available even when the original `family` only carries Latin
 * glyphs. No-op when `stack` already names a Korean-capable family.
 */
function injectKoreanFallback(stack: string, generic: 'sans-serif' | 'serif'): string {
  if (stackContainsKoreanFamily(stack)) return stack;
  const ko = generic === 'serif' ? "'Noto Serif KR'" : "'Noto Sans KR'";
  const suffix = `, ${generic}`;
  if (stack.endsWith(suffix)) {
    return stack.slice(0, -suffix.length) + `, ${ko}${suffix}`;
  }
  return `${stack}, ${ko}, ${generic}`;
}

/**
 * Memo for `resolveFontFamily`. Inputs are bounded by the document's
 * unique typeface names (catalog size + a handful of brand fonts per
 * deck), so the map size never grows materially during a session. Pre-
 * vents the per-frame resolver work from showing up on the Canvas paint
 * profile during scroll/typing on dense decks.
 */
const RESOLVE_CACHE = new Map<string, string>();

/**
 * Resolve a font family name to a CSS fallback chain string.
 *
 * Every sans-serif or serif resolution ends with a Noto KR fallback so
 * Hangul text remains legible even when the requested family has no
 * Korean glyphs (e.g. Arial, or a brand font like "NanumSquare Neo OTF
 * Bold" that the user's machine does not have installed). The browser
 * picks the Korean face per-glyph via the standard CSS cascade.
 *
 * Monospace resolutions are NOT augmented — mixing Noto Sans KR's
 * variable-width glyphs into a Courier stack would break code alignment.
 *
 * Idempotent — a chain already in the resolved shape returns unchanged.
 * The exported API can therefore be called by external surfaces without
 * worrying about double-wrap escaping the inner quotes.
 */
export function resolveFontFamily(family: string): string {
  return resolveChain(family, false);
}

/** `embedded`: the document brings `family` itself, so only its fallbacks are asked for. */
function resolveChain(family: string, embedded: boolean): string {
  // Idempotency guard: a CSS chain contains commas; a raw family never
  // does (CSS doesn't permit unescaped commas in identifiers). If the
  // caller already passed a resolved chain, return it verbatim so the
  // escape path doesn't re-wrap the inner quotes into garbage.
  if (family.includes(',') && splitFontFace(family).face === undefined) return family;

  const memoed = RESOLVE_CACHE.get(family);
  if (memoed !== undefined) return memoed;

  const split = splitFontFace(family);
  if (split.face !== undefined) {
    const stack = `'${escapeFontFamily(split.face)}', ${resolveChain(split.family, true)}`;
    RESOLVE_CACHE.set(family, stack);
    return stack;
  }

  const lower = family.toLowerCase();
  if (lower === SYMBOL_FONT.toLowerCase() || PICTURE_FONTS.has(lower)) {
    // A bullet in a picture font is mostly a square or a dot that text fonts
    // have too, so those come first there.
    const stack = PICTURE_FONTS.has(lower)
      ? `'${escapeFontFamily(family)}', 'Noto Sans KR', ${SYMBOL_CHAIN}, sans-serif`
      : `${SYMBOL_CHAIN}, 'Noto Sans KR', sans-serif`;
    RESOLVE_CACHE.set(family, stack);
    onSymbolFonts?.();
    return stack;
  }

  // PPTX/DOCX often serialize per-weight families as separate names
  // ("NanumSquare Neo OTF Bold"). Try the verbatim name first so a
  // direct catalog hit wins; if it misses, strip standard weight/format
  // suffixes and try the canonical name. The stored `style.fontFamily`
  // is left untouched — we only normalize the lookup key.
  // Direct + normalized lookups both go through the lowercase index so
  // PPTX inputs like `'gothic a1 bold'` (LibreOffice / Google Slides
  // sometimes emit non-PascalCase) hit the same catalog entry as
  // `'Gothic A1 Bold'`. Without the index, the case-insensitive suffix
  // strip would leave us with `'gothic a1'` and still miss
  // `FONT_MAP['Gothic A1']`.
  const direct = FONT_MAP_INDEX.get(family.toLowerCase());
  const normalized = direct ? family : stripTypefaceSuffixes(family);
  const mapped = direct ?? FONT_MAP_INDEX.get(normalized.toLowerCase());
  const lookupKey = (mapped?.canonical ?? family).toLowerCase();
  const generic: 'sans-serif' | 'serif' | 'monospace' = MONOSPACE_FONTS_INDEX.has(lookupKey)
    ? 'monospace'
    : isSerifFamily(mapped?.canonical ?? family)
      ? 'serif'
      : 'sans-serif';

  // The verbatim face comes first when it is not the canonical one: a user who
  // has the weight-specific cut installed ("Roboto Bold" as its own face)
  // still gets it. Then the cut from the web, then the plain family. Compared
  // in lowercase so a pure case difference adds nothing.
  const quote = (name: string) => `'${escapeFontFamily(name)}', `;
  const weight = direct ? undefined : namedWeight(family);
  const cuts = weight === undefined ? [] :
    weightFaces(mapped ? stackFamilies(mapped.stack) : [normalized], weight);
  const cut = cuts.map(quote).join('');
  let base: string;
  if (mapped) {
    base = family.toLowerCase() !== mapped.canonical.toLowerCase()
      ? quote(family) + cut + mapped.stack
      : mapped.stack;
  } else {
    const heavy = HEAVY_NAME.test(family);
    const korean = generic === 'serif'
      ? heavy ? `'${HEAVY_MYEONGJO}', ` : ''
      : EM_WIDE_SANS_NAME.test(family) || heavy
        ? `'${heavy ? HEAVY_GOTHIC : GOTHIC}', 'Gothic A1', 'Noto Sans KR', `
        : '';
    const plain = normalized.toLowerCase() === family.trim().toLowerCase() ? '' : quote(normalized);
    base = `${quote(family)}${cut}${plain}${korean}${generic}`;
  }

  const result = generic === 'monospace' ? base : injectKoreanFallback(base, generic);
  const names = stackFamilies(result);
  // The host makes a derived face from its sources, or loads one in its place.
  const covered = new Set(names.flatMap((name) => DERIVED.get(name)?.sources ?? []));
  for (const name of names) {
    if (covered.has(name) || (embedded && (name === family || cuts.includes(name)))) continue;
    onFontUsed?.(name);
  }
  if (!embedded) RESOLVE_CACHE.set(family, result);
  return result;
}

/**
 * The families a stored `fontFamily` stands for, most specific first and
 * without CSS generics — the same alias and suffix resolution
 * `resolveFontFamily` applies, minus the Korean fallback it injects for
 * glyph coverage. `'Gothic A1 Bold'` → `['Gothic A1 Bold', 'Gothic A1']`;
 * `'맑은 고딕'` → `['맑은 고딕', 'Malgun Gothic', 'Noto Sans KR']`. A metric
 * consumer (line sizing) walks this to the first family it knows, which is
 * deterministic where the face the browser finally paints is not.
 */
export function fontFamilyCandidates(stored: string): string[] {
  const { family } = splitFontFace(stored);
  const direct = FONT_MAP_INDEX.get(family.toLowerCase());
  const normalized = direct ? family : stripTypefaceSuffixes(family);
  const mapped = direct ?? FONT_MAP_INDEX.get(normalized.toLowerCase());
  const out = [family, normalized];
  if (mapped) out.push(...stackFamilies(mapped.stack));
  return out;
}

/** The families of a chain, without quotes and generics. */
function stackFamilies(stack: string): string[] {
  return stack.split(',')
    .map((part) => part.trim().replace(/^["']|["']$/g, ''))
    .filter((name) => name && !GENERIC_FAMILIES.has(name));
}

const GENERIC_FAMILIES: ReadonlySet<string> = new Set([
  'serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui',
]);

type FontStatus = 'pending' | 'loading' | 'loaded' | 'error';

/**
 * FontRegistry manages on-demand web font loading and notifies
 * listeners when fonts finish loading (to trigger re-layout).
 */
export class FontRegistry {
  private status = new Map<string, FontStatus>();
  private listeners: Array<() => void> = [];

  /**
   * Register a callback to be called when any font finishes loading.
   */
  onFontLoaded(cb: () => void): void {
    this.listeners.push(cb);
  }

  /**
   * Ensure a font is loaded. If not yet loaded, triggers async loading
   * and calls listeners when done.
   */
  async ensureFont(family: string): Promise<void> {
    if (typeof document === 'undefined') return; // SSR guard
    const key = family;
    const current = this.status.get(key);
    if (current === 'loaded' || current === 'loading') return;

    // Use JSON.stringify to produce a correctly quoted font name for the
    // Font Loading API, handling embedded quotes and special characters.
    const fontSpec = `12px ${JSON.stringify(family)}`;
    if (document.fonts.check(fontSpec)) {
      this.status.set(key, 'loaded');
      return;
    }

    this.status.set(key, 'loading');
    try {
      await document.fonts.load(fontSpec);
      this.status.set(key, 'loaded');
    } catch {
      this.status.set(key, 'error');
      return;
    }

    // Listeners are invoked after the status is settled so that a
    // listener throwing cannot flip the font into 'error' via the
    // surrounding catch block. Each callback is wrapped individually so
    // one failing subscriber does not block notifications for the rest.
    for (const cb of this.listeners) {
      try {
        cb();
      } catch (e) {
        // eslint-disable-next-line no-console
        console.error('FontRegistry listener threw:', e);
      }
    }
  }

  getFontStatus(family: string): FontStatus {
    return this.status.get(family) ?? 'pending';
  }
}
