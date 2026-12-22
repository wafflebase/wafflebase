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
import type { HwpControl, HwpPicture, HwpPlacement, HwpShape } from '../ir.js';
import { checkDepth } from '../limits.js';
import { containsTag, readCommonObjAttr, splitLists, type BodyEnv } from './body-common.js';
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
}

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
  return {
    ctrlId: ctrlIdToString(id),
    originalWidth: r.u32(),
    originalHeight: r.u32(),
    currentWidth: r.u32(),
    currentHeight: r.u32(),
  };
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
    { width: common.width, height: common.height, placement: common.placement },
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
  if (isContainer) {
    shape.children = childNodes.map((child) => {
      const ci = readComponent(child.data);
      return decodeComponent(
        child,
        {
          width: ci.currentWidth || ci.originalWidth,
          height: ci.currentHeight || ci.originalHeight,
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
    if (paragraphs.length > 0) shape.textParagraphs = paragraphs;
  }
  return shape;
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
  const crop = cropInsets(left, top, right, bottom, info);
  if (crop) picture.crop = crop;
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
