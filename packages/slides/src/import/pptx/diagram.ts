import type { Element as SlideElement } from '../../model/element';
import { presetTextRect } from '../../view/canvas/shapes/preset';
import { graphicFramePlaceholder } from './chart';
import { parseXfrm, prstToShapeKind } from './geometry';
import { IDENTITY_TRANSFORM } from './group';
import { parseAdjustments } from './image-clip';
import { parseRels, relsPathFor, resolveRelsTarget, type PptxRel } from './rels';
import { buildGroup, hasFillElement, parseSpTree, type SlideParseContext } from './shape';
import { uploadSounds } from './sounds';
import { attr, attrInt, child, children, descendant, NS, parseXml } from './xml';

export const DIAGRAM_URI = 'http://schemas.openxmlformats.org/drawingml/2006/diagram';

/**
 * Parse a SmartArt `<p:graphicFrame>` as an ordinary group. Since 2010
 * PowerPoint saves the shapes it laid out as a drawing part ([MS-ODRAWXML]
 * 2.4), which we prefer; without one we lay it out ourselves from the content
 * and the rules in its other parts. A file we can do neither with keeps a box.
 */
export async function parseDiagramFrame(
  graphicFrame: Element,
  ctx: SlideParseContext,
): Promise<SlideElement[]> {
  try {
    const group = (await drawingGroup(graphicFrame, ctx)) ?? (await laidOutGroup(graphicFrame, ctx));
    if (group) return [group];
  } catch (err) {
    console.warn('pptx import: could not read a SmartArt drawing:', err);
  }
  ctx.report.smartArtPlaceholders += 1;
  return [graphicFramePlaceholder(graphicFrame, ctx)];
}

async function readXml(path: string, ctx: SlideParseContext): Promise<Element | undefined> {
  const text = await ctx.archive.readText(path);
  return text ? parseXml(text).documentElement : undefined;
}

/** The part `<dgm:relIds>` names: `dm`, `lo`, `qs` or `cs`. */
function partPath(graphicFrame: Element, ctx: SlideParseContext, name: string): string | undefined {
  const ids = descendant(graphicFrame, 'relIds');
  const rel = ctx.rels.get(ids?.getAttributeNS(NS.R, name) || ids?.getAttribute(`r:${name}`) || '');
  return rel && resolveRelsTarget(ctx.slidePartPath, rel.target);
}

async function laidOutGroup(graphicFrame: Element, ctx: SlideParseContext): Promise<SlideElement | undefined> {
  const [path, ...others] = ['dm', 'lo', 'cs', 'qs'].map((name) => partPath(graphicFrame, ctx, name));
  const [data, layout, colors, style] = await Promise.all([path, ...others].map((p) => (p ? readXml(p, ctx) : undefined)));
  const ext = child(graphicFrame, 'xfrm') && child(child(graphicFrame, 'xfrm')!, 'ext');
  if (!path || !data || !layout || !ext) return undefined;
  // Loaded only by the decks that need it.
  const { layOutSmartArt } = await import('./rare');
  const { tree, approximate } = layOutSmartArt({ data, layout, colors, style }, attrInt(ext, 'cx') ?? 0, attrInt(ext, 'cy') ?? 0);
  const group = await groupOf(tree, path, data, graphicFrame, ctx);
  if (group && approximate) ctx.report.smartArtApproximated += 1;
  return group;
}

async function drawingGroup(
  graphicFrame: Element,
  ctx: SlideParseContext,
): Promise<SlideElement | undefined> {
  const dataPath = partPath(graphicFrame, ctx, 'dm');
  const data = dataPath ? await readXml(dataPath, ctx) : undefined;
  // The data names its drawing by a relationship of the slide.
  const relId = data && descendant(data, 'dataModelExt')?.getAttribute('relId');
  // Without the name it is clear only when the slide has a single diagram.
  const only = (type: string): PptxRel | undefined => {
    const found = [...ctx.rels.values()].filter((r) => r.type === type);
    return found.length === 1 ? found[0] : undefined;
  };
  const rel = (relId && ctx.rels.get(relId)) || (only('diagramData') && only('diagramDrawing'));
  if (!rel) return undefined;

  const path = resolveRelsTarget(ctx.slidePartPath, rel.target);
  const drawing = await readXml(path, ctx);
  const spTree = drawing && descendant(drawing, 'spTree');
  return spTree && groupOf(spTree, path, data, graphicFrame, ctx);
}

/** Import a tree of shapes that lives in the part `path`. */
async function groupOf(
  spTree: Element,
  path: string,
  data: Element | undefined,
  graphicFrame: Element,
  ctx: SlideParseContext,
): Promise<SlideElement | undefined> {
  const frame = parseXfrm(child(graphicFrame, 'xfrm'), ctx.scale);
  prepare(spTree, data, graphicFrame);

  const relsXml = await ctx.archive.readText(relsPathFor(path));
  const part = { ...ctx, slidePartPath: path, rels: relsXml ? parseRels(relsXml) : new Map<string, PptxRel>() };
  await uploadSounds(spTree, part);
  const shapes = await parseSpTree(
    spTree,
    {
      ...part,
      animTargets: undefined,
      groupFill: undefined,
    },
    { ...IDENTITY_TRANSFORM, tx: frame.x, ty: frame.y },
  );
  return shapes.length > 0 ? buildGroup(shapes, frame) : undefined;
}

/** Make the part's tree one `parseSpTree` reads like a slide's. */
function prepare(
  spTree: Element,
  data: Element | undefined,
  graphicFrame: Element,
): void {
  const all = Array.from(spTree.getElementsByTagName('*'));
  let id = 0;
  for (const el of all) {
    // The schema has shapes only; a frame could name this very part again.
    if (el.localName === 'graphicFrame') el.parentNode?.removeChild(el);
    // Every shape has id 0.
    if (el.localName === 'cNvPr') el.setAttribute('id', String(++id));
  }
  for (const sp of all) {
    if (sp.localName === 'sp') placeText(sp, id);
  }
  const background = data && backgroundShape(data, graphicFrame);
  if (background) spTree.insertBefore(spTree.ownerDocument.importNode(background, true), children(spTree, 'sp')[0] ?? null);
}

/** Insets of `<a:bodyPr>`, by side, and their defaults (21.1.2.1.1). */
const INSETS = { lIns: 91440, tIns: 45720, rIns: 91440, bIns: 45720 } as const;

/**
 * `<dsp:txXfrm>` gives the text a box of its own, turned relative to the
 * shape. One not turned is the shape's text box with other insets; for any
 * other the text becomes a shape of its own.
 */
function placeText(sp: Element, idOffset: number): void {
  const box = child(sp, 'txXfrm');
  const txBody = child(sp, 'txBody');
  const spPr = child(sp, 'spPr');
  const xfrm = spPr && child(spPr, 'xfrm');
  if (!box || !txBody || !spPr || !xfrm || !(txBody.textContent ?? '').trim()) return;

  const emu = { sx: 1, sy: 1 };
  const [shape, text] = [parseXfrm(xfrm, emu), parseXfrm(box, emu)];
  const doc = sp.ownerDocument;
  const turned = Math.abs(text.rotation) > 1e-3;
  const bodyPr = child(txBody, 'bodyPr');
  if (!turned && !shape.flipH && !shape.flipV && bodyPr) {
    const geometry = child(spPr, 'prstGeom');
    const kind = geometry && prstToShapeKind(attr(geometry, 'prst') ?? '');
    const rect = presetTextRect(kind ?? 'rect', shape, geometry && kind && parseAdjustments(geometry, kind));
    // Both turn about their own center, so compare in the shape's axes.
    const [cos, sin] = [Math.cos(-shape.rotation), Math.sin(-shape.rotation)];
    const dx = text.x + text.w / 2 - (shape.x + shape.w / 2);
    const dy = text.y + text.h / 2 - (shape.y + shape.h / 2);
    const x = shape.w / 2 + dx * cos - dy * sin - text.w / 2;
    const y = shape.h / 2 + dx * sin + dy * cos - text.h / 2;
    const gaps = {
      lIns: x - rect.l,
      tIns: y - rect.t,
      rIns: rect.r - x - text.w,
      bIns: rect.b - y - text.h,
    };
    for (const side of Object.keys(gaps) as Array<keyof typeof gaps>) {
      const own = attrInt(bodyPr, side) ?? INSETS[side];
      bodyPr.setAttribute(side, String(Math.round(own + gaps[side])));
    }
    return;
  }

  const clone = sp.cloneNode(true) as Element;
  clone.removeChild(child(clone, 'spPr')!);
  const props = doc.createElementNS(NS.A, 'a:spPr');
  const own = doc.createElementNS(NS.A, 'a:xfrm');
  const rot = (attrInt(xfrm, 'rot') ?? 0) + (attrInt(box, 'rot') ?? 0);
  if (rot) own.setAttribute('rot', String(rot));
  for (const name of ['flipH', 'flipV']) {
    const value = attr(box, name);
    if (value !== undefined) own.setAttribute(name, value);
  }
  for (const el of children(box)) own.appendChild(el.cloneNode(true));
  props.appendChild(own);
  props.appendChild(doc.createElementNS(NS.A, 'a:noFill'));
  const line = props.appendChild(doc.createElementNS(NS.A, 'a:ln'));
  line.appendChild(doc.createElementNS(NS.A, 'a:noFill'));
  clone.insertBefore(props, clone.firstChild);
  const cNvPr = descendant(clone, 'cNvPr');
  cNvPr?.setAttribute('id', String((attrInt(cNvPr, 'id') ?? 0) + idOffset));
  descendant(clone, 'cNvSpPr')?.setAttribute('txBox', '1');
  sp.parentNode?.insertBefore(clone, sp.nextSibling);
  sp.removeChild(txBody);
}

/** `<dgm:bg>` and `<dgm:whole>`: a fill and an outline behind the shapes. */
function backgroundShape(data: Element, graphicFrame: Element): Element | undefined {
  const bg = child(data, 'bg');
  const whole = child(data, 'whole');
  const line = whole && child(whole, 'ln');
  const filled = bg && hasFillElement(bg) && !child(bg, 'noFill');
  const outlined = line && hasFillElement(line) && !child(line, 'noFill');
  const ext = child(graphicFrame, 'xfrm') && child(child(graphicFrame, 'xfrm')!, 'ext');
  if (!ext || !(filled || outlined)) return undefined;
  const [cx, cy] = ['cx', 'cy'].map((n) => attrInt(ext, n) ?? 0);
  const sp = parseXml(
    `<sp xmlns:a="${NS.A}"><spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>` +
      `<a:prstGeom prst="rect"/></spPr></sp>`,
  ).documentElement;
  const spPr = child(sp, 'spPr')!;
  const copies = [...(filled ? children(bg) : []), ...(outlined ? [line] : [])];
  for (const el of copies) spPr.appendChild(sp.ownerDocument.importNode(el, true));
  return sp;
}
