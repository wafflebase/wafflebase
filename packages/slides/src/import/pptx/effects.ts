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
import { isOverlayBlend, type PictureFilter } from '../../model/picture-filters';
import { isWire } from '../../model/three-d-wire';
import type { PaintedColor, ThemeColor } from '../../model/theme';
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
  /** A line, whose 3-D settings are drawn unless they are a wireframe. */
  line?: boolean;
}

/**
 * Parse the `<a:effectLst>` (or `<a:effectDag>`) of a `<p:spPr>` /
 * `<p:grpSpPr>` into our paint-time {@link Effects} bag, or that of the theme
 * style when the element has none of its own; an empty list overrides the
 * style. Returns `undefined` when nothing is left to paint, so callers keep
 * `data.effects` absent (no schema noise).
 *
 * Effects and settings we have no counterpart for are counted.
 */
export function parseEffects(
  spPr: Element | undefined,
  scale: EmuScale,
  { clrMap, report, style, line }: EffectContext = {},
): Effects | undefined {
  const own = spPr && (child(spPr, 'effectLst') ?? child(spPr, 'effectDag'));
  const list = own ?? (style && (child(style, 'effectLst') ?? child(style, 'effectDag')));
  const solid = [spPr, own ? undefined : style].find(is3d);
  const threeD = solid && parseThreeD(solid, scale, clrMap);
  // Lines are drawn from their paint, which has no edges for a wireframe.
  let lossy = (!!solid && (!threeD || (!!line && isWire(threeD)))) || !![spPr, style].some(hasBackdrop);
  const effects: Effects = threeD ? { threeD } : {};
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
export function effectElements(list: Element, depth = 0): Element[] {
  return elementChildren(list).flatMap((el) =>
    el.localName === 'cont' && depth < 8 ? effectElements(el, depth + 1) : [el],
  );
}

/**
 * The preset shadows ECMA-376 describes as a drop shadow. The others are
 * perspective, double or box shadows, given without their geometry.
 */
const PLAIN_PRESET_SHADOWS = new Set(['shdw1', 'shdw2', 'shdw5', 'shdw6', 'shdw9', 'shdw10', 'shdw14']);

/** A plane for shadows, which are drawn on the slide. */
const hasBackdrop = (host: Element | undefined): boolean => {
  const scene = host && child(host, 'scene3d');
  return !!scene && !!child(scene, 'backdrop');
};

/** The 3-D settings of a `<a:bodyPr>`, where they show. */
export function parseTextThreeD(
  bodyPr: Element,
  scale: EmuScale,
  clrMap: ClrMap | undefined,
  report: { textApproximated: number },
): ThreeD | undefined {
  if (hasBackdrop(bodyPr)) report.textApproximated += 1;
  if (child(bodyPr, 'flatTx')) return parseThreeD(bodyPr, scale, clrMap);
  if (!is3d(bodyPr)) return undefined;
  const threeD = parseThreeD(bodyPr, scale, clrMap);
  // The edges of letters are not known, so those of a wireframe are not drawn.
  if (!threeD || isWire(threeD)) report.textApproximated += 1;
  return threeD;
}

/** `<a:cell3D>` of a table cell: a bevel in a light, `flood` and `dkEdge` unless it says so ([MS-OI29500]). */
export function parseCellThreeD(host: Element, scale: EmuScale): ThreeD | undefined {
  const el = child(host, 'cell3D');
  const bevel = el && child(el, 'bevel');
  if (!bevel) return undefined;
  const light = child(el, 'lightRig');
  const size = (name: string) => emuToStrokePx(attrInt(bevel, name) ?? 76_200, scale);
  return readThreeD({
    scene: {
      camera: { preset: 'orthographicFront' },
      light: light ? parseLight(light) : { rig: 'flood', dir: 't' },
    },
    shape: {
      bevelTop: { w: size('w'), h: size('h'), preset: attr(bevel, 'prst') },
      material: attr(el, 'prstMaterial') ?? 'dkEdge',
    },
  });
}

const parseLight = (light: Element) =>
  ({ rig: attr(light, 'rig'), dir: attr(light, 'dir'), rot: parseAngles(light) });

function parseAngles(el: Element) {
  const rot = child(el, 'rot');
  const angle = (name: string) => {
    const v = rot && attrInt(rot, name);
    return v == null ? undefined : rotEmuToRad(v);
  };
  return rot && { lat: angle('lat'), lon: angle('lon'), rev: angle('rev') };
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
  const bevels = [child(shape, 'bevelT'), child(shape, 'bevelB')];
  return (
    attr(shape, 'prstMaterial') === 'legacyWireframe' ||
    bevels.some((b) => b && attrInt(b, 'w') !== 0 && attrInt(b, 'h') !== 0) ||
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
  const backdrop = scene && child(scene, 'backdrop');
  const flat = child(host, 'flatTx');
  const vector = (name: string, axes: string[], read: (el: Element, axis: string) => number) => {
    const el = backdrop && child(backdrop, name);
    return el && axes.map((axis) => read(el, axis));
  };
  const directions = ['dx', 'dy', 'dz'];
  const plain = (el: Element, axis: string) => attrInt(el, axis) ?? 0;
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
        rot: parseAngles(camera),
      },
      light: parseLight(light),
      backdrop: backdrop && {
        anchor: vector('anchor', ['x', 'y', 'z'], px),
        norm: vector('norm', directions, plain),
        up: vector('up', directions, plain),
      },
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
    flat: flat && { z: px(flat, 'z') },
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
 * `<a:reflection>` → {@link Reflection}. Percentages are thousandths, lengths
 * EMU, angles 60000ths of a degree; a missing attribute has the default of the
 * schema, but one without any scale is an older export of ours, which meant a
 * mirror image straight down. What a plain reflection has is left out.
 */
export function parseReflection(el: Element, scale: EmuScale): Reflection {
  const share = (name: string, absent: number) => (attrInt(el, name) ?? absent) / 100_000;
  const angle = (name: string, absent = 0) => rotEmuToRad(attrInt(el, name) ?? absent);
  const old = attr(el, 'sy') == null && attr(el, 'dir') == null;
  const blur = emuToStrokePx(attrInt(el, 'blurRad') ?? 0, scale);
  const [endOpacity, start] = [clamp01(share('endA', 0)), clamp01(share('stPos', 0))];
  const distance = emuToStrokePx(attrInt(el, 'dist') ?? 0, scale);
  const [scaleX, scaleY] = [share('sx', 100_000), old ? -1 : share('sy', 100_000)];
  const [skewX, skewY] = [angle('kx'), angle('ky')];
  const align = attr(el, 'algn') ?? 'b';
  const mirrored = scaleX === 1 && scaleY === -1 && !skewX && !skewY;
  const anchored = !old && !(mirrored && ['bl', 'b', 'br'].includes(align)) && isBoxAnchor(align);
  const dir = attrInt(el, 'dir') ?? 0;
  const fadeDir = attrInt(el, 'fadeDir') ?? DOWN;
  return {
    opacity: clamp01(share('stA', 100_000)),
    distance,
    size: clamp01(share('endPos', 100_000)),
    ...(endOpacity && { endOpacity }),
    ...(start && { start }),
    ...(blur > 0 && { blur }),
    ...(!old && distance > 0 && dir !== DOWN && { angle: rotEmuToRad(dir) }),
    ...(fadeDir !== DOWN && { fadeAngle: rotEmuToRad(fadeDir) }),
    ...(scaleX !== 1 && { scaleX }),
    ...(scaleY !== -1 && { scaleY }),
    ...(skewX && { skewX }),
    ...(skewY && { skewY }),
    ...(anchored && { align: align as Reflection['align'] }),
    ...(attrBool(el, 'rotWithShape') === false && { rotWithShape: false }),
  };
}

const DOWN = 5_400_000;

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
  filters?: PictureFilter[];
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
 * {@link parseFilter} has the others; what it leaves is counted on `report`. Returns `undefined` when nothing maps.
 */
export function parseImageAdjustments(
  blip: Element | undefined,
  clrMap?: ClrMap,
  report?: ImportReport,
  known: FilterContext = {},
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
  const filters = elementChildren(blip).flatMap((el) => parseFilter(el, clrMap, known) ?? []);
  if (filters.length > 0) out.filters = filters;
  if (report && elementChildren(blip).some((el) => !APPLIED_EFFECTS.has(el.localName) && isLossy(el, clrMap, known))) {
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

/** Children of `<a:blip>` read elsewhere, or that say nothing about its look. */
const APPLIED_EFFECTS = new Set([
  'alphaModFix', 'biLevel', 'clrChange', 'duotone', 'grayscl', 'lum', 'extLst',
]);

/** What lies over a picture, or masks it: the elements that hold a fill. */
export const overlayFills = (blip: Element): Element[] =>
  elementChildren(blip).flatMap((el) =>
    el.localName === 'fillOverlay' ? [el]
      : el.localName === 'alphaMod' ? effectElements(el).filter((e) => e.localName === 'fill' || e.localName === 'fillOverlay')
        : []);

/** What the filters of a picture need: the scale of the deck and the fills of {@link overlayFills}. */
type FilterContext = { scale?: EmuScale; fills?: ReadonlyMap<Element, PaintedColor> };

/** Whether an effect is left out, or the picture in it has effects that are. */
function isLossy(el: Element, clrMap: ClrMap | undefined, known: FilterContext): boolean {
  const filter = parseFilter(el, clrMap, known);
  if (!filter) return true;
  return (filter.kind === 'alphaMod' ? filter.by : [filter]).some(
    (f) => 'color' in f && f.color && 'paint' in f.color && f.color.paint?.kind === 'picture' && !!f.color.paint.filters);
}

/**
 * The other effects of a `<a:blip>`, but for `tint`, which has no published
 * formula, and an `alphaMod` by several effects side by side.
 */
function parseFilter(el: Element, clrMap: ClrMap | undefined, known: FilterContext, nested = false): PictureFilter | undefined {
  const share = (name: string, absent: number): number => {
    const text = attr(el, name);
    const v = text == null ? absent : parseFloat(text) / (text.endsWith('%') ? 100 : 100_000);
    return Number.isFinite(v) ? v : absent;
  };
  const color = parseColorFromContainer(el, clrMap);
  const solid = child(el, 'solidFill');
  const fill = known.fills?.get(el) ?? (solid && parseColorFromContainer(solid, clrMap));
  switch (el.localName) {
    case 'hsl':
      return { kind: 'hsl', hue: (attrInt(el, 'hue') ?? 0) / 60_000, sat: share('sat', 0), lum: share('lum', 0) };
    case 'clrRepl':
      return color && { kind: 'replace', color };
    case 'fillOverlay': {
      const blend = attr(el, 'blend');
      return fill && isOverlayBlend(blend) ? { kind: 'overlay', color: fill, blend } : undefined;
    }
    case 'blur': {
      const radius = known.scale && emuToStrokePx(attrInt(el, 'rad') ?? 0, known.scale);
      return radius === undefined ? undefined : { kind: 'blur', radius };
    }
    case 'alphaMod': {
      const cont = !nested && child(el, 'cont');
      const inner = cont ? elementChildren(cont) : [];
      if (!cont || (inner.length > 1 && attr(cont, 'type') !== 'tree')) return undefined;
      const by = inner.map((e) => parseFilter(e, clrMap, known, true));
      return by.length > 0 && by.every((f) => f !== undefined) ? { kind: 'alphaMod', by } : undefined;
    }
    // On their own these are the picture's opacity, and no effect of it.
    case 'fill': return nested && fill ? { kind: 'fill', color: fill } : undefined;
    case 'alphaModFix': return nested ? { kind: 'alpha', op: 'scale', value: share('amt', 1) } : undefined;
    case 'alphaBiLevel': return { kind: 'alpha', op: 'cut', value: share('thresh', 1) };
    case 'alphaCeiling': return { kind: 'alpha', op: 'ceil' };
    case 'alphaFloor': return { kind: 'alpha', op: 'floor' };
    case 'alphaInv': return { kind: 'alpha', op: 'invert', ...(color && { color }) };
    case 'alphaRepl': return { kind: 'alpha', op: 'set', value: share('a', 1) };
    default: return undefined;
  }
}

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
