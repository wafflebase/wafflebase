/**
 * Shared plumbing for the HWP 5.0 BodyText decoder: the environment passed
 * between the paragraph decoder and the control decoders (which recurse
 * into paragraph lists), sub-list grouping and the common object header.
 */
import type { HwpParagraph, HwpPlacement, HwpSection } from '../ir.js';
import type { HwpReadContext } from '../limits.js';
import { ByteReader, TAG, type HwpRecordNode } from './records.js';

export interface BodyEnv {
  read: HwpReadContext;
  /** Section being built: receives page def, headers/footers, page numbers. */
  section: HwpSection;
  /** True once the first `secd` has been applied. */
  sectionDefSeen: boolean;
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
}

/** `r` positioned right after the 4-byte control id. */
export function readCommonObjAttr(r: ByteReader): CommonObjAttr {
  const attr = r.u32();
  r.u32(); // vertical offset
  r.u32(); // horizontal offset
  const width = r.u32();
  const height = r.u32();
  r.i32(); // z-order
  r.skip(8); // outer margins
  r.u32(); // instance id
  let description = '';
  if (r.remaining >= 4) r.i32(); // prevent page break
  if (r.remaining >= 2) description = r.hwpString();
  return { placement: attr & 1 ? 'inline' : 'floating', width, height, description };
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
