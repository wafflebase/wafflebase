import { splitFontFace } from '../model/font-face.js';
import { listMarkerText, markerFontSize } from '../model/list-geometry.js';
import { SYMBOL_FONT } from '../model/symbol-font.js';
import type { Block } from '../model/types.js';
import { isKoreanCapableFamily, isKoreanFaceName, resolveFontFamily } from './fonts.js';

/** Bullets that Latin fonts draw 0.6 em wide and Korean ones a full em. */
const GEOMETRIC = /^[●○■]$/;
/** Both have these at the same size; Roboto is there for systems without Arial. */
const LATIN_FACES = "'Arial', 'Roboto'";
/**
 * How large a bullet is in the font PowerPoint draws it in, over the one that
 * stands in here, by the ink of both, and how wide it is there, in em. `➢` is
 * scaled by its width: the one here is flatter, so no size fits both ways.
 */
const STAND_INS = new Map<string, ReadonlyMap<string, readonly [scale: number, advance: number]>>([
  ['wingdings', new Map<string, readonly [number, number]>([
    ['●', [1.35, 0.75]], ['■', [1.26, 0.75]], ['▪', [1.17, 0.46]], ['□', [0.9, 0.89]], ['◻', [1.19, 0.89]],
    ['◆', [0.84, 0.99]], ['⬥', [0.55, 0.58]], ['❖', [0.75, 0.89]], ['✓', [0.88, 0.79]], ['➢', [0.78, 0.79]],
  ])],
  // PowerPoint takes it from Segoe UI Symbol.
  [SYMBOL_FONT.toLowerCase(), new Map([['❖', [0.72, 0.89]]])],
]);

export interface ListMarkerFont {
  /** A stored family, or a resolved chain. Absent takes the default font. */
  family: string | undefined;
  sizePt: number;
  /** Width the marker takes, where it is not that of the glyph drawn here. */
  widthPt?: number;
  /** The bullet is drawn as a Latin font has it, 0.6 em wide. */
  latin: boolean;
  bold: boolean;
  italic: boolean;
}

/**
 * The font a presentation draws a list item's marker in. An authored `●`, `○`
 * or `■` its font lacks comes from a Latin font, as in PowerPoint, and not
 * from the Korean fallback of every chain. An authored number takes bold and
 * italic from the text it starts; a bullet character never does.
 */
export function listMarkerFont(block: Block, defaultPt?: number): ListMarkerFont {
  const { marker } = block;
  const family = marker?.fontFamily ?? block.inlines?.[0]?.style?.fontFamily;
  const text = marker?.char && block.listKind === 'unordered' ? listMarkerText(block) : '';
  const name = splitFontFace(family ?? '').family;
  const standIn = STAND_INS.get(name.toLowerCase())?.get(text);
  const ownPt = markerFontSize(block, defaultPt);
  const sizePt = ownPt * (standIn?.[0] ?? 1);
  const korean = isKoreanCapableFamily(name) || isKoreanFaceName(name) || /nanum/i.test(name);
  const first = block.listKind === 'ordered' && marker?.numbering ? block.inlines?.[0]?.style : undefined;
  const face = {
    sizePt,
    ...(standIn && { widthPt: ownPt * standIn[1] }),
    bold: first?.bold === true,
    italic: first?.italic === true,
  };
  if (!family || korean || !GEOMETRIC.test(text)) return { ...face, family, latin: false };
  const chain = resolveFontFamily(family);
  const withLatin = chain.replace(/'Noto (Sans|Serif) KR'/, `${LATIN_FACES}, $&`);
  // A monospace chain has no Korean fallback to come before.
  return { ...face, family: withLatin, latin: withLatin !== chain };
}
