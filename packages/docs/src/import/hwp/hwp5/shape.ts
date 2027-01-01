/**
 * `gso ` (drawing object) control → `HwpPicture` / `HwpShape` /
 * `HwpUnsupported` (spec §4.3.9.2–4.3.9.5, 표 82–104).
 *
 * Child layout of the CTRL_HEADER: optional caption LIST_HEADER (+ its
 * paragraphs), then one SHAPE_COMPONENT whose children hold the type
 * record (SHAPE_COMPONENT_PICTURE/RECTANGLE/…), an optional text-box
 * LIST_HEADER with its paragraphs, and — for containers — the child
 * SHAPE_COMPONENTs.
 *
 * Ported from rhwp (MIT) `src/parser/control/shape.rs` `parse_gso_control`.
 */
import {
  IDENTITY,
  arcPath,
  curvePath,
  elbowPath,
  ellipsePath,
  hasExtent,
  isElbowConnector,
  linePath,
  memberBox,
  polygonPath,
  rectPath,
  renderingMatrix,
  sizeMatrix,
  strokeFromAttr,
  transformPath,
  type Matrix,
  type Point,
} from '../drawing.js';
import type {
  HwpControl,
  HwpDrawItem,
  HwpObjectPosition,
  HwpPathOp,
  HwpPicture,
  HwpPlacement,
  HwpShape,
  HwpShapeStroke,
  HwpTextBoxFrame,
} from '../ir.js';
import { checkDepth } from '../limits.js';
import { containsTag, readCommonObjAttr, splitLists, type BodyEnv } from './body-common.js';
import { hwpColor } from './docinfo.js';
import { parseCaption } from './table.js';
import { ByteReader, TAG, ctrlIdToString, type HwpRecordNode } from './records.js';

const SHAPE_TYPES = new Map<number, string>([
  [TAG.SHAPE_COMPONENT_LINE, 'line'],
  [TAG.SHAPE_COMPONENT_RECTANGLE, 'rect'],
  [TAG.SHAPE_COMPONENT_ELLIPSE, 'ellipse'],
  [TAG.SHAPE_COMPONENT_ARC, 'arc'],
  [TAG.SHAPE_COMPONENT_POLYGON, 'polygon'],
  [TAG.SHAPE_COMPONENT_CURVE, 'curve'],
  [TAG.SHAPE_COMPONENT_TEXTART, 'textart'],
  [TAG.SHAPE_COMPONENT_PICTURE, 'picture'],
  [TAG.SHAPE_COMPONENT_OLE, 'ole'],
]);

const isComponent = (n: HwpRecordNode) =>
  n.tag === TAG.SHAPE_COMPONENT || n.tag === TAG.SHAPE_COMPONENT_CONTAINER;

interface ComponentInfo {
  ctrlId: string;
  originalWidth: number;
  originalHeight: number;
  currentWidth: number;
  currentHeight: number;
  /** Clockwise, in degrees. */
  rotation: number;
  /** Original → displayed (top level) or → group (child) coordinates. */
  matrix: Matrix;
  stroke?: HwpShapeStroke;
  fill?: string;
}

/**
 * SHAPE_COMPONENT (표 83–87): object attributes, rendering matrices, then
 * the outline (표 87 line info) and fill (표 30) every drawing object has.
 * Ported from rhwp (MIT) `parse_shape_component_full`.
 */
function readComponent(data: Uint8Array): ComponentInfo {
  const r = new ByteReader(data);
  const id = r.u32();
  // A top-level component repeats its control id; a grouped child does not.
  const twice = data.byteLength >= 8 && id === new ByteReader(data.subarray(4, 8)).u32();
  if (twice) r.skip(4);
  r.i32(); // x offset in group
  r.i32(); // y offset in group
  r.u16(); // group level
  r.u16(); // local file version
  const info: ComponentInfo = {
    ctrlId: ctrlIdToString(id),
    originalWidth: r.u32(),
    originalHeight: r.u32(),
    currentWidth: r.u32(),
    currentHeight: r.u32(),
    rotation: 0,
    matrix: IDENTITY,
  };
  const fallback = sizeMatrix(info.originalWidth, info.originalHeight, info.currentWidth, info.currentHeight);
  info.matrix = fallback;
  r.u32(); // flip (already folded into the matrices)
  info.rotation = r.remaining >= 2 ? r.i16() : 0; // in the matrices too
  r.skip(8); // rotation centre
  if (r.remaining < 2 + 48) return info;
  const pairCount = r.u16();
  const matrix = () => [r.f64(), r.f64(), r.f64(), r.f64(), r.f64(), r.f64()] as const;
  const translation = matrix();
  if (r.remaining < pairCount * 96) return info;
  const pairs: (readonly [Matrix, Matrix])[] = [];
  for (let i = 0; i < pairCount; i++) {
    const scale = matrix();
    pairs.push([scale, matrix()]);
  }
  info.matrix = renderingMatrix(translation, pairs) ?? fallback;
  if (r.remaining < 13) return info;
  const lineColor = hwpColor(r.u32());
  const lineWidth = r.i32();
  const lineAttr = r.u32();
  r.u8(); // outline style
  info.stroke = strokeFromAttr(lineAttr, lineColor, lineWidth);
  if (r.remaining >= 4) info.fill = readFill(r);
  return info;
}

/**
 * Fill info (표 30): a solid face colour, or a gradient's first colour;
 * images are not filled. A truncated block is no fill: `ByteReader` reads
 * 0 past the end, which would otherwise paint opaque black.
 */
function readFill(r: ByteReader): string | undefined {
  if (r.remaining < 4) return undefined;
  const type = r.u32();
  let fill: string | undefined;
  if (type & 0x01) {
    if (r.remaining < 12) return undefined;
    fill = hwpColor(r.u32());
    r.u32(); // pattern colour
    r.i32(); // pattern type
  }
  if (type & 0x04) {
    if (r.remaining < 1 + 16 + 4) return undefined;
    r.u8(); // gradient type
    r.skip(16); // angle, centre x/y, blur
    const count = Math.min(r.u32(), 64);
    // Positions (only stored past two colours), then the colours.
    const skipped = count > 2 ? count * 4 : 0;
    if (count > 0 && r.remaining < skipped + 4) return undefined;
    r.skip(skipped);
    const first = count > 0 ? hwpColor(r.u32()) : undefined;
    fill = fill ?? first;
  }
  return fill;
}

/** Primitive record → source-local path, or `undefined` when degenerate / over the point cap. */
function primitivePath(node: HwpRecordNode, ctrlId: string, maxPoints: number): HwpPathOp[] | undefined {
  const r = new ByteReader(node.data);
  const pt = (): Point => [r.i32(), r.i32()];
  switch (node.tag) {
    case TAG.SHAPE_COMPONENT_LINE: {
      const start = pt();
      const end = pt();
      const attr = r.remaining >= 4 ? r.u32() : r.remaining >= 2 ? r.u16() : 0;
      if (ctrlId !== '$col') return attr & 1 ? linePath(end, start) : linePath(start, end);
      // A connector: its kind, the two objects it joins, its corner points.
      if (!isElbowConnector(attr) || r.remaining < 20) return linePath(start, end);
      r.skip(16); // ids and connection points of the two objects
      const count = r.u32();
      if (count < 2 || count > maxPoints || r.remaining < count * 10) return linePath(start, end);
      const corners: Point[] = [];
      for (let i = 0; i < count; i++) {
        corners.push(pt());
        r.u16(); // point type
      }
      return elbowPath(corners);
    }
    case TAG.SHAPE_COMPONENT_RECTANGLE: {
      const round = r.u8();
      return rectPath([pt(), pt(), pt(), pt()], round);
    }
    case TAG.SHAPE_COMPONENT_ELLIPSE: {
      r.u32(); // attributes (arc flags)
      return ellipsePath(pt(), pt(), pt());
    }
    case TAG.SHAPE_COMPONENT_ARC: {
      const type = r.u8();
      return arcPath(pt(), pt(), pt(), type);
    }
    case TAG.SHAPE_COMPONENT_POLYGON:
    case TAG.SHAPE_COMPONENT_CURVE: {
      // The count is untrusted: bound it by the bytes actually present.
      const count = Math.min(Math.max(0, r.i32()), Math.floor(r.remaining / 8));
      if (count > maxPoints) return undefined;
      const points: Point[] = [];
      for (let i = 0; i < count; i++) points.push(pt());
      if (node.tag === TAG.SHAPE_COMPONENT_POLYGON) return polygonPath(points);
      const segments: number[] = [];
      for (let i = 0; i + 1 < count; i++) segments.push(r.u8());
      return curvePath(points, segments);
    }
    default:
      return undefined;
  }
}

/** Geometry of a primitive in its parent's space, with the component's outline and fill. */
function decodeDrawing(typeNode: HwpRecordNode, info: ComponentInfo, env: BodyEnv): HwpDrawItem[] | undefined {
  if (!info.stroke && !info.fill) return undefined;
  const local = primitivePath(typeNode, info.ctrlId, env.read.limits.maxDrawingPoints);
  if (!local || !hasExtent(local)) return undefined;
  const item: HwpDrawItem = { path: transformPath(local, info.matrix) };
  if (info.stroke) item.stroke = info.stroke;
  // An open line has nothing to fill.
  if (info.fill && typeNode.tag !== TAG.SHAPE_COMPONENT_LINE) item.fill = info.fill;
  if (!item.stroke && !item.fill) return undefined;
  return [item];
}

export function parseGso(node: HwpRecordNode, env: BodyEnv, depth: number): HwpControl {
  const r = new ByteReader(node.data);
  r.skip(4);
  const common = readCommonObjAttr(r);
  const children = node.children;

  if (containsTag(children, TAG.CHART_DATA)) {
    env.read.report.charts += 1;
    return { kind: 'unsupported', name: 'chart' };
  }

  const rootIdx = children.findIndex(isComponent);
  if (rootIdx < 0) {
    env.read.report.unknownControls += 1;
    return { kind: 'unsupported', name: 'gso' };
  }
  const control = decodeComponent(
    children[rootIdx],
    { width: common.width, height: common.height, placement: common.placement, position: common.position, outerMargin: common.outerMargin },
    env,
    depth,
  );
  if (control.kind === 'picture') {
    if (common.description) control.alt = common.description;
    const caption = splitLists(children.slice(0, rootIdx))[0];
    if (caption) control.caption = parseCaption(caption, env, depth);
  }
  return control;
}

interface Frame {
  width: number;
  height: number;
  placement: HwpPlacement;
  /** Top-level objects only: a group member sits where its group puts it. */
  position?: HwpObjectPosition;
  outerMargin?: [number, number, number, number];
  offset?: readonly [number, number];
}

function decodeComponent(sc: HwpRecordNode, frame: Frame, env: BodyEnv, depth: number): HwpControl {
  checkDepth(env.read, depth);
  const info = readComponent(sc.data);
  const kids = sc.children;
  const typeNode = kids.find((k) => SHAPE_TYPES.has(k.tag));

  if (typeNode?.tag === TAG.SHAPE_COMPONENT_OLE) {
    env.read.report.oleObjects += 1;
    return { kind: 'unsupported', name: 'ole' };
  }
  if (typeNode?.tag === TAG.SHAPE_COMPONENT_PICTURE) {
    return decodePicture(typeNode.data, info, frame);
  }

  const childNodes: HwpRecordNode[] = [];
  for (const k of kids) {
    if (k.tag === TAG.SHAPE_COMPONENT) childNodes.push(k);
    else if (k.tag === TAG.SHAPE_COMPONENT_CONTAINER) childNodes.push(...k.children.filter(isComponent));
  }
  const isContainer =
    sc.tag === TAG.SHAPE_COMPONENT_CONTAINER ||
    info.ctrlId === '$con' ||
    kids.some((k) => k.tag === TAG.SHAPE_COMPONENT_CONTAINER) ||
    (!typeNode && childNodes.length > 0);

  const shape: HwpShape = {
    kind: 'shape',
    shapeType: isContainer ? 'container' : typeNode ? SHAPE_TYPES.get(typeNode.tag)! : 'unknown',
    width: frame.width,
    height: frame.height,
    placement: frame.placement,
  };
  if (frame.position) shape.position = frame.position;
  if (frame.outerMargin) shape.outerMargin = frame.outerMargin;
  if (frame.offset) shape.offset = frame.offset;
  if (isContainer) {
    shape.children = childNodes.map((child) => {
      const ci = readComponent(child.data);
      return decodeComponent(
        child,
        {
          // The stored sizes are from before the group was last resized.
          ...memberBox(ci.matrix, ci.originalWidth || ci.currentWidth, ci.originalHeight || ci.currentHeight),
          placement: frame.placement,
        },
        env,
        depth + 1,
      );
    });
    return shape;
  }
  const textBox = splitLists(kids)[0];
  if (textBox) {
    const paragraphs = env.parseParagraphs(textBox.paragraphs, depth + 1);
    if (paragraphs.length > 0) {
      shape.textParagraphs = paragraphs;
      shape.textBox = readTextBoxFrame(textBox.header.data, info);
    }
  }
  if (typeNode) {
    const drawing = decodeDrawing(typeNode, info, env);
    if (drawing) shape.drawing = drawing;
  }
  return shape;
}

/**
 * A text box's LIST_HEADER: paragraph count (stored as u32 in practice),
 * list attribute (bits 5–6 vertical alignment, 표 67), then the four inner
 * margins. The outline and fill come from the shape component.
 * Ported from rhwp (MIT) `parse_gso_control` text-box setup.
 */
function readTextBoxFrame(data: Uint8Array, info: ComponentInfo): HwpTextBoxFrame {
  const r = new ByteReader(data);
  r.skip(4); // paragraph count
  const attr = r.u32();
  const v = (attr >>> 5) & 0x03;
  const frame: HwpTextBoxFrame = {
    marginLeft: r.remaining >= 2 ? r.i16() : 0,
    marginRight: r.remaining >= 2 ? r.i16() : 0,
    marginTop: r.remaining >= 2 ? r.i16() : 0,
    marginBottom: r.remaining >= 2 ? r.i16() : 0,
    verticalAlign: v === 1 ? 'middle' : v === 2 ? 'bottom' : 'top',
  };
  if (info.stroke) frame.stroke = info.stroke;
  if (info.fill) frame.fill = info.fill;
  return frame;
}

function decodePicture(data: Uint8Array, info: ComponentInfo, frame: Frame): HwpPicture | HwpControl {
  const r = new ByteReader(data);
  r.skip(12); // border color, width, attributes
  r.skip(32); // border rectangle corners
  const left = r.i32();
  const top = r.i32();
  const right = r.i32();
  const bottom = r.i32();
  r.skip(8); // inner padding
  r.skip(3); // brightness, contrast, effect
  const binId = r.u16();
  if (binId === 0) return { kind: 'unsupported', name: 'picture' };
  const picture: HwpPicture = {
    kind: 'picture',
    binDataId: String(binId),
    width: frame.width || info.currentWidth,
    height: frame.height || info.currentHeight,
    placement: frame.placement,
  };
  if (info.rotation) picture.rotation = info.rotation;
  if (frame.position) picture.position = frame.position;
  if (frame.outerMargin) picture.outerMargin = frame.outerMargin;
  if (frame.offset) picture.offset = frame.offset;
  const crop = cropInsets(left, top, right, bottom, info);
  if (crop) picture.crop = crop;
  // The record's original size is the object's, not the image's: when the
  // rect does not line up with it, keep the rect for the image's pixels.
  else if (right > left && bottom > top) picture.cropRect = { left, top, right, bottom };
  return picture;
}

/**
 * The crop rectangle lives in the image's native coordinate space (pixels
 * × 75 at 96 dpi), which matches the component's original size only some
 * of the time (corpus: ~40 % of pictures use another scale). Without the
 * image's pixel size we only trust the rect when one of its far edges
 * lands exactly on the original size, proving the spaces agree; otherwise
 * `undefined` (render uncropped rather than wrongly cropped).
 */
function cropInsets(left: number, top: number, right: number, bottom: number, info: ComponentInfo) {
  const ow = info.originalWidth;
  const oh = info.originalHeight;
  if (ow <= 0 || oh <= 0 || right <= left || bottom <= top) return undefined;
  if (Math.abs(right - ow) > 1 && Math.abs(bottom - oh) > 1) return undefined;
  if (right > ow + 1 || bottom > oh + 1) return undefined;
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  const crop = {
    left: clamp(left / ow),
    top: clamp(top / oh),
    right: clamp((ow - right) / ow),
    bottom: clamp((oh - bottom) / oh),
  };
  const EPS = 0.001;
  if (crop.left < EPS && crop.top < EPS && crop.right < EPS && crop.bottom < EPS) return undefined;
  if (crop.left + crop.right >= 1 || crop.top + crop.bottom >= 1) return undefined;
  return crop;
}
