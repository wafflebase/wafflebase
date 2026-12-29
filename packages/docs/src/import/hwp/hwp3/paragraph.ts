/**
 * HWP 3.x paragraph lists and the special characters (controls) embedded in
 * paragraph text. Structure and control sizes ported from rhwp (MIT),
 * `src/parser/hwp3/{mod,paragraph}.rs`.
 *
 * A paragraph list is a run of paragraphs terminated by an empty paragraph
 * (char count 0). Each paragraph is:
 *   para info (follow-prev flag, char count, line count, char-shape flag,
 *   flags, style index, representative char shape, para shape unless it
 *   follows the previous one) → line info × lines → per-char shape table
 *   (when flagged) → `char count` hchars.
 *
 * Control codes 1–31 (except 13 = paragraph end) occupy several hchar slots
 * of the char count. "Object" controls (tables, pictures, notes, headers…)
 * occupy 4 slots for their 8-byte header and are followed by data that is
 * *not* counted — fixed info blocks and nested paragraph lists.
 */
import {
  checkDepth,
  HwpImportError,
  type HwpReadContext,
} from '../limits.js';
import type {
  HwpBorder,
  HwpBorderFill,
  HwpCharShape,
  HwpControl,
  HwpInline,
  HwpLineType,
  HwpParagraph,
  HwpParaShape,
  HwpPlacement,
  HwpSection,
  HwpTable,
  HwpTableCell,
} from '../ir.js';
import { decodeHchar, decodeKchar } from './hchar.js';
import { parseDrawing } from './drawing.js';
import {
  HWP3_UNIT,
  Interner,
  LINE_INFO_SIZE,
  paletteShade,
  paraShadeFill,
  readCharShape,
  readParaShape,
  toIrCharShape,
  toIrParaShape,
} from './records.js';
import { i16At, u16At, u32At, type Hwp3Reader } from './reader.js';

/** Shared decoding state for one HWP 3.x document. */
export interface Hwp3State {
  ctx: HwpReadContext;
  fontCounts: number[];
  charShapes: Interner<HwpCharShape>;
  paraShapes: Interner<HwpParaShape>;
  borderFills: Interner<HwpBorderFill>;
  styleCount: number;
  /** Picture name → binData key (pictures resolve to embedded blocks by name). */
  pictures: Map<string, string>;
  /** Section receiving hoisted headers/footers and page-number position. */
  section: HwpSection;
}

/** Paragraph shape id used when a list starts with "follow previous". */
const DEFAULT_PARA_SHAPE_ID = 0;

/**
 * Parse one paragraph list, appending to `out` as paragraphs complete so a
 * truncated stream still yields what was decoded before the cut.
 */
export function parseParagraphList(r: Hwp3Reader, st: Hwp3State, depth: number, out: HwpParagraph[]): void {
  checkDepth(st.ctx, depth);
  let paraShapeId = DEFAULT_PARA_SHAPE_ID;
  let breakNext = false;
  for (;;) {
    const followPrev = r.u8();
    const charCount = r.u16();
    if (charCount === 0) {
      r.skip(40); // rest of the 43-byte terminator
      return;
    }
    const lineCount = r.u16();
    const includeCharShape = r.u8();
    const flags = r.u8();
    r.u32(); // special-char flags
    const styleIndex = r.u8();
    const repShape = readCharShape(r);
    if (followPrev === 0) {
      const raw = readParaShape(r);
      const fill = paraShadeFill(raw);
      const borderFillId = fill ? st.borderFills.intern(fill) : undefined;
      paraShapeId = st.paraShapes.intern(toIrParaShape(raw, borderFillId));
    }
    r.skip(lineCount * LINE_INFO_SIZE);

    const repId = st.charShapes.intern(toIrCharShape(repShape, st.fontCounts));
    let changes: Map<number, number> | undefined;
    if (includeCharShape !== 0) {
      changes = new Map();
      for (let i = 0; i < charCount; i++) {
        // flag 1 = keep the current shape; anything else carries a new one.
        if (r.u8() !== 1) changes.set(i, st.charShapes.intern(toIrCharShape(readCharShape(r), st.fontCounts)));
      }
    }

    const para: HwpParagraph = {
      paraShapeId,
      styleId: styleIndex < st.styleCount ? styleIndex : 0,
      inlines: [],
    };
    if (breakNext) para.breakBefore = 'page';
    breakNext = (flags & 0x02) !== 0;

    parseText(r, st, depth, charCount, repId, changes, para.inlines);
    if (!para.inlines.some((i) => i.kind === 'text')) para.charShapeId = changes?.get(0) ?? repId;
    out.push(para);
  }
}

/** Accumulates inlines, merging adjacent text of the same char shape. */
class InlineSink {
  constructor(readonly inlines: HwpInline[]) {}

  text(text: string, charShapeId: number): void {
    if (!text) return;
    const last = this.inlines[this.inlines.length - 1];
    if (last && last.kind === 'text' && last.charShapeId === charShapeId) {
      last.text += text;
    } else {
      this.inlines.push({ kind: 'text', charShapeId, text });
    }
  }

  push(inline: HwpInline): void {
    this.inlines.push(inline);
  }

  control(control: HwpControl): void {
    this.inlines.push({ kind: 'control', control });
  }
}

function parseText(
  r: Hwp3Reader,
  st: Hwp3State,
  depth: number,
  charCount: number,
  repId: number,
  changes: Map<number, number> | undefined,
  inlines: HwpInline[],
): void {
  const sink = new InlineSink(inlines);
  let shape = repId;
  let i = 0;
  /** Consume `n` more hchar slots, honouring shape changes recorded on them. */
  const consume = (n: number) => {
    for (let k = 0; k < n; k++, i++) {
      const next = changes?.get(i);
      if (next !== undefined) shape = next;
    }
  };
  while (i < charCount) {
    consume(1);
    const ch = r.u16();
    if (ch === 0 || ch === 13) continue;
    if (ch < 32) {
      consume(parseControl(r, st, depth, ch, shape, sink));
      continue;
    }
    sink.text(decodeHchar(ch), shape);
  }
}

/**
 * Decode the control `ch` (its code already read). Returns how many extra
 * hchar slots of the char count it occupied beyond the code itself.
 */
function parseControl(r: Hwp3Reader, st: Hwp3State, depth: number, ch: number, shape: number, sink: InlineSink): number {
  const report = st.ctx.report;
  switch (ch) {
    case 30: // bundle blank (묶음 빈칸)
    case 31: // fixed-width blank (고정폭 빈칸)
      r.skip(2);
      sink.text(ch === 30 ? '\u00a0' : '\u2007', shape);
      return 1;
    case 24: // hyphenation point (soft hyphen): invisible mid-line, dropped
      r.skip(4);
      return 2;
    case 25: // title/table/figure index mark
      r.skip(4);
      return 2;
    case 9: // tab
      r.skip(6);
      sink.push({ kind: 'tab' });
      return 3;
    case 23: {
      // character overlap (글자 겹침): keep the overlapped characters as text.
      const buf = r.bytesN(8);
      let s = '';
      for (let k = 0; k < 3; k++) {
        const code = u16At(buf, k * 2);
        if (code >= 32) s += decodeHchar(code);
      }
      sink.text(s, shape);
      return 4;
    }
    case 22: // mail merge field
      r.skip(22);
      report.fieldsDropped++;
      return 11;
    case 26: // index (찾아보기) mark
      r.skip(244);
      return 122;
    case 28: // outline shape/number
      r.skip(62);
      return 31;
    case 1: {
      // Reserved code; rhwp observed literal digits in its payload.
      const v = r.u32();
      const ch2 = r.u16();
      const d1 = (v >>> 16) & 0xffff;
      let s = '';
      if (d1 >= 0x30 && d1 <= 0x39) s += String.fromCharCode(d1);
      if (ch2 >= 0x30 && ch2 <= 0x39) s += String.fromCharCode(ch2);
      sink.text(s, shape);
      return 3;
    }
    case 18: {
      // auto number
      const buf = r.bytesN(6);
      const type = u16At(buf, 0);
      if (type === 0) sink.push({ kind: 'pageNumber', charShapeId: shape });
      else if (type >= 3) report.fieldsDropped++; // picture/table/equation numbers
      // 1/2 = footnote/endnote numbers: the note control carries the marker.
      return 3;
    }
    case 19: // new number
    case 21: // odd/even page adjustment, page hide
      r.skip(6);
      return 3;
    case 20: {
      // page-number position (쪽 번호 매기기)
      const buf = r.bytesN(6);
      applyPageNumberPosition(st.section, u16At(buf, 0), u16At(buf, 2));
      return 3;
    }
    default:
      return parseObjectControl(r, st, depth, ch, sink);
  }
}

function applyPageNumberPosition(section: HwpSection, position: number, format: number): void {
  if (section.pageNumberPosition || position === 0 || position > 10) return;
  // Formats 3–5 are 0–2 (arabic, upper/lower roman) drawn as "- n -".
  if (format >= 3 && format <= 5) section.pageNumberDecoration = { dash: '-' };
  const top = position <= 3 || position === 7 || position === 9;
  section.pageNumberPosition = top ? 'top' : 'bottom';
  const aligns: Record<number, 'left' | 'center' | 'right'> = {
    1: 'left',
    2: 'center',
    3: 'right',
    4: 'left',
    5: 'center',
    6: 'right',
    7: 'right',
    8: 'right',
    9: 'left',
    10: 'left',
  };
  section.pageNumberAlign = aligns[position];
}

/** Object-style control: 8-byte header (4 slots) + uncounted data. */
function parseObjectControl(r: Hwp3Reader, st: Hwp3State, depth: number, ch: number, sink: InlineSink): number {
  const report = st.ctx.report;
  const length = r.u32();
  r.u16(); // trailing copy of the code
  switch (ch) {
    case 10: {
      const control = parseBoxObject(r, st, depth);
      if (control) sink.control(control);
      return 3;
    }
    case 11:
      sink.control(parsePicture(r, st, depth));
      return 3;
    case 14: {
      const info = r.bytesN(84);
      sink.control({
        kind: 'shape',
        shapeType: 'line',
        width: u16At(info, 42) * HWP3_UNIT,
        height: u16At(info, 44) * HWP3_UNIT,
        placement: placementOf(info),
      });
      return 3;
    }
    case 15: {
      // hidden comment (숨은 설명)
      r.skip(8);
      const paras = parseSubList(r, st, depth);
      if (hasText(paras)) report.unknownControls++;
      sink.control({ kind: 'unsupported', name: 'memo' });
      return 3;
    }
    case 16: {
      // header / footer
      const info = r.bytesN(10);
      const paragraphs = parseSubList(r, st, depth);
      const applyRaw = info[9];
      const apply = applyRaw === 1 ? 'even' : applyRaw === 2 ? 'odd' : 'both';
      if (info[8] === 1) st.section.footers.push({ kind: 'footer', apply, paragraphs });
      else st.section.headers.push({ kind: 'header', apply, paragraphs });
      return 3;
    }
    case 17: {
      // footnote / endnote
      const info = r.bytesN(14);
      const paragraphs = parseSubList(r, st, depth);
      sink.control({ kind: u16At(info, 10) === 1 ? 'endnote' : 'footnote', paragraphs });
      return 3;
    }
    case 29: // cross reference
      if (length < 1_000_000) r.skip(length);
      report.fieldsDropped++;
      return 3;
    case 5: // field code
      r.skip(length);
      report.fieldsDropped++;
      return 3;
    case 6: // bookmark
      r.skip(34);
      return 3;
    case 7: // date format: 84-byte struct; like rhwp, only its header is counted
      // (no Hancom-saved sample proves it is counted in full like code 8).
      r.skip(76);
      report.fieldsDropped++;
      return 3;
    case 8: // date code: fixed 96-byte struct counted in full (rhwp, Hancom-saved evidence)
      r.skip(88);
      report.fieldsDropped++;
      return 47;
    default:
      // Unknown / reserved code: header only.
      return 3;
  }
}

function placementOf(info: Uint8Array): HwpPlacement {
  return info[8] === 0 ? 'inline' : 'floating';
}

function parseSubList(r: Hwp3Reader, st: Hwp3State, depth: number): HwpParagraph[] {
  const out: HwpParagraph[] = [];
  parseParagraphList(r, st, depth + 1, out);
  return out;
}

export function hasText(paras: HwpParagraph[]): boolean {
  return paras.some((p) =>
    p.inlines.some(
      (inl) =>
        (inl.kind === 'text' && inl.text.trim() !== '') ||
        inl.kind === 'control' ||
        inl.kind === 'pageNumber',
    ),
  );
}

function plainText(paras: HwpParagraph[]): string {
  return paras
    .map((p) =>
      p.inlines
        .map((inl) => (inl.kind === 'text' ? inl.text : inl.kind === 'tab' ? '\t' : inl.kind === 'lineBreak' ? '\n' : ''))
        .join(''),
    )
    .join('\n')
    .trim();
}

const CELL_INFO_SIZE = 27;

function cellBorder(v: number): HwpBorder {
  switch (v) {
    case 1:
      return { type: 'solid', widthMm: 0.12 };
    case 2:
      return { type: 'solid', widthMm: 0.4 };
    case 3:
      return { type: 'dot', widthMm: 0.12 };
    case 4:
      return { type: 'double', widthMm: 0.5 };
    default:
      return { type: 'none' as HwpLineType, widthMm: 0.1 };
  }
}

/** Blend a palette cell colour over white by `shade` percent (rhwp (MIT) table-cell formula). */
function cellShade(index: number, shade: number): string {
  return paletteShade(index, shade, true);
}

/**
 * Code 10: table / text box / equation / button box. 84-byte info, 27-byte
 * cell records, one paragraph list per cell, then a caption list.
 */
function parseBoxObject(r: Hwp3Reader, st: Hwp3State, depth: number): HwpControl | null {
  const info = r.bytesN(84);
  const objType = u16At(info, 78);
  const cellCount = u16At(info, 80);
  if (cellCount > st.ctx.limits.maxTableCells) {
    throw new HwpImportError('limit', `Table too large (${cellCount} cells)`);
  }
  const cellBuf = r.bytesN(CELL_INFO_SIZE * cellCount);
  const placement = placementOf(info);
  const width = u16At(info, 42) * HWP3_UNIT;
  const height = u16At(info, 44) * HWP3_UNIT;
  const padding: [number, number, number, number] = [
    i16At(info, 34) * HWP3_UNIT,
    i16At(info, 36) * HWP3_UNIT,
    i16At(info, 38) * HWP3_UNIT,
    i16At(info, 40) * HWP3_UNIT,
  ];

  interface RawCell {
    x: number;
    y: number;
    w: number;
    h: number;
    rec: Uint8Array;
    paragraphs: HwpParagraph[];
  }
  const raws: RawCell[] = [];
  for (let k = 0; k < cellCount; k++) {
    const rec = cellBuf.subarray(k * CELL_INFO_SIZE, (k + 1) * CELL_INFO_SIZE);
    raws.push({
      x: u16At(rec, 4) * HWP3_UNIT,
      y: u16At(rec, 6) * HWP3_UNIT,
      w: u16At(rec, 8) * HWP3_UNIT,
      h: u16At(rec, 10) * HWP3_UNIT,
      rec,
      paragraphs: parseSubList(r, st, depth),
    });
  }
  const caption = parseSubList(r, st, depth);

  if (objType === 2) {
    // Equation box: the script is the text of its single cell.
    return {
      kind: 'equation',
      script: raws.map((c) => plainText(c.paragraphs)).join('\n').trim(),
      width,
      height,
      placement,
    };
  }
  if (objType === 1 || objType === 3) {
    // Text box (글상자) / push button: flatten the cell text.
    const textParagraphs = raws.flatMap((c) => c.paragraphs);
    return {
      kind: 'shape',
      shapeType: objType === 1 ? 'textBox' : 'button',
      width,
      height,
      placement,
      textParagraphs,
    };
  }

  const table = buildTable(st, raws, placement, padding);
  table.width = width;
  table.height = height;
  if (hasText(caption)) table.caption = caption;
  return table;
}

/** Grid reconstruction from cell rectangles (approach ported from rhwp (MIT)). */
function buildTable(
  st: Hwp3State,
  raws: { x: number; y: number; w: number; h: number; rec: Uint8Array; paragraphs: HwpParagraph[] }[],
  placement: HwpPlacement,
  padding: [number, number, number, number],
): HwpTable {
  const uniq = (vals: number[]) => Array.from(new Set(vals)).sort((a, b) => a - b);
  const xs = uniq([...raws.map((c) => c.x), ...raws.map((c) => c.x + c.w)]);
  const ys = uniq([...raws.map((c) => c.y), ...raws.map((c) => c.y + c.h)]);
  // Cell rectangles of neighbouring cells may disagree by a few units; an
  // edge snaps to the nearest grid line.
  const snap = (lines: number[], v: number) => {
    let best = 0;
    for (let k = 1; k < lines.length; k++) if (Math.abs(lines[k] - v) < Math.abs(lines[best] - v)) best = k;
    return best;
  };
  const colCount = Math.max(1, xs.length - 1);
  const rowCount = Math.max(1, ys.length - 1);
  if (rowCount * colCount > st.ctx.limits.maxTableCells) {
    throw new HwpImportError('limit', `Table too large (${rowCount}×${colCount})`);
  }

  const occupied = new Uint8Array(rowCount * colCount);
  const cells: HwpTableCell[] = [];
  const ordered = raws
    .map((c) => ({ c, row: Math.min(snap(ys, c.y), rowCount - 1), col: Math.min(snap(xs, c.x), colCount - 1) }))
    .sort((a, b) => a.row - b.row || a.col - b.col);
  for (const { c, row, col } of ordered) {
    if (occupied[row * colCount + col]) continue; // duplicate position
    let colSpan = Math.max(1, Math.min(snap(xs, c.x + c.w) - col, colCount - col));
    let rowSpan = Math.max(1, Math.min(snap(ys, c.y + c.h) - row, rowCount - row));
    for (let k = 1; k < colSpan; k++) {
      if (occupied[row * colCount + col + k]) {
        colSpan = k;
        break;
      }
    }
    outer: for (let k = 1; k < rowSpan; k++) {
      for (let cc = col; cc < col + colSpan; cc++) {
        if (occupied[(row + k) * colCount + cc]) {
          rowSpan = k;
          break outer;
        }
      }
    }
    for (let rr = row; rr < row + rowSpan; rr++) {
      for (let cc = col; cc < col + colSpan; cc++) occupied[rr * colCount + cc] = 1;
    }
    const rec = c.rec;
    const shade = rec[24];
    const fill: HwpBorderFill = {
      left: cellBorder(rec[20]),
      right: cellBorder(rec[21]),
      top: cellBorder(rec[22]),
      bottom: cellBorder(rec[23]),
    };
    // 1 = `\`, 2 = `/`, 3 = both.
    const diagonal = rec[25] & 3;
    if (diagonal) fill.diagonal = { line: cellBorder(1), slash: (diagonal & 2) !== 0, backSlash: (diagonal & 1) !== 0 };
    if (shade > 0 && shade <= 100) fill.fillColor = cellShade(u16At(rec, 2), shade);
    const valign = rec[19];
    cells.push({
      row,
      col,
      rowSpan,
      colSpan,
      width: c.w,
      height: c.h,
      borderFillId: st.borderFills.intern(fill),
      verticalAlign: valign === 1 ? 'middle' : valign === 2 ? 'bottom' : 'top',
      padding,
      paragraphs: c.paragraphs.length > 0 ? c.paragraphs : [emptyParagraph()],
    });
  }
  // Fill grid holes so every position is owned by some cell.
  for (let rr = 0; rr < rowCount; rr++) {
    for (let cc = 0; cc < colCount; cc++) {
      if (occupied[rr * colCount + cc]) continue;
      cells.push({
        row: rr,
        col: cc,
        rowSpan: 1,
        colSpan: 1,
        width: xs[cc + 1] - xs[cc],
        height: ys[rr + 1] - ys[rr],
        verticalAlign: 'top',
        paragraphs: [emptyParagraph()],
      });
    }
  }
  cells.sort((a, b) => a.row - b.row || a.col - b.col);
  return { kind: 'table', rowCount, colCount, cells, placement };
}

function emptyParagraph(): HwpParagraph {
  return { paraShapeId: DEFAULT_PARA_SHAPE_ID, styleId: 0, inlines: [] };
}

/**
 * Code 11: picture. 348-byte info, `info[0..4]` bytes of extra data
 * (drawing-object tree for type 3, OLE info for type 1), then a caption list.
 * Picture types: 0 = linked file, 1 = OLE, 2 = embedded image, 3 = drawing.
 */
function parsePicture(r: Hwp3Reader, st: Hwp3State, depth: number): HwpControl {
  const info = r.bytesN(348);
  const ext = r.bytesN(u32At(info, 0));
  const caption = parseSubList(r, st, depth);
  const width = u16At(info, 42) * HWP3_UNIT;
  const height = u16At(info, 44) * HWP3_UNIT;
  const placement = placementOf(info);
  const picType = info[74];

  if (picType === 3) {
    const drawing = parseDrawing(ext, st, depth);
    return {
      kind: 'shape',
      shapeType: drawing?.shapeType ?? 'drawing',
      width,
      height,
      placement,
      ...(drawing?.textParagraphs ? { textParagraphs: drawing.textParagraphs } : {}),
      ...(drawing?.children ? { children: drawing.children } : {}),
      ...(drawing?.drawing ? { drawing: drawing.drawing } : {}),
    };
  }
  if (picType === 1) {
    st.ctx.report.oleObjects++;
    return { kind: 'unsupported', name: 'ole' };
  }
  const name = decodeKchar(info.subarray(83, 83 + 256)).trim();
  if (!name) {
    st.ctx.report.imagesSkipped++;
    return { kind: 'unsupported', name: 'picture' };
  }
  let key = st.pictures.get(name);
  if (!key) {
    key = name;
    st.pictures.set(name, key);
  }
  const pic: HwpControl = { kind: 'picture', binDataId: key, width, height, placement };
  if (hasText(caption)) pic.caption = caption;
  return pic;
}

