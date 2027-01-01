import { hasTable, laidOutBottom, laidOutLines, noteHidden, pushBesideHidden, type HwpColumns, type HwpInline, type HwpParagraph, type HwpSection } from '../ir.js';
import { checkDepth, type HwpReadContext } from '../limits.js';
import type { BodyEnv } from './body-common.js';
import { decodeControl, readColumns, readCtrlId } from './controls.js';
import { hyperlinkHref, isFieldCtrlId, readFieldCommand, unfilledHint } from './fields.js';
import { decodeParaText } from './para-text.js';
import { ByteReader, TAG, type HwpRecordNode } from './records.js';

/**
 * Decode one `BodyText/SectionN` (or decrypted `ViewText/SectionN`) record
 * tree into an `HwpSection`. Picture `binDataId`s are the 1-based BinData
 * ids from the file, stringified (`"1"`, `"2"`…), matching the keys
 * `readHwp5` uses for `HwpDocument.binData`.
 *
 * Paragraph layout (spec §4.3.1–4.3.3): PARA_HEADER with children
 * PARA_TEXT, PARA_CHAR_SHAPE, PARA_LINE_SEG, PARA_RANGE_TAG and one
 * CTRL_HEADER per extended control character, in text order.
 *
 * Ported in part from rhwp (MIT) `src/parser/body_text.rs`.
 */
export function parseSection(roots: HwpRecordNode[], ctx: HwpReadContext): HwpSection {
  const section: HwpSection = { headers: [], footers: [], paragraphs: [] };
  const env: BodyEnv = {
    read: ctx,
    section,
    sectionDefSeen: false,
    parseParagraphs: (nodes, depth) => parseParagraphList(nodes, env, depth),
  };
  section.paragraphs = parseParagraphList(roots, env, 0);
  return section;
}

/** A field opened by a field-begin control and not yet closed. */
interface OpenField {
  ctrlId: string;
  href?: string;
  /** Text that is only a hint of what to fill in. */
  hint?: string;
}

function parseParagraphList(nodes: HwpRecordNode[], env: BodyEnv, depth: number): HwpParagraph[] {
  checkDepth(env.read, depth);
  // Fields may span paragraphs of the same list, so the stack is per list.
  const fields: OpenField[] = [];
  const out: HwpParagraph[] = [];
  for (const node of nodes) {
    if (node.tag === TAG.PARA_HEADER) out.push(parseParagraph(node, env, depth, fields));
  }
  return out;
}

/** PARA_CHAR_SHAPE: (u32 position, u32 charShapeId) pairs. */
function readCharShapes(data: Uint8Array | undefined): Array<[number, number]> {
  if (!data) return [];
  const r = new ByteReader(data);
  const out: Array<[number, number]> = [];
  while (r.remaining >= 8) out.push([r.u32(), r.u32()]);
  out.sort((a, b) => a[0] - b[0]);
  return out;
}

/** PARA_LINE_SEG: 36 bytes a line, of which the top, height, left edge and width of each, where its text starts, and the gap below. */
function readLines(data: Uint8Array): Array<[number, number, number, number, number, number]> {
  const r = new ByteReader(data);
  const out: Array<[number, number, number, number, number, number]> = [];
  while (r.remaining >= 36) {
    const start = r.u32();
    const [top, height] = [r.i32(), r.i32()];
    r.skip(8); // text height, baseline
    const gap = r.i32();
    out.push([top, height, r.i32(), r.i32(), start, gap]);
    r.skip(4); // flags
  }
  // A cut record does not say where the paragraph ends.
  return r.remaining > 0 ? [] : out;
}

function parseParagraph(
  node: HwpRecordNode,
  env: BodyEnv,
  depth: number,
  fields: OpenField[],
): HwpParagraph {
  const h = new ByteReader(node.data);
  h.u32(); // text length (bit 31 = flag)
  h.u32(); // control mask
  const paraShapeId = h.u16();
  const styleId = h.u8();
  const breakType = h.u8();

  let textData: Uint8Array | undefined;
  let shapeData: Uint8Array | undefined;
  let lineData: Uint8Array | undefined;
  const ctrls: HwpRecordNode[] = [];
  for (const c of node.children) {
    if (c.tag === TAG.PARA_TEXT) textData ??= c.data;
    else if (c.tag === TAG.PARA_CHAR_SHAPE) shapeData ??= c.data;
    else if (c.tag === TAG.PARA_LINE_SEG) lineData ??= c.data;
    else if (c.tag === TAG.CTRL_HEADER) ctrls.push(c);
  }

  const shapes = readCharShapes(shapeData);
  const shapeAt = (pos: number): number => {
    let id = shapes.length > 0 ? shapes[0][1] : 0;
    for (const [p, s] of shapes) {
      if (p > pos) break;
      id = s;
    }
    return id;
  };
  const currentHref = (): string | undefined => {
    for (let i = fields.length - 1; i >= 0; i--) {
      if (fields[i].href) return fields[i].href;
    }
    return undefined;
  };

  const inlines: HwpInline[] = [];
  let columns: HwpColumns | undefined;
  const addText = (pos: number, text: string) => {
    const href = currentHref();
    let start = 0;
    while (start < text.length) {
      const at = pos + start;
      // Next char-shape boundary strictly after `at`.
      let end = text.length;
      for (const [p] of shapes) {
        if (p > at) {
          end = Math.min(end, p - pos);
          break;
        }
      }
      const run: HwpInline = { kind: 'text', charShapeId: shapeAt(at), text: text.slice(start, end) };
      if (href) run.href = href;
      inlines.push(run);
      start = end;
    }
  };

  /** Whether a control that shows nothing came right before. */
  let hidden = false;
  const hide = () => {
    hidden = true;
    noteHidden(inlines);
  };
  let next = 0;
  const tokens = textData ? decodeParaText(textData) : [];
  /** Where a tab or line break comes before any text. */
  let lead: number | undefined;
  const noteLead = (pos: number) => {
    if (inlines.every((i) => i.kind === 'control')) lead ??= pos;
  };
  for (const t of tokens) {
    switch (t.kind) {
      case 'text':
        if (fields[fields.length - 1]?.hint !== t.text) addText(t.pos, t.text);
        break;
      case 'tab':
        noteLead(t.pos);
        inlines.push({ kind: 'tab' });
        break;
      case 'lineBreak':
        noteLead(t.pos);
        inlines.push({ kind: 'lineBreak' });
        break;
      case 'fieldEnd':
        closeField(fields, t.ctrlId);
        break;
      case 'ext': {
        const ctrl = ctrls[next++];
        if (!ctrl) break;
        const id = readCtrlId(ctrl);
        // Those of the body are its section's.
        if (id === 'cold' && depth > 0) columns = readColumns(ctrl);
        if (isFieldCtrlId(id)) {
          openField(fields, ctrl, id, env);
          hide();
        } else {
          const decoded = decodeControl(ctrl, env, depth, shapeAt(t.pos));
          for (const inline of decoded) {
            if (inline.kind === 'text') addText(t.pos, inline.text);
            else pushBesideHidden(inlines, inline, hidden);
          }
          // The definitions of the section and its columns take no place.
          if (decoded.length > 0) hidden = false;
          else if (id !== 'secd' && id !== 'cold') hide();
        }
        break;
      }
    }
  }
  // CTRL_HEADERs without a matching control char (missing/short PARA_TEXT):
  // still apply section-level effects and keep their content at the end.
  const tailShape = shapeAt(Number.MAX_SAFE_INTEGER);
  for (; next < ctrls.length; next++) {
    const id = readCtrlId(ctrls[next]);
    if (isFieldCtrlId(id)) continue;
    inlines.push(...decodeControl(ctrls[next], env, depth, tailShape));
  }

  const para: HwpParagraph = { paraShapeId, styleId, inlines: mergeRuns(inlines) };
  if (shapes.length > 0 && lead !== undefined) para.charShapeId = shapeAt(lead);
  else if (shapes.length > 0 && !para.inlines.some((i) => i.kind === 'text')) para.charShapeId = shapes[0][1];
  // The mark is the last character, so the last shape is its own.
  if (shapes.length > 0) para.markCharShapeId = shapes[shapes.length - 1][1];
  const lines = lineData ? readLines(lineData) : [];
  const bottom = lineData && laidOutBottom(lines.map(([top, height]) => [top, height] as const));
  if (bottom !== undefined) para.laidOutBottom = bottom;
  const laidOut = laidOutLines(lines.map(([top, , left, width]) => [top, left, width] as const));
  if (laidOut) para.laidOut = laidOut;
  if (laidOut && hasTable(para)) laidOut.sizes = lines.map(([top, height, , , , gap]) => [top, height, gap] as const);
  // Controls count for more than one character, and not all of them are kept.
  if (laidOut && tokens.every(({ kind }) => kind === 'text' || kind === 'lineBreak')) {
    para.lines = lines.map(([, , , width, start]) => ({ start, width }));
  }
  if (depth === 0 && env.hides) {
    para.hides = env.hides;
    env.hides = undefined;
  }
  // 표 61 break type: 0x01 section, 0x02 multi-column, 0x04 page, 0x08 column.
  // A section break (0x01) is implied by the section boundary itself.
  if (breakType & 0x04) para.breakBefore = 'page';
  else if (breakType & 0x08) para.breakBefore = 'column';
  if (columns) para.columns = columns;
  return para;
}

function openField(fields: OpenField[], ctrl: HwpRecordNode, id: string, env: BodyEnv): void {
  if (id === '%hlk') {
    fields.push({ ctrlId: id, href: hyperlinkHref(readFieldCommand(ctrl.data)) });
  } else {
    env.read.report.fieldsDropped += 1;
    fields.push({ ctrlId: id, ...(id === '%clk' && { hint: unfilledHint(ctrl.data) }) });
  }
}

/**
 * Close the innermost open field of the end marker's kind (its last three
 * id bytes; Hancom's memo end differs in the first), else the innermost.
 */
function closeField(fields: OpenField[], ctrlId: string): void {
  if (fields.length === 0) return;
  const kind = ctrlId.slice(1);
  for (let i = fields.length - 1; i >= 0; i--) {
    if (fields[i].ctrlId.slice(1) === kind) {
      fields.splice(i, 1);
      return;
    }
  }
  fields.pop();
}

/** Join adjacent text runs that share char shape and link. */
function mergeRuns(inlines: HwpInline[]): HwpInline[] {
  const out: HwpInline[] = [];
  for (const inline of inlines) {
    const prev = out[out.length - 1];
    if (
      inline.kind === 'text' &&
      prev?.kind === 'text' &&
      prev.charShapeId === inline.charShapeId &&
      prev.href === inline.href
    ) {
      out[out.length - 1] = { ...prev, text: prev.text + inline.text };
    } else if (inline.kind !== 'text' || inline.text.length > 0) {
      out.push(inline);
    }
  }
  return out;
}
