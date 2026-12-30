/**
 * Shared plumbing for the HWP 5.0 BodyText decoder: the environment passed
 * between the paragraph decoder and the control decoders (which recurse
 * into paragraph lists), sub-list grouping and the common object header.
 */
import type { HwpHidden, HwpObjectPosition, HwpParagraph, HwpPlacement, HwpSection, HwpTextWrap } from '../ir.js';
import type { HwpReadContext } from '../limits.js';
import { ByteReader, TAG, type HwpRecordNode } from './records.js';

export interface BodyEnv {
  read: HwpReadContext;
  /** Section being built: receives page def, headers/footers, page numbers. */
  section: HwpSection;
  /** True once the first `secd` has been applied. */
  sectionDefSeen: boolean;
  /** What the paragraph of the body being read hides on its page. */
  hides?: HwpHidden;
  /** Decode the PARA_HEADER nodes among `nodes` at nesting `depth`. */
  parseParagraphs(nodes: HwpRecordNode[], depth: number): HwpParagraph[];
}

/** One LIST_HEADER and the paragraph records that follow it. */
export interface SubList {
  header: HwpRecordNode;
  paragraphs: HwpRecordNode[];
}

const LIST_BOUNDARY = new Set<number>([
  TAG.LIST_HEADER,
  TAG.TABLE,
  TAG.SHAPE_COMPONENT,
  TAG.SHAPE_COMPONENT_CONTAINER,
  TAG.EQEDIT,
]);

/**
 * Group a control's child records into sub-lists. HWP stores a list's
 * PARA_HEADERs as siblings that follow its LIST_HEADER (same level); a
 * writer that nests them one level deeper is tolerated too.
 */
export function splitLists(children: HwpRecordNode[]): SubList[] {
  const out: SubList[] = [];
  let current: SubList | undefined;
  for (const node of children) {
    if (node.tag === TAG.LIST_HEADER) {
      current = {
        header: node,
        paragraphs: node.children.filter((c) => c.tag === TAG.PARA_HEADER),
      };
      out.push(current);
    } else if (LIST_BOUNDARY.has(node.tag)) {
      current = undefined;
    } else if (node.tag === TAG.PARA_HEADER && current) {
      current.paragraphs.push(node);
    }
  }
  return out;
}

/** Common object attributes at the head of `tbl `/`gso `/`eqed` CTRL_HEADERs (표 69). */
export interface CommonObjAttr {
  placement: HwpPlacement;
  width: number;
  height: number;
  description: string;
  /** Outer margins left/right/above/below. */
  outerMargin: [number, number, number, number];
  /** Placement of a floating object (undefined when inline). */
  position?: HwpObjectPosition;
}

const VERT_REL: readonly HwpObjectPosition['vertRelTo'][] = ['paper', 'page', 'para', 'para'];
const HORZ_REL: readonly HwpObjectPosition['horzRelTo'][] = ['paper', 'page', 'column', 'para'];
const VERT_ALIGN: readonly HwpObjectPosition['vertAlign'][] = ['top', 'center', 'bottom', 'inside', 'outside'];
const HORZ_ALIGN: readonly HwpObjectPosition['horzAlign'][] = ['left', 'center', 'right', 'inside', 'outside'];

const TEXT_WRAP: readonly HwpTextWrap[] = ['beside', 'topBottom', 'behind', 'front'];

/**
 * `r` positioned right after the 4-byte control id. Attribute bits (표 70):
 * 0 treat-as-char, 3–4 vertical relative-to, 5–7 vertical alignment, 8–9
 * horizontal relative-to, 10–12 horizontal alignment, 13 kept in the text
 * area, 21–23 text wrap. Offsets are signed.
 * Ported from rhwp (MIT) `parse_common_obj_attr`.
 */
export function readCommonObjAttr(r: ByteReader): CommonObjAttr {
  const attr = r.u32();
  const vertOffset = r.i32();
  const horzOffset = r.i32();
  const width = r.u32();
  const height = r.u32();
  const zOrder = r.i32();
  const outerMargin: CommonObjAttr['outerMargin'] = [r.i16(), r.i16(), r.i16(), r.i16()];
  r.u32(); // instance id
  let description = '';
  if (r.remaining >= 4) r.i32(); // prevent page break
  if (r.remaining >= 2) description = r.hwpString().replace(/\r\n?/g, '\n');
  const inline = (attr & 1) !== 0;
  const common: CommonObjAttr = { placement: inline ? 'inline' : 'floating', width, height, description, outerMargin };
  if (!inline) {
    common.position = {
      horzRelTo: HORZ_REL[(attr >>> 8) & 0x03],
      horzAlign: HORZ_ALIGN[(attr >>> 10) & 0x07] ?? 'left',
      horzOffset,
      vertRelTo: VERT_REL[(attr >>> 3) & 0x03],
      vertAlign: VERT_ALIGN[(attr >>> 5) & 0x07] ?? 'top',
      vertOffset,
      inPage: ((attr >>> 13) & 1) !== 0,
      zOrder,
    };
    const wrap = TEXT_WRAP[(attr >>> 21) & 0x07];
    if (wrap) common.position.wrap = wrap;
  }
  return common;
}

export function nodesWithTag(nodes: HwpRecordNode[], tag: number): HwpRecordNode[] {
  return nodes.filter((n) => n.tag === tag);
}

export function firstWithTag(nodes: HwpRecordNode[], tag: number): HwpRecordNode | undefined {
  return nodes.find((n) => n.tag === tag);
}

/** Depth-first search for any record with `tag` under `nodes`. */
export function containsTag(nodes: HwpRecordNode[], tag: number): boolean {
  for (const n of nodes) {
    if (n.tag === tag || containsTag(n.children, tag)) return true;
  }
  return false;
}
