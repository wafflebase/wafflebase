/**
 * `Contents/header.xml` → the IR's ID-referenced tables (fonts, char/para
 * shapes, border fills, styles, numberings, bullets).
 *
 * HWPX gives every table entry an explicit `id` attribute. Char/para shapes
 * and styles are 0-based, border fills / numberings / bullets are 1-based
 * (HWP5 heritage). Rather than guess the base, each table is stored in
 * document order and an `IdMap` translates a reference attribute into the
 * 0-based IR index.
 *
 * Unit notes (ported from rhwp (MIT), `parser/hwpx/header.rs`): paragraph
 * margins and non-percent line spacing come in two scales. The
 * `hp:case required-namespace=…HwpUnitChar` branch (and plain values with
 * `unit="HWPUNIT"` in packages with `xmlVersion` ≥ 1.4) is physical HWPUNIT;
 * the `hp:default` branch and legacy unit-less values use the HWP5 binary
 * scale, which is 2× HWPUNIT with odd values flagging character units.
 * A `unit="CHAR"` margin counts characters of (base char height / 200)
 * HWPUNIT each. The IR wants physical HWPUNIT, so all of these convert.
 */
import {
  defaultCharShape,
  defaultParaShape,
  emptyFontFaces,
  hwpTabStop,
  type HwpTabDef,
  HWP_LANGS,
  type HwpAlign,
  type HwpBorder,
  type HwpBorderFill,
  type HwpBullet,
  type HwpCharShape,
  type HwpFontFace,
  type HwpLineType,
  type HwpNumberFormat,
  type HwpNumbering,
  type HwpNumberingLevel,
  type HwpParaShape,
  type HwpStyle,
  type PerLang,
} from '../ir.js';
import {
  attr,
  boolAttr,
  child,
  children,
  elementChildren,
  intAttr,
  localName,
  numAttr,
  parseColor,
  signedAttr,
  textOf,
} from './xml.js';
import { MAX_TAB_STOPS } from '../../../model/tab-stops.js';

const TAB_TYPES = ['LEFT', 'RIGHT', 'CENTER', 'DECIMAL'];

/** The stops of an `<hh:tabPr>`; which are at twice their place is as for margins, see `parseParaShape`. */
function parseTabDef(el: Element, physicalUnits: boolean): HwpTabDef {
  const items = (parent: Element, scale: (item: Element) => number) => children(parent, 'tabItem').slice(0, MAX_TAB_STOPS).map((item) =>
    hwpTabStop(intAttr(item, 'pos', 0) * scale(item), TAB_TYPES.indexOf(attr(item, 'type') ?? 'LEFT'), parseLineType(attr(item, 'leader') ?? 'NONE')));
  const stops = items(el, (item) => (physicalUnits && attr(item, 'unit') !== undefined ? 1 : 0.5));
  for (const c of children(el, 'switch')) {
    const unitCase = children(c, 'case').find((k) => attr(k, 'required-namespace')?.includes('HwpUnitChar'));
    const def = child(c, 'default');
    if (unitCase) stops.push(...items(unitCase, () => (physicalUnits ? 1 : 0.5)));
    else if (def) stops.push(...items(def, () => 0.5));
  }
  return { ...(stops.length > 0 && { tabStops: stops }), ...(boolAttr(el, 'autoTabRight') && { autoTabRight: true }) };
}

/** Source id attribute → 0-based IR index. */
export type IdMap = Map<string, number>;

/** HWP's "no reference" sentinel (0xFFFFFFFF). */
const NO_REF = '4294967295';

export function resolveId(map: IdMap, value: string | undefined): number | undefined {
  if (value === undefined || value === '' || value === NO_REF) return undefined;
  return map.get(value.trim());
}

export interface HwpxHeader {
  fontFaces: PerLang<HwpFontFace[]>;
  charShapes: HwpCharShape[];
  paraShapes: HwpParaShape[];
  styles: HwpStyle[];
  borderFills: HwpBorderFill[];
  numberings: HwpNumbering[];
  bullets: HwpBullet[];
  maps: {
    charPr: IdMap;
    paraPr: IdMap;
    style: IdMap;
    borderFill: IdMap;
    numbering: IdMap;
  };
  /** Para shapes with an outline heading whose numbering comes from the section. */
  outlineParaShapes: number[];
}

export interface HeaderOptions {
  /** Package `xmlVersion` ≥ 1.4: plain `unit="HWPUNIT"` values are physical. */
  physicalUnits: boolean;
}

const LANG_ATTRS = HWP_LANGS; // attribute names match the IR slot names
const FONTFACE_LANGS: Record<string, number> = {
  HANGUL: 0,
  LATIN: 1,
  HANJA: 2,
  JAPANESE: 3,
  OTHER: 4,
  SYMBOL: 5,
  USER: 6,
};

/** Line type names (OWPML LineType2). Ported from rhwp (MIT): DASH/DOT are swapped vs. their names. */
/** HWPX line-shape tokens that draw a line (rhwp `LINE_SHAPE_HWPX`). */
const STRIKE_LINE_SHAPES = new Set([
  'SOLID', 'DOT', 'DASH', 'DASH_DOT', 'DASH_DOT_DOT', 'LONG_DASH', 'CIRCLE',
  'DOUBLE_SLIM', 'SLIM_THICK', 'THICK_SLIM', 'SLIM_THICK_SLIM', 'WAVE',
  'DOUBLEWAVE', 'DOUBLE_WAVE',
]);

export function parseLineType(value: string | undefined): HwpLineType {
  switch ((value ?? '').toUpperCase()) {
    case 'NONE':
      return 'none';
    case 'SOLID':
      return 'solid';
    case 'DASH':
      return 'dot';
    case 'DOT':
      return 'dash';
    case 'DASH_DOT':
      return 'dashDot';
    case 'DASH_DOT_DOT':
      return 'dashDotDot';
    case 'LONG_DASH':
      return 'longDash';
    case 'CIRCLE':
      return 'circle';
    case 'DOUBLE_SLIM':
    case 'DOUBLE':
      return 'double';
    case 'SLIM_THICK':
      return 'thinThick';
    case 'THICK_SLIM':
      return 'thickThin';
    case 'SLIM_THICK_SLIM':
      return 'thinThickThin';
    case 'WAVE':
      return 'wave';
    case 'DOUBLE_WAVE':
    case 'DOUBLEWAVE':
      return 'doubleWave';
    default:
      return 'solid';
  }
}

/** Ported from rhwp (MIT) `parse_numbering_format_code`, incl. Hancom spelling variants. */
export function parseNumberFormat(value: string | undefined): HwpNumberFormat {
  switch ((value ?? '').toUpperCase()) {
    case 'DIGIT':
    case 'ARABIC':
      return 'digit';
    case 'CIRCLED_DIGIT':
    case 'CIRCLE_DIGIT':
      return 'circledDigit';
    case 'ROMAN_CAPITAL':
    case 'ROMAN_UPPER':
    case 'ROMAN':
      return 'romanUpper';
    case 'ROMAN_SMALL':
    case 'ROMAN_LOWER':
      return 'romanLower';
    case 'LATIN_CAPITAL':
    case 'LATIN_UPPER':
    case 'ALPHA_CAPITAL':
      return 'latinUpper';
    case 'LATIN_SMALL':
    case 'LATIN_LOWER':
    case 'ALPHA_SMALL':
      return 'latinLower';
    case 'CIRCLED_LATIN_CAPITAL':
      return 'circledLatinUpper';
    case 'CIRCLED_LATIN_SMALL':
      return 'circledLatinLower';
    case 'HANGUL_SYLLABLE':
      return 'hangulSyllable';
    case 'CIRCLED_HANGUL_SYLLABLE':
      return 'circledHangulSyllable';
    case 'HANGUL_JAMO':
      return 'hangulJamo';
    case 'CIRCLED_HANGUL_JAMO':
      return 'circledHangulJamo';
    case 'HANGUL_PHONETIC':
    case 'HANGUL_NUMBER':
      return 'hangulPhonetic';
    case 'IDEOGRAPH':
    case 'HANJA_NUMBER':
      return 'ideograph';
    case 'CIRCLED_IDEOGRAPH':
      return 'circledIdeograph';
    default:
      return 'other';
  }
}

function parseAlign(value: string | undefined): HwpAlign {
  switch ((value ?? '').toUpperCase()) {
    case 'LEFT':
      return 'left';
    case 'RIGHT':
      return 'right';
    case 'CENTER':
      return 'center';
    case 'DISTRIBUTE':
      return 'distribute';
    case 'DISTRIBUTE_SPACE':
      return 'divide';
    default:
      return 'justify';
  }
}

/** Index `el` into a table: returns its explicit id (or position) as the map key. */
function idKey(el: Element, position: number): string {
  return (attr(el, 'id') ?? String(position)).trim();
}

function readPerLang(el: Element | undefined, fallback: number, map?: (v: number, slot: number) => number): PerLang<number> {
  const out = LANG_ATTRS.map((lang, slot) => {
    const v = intAttr(el, lang, fallback);
    return map ? map(v, slot) : v;
  });
  return out as PerLang<number>;
}

// ---------------------------------------------------------------------------

export function parseHeader(root: Element, opts: HeaderOptions): HwpxHeader {
  const header: HwpxHeader = {
    fontFaces: emptyFontFaces(),
    charShapes: [],
    paraShapes: [],
    styles: [],
    borderFills: [],
    numberings: [],
    bullets: [],
    maps: {
      charPr: new Map(),
      paraPr: new Map(),
      style: new Map(),
      borderFill: new Map(),
      numbering: new Map(),
    },
    outlineParaShapes: [],
  };
  const fontMaps: IdMap[] = HWP_LANGS.map(() => new Map());
  const bulletMap: IdMap = new Map();

  const refList = child(root, 'refList') ?? root;
  const lists = elementChildren(refList);
  const find = (name: string) => lists.find((el) => localName(el) === name);

  // Fonts per language.
  const fontfaces = find('fontfaces');
  if (fontfaces) {
    for (const face of children(fontfaces, 'fontface')) {
      const slot = FONTFACE_LANGS[(attr(face, 'lang') ?? '').toUpperCase()];
      if (slot === undefined) continue;
      const list = header.fontFaces[slot];
      for (const font of children(face, 'font')) {
        const entry: HwpFontFace = { name: attr(font, 'face') ?? '' };
        if (attr(font, 'type')?.toUpperCase() === 'HFT') entry.hft = true;
        const subst = child(font, 'substFont');
        const alt = subst ? attr(subst, 'face') : undefined;
        if (alt) entry.altName = alt;
        fontMaps[slot].set(idKey(font, list.length), list.length);
        list.push(entry);
      }
    }
  }

  // Border fills first: char/para shapes reference them.
  const borderFills = find('borderFills');
  if (borderFills) {
    for (const el of children(borderFills, 'borderFill')) {
      header.maps.borderFill.set(idKey(el, header.borderFills.length + 1), header.borderFills.length);
      header.borderFills.push(parseBorderFill(el));
    }
  }

  const charProps = find('charProperties');
  if (charProps) {
    for (const el of children(charProps, 'charPr')) {
      header.maps.charPr.set(idKey(el, header.charShapes.length), header.charShapes.length);
      header.charShapes.push(parseCharShape(el, fontMaps, header.maps.borderFill));
    }
  }

  // Numberings / bullets before para shapes (heading idRef).
  const numberings = find('numberings');
  if (numberings) {
    for (const el of children(numberings, 'numbering')) {
      header.maps.numbering.set(idKey(el, header.numberings.length + 1), header.numberings.length);
      header.numberings.push(parseNumbering(el, header.maps.charPr));
    }
  }
  const bullets = find('bullets');
  if (bullets) {
    for (const el of children(bullets, 'bullet')) {
      bulletMap.set(idKey(el, header.bullets.length + 1), header.bullets.length);
      header.bullets.push(parseBullet(el, header.maps.charPr));
    }
  }

  // One CHAR margin unit = base char height (styles[0]'s charPr, 1/100 pt)
  // / 200 HWPUNIT — 5 HU at 10 pt. Ported from rhwp (MIT)
  // `renderer/style_resolver.rs` `para_margin_char_unit_hu`.
  const firstStyle = find('styles') ? children(find('styles')!, 'style')[0] : undefined;
  const baseCharShape = firstStyle
    ? header.charShapes[resolveId(header.maps.charPr, attr(firstStyle, 'charPrIDRef')) ?? -1]
    : undefined;
  const charUnitHu = (baseCharShape && baseCharShape.height > 0 ? baseCharShape.height : 1000) / 200;

  const tabProps = find('tabProperties');
  const tabDefs = new Map((tabProps ? children(tabProps, 'tabPr') : []).map((el) =>
    [attr(el, 'id') ?? '', parseTabDef(el, opts.physicalUnits === true)] as const));

  const paraProps = find('paraProperties');
  if (paraProps) {
    for (const el of children(paraProps, 'paraPr')) {
      const index = header.paraShapes.length;
      header.maps.paraPr.set(idKey(el, index), index);
      const { shape, outlineFromSection } = parseParaShape(el, opts, charUnitHu, header.maps, bulletMap, tabDefs);
      header.paraShapes.push(shape);
      if (outlineFromSection) header.outlineParaShapes.push(index);
    }
  }

  const styles = find('styles');
  if (styles) {
    const styleEls = children(styles, 'style');
    styleEls.forEach((el, i) => header.maps.style.set(idKey(el, i), i));
    for (const el of styleEls) {
      const style: HwpStyle = {
        name: attr(el, 'name') ?? '',
        kind: (attr(el, 'type') ?? '').toUpperCase() === 'CHAR' ? 'char' : 'para',
        paraShapeId: resolveId(header.maps.paraPr, attr(el, 'paraPrIDRef')) ?? 0,
        charShapeId: resolveId(header.maps.charPr, attr(el, 'charPrIDRef')) ?? 0,
      };
      const eng = attr(el, 'engName');
      if (eng) style.engName = eng;
      const next = resolveId(header.maps.style, attr(el, 'nextStyleIDRef'));
      if (next !== undefined) style.nextStyleId = next;
      header.styles.push(style);
    }
  }

  // Readers reference index 0 as the fallback, so it must exist.
  if (header.charShapes.length === 0) header.charShapes.push(defaultCharShape());
  if (header.paraShapes.length === 0) header.paraShapes.push(defaultParaShape());
  if (header.styles.length === 0) header.styles.push({ name: 'Normal', kind: 'para', paraShapeId: 0, charShapeId: 0 });

  return header;
}

// ---------------------------------------------------------------------------

function parseBorder(el: Element | undefined): HwpBorder {
  // Ported from rhwp (MIT): an omitted edge is a black solid 0.12 mm line;
  // an explicit NONE is no line.
  if (!el) return { type: 'solid', widthMm: 0.12, color: '#000000' };
  const border: HwpBorder = {
    type: parseLineType(attr(el, 'type')),
    widthMm: numAttr(el, 'width', 0.12),
  };
  const color = parseColor(attr(el, 'color'));
  if (color) border.color = color;
  return border;
}

function parseBorderFill(el: Element): HwpBorderFill {
  const bf: HwpBorderFill = {
    left: parseBorder(child(el, 'leftBorder')),
    right: parseBorder(child(el, 'rightBorder')),
    top: parseBorder(child(el, 'topBorder')),
    bottom: parseBorder(child(el, 'bottomBorder')),
  };
  // Shape and line are apart: without `hh:diagonal` a shape draws nothing.
  const diagonal = child(el, 'diagonal');
  const line = diagonal && parseBorder(diagonal);
  if (line && line.type !== 'none') {
    const drawn = (name: string) => {
      const shape = child(el, name);
      return /^(CENTER|CENTER_BELOW|CENTER_ABOVE|ALL)$/i.test((shape && attr(shape, 'type')) ?? '');
    };
    const [slash, backSlash] = [drawn('slash'), drawn('backSlash')];
    if (slash || backSlash) bf.diagonal = { line, slash, backSlash };
    if (/^(VERTICAL|HORIZONTAL|CROSS)$/i.test(attr(el, 'centerLine') ?? '')) bf.centerLine = true;
  }
  const brush = child(el, 'fillBrush');
  const win = brush ? child(brush, 'winBrush') : undefined;
  const face = win ? parseColor(attr(win, 'faceColor')) : undefined;
  if (face) bf.fillColor = face;
  const picture = brush ? child(brush, 'imgBrush') : undefined;
  const image = picture && /^(TOTAL|ZOOM)$/i.test(attr(picture, 'mode') ?? '') ? child(picture, 'img') : undefined;
  const id = image && attr(image, 'binaryItemIDRef');
  if (id) bf.fillPicture = id;
  return bf;
}

function parseCharShape(el: Element, fontMaps: IdMap[], borderFillMap: IdMap): HwpCharShape {
  const cs = defaultCharShape();
  cs.height = intAttr(el, 'height', 1000);
  const color = parseColor(attr(el, 'textColor'));
  if (color) cs.color = color;
  if (boolAttr(el, 'useFontSpace')) cs.useFontSpace = true;
  const shade = parseColor(attr(el, 'shadeColor'));
  if (shade) cs.shadeColor = shade;
  const bf = resolveId(borderFillMap, attr(el, 'borderFillIDRef'));
  if (bf !== undefined) cs.borderFillId = bf;

  for (const c of elementChildren(el)) {
    switch (localName(c)) {
      case 'fontRef':
        cs.fontIds = readPerLang(c, 0, (v, slot) => fontMaps[slot].get(String(v)) ?? 0);
        break;
      case 'ratio':
        cs.ratios = readPerLang(c, 100);
        break;
      case 'spacing':
        cs.spacings = readPerLang(c, 0);
        break;
      case 'relSz':
        cs.relSizes = readPerLang(c, 100);
        break;
      case 'bold':
        cs.bold = true;
        break;
      case 'italic':
        cs.italic = true;
        break;
      case 'underline': {
        const type = (attr(c, 'type') ?? 'NONE').toUpperCase();
        cs.underline = type === 'BOTTOM' ? 'bottom' : type === 'TOP' ? 'top' : 'none';
        cs.underlineShape = parseLineType(attr(c, 'shape'));
        const uc = parseColor(attr(c, 'color'));
        if (uc) cs.underlineColor = uc;
        // OWPML CENTER underline is a strike-through line.
        if (type === 'CENTER') {
          cs.strike = true;
          cs.strikeShape = cs.underlineShape;
        }
        break;
      }
      case 'strikeout': {
        // Hangul writes `shape="3D"` (and other non-line tokens) for an
        // *inactive* strikeout, so only the 13 real line shapes turn it on.
        // Ported from rhwp (MIT) `line_shape_id`.
        const shape = (attr(c, 'shape') ?? 'NONE').toUpperCase();
        if (STRIKE_LINE_SHAPES.has(shape)) {
          cs.strike = true;
          cs.strikeShape = parseLineType(shape);
        }
        break;
      }
      case 'outline':
        cs.outline = (attr(c, 'type') ?? 'NONE').toUpperCase() !== 'NONE';
        break;
      case 'shadow':
        cs.shadow = (attr(c, 'type') ?? 'NONE').toUpperCase() !== 'NONE';
        break;
      case 'emboss':
        cs.emboss = true;
        break;
      case 'engrave':
        cs.engrave = true;
        break;
      case 'supscript':
      case 'superscript':
        cs.superscript = true;
        break;
      case 'subscript':
        cs.subscript = true;
        break;
    }
  }
  return cs;
}

function parseNumbering(el: Element, charPrMap: IdMap): HwpNumbering {
  const levels: HwpNumberingLevel[] = [];
  const baseStart = intAttr(el, 'start', 1);
  for (const head of children(el, 'paraHead')) {
    const levelNo = intAttr(head, 'level', levels.length + 1);
    const index = Math.max(0, Math.min(9, levelNo - 1));
    const level: HwpNumberingLevel = {
      format: attr(head, 'text') ?? textOf(head),
      numberFormat: parseNumberFormat(attr(head, 'numFormat')),
      start: intAttr(head, 'start', baseStart || 1),
    };
    const cs = resolveId(charPrMap, attr(head, 'charPrIDRef'));
    if (cs !== undefined) level.charShapeId = cs;
    levels[index] = level;
  }
  // Fill holes so `levels[n]` is always defined up to the highest level.
  for (let i = 0; i < levels.length; i++) {
    if (!levels[i]) levels[i] = { format: '', numberFormat: 'digit', start: 1 };
  }
  return { levels };
}

function parseBullet(el: Element, charPrMap: IdMap): HwpBullet {
  const bullet: HwpBullet = { char: attr(el, 'char') ?? '' };
  const head = child(el, 'paraHead');
  const cs = head ? resolveId(charPrMap, attr(head, 'charPrIDRef')) : undefined;
  if (cs !== undefined) bullet.charShapeId = cs;
  return bullet;
}

// ---------------------------------------------------------------------------

type MarginKey = 'indent' | 'marginLeft' | 'marginRight' | 'spacingBefore' | 'spacingAfter';
const MARGIN_CHILD: Record<string, MarginKey> = {
  intent: 'indent',
  indent: 'indent',
  left: 'marginLeft',
  right: 'marginRight',
  prev: 'spacingBefore',
  next: 'spacingAfter',
};

const LINE_SPACING: Record<string, HwpParaShape['lineSpacingType']> = {
  PERCENT: 'percent',
  FIXED: 'fixed',
  SPACEONLY: 'betweenLines',
  SPACE_ONLY: 'betweenLines',
  BETWEEN_LINES: 'betweenLines',
  MINIMUM: 'atLeast',
  AT_LEAST: 'atLeast',
};

/** Converts one stored margin value (with its `unit` attribute) to HWPUNIT. */
type MarginConverter = (value: number, unit: string | undefined) => number;

/** Apply one `hh:margin` element (child-element or legacy attribute form). */
function applyMargin(ps: HwpParaShape, margin: Element, toHu: MarginConverter): void {
  for (const [name, key] of [
    ['indent', 'indent'],
    ['left', 'marginLeft'],
    ['right', 'marginRight'],
    ['prev', 'spacingBefore'],
    ['next', 'spacingAfter'],
  ] as const) {
    if (attr(margin, name) !== undefined) ps[key] = Math.round(toHu(signedAttr(margin, name), undefined));
  }
  for (const c of elementChildren(margin)) {
    const key = MARGIN_CHILD[localName(c)];
    if (!key) continue;
    ps[key] = Math.round(toHu(signedAttr(c, 'value'), attr(c, 'unit')));
  }
}

function applyLineSpacing(ps: HwpParaShape, el: Element, scale: number): void {
  const type = LINE_SPACING[(attr(el, 'type') ?? 'PERCENT').toUpperCase()] ?? 'percent';
  ps.lineSpacingType = type;
  const value = intAttr(el, 'value', type === 'percent' ? 160 : 0);
  ps.lineSpacing = type === 'percent' ? value : Math.round(value * scale);
}

function applyHeading(
  ps: HwpParaShape,
  el: Element,
  maps: HwpxHeader['maps'],
  bulletMap: IdMap,
): boolean {
  const type = (attr(el, 'type') ?? 'NONE').toUpperCase();
  ps.headingType = type === 'OUTLINE' ? 'outline' : type === 'NUMBER' ? 'number' : type === 'BULLET' ? 'bullet' : 'none';
  ps.headingLevel = Math.max(0, Math.min(9, intAttr(el, 'level', 0)));
  delete ps.headingRefId;
  if (ps.headingType === 'none') return false;
  const ref = attr(el, 'idRef');
  const id = ps.headingType === 'bullet' ? resolveId(bulletMap, ref) : resolveId(maps.numbering, ref);
  if (id !== undefined) ps.headingRefId = id;
  return ps.headingType === 'outline' && id === undefined;
}

function parseParaShape(
  el: Element,
  opts: HeaderOptions,
  charUnitHu: number,
  maps: HwpxHeader['maps'],
  bulletMap: IdMap,
  tabDefs: ReadonlyMap<string, HwpTabDef>,
): { shape: HwpParaShape; outlineFromSection: boolean } {
  const ps = defaultParaShape();
  let outlineFromSection = false;
  /**
   * `physical`: the value is HWPUNIT as written. Otherwise it is the HWP5
   * binary scale (2× HWPUNIT) whose odd values flag character units
   * (rhwp (MIT) `para_margin_hwpunit`). `unit="CHAR"` always counts
   * characters of `charUnitHu` HWPUNIT each.
   */
  const convert = (physical: boolean): MarginConverter => (value, unit) => {
    if ((unit ?? '').toUpperCase() === 'CHAR') return value * charUnitHu;
    if (physical) return value;
    return value % 2 !== 0 ? ((value - 1) / 2) * charUnitHu : value / 2;
  };
  // Plain (outside switch) values: physical only with a unit attr in ≥1.4.
  const plainMargin: MarginConverter = (value, unit) => convert(opts.physicalUnits && unit !== undefined)(value, unit);
  const plainLineScale = opts.physicalUnits ? 1 : 0.5;

  const condense = intAttr(el, 'condense', 0);
  if (condense > 0) ps.condense = condense;
  if (boolAttr(el, 'fontLineHeight')) ps.fontLineHeight = true;
  Object.assign(ps, tabDefs.get(attr(el, 'tabPrIDRef') ?? ''));

  const visit = (c: Element, branchScale: number | undefined) => {
    switch (localName(c)) {
      case 'align':
        ps.align = parseAlign(attr(c, 'horizontal'));
        break;
      case 'heading':
        outlineFromSection = applyHeading(ps, c, maps, bulletMap);
        break;
      case 'breakSetting':
        if (attr(c, 'breakLatinWord') === 'BREAK_WORD') ps.breakLatin = true;
        // These names are the wrong way round: Hangul saves breaking between
        // syllables (HWP 5.0 bit 7 set) as KEEP_WORD (rhwp, `hwp_spec_errata`).
        if (attr(c, 'breakNonLatinWord') === 'KEEP_WORD') ps.breakHangul = true;
        if (attr(c, 'lineWrap')?.toUpperCase() === 'SQUEEZE') ps.oneLine = true;
        if (boolAttr(c, 'widowOrphan')) ps.widowOrphan = true;
        if (boolAttr(c, 'keepWithNext')) ps.keepWithNext = true;
        if (boolAttr(c, 'keepLines')) ps.keepLines = true;
        if (boolAttr(c, 'pageBreakBefore')) ps.pageBreakBefore = true;
        break;
      case 'border': {
        const bf = resolveId(maps.borderFill, attr(c, 'borderFillIDRef'));
        if (bf !== undefined) ps.borderFillId = bf;
        break;
      }
      case 'margin':
        applyMargin(ps, c, branchScale === undefined ? plainMargin : convert(branchScale === 1));
        break;
      case 'lineSpacing':
        applyLineSpacing(ps, c, branchScale ?? plainLineScale);
        break;
      case 'switch': {
        // Margins/line spacing: the HwpUnitChar case (physical units) wins
        // over default. Headings: the 2016 paragraph case (levels 8–10)
        // wins over default. Everything else comes from default.
        const cases = children(c, 'case');
        const nsOf = (k: Element) => attr(k, 'required-namespace') ?? '';
        const unitCase = cases.find((k) => nsOf(k).includes('HwpUnitChar'));
        const paraCase = cases.find((k) => nsOf(k).includes('2016/paragraph'));
        const def = child(c, 'default');
        const isUnitKind = (g: Element) => localName(g) === 'margin' || localName(g) === 'lineSpacing';
        const isHeading = (g: Element) => localName(g) === 'heading';
        if (def) {
          for (const g of elementChildren(def)) {
            if (unitCase && isUnitKind(g)) continue;
            if (paraCase && isHeading(g)) continue;
            visit(g, 0.5);
          }
        }
        if (unitCase) {
          const scale = opts.physicalUnits ? 1 : 0.5;
          for (const g of elementChildren(unitCase)) if (isUnitKind(g)) visit(g, scale);
        }
        if (paraCase) {
          for (const g of elementChildren(paraCase)) if (isHeading(g)) visit(g, 0.5);
        }
        break;
      }
    }
  };
  for (const c of elementChildren(el)) visit(c, undefined);
  return { shape: ps, outlineFromSection };
}
