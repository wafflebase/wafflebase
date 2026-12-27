/**
 * What a run draws: the pictures and text boxes of its `w:drawing` (DrawingML)
 * or its `w:pict` / `w:object` (VML). The document model has no floating
 * objects, so an anchored picture and an inline one come out alike; a text box
 * comes out as its `w:txbxContent`, for the importer to read as paragraphs.
 */
import { normalizeCrop, type ImageCrop } from '../model/image-crop.js';
import { childElements, childNamed, W } from './docx-xml.js';
import { emusToPx, pointsToEmus, pxToEmus } from './units.js';

const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const WP = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const V = 'urn:schemas-microsoft-com:vml';
const MC = 'http://schemas.openxmlformats.org/markup-compatibility/2006';

/** Elements entered below a drawing; groups nest, and the file is untrusted. */
const MAX_DRAWING_DEPTH = 64;

/**
 * An image placement parsed from a run: rId, EMU extent (0 = natural size), `wp:anchor` if it floats on its own.
 * A `backdrop` is to be left out where it cannot be put behind the text.
 */
export type ImageRef = { rId: string; cx: number; cy: number; anchor?: Element; crop?: ImageCrop; backdrop?: true };

export type Drawn = { image: ImageRef } | { textBox: Element };

/** Page size in px, to tell a page background from a picture. */
export interface PageSize {
  width: number;
  height: number;
}

/** The shape a walk is in. */
interface Frame {
  cx: number;
  cy: number;
  /** EMUs per unit of the group's own coordinates; unset outside a group. */
  scale?: { x: number; y: number };
  behind: boolean;
  watermark: boolean;
  anchor?: Element;
}

/**
 * Convert a VML CSS length (e.g. "108pt", "2in", "3cm", "96px") to EMUs.
 * A bare number defaults to points, matching VML's implicit unit. Unknown
 * or unparseable values yield 0 so the natural image size is used instead.
 */
function vmlLengthToEmus(raw: string | undefined): number {
  if (!raw) return 0;
  const m = /^([0-9.]+)\s*(pt|in|cm|mm|px)?$/i.exec(raw.trim());
  if (!m) return 0;
  const value = parseFloat(m[1]);
  switch ((m[2] || 'pt').toLowerCase()) {
    case 'in':
      return Math.round(value * 914400);
    case 'cm':
      return Math.round(value * 360000);
    case 'mm':
      return Math.round(value * 36000);
    case 'px':
      return pxToEmus(value);
    default:
      return pointsToEmus(value);
  }
}

/** Ratio of two lengths, or 1 when either makes none. */
function ratio(a: number, b: number): number {
  const r = a / b;
  return Number.isFinite(r) && r > 0 ? r : 1;
}

function sizeOf(el: Element | null, x: string, y: string): { x: number; y: number } | undefined {
  const size = { x: parseFloat(el?.getAttribute(x) ?? ''), y: parseFloat(el?.getAttribute(y) ?? '') };
  return Number.isFinite(size.x) && Number.isFinite(size.y) ? size : undefined;
}

/** Word names its picture watermarks so. */
const isWatermark = (name: string | null) => !!name && /^WordPictureWatermark/.test(name);

/** The frame of a DrawingML `wp:inline` / `wp:anchor`. */
function drawingFrame(el: Element): Frame {
  const extent = sizeOf(childNamed(el, 'extent'), 'cx', 'cy');
  return {
    cx: extent?.x ?? 0,
    cy: extent?.y ?? 0,
    behind: ['1', 'true'].includes(el.getAttribute('behindDoc') ?? ''),
    watermark: isWatermark(childNamed(el, 'docPr')?.getAttribute('name') ?? null),
    ...(el.localName === 'anchor' && { anchor: el }),
  };
}

/** The frame inside a DrawingML group, or a shape of one, which `props` sizes. */
function groupedFrame(props: Element, frame: Frame): Frame {
  const xfrm = childNamed(props, 'xfrm');
  const ext = sizeOf(childNamed(xfrm, 'ext'), 'cx', 'cy');
  // Outside a group the extent of the whole drawing is the shape's.
  const own = frame.scale && ext ? { cx: ext.x * frame.scale.x, cy: ext.y * frame.scale.y } : frame;
  if (props.localName !== 'grpSpPr') return { ...frame, cx: own.cx, cy: own.cy };
  const inner = sizeOf(childNamed(xfrm, 'chExt'), 'cx', 'cy') ?? ext;
  const scale = inner ? { x: ratio(own.cx, inner.x), y: ratio(own.cy, inner.y) } : { x: 1, y: 1 };
  return { ...frame, cx: own.cx, cy: own.cy, scale, anchor: undefined };
}

/** The frame of a VML shape or group, sized by its CSS. */
function vmlFrame(el: Element, frame: Frame): Frame {
  const css = el.getAttribute('style') ?? '';
  const prop = (name: string) => new RegExp(`(?:^|;)\\s*${name}:\\s*([^;]+)`, 'i').exec(css)?.[1];
  // Inside a group lengths are bare, in the group's coordinates.
  const length = (name: string, unit?: number) =>
    (unit === undefined ? vmlLengthToEmus(prop(name)) : (parseFloat(prop(name) ?? '') || 0) * unit);
  const cx = length('width', frame.scale?.x);
  const cy = length('height', frame.scale?.y);
  const outer = frame.scale === undefined;
  const next: Frame = {
    ...frame,
    cx,
    cy,
    behind: outer ? /absolute/i.test(prop('position') ?? '') && parseFloat(prop('z-index') ?? '') < 0 : frame.behind,
    watermark: frame.watermark || isWatermark(el.getAttribute('id')),
  };
  if (el.localName === 'group') {
    const [w, h] = (el.getAttribute('coordsize') ?? '1000,1000').split(',').map(parseFloat);
    next.scale = { x: ratio(cx, w), y: ratio(cy, h) };
  }
  return next;
}

const EDGES = [['cropLeft', 'l', 'cropleft'], ['cropTop', 't', 'croptop'], ['cropRight', 'r', 'cropright'], ['cropBottom', 'b', 'cropbottom']] as const;

/**
 * What a DrawingML `a:blip` or VML `v:imagedata` hides of its picture. An edge
 * under 0 adds room around the picture instead, which has no counterpart.
 */
function cropOf(el: Element): ImageCrop {
  const crop: ImageCrop = {};
  const rect = el.localName === 'blip' ? childNamed(el.parentElement, 'srcRect') : null;
  for (const [field, drawing, vml] of EDGES) {
    // In thousandths of a percent, or with a % sign (ECMA-376 Transitional and Strict).
    const raw = rect?.getAttribute(drawing);
    if (raw) crop[field] = parseFloat(raw) / (raw.endsWith('%') ? 100 : 100000);
    // A fraction, or 65536ths of one with an `f`.
    const old = el.localName === 'imagedata' && el.getAttribute(vml);
    if (old) crop[field] = parseFloat(old) / (old.endsWith('f') ? 65536 : 1);
  }
  return normalizeCrop(crop);
}

/**
 * Whether a picture is a background behind the text over half the page or more
 * each way. Inline, it would push the text it lies under off the page.
 */
function isBackground(frame: Frame, page: PageSize | undefined): boolean {
  return frame.behind && !!page
    && emusToPx(frame.cx) >= page.width / 2 && emusToPx(frame.cy) >= page.height / 2;
}

const branches = new WeakMap<Element, Element | null>();

/**
 * The copy of an `mc:AlternateContent` to read: the first with something the
 * importer knows. Word writes a text box as DrawingML and again as VML, and
 * reading both would double it.
 */
function activeBranch(alternate: Element): Element | null {
  let found = branches.get(alternate);
  if (found === undefined) {
    found = childElements(alternate).find((el) => (el.localName === 'Choice' || el.localName === 'Fallback')
      && ([[W, 'txbxContent'], [W, 't'], [A, 'blip'], [V, 'imagedata']] as const)
        .some(([ns, name]) => el.getElementsByTagNameNS(ns, name).length > 0)) ?? null;
    branches.set(alternate, found);
  }
  return found;
}

/** Whether `el` is a copy in an `mc:AlternateContent` that is not the one read. */
export function isInactiveBranch(el: Element): boolean {
  const parent = el.parentElement;
  return el.namespaceURI === MC && parent?.localName === 'AlternateContent' && activeBranch(parent) !== el;
}

/** The pictures and text boxes in a child of a run, in document order. */
export function drawingsIn(root: Element, page?: PageSize): Drawn[] {
  const out: Drawn[] = [];
  const visit = (el: Element, outer: Frame, depth: number): void => {
    if (depth > MAX_DRAWING_DEPTH) return;
    const name = el.localName;
    const ns = el.namespaceURI;
    if (ns === W && name === 'txbxContent') {
      out.push({ textBox: el });
      return;
    }
    if (ns === MC && name === 'AlternateContent') {
      const active = activeBranch(el);
      if (active) visit(active, outer, depth + 1);
      return;
    }
    let frame = outer;
    if (ns === WP && (name === 'inline' || name === 'anchor')) frame = drawingFrame(el);
    else if (ns === V && name !== 'imagedata' && el.getAttribute('style')) frame = vmlFrame(el, outer);
    // A canvas draws its shapes at their own size.
    else if (name === 'wpc') frame = { ...outer, scale: { x: 1, y: 1 }, anchor: undefined };
    else {
      const props = childElements(el).find((child) => child.localName === 'spPr' || child.localName === 'grpSpPr');
      if (props) frame = groupedFrame(props, outer);
    }

    const idName = ns === A && name === 'blip' ? 'embed' : ns === V && name === 'imagedata' ? 'id' : undefined;
    const rId = idName && (el.getAttributeNS(R_NS, idName) || el.getAttribute(`r:${idName}`));
    const backdrop = isBackground(frame, page);
    // A watermark is left out, and so is a backdrop with no place of its own.
    if (rId && !frame.watermark && (!backdrop || (childNamed(frame.anchor, 'positionH') && childNamed(frame.anchor, 'positionV')))) {
      out.push({ image: { rId, cx: frame.cx, cy: frame.cy, anchor: frame.anchor, crop: cropOf(el), ...(backdrop && { backdrop }) } });
    }
    for (const child of childElements(el)) visit(child, frame, depth + 1);
  };
  visit(root, { cx: 0, cy: 0, behind: false, watermark: false }, 0);
  return out;
}
