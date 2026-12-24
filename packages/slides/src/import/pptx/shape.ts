import type {
  Effects,
  Element as SlideElement,
  Frame,
  FreeformPath,
  GroupElement,
  ImageElement,
  PlaceholderRef,
  PlaceholderType,
  ShapeElement,
  ShapeKind,
  ShapeStroke,
  TextBody,
  TextElement,
} from '../../model/element';
import { generateId } from '../../model/element';
import { OPEN_KIND_ENDS } from '../../model/arrowhead';
import { combinedBoundingBox } from '../../model/frame';
import { freeformParts, freeformSubpaths } from '../../model/freeform-parts';
import { orientPaint } from '../../model/paint';
import type { Picture } from '../../model/picture';
import { isPresetDash, readDashes, type StrokeDash } from '../../model/stroke-dash';
import type {
  ArrowheadKind,
  ArrowheadStyle,
  ConnectorElement,
  ConnectorPreset,
  ConnectorRouting,
  Endpoint,
} from '../../model/connector';
import { mapConnectorPreset } from '../../model/connector-preset';
import { computeConnectorFrame } from '../../view/canvas/connector-frame';
import {
  representativeColor,
  type ColorScheme,
  type Fill,
  type FontScheme,
  type GradientFill,
  type GradientStop,
  type PaintedColor,
  type ThemeColor,
} from '../../model/theme';
import { styledEntry, styledFill, type FillStyles } from './style-matrix';
import type { ThemePart } from './theme';
import type { ThemeScriptFonts } from './font';
import { parseLink } from './link';
import { parseColorFromContainer, type ClrMap } from './color';
import { parseEffects, readAltText, type EffectContext } from './effects';
import type { EmuScale } from './geometry';
import { emuToStrokePx, parseXfrm, prstToShapeKind } from './geometry';
import {
  applyGroupTransform,
  applyGroupTransformToPoint,
  composeGroupTransform,
  groupScale,
  IDENTITY_TRANSFORM,
  type GroupTransform,
} from './group';
import { parseCustGeomPath, shapeExtent } from './freeform';
import { parseAdjustments, parseImageClip } from './image-clip';
import { parseBlipFill, parsePic, type ImageParseContext } from './image';
import type { RasterizeSvg } from './media';
import { presetSiteIndex } from '../../view/canvas/connection-sites';
import { averageColor, parsePatternFill } from './paint-blend';
import { DIAGRAM_URI, parseDiagramFrame } from './diagram';
import { OLE_URI, parseOleFrame } from './ole';
import { CHART_URI, graphicFramePlaceholder, parseChartFrame } from './chart';
import {
  effectiveBody,
  fontRefListStyle,
  mergeProps,
  placeholderOf,
  resolveFrame,
  resolvePlaceholder,
  textInheritance,
  type Inheritance,
  type ResolvedPlaceholder,
} from './inherit';
import { ImportReport } from './report';
import { parseTable } from './table';
import type { TableStyleMap } from './table-style';
import { placeBulletPictures, type PendingBullets } from './bullet-picture';
import { detectTextPlacement, detectTextWrap, mapTextDirection } from './text-flow';
import {
  parseTextBody,
  detectAutofitMode,
  detectVerticalAnchor,
  detectBodyInset,
  defaultBodyInset,
} from './text';
import type { PptxArchive } from './unzip';
import type { PptxRel } from './rels';
import type { UploadImage } from './index';
import { attr, attrBool, attrInt, child, children, descendant, NS, parseXml } from './xml';

/**
 * Per-slide context plumbed through every element-level parser.
 */
export interface SlideParseContext {
  archive: PptxArchive;
  slidePartPath: string;
  rels: Map<string, PptxRel>;
  uploadImage?: UploadImage;
  /** Rasterizer for SVG pictures; see {@link ImageParseContext.rasterizeSvg}. */
  rasterizeSvg?: RasterizeSvg;
  scale: EmuScale;
  report: ImportReport;
  /**
   * Maps PPTX shape ids (the `<p:cNvPr id>` numbers within this slide)
   * to the element ids we generated for them. Connectors use this to
   * resolve `<a:stCxn id idx>` / `<a:endCxn id idx>` to attached
   * endpoints.
   */
  idMap: Map<number, string>;
  /**
   * `<p:cNvPr id>` → the element it became, for animations: unlike `idMap` it
   * has groups, tables and charts, and nothing that was not imported.
   */
  animTargets?: Map<string, string>;
  /**
   * Parallel to `idMap`: the resolved `ShapeKind` for each `<p:sp>`
   * with a `<a:prstGeom>` we recognise. Connector endpoint resolution
   * uses this to pick a shape-specific OOXML `cxnLst → site index`
   * remap (e.g. ellipse uses 8-point CCW-from-top; rect family uses
   * `[T,L,B,R]`). Unknown / non-shape targets fall back to the rect
   * remap, matching the prior behavior. Required so a forgotten
   * initialization at a new call site fails TypeScript loudly rather
   * than silently degrading every ellipse connector to the wrong
   * cardinal site (the exact bug this map was added to fix).
   */
  shapeKindByPptxId: Map<number, ShapeKind>;
  /**
   * What this part's shapes inherit from: the layout's and master's
   * placeholders and the default text styles. Every PPTX slide has it; it is
   * absent for a spreadsheet drawing, which inherits nothing and keeps its
   * own text defaults.
   */
  inherit?: Inheritance;
  /** Theme fonts behind `+mj-lt` / `+mn-lt` references. */
  themeFonts?: FontScheme;
  /** Its faces for other scripts, behind `+mn-ea` and the like. */
  scriptFonts?: ThemeScriptFonts;
  /**
   * Leave placeholders out: set while reading a layout's or master's
   * decoration, whose placeholders only hold prompt text.
   */
  skipPlaceholders?: boolean;
  /**
   * Master-level `<p:clrMap>` — applied when resolving slide-level
   * `<a:schemeClr>` lookups so logical names like `bg2` route through
   * the master's translation table.
   */
  clrMap: ClrMap;
  /**
   * Theme `<a:lnStyleLst>` widths (EMU), indexed by `<a:lnRef idx> - 1`.
   * Optional; absent entries fall back to {@link styleLineWidthEmu}.
   */
  lineStyleWidths?: ReadonlyArray<number | undefined>;
  /** Theme line and effect styles behind `<a:lnRef>` / `<a:effectRef>`. Optional. */
  lineStyles?: Element[];
  effectStyles?: Element[];
  /** Theme fills behind `<a:fillRef>`. Optional; absent ⇒ its color alone. */
  fillStyles?: FillStyles;
  /** Deck palette, for paints that must be computed at parse time. Optional. */
  themeColors?: ColorScheme;
  /** Fill of the enclosing `<p:grpSp>`, which `<a:grpFill/>` refers to. */
  groupFill?: Fill;
  /** Definitions in `ppt/tableStyles.xml`. Optional; absent ⇒ built-ins only. */
  tableStyles?: TableStyleMap;
  /** Resolves the pictures of `tableStyles`, a part with its own rels. */
  tableStyleImages?: ImageParseContext;
}

/** The part of a {@link SlideParseContext} that comes from the theme. */
export function themeContext(
  part: ThemePart | undefined,
): Pick<
  SlideParseContext,
  'themeFonts' | 'scriptFonts' | 'themeColors' | 'lineStyleWidths' | 'lineStyles' | 'effectStyles' | 'fillStyles'
> {
  return {
    themeFonts: part?.theme.fonts,
    scriptFonts: part?.scriptFonts,
    themeColors: part?.theme.colors,
    lineStyleWidths: part?.lineStyleWidths,
    lineStyles: part?.lineStyles,
    effectStyles: part?.effectStyles,
    fillStyles: part?.fillStyles,
  };
}

/**
 * A shape's `<p:style>` (`<xdr:style>` in a spreadsheet drawing) resolved
 * to the colors it contributes. PowerPoint and Excel write default-styled
 * shapes with a bare `<p:spPr>`: their fill and outline (and text color, see
 * `fontRefListStyle`) live only here, as references into the theme's format
 * scheme tinted with the reference's own color.
 */
interface StyleRefs {
  /** `<a:fillRef idx ≥ 1>` fill; `undefined` for idx 0 (no fill). */
  fill?: Fill;
  /** A picture entry of the theme, behind the same `<a:fillRef>`. */
  picture?: Element;
  /** The shape's picture fill, once it is uploaded; see `parseSp`. */
  pictureFill?: PaintedColor;
  /**
   * `<a:lnRef idx ≥ 1>` color + width, and the theme's `<a:ln>` for the rest;
   * `undefined` for idx 0 (no line).
   */
  line?: { color: PaintedColor; widthEmu: number; ln?: Element };
}

/**
 * Width for `<a:lnRef idx>` when the theme's `<a:lnStyleLst>` doesn't say:
 * `6350 × idx` EMU reproduces the Office 2013+ default theme exactly
 * (0.5 pt / 1 pt / 1.5 pt — idx 2, Excel's and PowerPoint's default shape
 * outline, is 1 pt). The Office 2007 theme used wider lines (0.75 / 2 /
 * 3 pt), which only matters for decks whose theme part we can't read.
 */
export function styleLineWidthEmu(idx: number, ctx: SlideParseContext): number {
  return ctx.lineStyleWidths?.[idx - 1] ?? 6350 * idx;
}

function parseStyleRefs(host: Element, ctx: SlideParseContext): StyleRefs | undefined {
  const style = child(host, 'style');
  if (!style) return undefined;
  const refs: StyleRefs = {};
  // `idx` 0 means "no style" for fill and line, and 1000 "no fill". An entry
  // the theme lacks leaves the reference color as a solid, which is also what a
  // picture one paints on.
  const fillRef = child(style, 'fillRef');
  const fillIdx = fillRef ? (attrInt(fillRef, 'idx') ?? 0) : 0;
  if (fillRef && fillIdx >= 1 && fillIdx !== 1000) {
    const styled = styledFill(fillRef, ctx.fillStyles);
    if (!styled || !child(styled, 'noFill')) {
      refs.fill =
        (styled && parseShapeFill(styled, ctx)) ?? parseColorFromContainer(fillRef, ctx.clrMap);
      const picture = styled && child(styled, 'blipFill');
      if (picture) refs.picture = picture;
    }
  }
  const lnRef = child(style, 'lnRef');
  const lnIdx = lnRef ? (attrInt(lnRef, 'idx') ?? 0) : 0;
  const lnColor = lnRef && lnIdx >= 1 ? parseColorFromContainer(lnRef, ctx.clrMap) : undefined;
  const ln = lnColor && styledEntry(lnRef, ctx.lineStyles);
  if (lnColor && !(ln && child(ln, 'noFill'))) {
    const color = (ln && hasFillElement(ln) && parsePaintedColor(ln, ctx)) || lnColor;
    refs.line = { color, widthEmu: styleLineWidthEmu(lnIdx, ctx), ln };
  }
  return refs;
}

/** `<a:spPr>` / `<a:ln>` fill children — any of them overrides a style ref. */
const FILL_ELEMENTS = ['noFill', 'solidFill', 'gradFill', 'pattFill', 'blipFill', 'grpFill'];

export function hasFillElement(parent: Element): boolean {
  return FILL_ELEMENTS.some((name) => child(parent, name) !== undefined);
}

/**
 * Walk a `<p:spTree>` (or `<p:grpSp>` children) in two passes:
 *   Pass 1: assign element ids to every shape so connectors can resolve
 *           attached endpoints regardless of source order.
 *   Pass 2: parse each child, preserving `<p:grpSp>` as `GroupElement`.
 *
 * Each `<p:grpSp>` becomes a `GroupElement` whose frame is the
 * rotation-aware AABB of its children's world frames (matching the
 * invariant used by `MemSlidesStore.group()` / `YorkieSlidesStore.group()`).
 * Children are stored in group-local coordinates relative to the AABB
 * origin: `child.local = { ...child.world, x: child.world.x - aabb.x,
 * y: child.world.y - aabb.y }`.
 *
 * This correctly handles cases where `<a:chOff>` ≠ `<a:off>` (the old
 * `<a:ext>` approach left children rendering outside the handle), and
 * ensures the selection handle tightly bounds visible content regardless
 * of child rotation.
 */
export async function parseSpTree(
  spTree: Element,
  ctx: SlideParseContext,
  transform: GroupTransform = IDENTITY_TRANSFORM,
): Promise<SlideElement[]> {
  // Pass 1: id assignment for `<p:sp>` / `<p:pic>` / `<p:cxnSp>`,
  // recursing through `<p:grpSp>` so nested ids land in the same map
  // and connectors can resolve attached endpoints regardless of depth.
  preassignIds(spTree, ctx.idMap, ctx.shapeKindByPptxId);

  // Pass 2: parse each child element, preserving groups as GroupElement.
  return parseSpTreeChildren(spTree, ctx, transform);
}

/** `cNvPr` of a shape-tree node (`<p:nvSpPr>`, `<p:nvPicPr>`, …). */
function cNvPrOf(el: Element): Element | undefined {
  for (let i = 0; i < el.childNodes.length; i++) {
    const n = el.childNodes[i];
    if (n.nodeType !== 1) continue;
    const c = n as Element;
    const cNvPr = c.localName.startsWith('nv') ? child(c, 'cNvPr') : undefined;
    if (cNvPr) return cNvPr;
  }
  return undefined;
}

/**
 * The shape nodes to draw under `parent`, in z-order: `hidden="1"` ones left
 * out and each `<mc:AlternateContent>` replaced by the branch we can draw.
 * Every walk of the tree goes through here, so a connector never attaches to
 * a shape that was not imported.
 */
function shapeNodes(parent: Element): Element[] {
  const out: Element[] = [];
  for (let i = 0; i < parent.childNodes.length; i++) {
    const n = parent.childNodes[i];
    if (n.nodeType !== 1) continue;
    const el = n as Element;
    if (el.localName === 'AlternateContent') {
      const branch = pickAlternate(el);
      if (branch) out.push(...shapeNodes(branch));
      continue;
    }
    const cNvPr = cNvPrOf(el);
    if (cNvPr && attrBool(cNvPr, 'hidden') === true) continue;
    out.push(el);
  }
  return out;
}

const SHAPE_NODES = new Set(['sp', 'pic', 'cxnSp', 'grpSp', 'graphicFrame', 'AlternateContent']);

/**
 * The first `<mc:Choice>` we can draw, else `<mc:Fallback>`. Judged by the
 * content rather than by `Requires`: a namespace there usually covers only an
 * attribute we ignore, while what we cannot draw (ink, equations, SmartArt
 * and 2014 charts) always comes with a drawable fallback.
 */
function pickAlternate(alt: Element): Element | undefined {
  const drawable = (branch: Element): boolean => {
    let shapes = 0;
    for (const el of children(branch)) {
      if (!SHAPE_NODES.has(el.localName)) return false;
      if (descendant(el, 'oMath') || descendant(el, 'contentPart')) return false;
      const uri = descendant(el, 'graphicData')?.getAttribute('uri');
      if (uri && uri !== CHART_URI && !descendant(el, 'tbl')) return false;
      shapes++;
    }
    return shapes > 0;
  };
  const choices = children(alt, 'Choice');
  const fallback = child(alt, 'Fallback');
  return (
    choices.find(drawable) ??
    (fallback && children(fallback).length > 0 ? fallback : choices[0])
  );
}

/** The `<mc:Fallback>` beside the `<mc:Choice>` that `el` is directly in. */
function alternateFallback(el: Element): Element | undefined {
  const choice = el.parentElement;
  return choice?.localName === 'Choice' && choice.parentElement
    ? child(choice.parentElement, 'Fallback')
    : undefined;
}

const CHARTEX_URI = 'http://schemas.microsoft.com/office/drawing/2014/chartex';

/** Whether `el` is the first shape standing in for a 2014 chart. */
function isChartexFallback(el: Element): boolean {
  const fallback = el.parentElement;
  if (fallback?.localName !== 'Fallback' || children(fallback)[0] !== el || !fallback.parentElement) return false;
  return children(fallback.parentElement, 'Choice').some(
    (choice) => descendant(choice, 'graphicData')?.getAttribute('uri') === CHARTEX_URI,
  );
}

/**
 * Parse a `<p:grpSp>` element into a `GroupElement`.
 *
 * The group's frame is set to the rotation-aware AABB of all children's
 * world frames. Children are stored in group-local coords by subtracting
 * the AABB origin: `local.x = world.x - aabb.x`, `local.y = world.y - aabb.y`.
 * Connector free endpoints are translated the same way.
 *
 * This matches the invariant used by `MemSlidesStore.group()` and
 * `YorkieSlidesStore.group()` — the selection handle always tightly bounds
 * the visible content, even when `<a:chOff>` ≠ `<a:off>` or children carry
 * their own rotation.
 *
 * Empty group fallback: if there are no children, fall back to the
 * `<a:off>/<a:ext>` frame so the group still has a sensible position.
 */
async function parseGrpSp(
  grpSp: Element,
  ctx: SlideParseContext,
  parentTransform: GroupTransform,
): Promise<GroupElement | undefined> {
  const grpSpPr = child(grpSp, 'grpSpPr');
  const xfrm = grpSpPr ? child(grpSpPr, 'xfrm') : undefined;
  if (!xfrm) return undefined;

  // Compose the full transform to produce world frames for children.
  const childWorldTransform = composeGroupTransform(parentTransform, grpSp, ctx.scale);

  // Recurse into children; they come back in world coordinates.
  const groupFill = grpSpPr ? parseShapeFill(grpSpPr, ctx) : undefined;
  const worldChildren = await parseSpTreeChildren(
    grpSp,
    { ...ctx, groupFill },
    childWorldTransform,
  );

  const effects = parseEffects(grpSpPr, ctx.scale, { clrMap: ctx.clrMap, report: ctx.report });
  // The group's rotation is in its members' frames, not in its own.
  if (effects?.shadow?.rotWithShape) effects.shadow.angle += childWorldTransform.rotation;
  if (effects?.innerShadow) effects.innerShadow.angle += childWorldTransform.rotation;

  // Fall back to <a:off>/<a:ext> for empty groups so they still have a position.
  const localFrame = parseXfrm(xfrm, ctx.scale);
  return buildGroup(
    worldChildren,
    parentTransform === IDENTITY_TRANSFORM
      ? localFrame
      : applyGroupTransform(localFrame, parentTransform),
    effects,
  );
}

/**
 * A group of elements given in world coordinates; `emptyFrame` is where it
 * stands without any.
 */
export function buildGroup(worldChildren: SlideElement[], emptyFrame: Frame, effects?: Effects): GroupElement {
  // Compute the rotation-aware AABB of all children's world frames.
  // This is the canonical group frame: tightly bounds visible content.
  const aabb = combinedBoundingBox(worldChildren.map((c) => c.frame));
  const groupWorldFrame: Frame = aabb ? { ...aabb, rotation: 0 } : emptyFrame;

  const groupId = generateId();
  const groupElement: GroupElement = {
    id: groupId,
    type: 'group',
    frame: groupWorldFrame,
    data: {
      children: [],
      // Anchor the local coordinate space at import time so that future
      // resizes scale children proportionally (OOXML chExt/ext semantics).
      refSize: aabb
        ? { w: aabb.w, h: aabb.h }
        : { w: groupWorldFrame.w, h: groupWorldFrame.h },
      ...(effects ? { effects } : {}),
    },
  };

  // Convert each child's world frame to group-local by subtracting the AABB origin.
  // Rotation and size are unchanged; only (x, y) shift by the AABB origin.
  const ox = groupWorldFrame.x;
  const oy = groupWorldFrame.y;
  const localChildren: SlideElement[] = worldChildren.map((c) =>
    worldToGroupLocal(c, ox, oy),
  );

  groupElement.data.children = localChildren;
  return groupElement;
}

/**
 * Convert a child element's world frame to group-local by subtracting the
 * AABB origin `(ox, oy)`. Rotation and size are preserved unchanged.
 * For connectors, `free` endpoint coordinates are shifted the same way.
 */
function worldToGroupLocal(
  elem: SlideElement,
  ox: number,
  oy: number,
): SlideElement {
  const localFrame = { ...elem.frame, x: elem.frame.x - ox, y: elem.frame.y - oy };
  if (elem.type === 'connector') {
    const start =
      elem.start.kind === 'free'
        ? { kind: 'free' as const, x: elem.start.x - ox, y: elem.start.y - oy }
        : elem.start;
    const end =
      elem.end.kind === 'free'
        ? { kind: 'free' as const, x: elem.end.x - ox, y: elem.end.y - oy }
        : elem.end;
    return { ...elem, frame: localFrame, start, end };
  }
  return { ...elem, frame: localFrame };
}

/**
 * Walk the immediate children of `spTree` (or a `<p:grpSp>`) without the
 * pre-assignment pass, which covers nested groups from the top-level
 * `parseSpTree` call.
 */
async function parseSpTreeChildren(
  spTree: Element,
  ctx: SlideParseContext,
  transform: GroupTransform,
): Promise<SlideElement[]> {
  const out: SlideElement[] = [];
  for (const el of shapeNodes(spTree)) {
    if (isChartexFallback(el)) ctx.report.unsupportedCharts++;
    if (el.localName === 'grpSp') {
      const group = await parseGrpSp(el, ctx, transform);
      if (!group) continue;
      setAnimTarget(el, group, ctx);
      out.push(attachLink(group, el, ctx));
      continue;
    }

    const parsed = await parseChild(el, ctx, transform);
    if (!parsed?.length) continue;
    setAnimTarget(el, parsed[0], ctx);
    for (const elem of parsed) {
      out.push(applyTransformToElement(attachLink(elem, el, ctx), transform));
    }
  }
  return out;
}

function setAnimTarget(source: Element, { id }: SlideElement, ctx: SlideParseContext): void {
  const spid = pptxIdOf(source);
  if (spid === undefined || ctx.animTargets?.has(String(spid))) return;
  ctx.animTargets?.set(String(spid), id);
}

function applyTransformToElement(
  elem: SlideElement,
  transform: GroupTransform,
): SlideElement {
  if (transform === IDENTITY_TRANSFORM) return elem;
  if (elem.type === 'connector') {
    // Connectors with `attached` endpoints inherit positions from the
    // referenced element — only the `free` corners + arrowhead frame
    // need a transform pass.
    const start =
      elem.start.kind === 'free'
        ? {
            kind: 'free' as const,
            ...applyGroupTransformToPoint(elem.start.x, elem.start.y, transform),
          }
        : elem.start;
    const end =
      elem.end.kind === 'free'
        ? {
            kind: 'free' as const,
            ...applyGroupTransformToPoint(elem.end.x, elem.end.y, transform),
          }
        : elem.end;
    return {
      ...elem,
      frame: applyGroupTransform(elem.frame, transform),
      start,
      end,
      ...mapConnectorPreset(elem, (p) => applyGroupTransformToPoint(p.x, p.y, transform)),
    };
  }
  return { ...elem, frame: applyGroupTransform(elem.frame, transform) };
}

function preassignIds(
  parent: Element,
  idMap: Map<number, string>,
  shapeKindMap: Map<number, ShapeKind>,
): void {
  for (const el of shapeNodes(parent)) {
    switch (el.localName) {
      case 'sp':
      case 'pic':
      case 'cxnSp': {
        const id = pptxIdOf(el);
        if (id != null && !idMap.has(id)) idMap.set(id, generateId());
        if (id != null && el.localName === 'sp') {
          const spPr = child(el, 'spPr');
          const prstGeom = spPr ? child(spPr, 'prstGeom') : undefined;
          const prst = prstGeom ? attr(prstGeom, 'prst') : undefined;
          const kind = prst ? prstToShapeKind(prst) : undefined;
          if (kind) shapeKindMap.set(id, kind);
        }
        break;
      }
      case 'grpSp':
        preassignIds(el, idMap, shapeKindMap);
        break;
    }
  }
}

async function parseChild(
  el: Element,
  ctx: SlideParseContext,
  transform: GroupTransform,
): Promise<SlideElement[] | undefined> {
  if (ctx.skipPlaceholders && placeholderOf(el)) return undefined;
  switch (el.localName) {
    case 'sp': {
      const sps = await parseSp(el, ctx, transform);
      if (sps.length === 0) return undefined;
      const ph = placeholderOf(el);
      const inherited = ph ? resolvePlaceholder(ph, ctx.inherit).sources.map((d) => d.spPr) : [];
      const effects = parseEffects(mergeProps([child(el, 'spPr'), ...inherited]), ctx.scale, effectContext(el, ctx));
      const alt = readAltText(el);
      if (effects || alt) attachEffectsAndAlt(sps[0], effects, alt, ctx);
      return sps;
    }
    case 'pic': {
      const spPr = child(el, 'spPr');
      const ph = placeholderOf(el);
      const frame = resolveFrame(
        spPr ? child(spPr, 'xfrm') : undefined,
        ph ? resolvePlaceholder(ph, ctx.inherit) : undefined,
        ctx.scale,
      );
      const img = await parsePic(el, imageContext(ctx, transform), frame);
      if (!img) return undefined;
      const stroke = parseShapeStroke(spPr, ctx, parseStyleRefs(el, ctx));
      if (stroke) img.data.stroke = stroke;
      const effects = parseEffects(spPr, ctx.scale, effectContext(el, ctx));
      if (effects) img.data.effects = effects;
      return [withId(img, ctx, el)];
    }
    case 'cxnSp': {
      const cxn = parseCxnSp(el, ctx);
      // A connector has no effects in the model.
      const lost = { effectsApproximated: 0 };
      const effects = parseEffects(child(el, 'spPr'), ctx.scale, { ...effectContext(el, ctx), report: lost });
      if (effects || lost.effectsApproximated) ctx.report.effectsApproximated += 1;
      return cxn ? [cxn] : undefined;
    }
    case 'graphicFrame': {
      const gd = descendant(el, 'graphicData');
      const uri = gd ? (gd.getAttribute('uri') ?? '') : '';
      if (uri === CHART_URI) {
        const fallback = alternateFallback(el);
        return parseChartFrame(el, ctx, fallback && (() => parseSpTreeChildren(fallback, ctx, IDENTITY_TRANSFORM)));
      }
      if (uri === DIAGRAM_URI) return parseDiagramFrame(el, ctx);
      if (uri === OLE_URI) return parseOleFrame(el, ctx, transform);
      if (descendant(el, 'tbl')) return parseTable(el, ctx);
      // Anything else with a `<p:graphicFrame>` wrapper (chartex/2014
      // chart extensions, media, …) has no
      // painter support yet. `parseTable` would silently return `[]`
      // for these (no `<a:tbl>` descendant) and never report it — emit
      // the same grey placeholder as an unsupported chart instead so
      // the element survives round-trip and the import summary is
      // honest about what got dropped.
      ctx.report.unsupportedCharts++;
      return [graphicFramePlaceholder(el, ctx)];
    }
    case 'grpSp':
      // Handled at the parseSpTree level (transform composition).
      return undefined;
    default:
      return undefined;
  }
}

/** Give an element the link on the `<p:cNvPr>` of the shape it came from. */
function attachLink(elem: SlideElement, el: Element, ctx: SlideParseContext): SlideElement {
  const cNvPr = cNvPrOf(el);
  const link = parseLink(cNvPr && child(cNvPr, 'hlinkClick'), {
    rels: ctx.rels,
    partPath: ctx.slidePartPath,
    report: ctx.report,
  });
  if (cNvPr && child(cNvPr, 'hlinkHover')) ctx.report.linksDropped += 1;
  if (!link) return elem;
  if (elem.type === 'connector' || elem.type === 'chart') {
    ctx.report.linksDropped += 1;
    return elem;
  }
  return { ...elem, data: { ...elem.data, link } } as SlideElement;
}

function pptxIdOf(el: Element): number | undefined {
  const cNvPr = cNvPrOf(el);
  return cNvPr ? attrInt(cNvPr, 'id') : undefined;
}

/** What {@link parseEffects} needs to know of the element `el`. */
function effectContext(el: Element, ctx: SlideParseContext): EffectContext {
  const style = child(el, 'style');
  const ref = style && child(style, 'effectRef');
  return { clrMap: ctx.clrMap, report: ctx.report, style: styledEntry(ref, ctx.effectStyles) };
}

/**
 * Attach the host `<p:sp>`'s parsed effects / alt text to the element it
 * produced. Connectors (no effects/alt in the model) and groups (no `alt`)
 * are excluded by type.
 */
function attachEffectsAndAlt(
  el: SlideElement,
  effects: Effects | undefined,
  alt: string | undefined,
  ctx: SlideParseContext,
): void {
  if (effects) {
    if (el.type === 'connector') ctx.report.effectsApproximated += 1;
    else (el.data as { effects?: Effects }).effects = effects;
  }
  if (alt && el.type !== 'connector' && el.type !== 'group') {
    (el.data as { alt?: string }).alt = alt;
  }
}

function withId(elem: SlideElement, ctx: SlideParseContext, sourceEl: Element): SlideElement {
  const pid = pptxIdOf(sourceEl);
  if (pid != null) {
    const mapped = ctx.idMap.get(pid);
    if (mapped) return { ...elem, id: mapped };
  }
  return elem;
}

async function parseSp(
  sp: Element,
  ctx: SlideParseContext,
  transform: GroupTransform,
): Promise<SlideElement[]> {
  const nvSpPr = child(sp, 'nvSpPr');
  const cNvSpPr = nvSpPr ? child(nvSpPr, 'cNvSpPr') : undefined;
  const isTextBox = cNvSpPr ? attrBool(cNvSpPr, 'txBox') === true : false;

  const txBody = child(sp, 'txBody');
  const hasText = !!txBody && hasVisibleText(txBody);
  const elementId = idForSp(sp, ctx);
  const ph = placeholderOf(sp);
  const placeholder = ph ? resolvePlaceholder(ph, ctx.inherit) : undefined;
  const placeholderRef = placeholder ? placeholderRefOf(placeholder) : undefined;

  const spPr = child(sp, 'spPr');
  const xfrm = spPr ? child(spPr, 'xfrm') : undefined;
  const frame = resolveFrame(xfrm, placeholder, ctx.scale);
  const styleRefs = parseStyleRefs(sp, ctx);
  const ownBlipFill = spPr ? child(spPr, 'blipFill') : undefined;
  const blipFill = ownBlipFill ?? (spPr && !hasFillElement(spPr) ? styleRefs?.picture : undefined);
  const context = blipFill && imageContext(ctx, transform);
  const blip =
    context &&
    (await parseBlipFill(
      blipFill,
      // A theme entry's image is a part of the theme.
      ownBlipFill ? context : { ...context, ...ctx.fillStyles?.imageCtx, worldScale: context.worldScale },
      frame,
    ));
  const pictureFill = blip && toPictureColor(blip, ownBlipFill ? undefined : styleRefs?.fill);
  const refs: StyleRefs | undefined = pictureFill
    ? { ...styleRefs, fill: pictureFill, pictureFill }
    : styleRefs;
  const textBody = (body: Element, inShape = false): Promise<TextBody> =>
    buildTextBody(body, ctx, placeholder, fontRefListStyle(sp), inShape);

  // Drop shadow / reflection (effects) and alt text are attached to every
  // element this `<p:sp>` emits by `parseChild`, which has the source
  // `<p:sp>` node and the slide clrMap in scope.

  // Text box (`txBox=1`) — a `<p:txBody>` host that usually has no
  // fill/stroke. But Google Slides exports labelled callout boxes as
  // `txBox=1` shapes carrying an explicit `<a:solidFill>` background and
  // `<a:ln>` border (e.g. the "Network Interruption" label); preserve
  // those so the box stays opaque instead of letting underlying shapes
  // (a connector line, here) show through it. The renderer paints a text
  // element's `data.fill`/`data.stroke` just like a shape's.
  if (isTextBox && txBody) {
    const fill = parseShapeFill(spPr, ctx, refs);
    const textFill = fill && toPaintedColor(fill, ctx);
    const stroke = parseShapeStroke(spPr, ctx, refs);
    return [
      buildTextElement(elementId, frame, await textBody(txBody), placeholderRef, textFill, stroke),
    ];
  }

  // Shape with `<a:blipFill>` and no text — a picture, whatever the geometry.
  // With text it stays a shape or text box whose fill paints the picture.
  // PowerPoint exports routinely build full-bleed visuals (e.g. doodle
  // template backgrounds) as `<p:sp>` wrapping `<a:custGeom>` (or
  // `<a:prstGeom prst="rect">`) + `<a:blipFill>`, which is semantically
  // equivalent to a `<p:pic>`. Treating it as an `ImageElement` preserves
  // the visible result; a non-rectangular outline becomes its `clip`.
  //
  // Without a `blip` (its upload failed) the shape still contributes whatever
  // geometry / text it has rather than vanishing.
  if (blip && !hasText && (ownBlipFill || hasOutline(spPr!))) {
    const clip = parseImageClip(spPr);
    const stroke = parseShapeStroke(spPr, ctx, refs);
    const image: ImageElement = {
      id: elementId,
      type: 'image',
      frame,
      data: { ...blip, ...(clip ? { clip } : {}), ...(stroke ? { stroke } : {}) },
    };
    return [image];
  }

  // Shape with `prstGeom` — emit a single ShapeElement. If the OOXML
  // `<p:sp>` carries a non-empty `<p:txBody>`, fold it into
  // `data.text` so the shape owns its inline text directly (matches
  // PowerPoint / Google Slides where every autoshape is a text
  // container). The renderer paints `data.text` on top of the shape's
  // fill/stroke; the editor's double-click / type-to-edit paths route
  // through `withShapeText`. Pre-shape-text-body imports used a paired
  // (`ShapeElement`, `TextElement`) layered form; the new form is one
  // element. Placeholder-bound shapes still propagate `placeholderRef`
  // — it lives on the element itself, not on the text body, so the
  // layout-slot identity transfers naturally to the shape.
  const prstGeom = spPr ? child(spPr, 'prstGeom') : undefined;
  // A line is legal as a plain `<p:sp>` too, and that is how Canva writes
  // every rule and divider. It has no area to fill, so it is a connector.
  if (prstGeom && !hasText && isLinePreset(attr(prstGeom, 'prst'))) {
    const line = parseCxnSp(sp, ctx);
    return line ? [line] : [];
  }
  if (prstGeom) {
    const shape = buildShapeElement(elementId, frame, sp, prstGeom, ctx, refs);
    if (hasText) shape.data.text = await textBody(txBody!, true);
    if (placeholderRef) shape.placeholderRef = placeholderRef;
    return [shape];
  }

  // Shape with `<a:custGeom>` — a freeform/path shape. PowerPoint exports
  // decorative blobs, doodles, and silhouettes as custom geometry; without
  // a branch here they match nothing below and are silently dropped. Emit
  // a `freeform` ShapeElement carrying the normalized vector path so the
  // fill/stroke (and any inline text) render. (custGeom that also has a
  // `<a:blipFill>` is handled by the image branch above.)
  const custGeom = spPr ? child(spPr, 'custGeom') : undefined;
  if (custGeom) {
    // Only emit when there's actual geometry. A custGeom with an empty /
    // unparseable `<a:pathLst>` has nothing to render; emitting a path-less
    // freeform would resurrect the "phantom shape" the blipFill-fallback
    // path deliberately drops (see shape-blipfill.test.ts). Shapes with a
    // real path are kept — that is the silent-loss bug this branch fixes.
    const path = parseCustGeomPath(custGeom, shapeExtent(spPr));
    if (path) {
      const shape = buildFreeformElement(elementId, frame, sp, path, ctx, refs);
      if (hasText) shape.data.text = await textBody(txBody!, true);
      if (placeholderRef) shape.placeholderRef = placeholderRef;
      return [shape];
    }
  }

  // No prstGeom but has text — treat as plain text box. A placeholder also
  // takes the fill and outline its layout or master gives it.
  if (txBody) {
    const props = mergeProps([spPr, ...(placeholder?.sources ?? []).map((d) => d.spPr)]);
    const fill = placeholder ? parseShapeFill(props, ctx, refs) : pictureFill;
    const stroke = placeholder ? parseShapeStroke(props, ctx, refs) : undefined;
    return [
      buildTextElement(
        elementId,
        frame,
        await textBody(txBody),
        placeholderRef,
        fill && toPaintedColor(fill, ctx),
        stroke,
      ),
    ];
  }

  return [];
}

/** Whether `spPr` has an outline that encloses an area. */
function hasOutline(spPr: Element): boolean {
  const prst = child(spPr, 'prstGeom');
  return prst ? !isLinePreset(attr(prst, 'prst')) : child(spPr, 'custGeom') !== undefined;
}

export function imageContext(
  ctx: SlideParseContext,
  transform: GroupTransform = IDENTITY_TRANSFORM,
): ImageParseContext {
  return {
    archive: ctx.archive,
    slidePartPath: ctx.slidePartPath,
    rels: ctx.rels,
    uploadImage: ctx.uploadImage,
    rasterizeSvg: ctx.rasterizeSvg,
    worldScale: groupScale(transform),
    scale: ctx.scale,
    report: ctx.report,
    clrMap: ctx.clrMap,
  };
}

/**
 * Returns true when `<p:txBody>` contains at least one non-empty
 * `<a:t>`. PowerPoint emits empty `<a:p><a:endParaRPr/></a:p>` on every
 * shape regardless of whether the user typed anything, and we don't
 * want to layer a blank text element on top of every plain rectangle.
 */
function hasVisibleText(txBody: Element): boolean {
  const ts = txBody.getElementsByTagName('*');
  for (let i = 0; i < ts.length; i++) {
    const el = ts[i];
    if (el.localName !== 't') continue;
    if ((el.textContent ?? '').length > 0) return true;
  }
  return false;
}

/**
 * OOXML `<p:ph type>` → our `PlaceholderType`. Tokens we don't model
 * (`ftr`, `sldNum`, `hdr`, `dt`, `pic`, `chart`, `media`, ...) return
 * `undefined`, leaving the element with no `placeholderRef`.
 */
const OOXML_PH_TO_TYPE: Record<string, PlaceholderType> = {
  title: 'title',
  ctrTitle: 'title',
  subTitle: 'subtitle',
  body: 'body',
  obj: 'body',
};

/**
 * Sizes for a placeholder whose whole cascade never says `sz` (a producer
 * that writes no `<p:txStyles>`), in points.
 */
const PLACEHOLDER_DEFAULT_FONT_SIZE: Record<PlaceholderType, number> = {
  title: 36,
  subtitle: 24,
  body: 18,
  caption: 14,
  'big-number': 96,
};

function placeholderRefOf(p: ResolvedPlaceholder): PlaceholderRef | undefined {
  const type = OOXML_PH_TO_TYPE[p.type];
  if (!type) return undefined;
  const index = Number(p.idx);
  return { type, index: Number.isFinite(index) ? index : 0 };
}

function idForSp(sp: Element, ctx: SlideParseContext): string {
  const pid = pptxIdOf(sp);
  if (pid != null) {
    const existing = ctx.idMap.get(pid);
    if (existing) return existing;
  }
  return generateId();
}

function buildTextElement(
  id: string,
  frame: SlideElement['frame'],
  body: TextBody,
  placeholderRef: PlaceholderRef | undefined,
  fill?: TextElement['data']['fill'],
  stroke?: TextElement['data']['stroke'],
): TextElement {
  return {
    id,
    type: 'text',
    frame,
    ...(placeholderRef ? { placeholderRef } : {}),
    data: {
      ...body,
      ...(fill ? { fill } : {}),
      ...(stroke ? { stroke } : {}),
    },
  };
}

/**
 * Parse a `<p:txBody>` (the OOXML element that PPTX uses for both
 * stand-alone text boxes and the text inside shapes) into a `TextBody`.
 * Shared between `buildTextElement` (text-only `<p:sp>`) and the
 * prstGeom branch of `parseSp` (shape `<p:sp>` whose `<p:txBody>` now
 * folds into `ShapeElement.data.text`).
 */
async function buildTextBody(
  txBody: Element,
  ctx: SlideParseContext,
  placeholder: ResolvedPlaceholder | undefined,
  fontRef: Element | undefined,
  inShape: boolean,
): Promise<TextBody> {
  const props = effectiveBody(txBody, placeholder);
  // OOXML's defaults differ from the renderer's (no inset on a text box, a
  // centered anchor in a shape), so an imported body spells them out.
  const verticalAnchor =
    detectVerticalAnchor(props) ?? (inShape && ctx.inherit ? 'top' : undefined);
  const inset =
    detectBodyInset(props, ctx.scale) ?? (ctx.inherit ? defaultBodyInset(ctx.scale) : undefined);
  const type = placeholder && OOXML_PH_TO_TYPE[placeholder.type];
  const inherited = textInheritance(ctx, placeholder);
  const bullets: PendingBullets = [];
  const blocks = parseTextBody(txBody, {
    bullets,
    rels: ctx.rels,
    report: ctx.report,
    clrMap: ctx.clrMap,
    ...inherited,
    ...(type ? { defaultFontSize: PLACEHOLDER_DEFAULT_FONT_SIZE[type] } : {}),
    listStyles: [...(fontRef ? [fontRef] : []), ...inherited.listStyles],
  });
  // PowerPoint paints no space above a body's first paragraph. Only an
  // inherited one is dropped: one the paragraph sets may come from our own
  // export of a deck where it does show.
  const firstP = child(txBody, 'p');
  const firstPPr = firstP && child(firstP, 'pPr');
  if (ctx.inherit && !(firstPPr && child(firstPPr, 'spcBef'))) blocks[0].style.marginTop = 0;
  await placeBulletPictures(bullets, ctx);
  const bodyPr = child(props, 'bodyPr');
  const warp = bodyPr && child(bodyPr, 'prstTxWarp');
  if (warp && attr(warp, 'prst') !== 'textNoShape') ctx.report.textApproximated += 1;
  const direction = bodyPr && mapTextDirection(attr(bodyPr, 'vert'));
  const wrap = detectTextWrap(props);
  return {
    ...(direction ? { direction } : {}),
    ...(wrap ? { wrap } : {}),
    ...detectTextPlacement(props, ctx.scale.sx),
    autofit: detectAutofitMode(props),
    ...(verticalAnchor !== undefined ? { verticalAnchor } : {}),
    ...(inset !== undefined ? { inset } : {}),
    blocks,
  };
}

function buildShapeElement(
  id: string,
  frame: SlideElement['frame'],
  sp: Element,
  prstGeom: Element,
  ctx: SlideParseContext,
  refs: StyleRefs | undefined,
): ShapeElement {
  const prst = attr(prstGeom, 'prst') ?? 'rect';
  const known = prstToShapeKind(prst);
  if (!known) ctx.report.unknownShapes += 1;
  const kind = known ?? 'rect';

  const adjustments = parseAdjustments(prstGeom, kind);

  const spPr = child(sp, 'spPr');
  const fill = parseShapeFill(spPr, ctx, refs);
  const stroke = parseShapeStroke(spPr, ctx, refs);
  const arrowheads = stroke && OPEN_KIND_ENDS.has(kind) ? parseLineEnds(spPr) : undefined;

  return {
    id,
    type: 'shape',
    frame,
    data: {
      kind,
      ...(adjustments ? { adjustments } : {}),
      ...(fill ? { fill } : {}),
      ...(stroke ? { stroke } : {}),
      ...(arrowheads ? { arrowheads } : {}),
    },
  };
}

function buildFreeformElement(
  id: string,
  frame: SlideElement['frame'],
  sp: Element,
  path: FreeformPath,
  ctx: SlideParseContext,
  refs: StyleRefs | undefined,
): ShapeElement {
  const spPr = child(sp, 'spPr');
  const fill = parseShapeFill(spPr, ctx, refs);
  const stroke = parseShapeStroke(spPr, ctx, refs);

  const loose = freeformParts(path).some((p) => p.stroke && freeformSubpaths(p.commands).some((sub) => !sub.closed));
  const arrowheads = stroke && loose ? parseLineEnds(spPr) : undefined;

  return {
    id,
    type: 'shape',
    frame,
    data: {
      kind: 'freeform',
      path,
      ...(fill ? { fill } : {}),
      ...(stroke ? { stroke } : {}),
      ...(arrowheads ? { arrowheads } : {}),
    },
  };
}

/**
 * Line-end arrowheads live on `<a:ln>` (`<a:headEnd>`/`<a:tailEnd>`),
 * exactly like connectors. PowerPoint exports arrowed curves as freeform
 * `<p:sp>` custGeom and puts them on arcs and brackets too: on both ends of
 * every subpath that is not closed.
 */
function parseLineEnds(spPr: Element | undefined): ShapeElement['data']['arrowheads'] {
  const ln = spPr && child(spPr, 'ln');
  const start = ln && parseArrowhead(child(ln, 'headEnd'));
  const end = ln && parseArrowhead(child(ln, 'tailEnd'));
  return start || end ? { ...(start ? { start } : {}), ...(end ? { end } : {}) } : undefined;
}

export function parseShapeFill(
  spPr: Element | undefined,
  ctx: SlideParseContext,
  refs?: StyleRefs,
): ShapeElement['data']['fill'] {
  // No fill element at all ⇒ the `<p:style><a:fillRef>` decides (an
  // explicit `<a:noFill/>` therefore still wins over the style).
  if (!spPr || !hasFillElement(spPr)) return refs?.fill;
  const solid = child(spPr, 'solidFill');
  if (solid) return parseColorFromContainer(solid, ctx.clrMap);
  const grad = child(spPr, 'gradFill');
  if (grad) {
    const gradient = parseGradientFill(grad, ctx.clrMap);
    // A path gradient goes on its average color: a client that knows only
    // linear ones would paint it sideways.
    return gradient && gradient.type !== 'linear' ? toPaintedColor(gradient, ctx) : gradient;
  }
  const patt = child(spPr, 'pattFill');
  if (patt) {
    const color = parsePatternFill(patt, ctx.clrMap, ctx.themeColors);
    if (!color.paint) ctx.report.paintsApproximated += 1;
    return color;
  }
  if (child(spPr, 'grpFill')) return ctx.groupFill;
  return child(spPr, 'blipFill') ? refs?.pictureFill : undefined;
}

/** What a client that does not know picture fills paints in place of one. */
const UNKNOWN_PICTURE: ThemeColor = { kind: 'srgb', value: '#A6A6A6' };

/** A picture as a {@link PaintedColor}, on the theme's color for it if any. */
function toPictureColor(picture: Picture, base?: Fill): PaintedColor {
  return {
    ...(base ? representativeColor(base) : UNKNOWN_PICTURE),
    paint: { kind: 'picture', ...picture },
  };
}

const PATH_GRADIENTS = new Map<string | undefined, GradientFill['type']>([['circle', 'radial'], ['shape', 'shape']]);

/**
 * Parse an OOXML `<a:gradFill>` into a {@link GradientFill}. Reads
 * `<a:gsLst><a:gs pos>` stops (pos in 1000ths-of-a-percent → 0..1) and
 * either `<a:lin ang>` (60000ths-of-a-degree → radians) or `<a:path>`.
 * Returns undefined when there are no usable stops.
 */
export function parseGradientFill(grad: Element, clrMap: ClrMap): GradientFill | undefined {
  const gsLst = child(grad, 'gsLst');
  if (!gsLst) return undefined;
  const stops: GradientStop[] = [];
  for (const gs of children(gsLst, 'gs')) {
    const color = parseColorFromContainer(gs, clrMap);
    // A stop whose color can't be resolved (e.g. a `<a:schemeClr val="phClr">`
    // placeholder that only style-matrix gradients use) is skipped. If that
    // leaves fewer than two usable stops, the renderer and PPTX exporter both
    // degrade the gradient to its representative solid rather than break.
    if (!color) continue;
    // `pos` is 1000ths of a percent (0..100000). Absent ⇒ 0.
    const pos = (attrInt(gs, 'pos') ?? 0) / 100_000;
    stops.push({ pos: Math.max(0, Math.min(1, pos)), color });
  }
  if (stops.length === 0) return undefined;
  const path = child(grad, 'path');
  if (path) {
    return {
      kind: 'gradient',
      type: PATH_GRADIENTS.get(attr(path, 'path')) ?? 'rect',
      angle: 0,
      ...parseFillToRect(child(path, 'fillToRect')),
      stops,
    };
  }
  // `<a:lin ang>` is 60000ths of a degree, clockwise from 3 o'clock.
  // Absent (common in exported decks) ⇒ default top→bottom (90°), the
  // usual PowerPoint linear default.
  const lin = child(grad, 'lin');
  const angDeg = lin ? (attrInt(lin, 'ang') ?? 0) / 60_000 : 90;
  return { kind: 'gradient', type: 'linear', angle: (angDeg * Math.PI) / 180, stops };
}

/**
 * `<a:fillToRect>`, the box a path gradient starts from, as insets of the
 * shape's own box. Absent or without insets it means the center.
 */
function parseFillToRect(rect: Element | undefined): Pick<GradientFill, 'center' | 'size'> {
  const [l, t, r, b] = ['l', 't', 'r', 'b'].map((k) => ((rect && attrInt(rect, k)) ?? 0) / 100_000);
  const w = Math.max(0, 1 - l - r);
  const h = Math.max(0, 1 - t - b);
  const center = { x: (1 + l - r) / 2, y: (1 + t - b) / 2 };
  // Rounded off, so that `1 - 0.9 - 0.1` is a point.
  const point = (w < 1e-6 && h < 1e-6) || (w === 1 && h === 1);
  return point ? { center } : { center, size: { w, h } };
}

/**
 * A gradient as a {@link PaintedColor}, for every slot but a shape's fill: the
 * gradient on its average color. One stop is just a color.
 */
export function toPaintedColor(
  fill: Fill,
  ctx: { themeColors?: ColorScheme },
): PaintedColor {
  if (fill.kind !== 'gradient') return fill;
  const color = averageColor(fill, ctx.themeColors);
  return fill.stops.length > 1 ? { ...color, paint: fill } : color;
}

/**
 * The solid, gradient or pattern fill under `host` (`<a:ln>`, `<a:tcPr>`, a
 * table style's `<a:fill>`). Counts the ones that only keep a color.
 */
export function parsePaintedColor(host: Element, ctx: SlideParseContext): PaintedColor | undefined {
  const solid = child(host, 'solidFill');
  if (solid) return parseColorFromContainer(solid, ctx.clrMap);
  const grad = child(host, 'gradFill');
  const patt = child(host, 'pattFill');
  const gradient = grad && parseGradientFill(grad, ctx.clrMap);
  const color = gradient
    ? toPaintedColor(gradient, ctx)
    : patt && parsePatternFill(patt, ctx.clrMap, ctx.themeColors);
  if (color && !color.paint) ctx.report.paintsApproximated += 1;
  return color;
}

/**
 * The fill of a table cell under `host`: {@link parsePaintedColor} or a
 * picture. `images` resolves the pictures of the part `host` is in, `frame` is
 * the cell, and `ref` is the color of the reference `host` stands for.
 */
export async function parseCellFill(
  host: Element,
  ctx: SlideParseContext,
  images: ImageParseContext,
  frame?: { w: number; h: number },
  ref?: ThemeColor,
): Promise<PaintedColor | undefined> {
  const blipFill = child(host, 'blipFill');
  if (!blipFill) return parsePaintedColor(host, ctx);
  const picture = await parseBlipFill(blipFill, { ...images, clrMap: ctx.clrMap }, frame);
  return picture ? toPictureColor(picture, ref) : ref;
}

/**
 * `<a:prstDash>` or `<a:custDash>` of a line. Absent, `val="solid"` or an unknown value leave
 * the key off: the exporter writes nothing for a continuous line, so
 * recording `'solid'` would not survive a round trip.
 */
export function parseDash(ln: Element): { dash?: StrokeDash; dashes?: number[] } {
  const custDash = child(ln, 'custDash');
  if (custDash) {
    // Lengths are 1000ths of a percent of the line width, or `800%`.
    const percent = (el: Element, name: string) => {
      const v = attr(el, name);
      return v?.endsWith('%') ? parseFloat(v) / 100 : Number(v) / 100_000;
    };
    const dashes = readDashes(children(custDash, 'ds').flatMap((ds) => [percent(ds, 'd'), percent(ds, 'sp')]));
    return dashes ? { dash: 'custom', dashes } : {};
  }
  const prstDash = child(ln, 'prstDash');
  const dash = prstDash ? attr(prstDash, 'val') : undefined;
  return isPresetDash(dash) ? { dash } : {};
}

/** `<a:ln>` → {@link ShapeStroke}. */
export function parseShapeStroke(
  spPr: Element | undefined,
  ctx: SlideParseContext,
  refs?: StyleRefs,
): ShapeStroke | undefined {
  const ln = spPr ? child(spPr, 'ln') : undefined;
  // What an `<a:ln>` leaves out (or all of it) comes from `<p:style><a:lnRef>`.
  const styleLine = refs?.line;
  const ownFill = !!ln && hasFillElement(ln);
  const color = ownFill ? parsePaintedColor(ln, ctx) : styleLine?.color;
  if (!color) return undefined;
  const levels = [ln, styleLine?.ln].filter((l): l is Element => !!l);
  const get = (name: string) => levels.map((l) => attr(l, name)).find((v) => v !== undefined);
  // `<a:ln w>` is in EMU. Scale with the deck rather than a fixed
  // 96 dpi so strokes stay proportional to scaled frame coordinates
  // for both standard 16:9 (10″×5.625″) and widescreen decks.
  const w = (ln ? attrInt(ln, 'w') : undefined) ?? styleLine?.widthEmu;
  const stroke: ShapeStroke = { color, width: w != null ? emuToStrokePx(w, ctx.scale) : 1 };
  const dashed = levels.find((l) => child(l, 'prstDash') || child(l, 'custDash'));
  if (dashed) Object.assign(stroke, parseDash(dashed));
  const cap = get('cap');
  if (cap === 'rnd') stroke.cap = 'round';
  else if (cap === 'sq') stroke.cap = 'square';
  const joined = levels.find((l) => child(l, 'round') || child(l, 'miter') || child(l, 'bevel'));
  if (joined && child(joined, 'miter')) stroke.join = 'miter';
  else if (joined && child(joined, 'bevel')) stroke.join = 'bevel';
  const compound = COMPOUND_LINES.get(get('cmpd') ?? '');
  if (compound) stroke.compound = compound;
  if (get('algn') === 'in') stroke.align = 'inside';
  return stroke;
}

export const COMPOUND_LINES = new Map<string, ShapeStroke['compound']>([
  ['dbl', 'double'],
  ['thickThin', 'thickThin'],
  ['thinThick', 'thinThick'],
  ['tri', 'triple'],
]);

/** Presets that draw an open line: `line` and the connector family. */
function isLinePreset(prst: string | undefined): boolean {
  return prst === 'line' || /^(straight|bent|curved)Connector\d$/.test(prst ?? '');
}

/** Parse a `<p:cxnSp>`, or a `<p:sp>` whose preset is a line. */
function parseCxnSp(cxn: Element, ctx: SlideParseContext): ConnectorElement | undefined {
  const elementId = idForSp(cxn, ctx);
  const spPr = child(cxn, 'spPr');
  const xfrm = spPr ? child(spPr, 'xfrm') : undefined;
  const frame = parseXfrm(xfrm, ctx.scale);
  const flipH = xfrm ? attrBool(xfrm, 'flipH') === true : false;
  const flipV = xfrm ? attrBool(xfrm, 'flipV') === true : false;

  const prstGeom = spPr ? child(spPr, 'prstGeom') : undefined;
  const prst = prstGeom ? attr(prstGeom, 'prst') ?? '' : '';
  const routing: ConnectorRouting = prst.startsWith('curved')
    ? 'curved'
    : prst.startsWith('bent')
      ? 'elbow'
      : 'straight';

  const nvCxnSpPr = child(cxn, 'nvCxnSpPr');
  const cNvCxnSpPr = nvCxnSpPr ? child(nvCxnSpPr, 'cNvCxnSpPr') : undefined;
  const stCxn = cNvCxnSpPr ? child(cNvCxnSpPr, 'stCxn') : undefined;
  const endCxn = cNvCxnSpPr ? child(cNvCxnSpPr, 'endCxn') : undefined;

  const start = resolveEndpoint(stCxn, frame, 'start', ctx, flipH, flipV);
  const end = resolveEndpoint(endCxn, frame, 'end', ctx, flipH, flipV);
  const preset = connectorPreset(prst, prstGeom, frame);

  const ln = spPr ? child(spPr, 'ln') : undefined;
  const stroke = parseShapeStroke(spPr, ctx, parseStyleRefs(cxn, ctx));
  if (stroke?.compound) ctx.report.linesApproximated += 1;
  if (stroke) stroke.color = orientPaint(stroke.color, { flipH, flipV, rotation: frame.rotation });
  const arrowheads = ln
    ? {
        start: parseArrowhead(child(ln, 'headEnd')),
        end: parseArrowhead(child(ln, 'tailEnd')),
      }
    : {};

  const connector: ConnectorElement = {
    id: elementId,
    type: 'connector',
    frame,
    routing,
    start,
    end,
    arrowheads,
    ...(stroke ? { stroke } : {}),
    ...(preset ? { preset } : {}),
  };
  if (preset) {
    // The path leaves the file's box and is already turned, so the cached
    // frame is its bounds, taken where the file drew it.
    const corner = (which: 'start' | 'end') => frameCornerEndpoint(frame, which, flipH, flipV);
    connector.frame = computeConnectorFrame({ ...connector, start: corner('start'), end: corner('end') }, new Map());
  }
  return connector;
}

/** The geometry of `bentConnectorN` / `curvedConnectorN` in its `<a:xfrm>`. */
function connectorPreset(prst: string, geom: Element | undefined, frame: Frame): ConnectorPreset | undefined {
  const bends = Number(/^(?:bent|curved)Connector([2-5])$/.exec(prst)?.[1]) as ConnectorPreset['bends'];
  if (!bends) return undefined;
  const avLst = geom && child(geom, 'avLst');
  const adj: number[] = [];
  for (const gd of avLst ? children(avLst, 'gd') : []) {
    // By name: a file may write only `adj3`.
    const i = Number(/^adj([1-3])$/.exec(attr(gd, 'name') ?? '')?.[1]) - 1;
    const v = /^val\s+(-?\d+(?:\.\d+)?)/.exec(attr(gd, 'fmla') ?? '')?.[1];
    if (i < bends - 2 && v !== undefined) adj[i] = Number(v);
  }
  const at = (which: 'start' | 'end') =>
    frameCornerEndpoint(frame, which, !!frame.flipH, !!frame.flipV) as Extract<Endpoint, { kind: 'free' }>;
  const [a, b] = [at('start'), at('end')];
  return {
    bends,
    ...(adj.length > 0 ? { adj: Array.from(adj, (v) => v ?? 50000) } : {}),
    ...(frame.rotation ? { angle: frame.rotation } : {}),
    span: { x: b.x - a.x, y: b.y - a.y },
  };
}

function resolveEndpoint(
  cxn: Element | undefined,
  frame: SlideElement['frame'],
  which: 'start' | 'end',
  ctx: SlideParseContext,
  flipH: boolean,
  flipV: boolean,
): Endpoint {
  if (cxn) {
    const idAttr = attrInt(cxn, 'id');
    const idxAttr = attrInt(cxn, 'idx');
    if (idAttr != null) {
      const mapped = ctx.idMap.get(idAttr);
      if (mapped) {
        const targetKind = ctx.shapeKindByPptxId.get(idAttr);
        return {
          kind: 'attached',
          elementId: mapped,
          siteIndex: presetSiteIndex(idxAttr ?? 0, targetKind),
        };
      }
    }
  }
  return frameCornerEndpoint(frame, which, flipH, flipV);
}

/**
 * The free endpoint a connector with no (resolvable) attachment draws from.
 * The default `straightConnector1` routes the box top-left → bottom-right;
 * `start` is the top-left corner, `end` the bottom-right. `flipH`/`flipV`/
 * `rot` then transform those corners about the frame centre. Connectors
 * paint in world coordinates with no per-element frame transform (see
 * `connector-renderer.ts`), so the flip AND rotation must be baked into
 * the resolved endpoints here. We mirror first, then rotate, matching
 * OOXML `<a:xfrm>` and `element-renderer`'s rotate-then-scale order
 * (a point flows flip → rotate → translate). Without the rotation a
 * connector with both `flipH` and `rot=180°` — where the two cancel on
 * a horizontal line — resolves its endpoints (and thus its arrowhead)
 * to the wrong side.
 */
export function frameCornerEndpoint(
  frame: Frame,
  which: 'start' | 'end',
  flipH: boolean,
  flipV: boolean,
): Endpoint {
  const cx = frame.x + frame.w / 2;
  const cy = frame.y + frame.h / 2;
  // Local corner relative to centre before any transform.
  let lx = (which === 'start' ? -frame.w : frame.w) / 2;
  let ly = (which === 'start' ? -frame.h : frame.h) / 2;
  if (flipH) lx = -lx;
  if (flipV) ly = -ly;
  const rot = frame.rotation ?? 0;
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  return { kind: 'free', x: cx + lx * cos - ly * sin, y: cy + lx * sin + ly * cos };
}

const OOXML_ARROW_TO_KIND: Record<string, ArrowheadKind> = {
  triangle: 'triangle',
  arrow: 'triangle-open',
  stealth: 'triangle',
  diamond: 'diamond',
  oval: 'circle',
};

function parseArrowhead(end: Element | undefined): ArrowheadStyle | undefined {
  if (!end) return undefined;
  const type = attr(end, 'type');
  if (!type || type === 'none') return undefined;
  const kind = OOXML_ARROW_TO_KIND[type];
  if (!kind) return undefined;
  const size = (name: string): ArrowheadStyle['size'] => {
    const v = attr(end, name);
    return v === 'sm' || v === 'lg' ? v : 'md';
  };
  return { kind, size: size('len'), width: size('w'), ...(type === 'stealth' ? { stealth: true } : {}) };
}

// Re-export the shared parser for slide.ts so a one-time test fixture can
// build a sample <p:sld> via parseXml and exercise parseSpTree directly.
export { parseXml, NS };
