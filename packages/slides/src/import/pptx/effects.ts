import type {
  DropShadow,
  Effects,
  ImageRecolor,
  InnerShadow,
  Reflection,
} from '../../model/element';
import { isBoxAnchor } from '../../model/effects';
import { readThreeD, type ThreeD } from '../../model/three-d';
import { SEPIA_TONES } from '../../model/image-tones';
import type { ColorChange } from '../../model/picture';
import type { ThemeColor } from '../../model/theme';
import { parseColorElement, parseColorFromContainer, type ClrMap } from './color';
import type { EmuScale } from './geometry';
import { emuToStrokePx, rotEmuToRad } from './geometry';
import { elementChildren } from './style-matrix';
import type { ImportReport } from './report';
import { attr, attrBool, attrInt, child } from './xml';

/** What {@link parseEffects} needs beside the properties themselves. */
export interface EffectContext {
  clrMap?: ClrMap;
  /** Counts what is drawn as something simpler, or not at all. */
  report?: { effectsApproximated: number };
  /** The theme's effect style the element refers to, for an element without effects. */
  style?: Element;
}

/**
 * Parse the `<a:effectLst>` (or `<a:effectDag>`) of a `<p:spPr>` /
 * `<p:grpSpPr>` into our paint-time {@link Effects} bag, or that of the theme
 * style when the element has none of its own; an empty list overrides the
 * style. Returns `undefined` when nothing is left to paint, so callers keep
 * `data.effects` absent (no schema noise).
 *
 * 3-D (`<a:scene3d>`, `<a:sp3d>`) is kept but not drawn. It is counted, like the
 * effects and settings we have no counterpart for.
 */
export function parseEffects(
  spPr: Element | undefined,
  scale: EmuScale,
  { clrMap, report, style }: EffectContext = {},
): Effects | undefined {
  const own = spPr && (child(spPr, 'effectLst') ?? child(spPr, 'effectDag'));
  const list = own ?? (style && (child(style, 'effectLst') ?? child(style, 'effectDag')));
  const solid = [spPr, own ? undefined : style].find(is3d);
  let lossy = !!solid;
  const effects: Effects = solid ? { threeD: parseThreeD(solid, scale, clrMap) } : {};
  for (const el of list ? effectElements(list) : []) {
    switch (el.localName) {
      case 'outerShdw':
        effects.shadow = parseShadow(el, scale, clrMap);
        break;
      case 'prstShdw':
        effects.shadow ??= parseShadow(el, scale, clrMap);
        if (!PLAIN_PRESET_SHADOWS.has(attr(el, 'prst') ?? '')) lossy = true;
        break;
      case 'innerShdw':
        effects.innerShadow = parseShade(el, scale, clrMap);
        break;
      case 'glow': {
        const shade = parseShade(el, scale, clrMap);
        const radius = emuToStrokePx(attrInt(el, 'rad') ?? 0, scale);
        if (shade && radius > 0) effects.glow = { color: shade.color, opacity: shade.opacity, radius };
        break;
      }
      case 'softEdge': {
        const radius = emuToStrokePx(attrInt(el, 'rad') ?? 0, scale);
        if (radius > 0) effects.softEdge = { radius };
        break;
      }
      case 'reflection':
        effects.reflection = parseReflection(el, scale);
        if (!isPlainReflection(el)) lossy = true;
        break;
      default:
        lossy = true;
    }
  }
  if (lossy && report) report.effectsApproximated += 1;
  const entries = Object.entries(effects).filter(([, v]) => v !== undefined);
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

/** The effects in a list, or in a graph and the containers it may nest them in. */
function effectElements(list: Element, depth = 0): Element[] {
  return elementChildren(list).flatMap((el) =>
    el.localName === 'cont' && depth < 8 ? effectElements(el, depth + 1) : [el],
  );
}

/**
 * The preset shadows ECMA-376 describes as a drop shadow. The others are
 * perspective, double or box shadows, given without their geometry.
 */
const PLAIN_PRESET_SHADOWS = new Set(['shdw1', 'shdw2', 'shdw5', 'shdw6', 'shdw9', 'shdw10', 'shdw14']);

/** A reflection straight down and full size, the only one we draw. */
export function isPlainReflection(el: Element): boolean {
  const is = (name: string, ...values: number[]) => values.includes(attrInt(el, name) ?? values[0]);
  return (
    is('sx', 100_000) && is('sy', -100_000) && is('kx', 0) && is('ky', 0) &&
    ((attrInt(el, 'dist') ?? 0) === 0 || is('dir', 5_400_000))
  );
}

/** Whether 3-D settings show: a turned camera, a bevel, depth or a contour. */
function is3d(host: Element | undefined): boolean {
  const scene = host && child(host, 'scene3d');
  const camera = scene && child(scene, 'camera');
  if (camera && ((attr(camera, 'prst') ?? 'orthographicFront') !== 'orthographicFront' || child(camera, 'rot'))) {
    return true;
  }
  const shape = host && child(host, 'sp3d');
  if (!shape) return false;
  const bevel = child(shape, 'bevelT');
  return (
    (!!bevel && attrInt(bevel, 'w') !== 0 && attrInt(bevel, 'h') !== 0) ||
    (attrInt(shape, 'extrusionH') ?? 0) > 0 ||
    (attrInt(shape, 'contourW') ?? 0) > 0
  );
}

/** The 3-D settings of `host` that {@link readThreeD} knows. */
function parseThreeD(host: Element, scale: EmuScale, clrMap?: ClrMap): ThreeD | undefined {
  const scene = child(host, 'scene3d');
  const shape = child(host, 'sp3d');
  const camera = scene && child(scene, 'camera');
  const light = scene && child(scene, 'lightRig');
  const angle = (el: Element, name: string): number | undefined => {
    const v = attrInt(el, name);
    return v == null ? undefined : rotEmuToRad(v);
  };
  const px = (el: Element, name: string, absent = 0) => {
    const v = attrInt(el, name) ?? absent;
    return Math.sign(v) * emuToStrokePx(Math.abs(v), scale);
  };
  const turned = (el: Element) => {
    const rot = child(el, 'rot');
    return rot && { lat: angle(rot, 'lat'), lon: angle(rot, 'lon'), rev: angle(rot, 'rev') };
  };
  const bevel = (name: string) => {
    const el = shape && child(shape, name);
    // Without a size it is 6 pt each way.
    return el && { w: px(el, 'w', 76_200), h: px(el, 'h', 76_200), preset: attr(el, 'prst') };
  };
  const color = (name: string) => {
    const el = shape && child(shape, name);
    return el && parseColorFromContainer(el, clrMap);
  };
  const zoom = camera && parseFloat(attr(camera, 'zoom') ?? '');
  return readThreeD({
    scene: camera && light && {
      camera: {
        preset: attr(camera, 'prst'),
        fov: angle(camera, 'fov'),
        // Thousandths of a percent, or "50%" in the strict dialect.
        zoom: zoom && zoom / (attr(camera, 'zoom')!.endsWith('%') ? 100 : 100_000),
        rot: turned(camera),
      },
      light: { rig: attr(light, 'rig'), dir: attr(light, 'dir'), rot: turned(light) },
    },
    shape: shape && {
      bevelTop: bevel('bevelT'),
      bevelBottom: bevel('bevelB'),
      z: px(shape, 'z'),
      depth: px(shape, 'extrusionH'),
      depthColor: color('extrusionClr'),
      contour: px(shape, 'contourW'),
      contourColor: color('contourClr'),
      material: attr(shape, 'prstMaterial'),
    },
  });
}

/**
 * The part every shadow has: a color child, `dir`, `dist` and `blurRad`.
 * `dir` is OOXML 60000ths/deg, `dist`/`blurRad` are EMU. The color's
 * `<a:alpha>` becomes `opacity` (and is stripped from `color`) so the
 * renderer's single opacity path applies — see the note in
 * `parseShadowColor`.
 */
function parseShade(el: Element, scale: EmuScale, clrMap?: ClrMap): InnerShadow | undefined {
  const resolved = parseShadowColor(el, clrMap);
  if (!resolved) return undefined;
  return {
    color: resolved.color,
    opacity: resolved.opacity,
    angle: rotEmuToRad(attrInt(el, 'dir') ?? 0),
    distance: emuToStrokePx(attrInt(el, 'dist') ?? 0, scale),
    blur: emuToStrokePx(attrInt(el, 'blurRad') ?? 0, scale),
  };
}

/** `<a:outerShdw>` → {@link DropShadow}. The anchor only matters to a shadow it does not just move. */
function parseShadow(el: Element, scale: EmuScale, clrMap?: ClrMap): DropShadow | undefined {
  const shade = parseShade(el, scale, clrMap);
  if (!shade) return undefined;
  const [sx, sy] = ['sx', 'sy'].map((name) => (attrInt(el, name) ?? 100_000) / 100_000);
  const [kx, ky] = ['kx', 'ky'].map((name) => rotEmuToRad(attrInt(el, name) ?? 0));
  const align = attr(el, 'algn');
  const plain = sx === 1 && sy === 1 && kx === 0 && ky === 0;
  return {
    ...shade,
    rotWithShape: attrBool(el, 'rotWithShape') !== false,
    ...(sx !== 1 ? { scaleX: sx } : {}),
    ...(sy !== 1 ? { scaleY: sy } : {}),
    ...(kx !== 0 ? { skewX: kx } : {}),
    ...(ky !== 0 ? { skewY: ky } : {}),
    ...(!plain && isBoxAnchor(align) ? { align } : {}),
  };
}

/**
 * Resolve the shadow's color child to a {@link ThemeColor} and pull its
 * alpha out into a separate opacity. The alpha is *removed* from the
 * color: `DropShadow.opacity` is the single source of shadow alpha, and
 * `resolveColor` would otherwise bake a sub-1 alpha into an `rgba()`
 * string that the renderer's `colorWithAlpha` (which only reads opacity)
 * silently drops. Absent `<a:alpha>` ⇒ opaque (`1`).
 */
function parseShadowColor(
  el: Element,
  clrMap?: ClrMap,
): { color: ThemeColor; opacity: number } | undefined {
  const resolved = parseColorFromContainer(el, clrMap);
  if (!resolved) return undefined;
  const opacity = 'alpha' in resolved && resolved.alpha != null ? resolved.alpha : 1;
  const color = { ...resolved } as ThemeColor & { alpha?: number };
  delete color.alpha;
  return { color: color as ThemeColor, opacity };
}

/**
 * `<a:reflection stA dist endPos>` → {@link Reflection}. `stA` (start
 * alpha) and `endPos` (fade length) are OOXML thousandths-of-a-percent;
 * `dist` is EMU. Missing attributes fall back to the OOXML schema
 * defaults (`stA`/`endPos` = 100000 ⇒ `1`, `dist` = 0).
 */
export function parseReflection(
  reflection: Element,
  scale: EmuScale,
): Reflection {
  const stA = attrInt(reflection, 'stA');
  const endPos = attrInt(reflection, 'endPos');
  return {
    opacity: stA != null ? clamp01(stA / 100_000) : 1,
    distance: emuToStrokePx(attrInt(reflection, 'dist') ?? 0, scale),
    size: endPos != null ? clamp01(endPos / 100_000) : 1,
  };
}

/**
 * Read the screen-reader description from a shape / pic / table /
 * graphic-frame's non-visual container: `<p:nv*Pr><p:cNvPr descr="...">`.
 * Mirrors `pptxIdOf`'s `nv*Pr` walk in `shape.ts`. Empty string ⇒
 * `undefined` so a `descr=""` doesn't seed a blank `alt`.
 */
export function readAltText(el: Element): string | undefined {
  for (let i = 0; i < el.childNodes.length; i++) {
    const n = el.childNodes[i];
    if (n.nodeType !== 1) continue;
    const c = n as Element;
    if (!c.localName.startsWith('nv')) continue;
    const cNvPr = child(c, 'cNvPr');
    if (!cNvPr) continue;
    const descr = attr(cNvPr, 'descr');
    return descr && descr.length > 0 ? descr : undefined;
  }
  return undefined;
}

/** Image-only adjustments parsed from an `<a:blip>`'s effect children. */
export type ImageAdjustments = {
  recolor?: ImageRecolor;
  colorChange?: ColorChange;
  brightness?: number;
  contrast?: number;
};

/**
 * Parse the recolor / brightness / contrast effects PowerPoint nests
 * inside `<a:blip>`:
 *  - `<a:grayscl>` → `'grayscale'`.
 *  - `<a:duotone>` → a `Duotone`, or the preset it is; see `parseDuotone`.
 *  - `<a:lum bright contrast>` → `brightness` / `contrast`, OOXML
 *    thousandths-of-a-percent (`-100000..100000`) → `[-1, 1]`.
 *
 *  - `<a:clrChange>` → `colorChange`, `<a:biLevel>` → that recolor.
 *
 * The others ({@link UNAPPLIED_EFFECTS}) are counted on `report`. Returns `undefined` when nothing maps.
 */
export function parseImageAdjustments(
  blip: Element | undefined,
  clrMap?: ClrMap,
  report?: ImportReport,
): ImageAdjustments | undefined {
  if (!blip) return undefined;
  const out: ImageAdjustments = {};

  if (child(blip, 'grayscl')) out.recolor = 'grayscale';
  const duotone = child(blip, 'duotone');
  if (duotone) {
    const recolor = parseDuotone(duotone, clrMap);
    if (recolor) out.recolor = recolor;
  }
  const biLevel = child(blip, 'biLevel');
  if (biLevel) {
    // A percentage: thousandths, or "50%" in the strict dialect.
    const thresh = attr(biLevel, 'thresh') ?? '';
    const value = parseFloat(thresh) / (thresh.endsWith('%') ? 100 : 100_000);
    if (Number.isFinite(value)) out.recolor = { kind: 'biLevel', threshold: clamp01(value) };
  }
  const colorChange = parseColorChange(child(blip, 'clrChange'), clrMap);
  if (colorChange) out.colorChange = colorChange;
  if (report && elementChildren(blip).some((el) => UNAPPLIED_EFFECTS.has(el.localName))) {
    report.pictureEffectsDropped += 1;
  }

  const lum = child(blip, 'lum');
  if (lum) {
    const bright = attrInt(lum, 'bright');
    if (bright != null && bright !== 0) {
      out.brightness = clampSigned(bright / 100_000);
    }
    const contrast = attrInt(lum, 'contrast');
    if (contrast != null && contrast !== 0) {
      out.contrast = clampSigned(contrast / 100_000);
    }
  }

  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Effects of `CT_Blip` left out. The standard names what `hsl` and `tint` do
 * but gives no formula; the rest PowerPoint has no command for.
 */
const UNAPPLIED_EFFECTS = new Set([
  'hsl', 'tint', 'blur', 'clrRepl', 'fillOverlay',
  'alphaBiLevel', 'alphaCeiling', 'alphaFloor', 'alphaInv', 'alphaMod', 'alphaRepl',
]);

/** `<a:clrChange useA><a:clrFrom/><a:clrTo/>`; `useA="0"` leaves alpha alone. */
function parseColorChange(el: Element | undefined, clrMap?: ClrMap): ColorChange | undefined {
  const [from, to] = ['clrFrom', 'clrTo'].map((name) => {
    const host = el && child(el, name);
    return host && parseColorFromContainer(host, clrMap);
  });
  if (!el || !from || !to) return undefined;
  if (attrBool(el, 'useA') !== false) return { from, to };
  const { alpha: _alpha, ...opaque } = to;
  return { from, to: opaque };
}

/**
 * `<a:duotone>`: two colors, for the dark and the light end. The pair our own
 * sepia exports as reads back as that preset, and black to white is plain
 * grayscale.
 */
function parseDuotone(duotone: Element, clrMap?: ClrMap): ImageRecolor | undefined {
  const [dark, light] = elementChildren(duotone).flatMap((c) => parseColorElement(c, clrMap) ?? []);
  if (!dark || !light) return undefined;
  const isPair = (a: string, b: string): boolean =>
    dark.kind === 'srgb' && light.kind === 'srgb' && dark.value === a && light.value === b;
  if (isPair(...SEPIA_TONES)) return 'sepia';
  if (isPair('#000000', '#FFFFFF')) return 'grayscale';
  return { kind: 'duotone', dark, light };
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function clampSigned(v: number): number {
  return Math.max(-1, Math.min(1, v));
}
