/**
 * HWP 5.0 CTRL_HEADER dispatch (spec §4.3.6–4.3.10, 표 71 control ids).
 *
 * Section-level controls (`secd`, `cold`, `pgnp`, `head`, `foot`) update
 * the section being built and produce no inline; object controls become
 * `{ kind: 'control' }` inlines. Field controls (`%xxx`) are handled by the
 * paragraph decoder because they bracket text.
 *
 * Ported from rhwp (MIT) `src/parser/control.rs` and
 * `src/parser/body_text.rs` (`parse_section_def`, `parse_page_def`,
 * `parse_column_def_ctrl`).
 */
import type {
  HwpColumns,
  HwpFootnoteShape,
  HwpHidden,
  HwpInline,
  HwpMasterPage,
  HwpPageApply,
  HwpPageDef,
  HwpPageNumberDecoration,
  HwpSection,
} from '../ir.js';
import { hiddenParts } from '../ir.js';
import { readCommonObjAttr, splitLists, type BodyEnv } from './body-common.js';
import { ByteReader, TAG, ctrlIdToString, type HwpRecordNode } from './records.js';
import { parseGso } from './shape.js';
import { parseTable } from './table.js';

/** Controls with nothing to import (navigation marks, page toggles, hidden notes). */
const SILENT = new Set(['bokm', 'idxm', 'pgct', 'nwno', 'tcmt']);

/** 표 147: bit 0 header, 1 footer, 5 page number; the others are not read at all. */
function hiddenPartsOf(bits: number): HwpHidden | undefined {
  return hiddenParts((bits & 0x01) !== 0, (bits & 0x02) !== 0, (bits & 0x20) !== 0);
}

/** 표 133; the length of the line takes four bytes, not the two it says. */
function readFootnoteShape(data: Uint8Array): HwpFootnoteShape | undefined {
  if (data.byteLength < 22) return undefined;
  const r = new ByteReader(data);
  r.skip(4 + 2 + 2); // attributes, user symbol, prefix
  const suffix = String.fromCharCode(r.u16());
  r.skip(2 + 4); // first number, length of the line
  const [above, below, between] = [r.u16(), r.u16(), r.u16()];
  return { above, below, between, ...((suffix === ')' || suffix === '.') && { suffix }) };
}

export function readCtrlId(node: HwpRecordNode): string {
  return node.data.byteLength >= 4 ? ctrlIdToString(new ByteReader(node.data).u32()) : '';
}

/** 표 138: columns of one width have the gap between them, others a width and a gap each instead. */
export function readColumns(node: HwpRecordNode): HwpColumns {
  const r = new ByteReader(node.data);
  r.skip(4);
  const attr = r.remaining >= 2 ? r.u16() : 0;
  const count = Math.max(1, (attr >>> 2) & 0xff);
  if (count === 1 || attr & (1 << 12)) return { count, gap: r.remaining >= 2 ? r.u16() : 0 };
  // The second word of attributes, which stands behind the gap of columns of one width.
  if (r.remaining >= 2) r.skip(2);
  const sizes: [number, number][] = [];
  while (sizes.length < count && r.remaining >= 4) sizes.push([r.u16(), r.u16()]);
  return { count, gap: 0, sizes };
}

export function decodeControl(
  node: HwpRecordNode,
  env: BodyEnv,
  depth: number,
  charShapeId: number,
): HwpInline[] {
  const id = readCtrlId(node);
  const r = new ByteReader(node.data);
  r.skip(4);
  const section = env.section;
  switch (id) {
    case 'secd':
      if (!env.sectionDefSeen) {
        env.sectionDefSeen = true;
        const flags = r.remaining >= 4 ? r.u32() : 0;
        if (flags & (1 << 19)) section.hideEmptyAtPageTop = true;
        // 표 130: the same bits as those of `pghd`.
        const hidden = hiddenPartsOf(flags);
        if (hidden) section.hidesFirst = hidden;
        const pageDef = node.children.find((c) => c.tag === TAG.PAGE_DEF);
        if (pageDef) section.pageDef = readPageDef(pageDef.data);
        const footnotes = node.children.find((c) => c.tag === TAG.FOOTNOTE_SHAPE);
        if (footnotes) section.footnotes = readFootnoteShape(footnotes.data);
        const masterPages = readMasterPages(node, flags, env, depth);
        if (masterPages.length > 0) section.masterPages = masterPages;
      }
      return [];
    case 'pghd':
      env.hides = { ...env.hides, ...hiddenPartsOf(r.remaining >= 4 ? r.u32() : 0) };
      return [];
    case 'cold':
      section.columnCount ??= readColumns(node).count;
      return [];
    case 'pgnp': {
      const attr = r.remaining >= 4 ? r.u32() : 0;
      if (applyPageNumberPos(section, (attr >>> 8) & 0x0f)) {
        // 표 149: user symbol, prefix, suffix, dash — one WCHAR each.
        const chars = [0, 0, 0, 0].map(() => (r.remaining >= 2 ? r.u16() : 0));
        const decoration = pageNumberDecoration(chars[1], chars[2], chars[3]);
        if (decoration) section.pageNumberDecoration = decoration;
      }
      return [];
    }
    case 'head':
    case 'foot': {
      const a = r.u32() & 3;
      const apply: HwpPageApply = a === 1 ? 'even' : a === 2 ? 'odd' : 'both';
      const list = splitLists(node.children)[0];
      const paragraphs = list ? env.parseParagraphs(list.paragraphs, depth + 1) : [];
      if (id === 'head') section.headers.push({ kind: 'header', apply, paragraphs });
      else section.footers.push({ kind: 'footer', apply, paragraphs });
      return [];
    }
    case 'atno': {
      const type = r.u32() & 0x0f;
      const number = r.u16();
      if (type === 0) return [{ kind: 'pageNumber', charShapeId }];
      // Picture / table / equation caption numbers: keep the stored number.
      if (type >= 3 && type <= 5 && number > 0) {
        return [{ kind: 'text', charShapeId, text: String(number) }];
      }
      return [];
    }
    case 'fn  ':
    case 'en  ': {
      const list = splitLists(node.children)[0];
      return [
        {
          kind: 'control',
          control: {
            kind: id === 'fn  ' ? 'footnote' : 'endnote',
            paragraphs: list ? env.parseParagraphs(list.paragraphs, depth + 1) : [],
          },
        },
      ];
    }
    case 'eqed': {
      const common = readCommonObjAttr(r);
      const eq = node.children.find((c) => c.tag === TAG.EQEDIT);
      let script = '';
      if (eq) {
        const e = new ByteReader(eq.data);
        e.u32(); // attributes
        script = e.hwpString();
      }
      return [
        {
          kind: 'control',
          control: {
            kind: 'equation',
            script,
            width: common.width,
            height: common.height,
            placement: common.placement,
          },
        },
      ];
    }
    case 'tbl ':
      return [{ kind: 'control', control: parseTable(node, env, depth) }];
    case 'gso ':
      return [{ kind: 'control', control: parseGso(node, env, depth) }];
    case 'tdut': {
      // 덧말 (ruby): keep the base text, drop the annotation.
      const text = r.hwpString();
      return text ? [{ kind: 'text', charShapeId, text }] : [];
    }
    case 'tcps': {
      // 글자 겹침: keep the overlapped characters as plain text.
      const text = r.hwpString();
      return text ? [{ kind: 'text', charShapeId, text }] : [];
    }
    case 'form':
      env.read.report.unknownControls += 1;
      return [{ kind: 'control', control: { kind: 'unsupported', name: 'form' } }];
    default:
      if (SILENT.has(id)) return [];
      if (splitLists(node.children).length > 0) env.read.report.unknownControls += 1;
      return [{ kind: 'control', control: { kind: 'unsupported', name: id.trim() || 'unknown' } }];
  }
}

/**
 * 바탕쪽 lists stored as LIST_HEADER children of `secd` (spec 표 139: the
 * LIST_HEADER carries text width/height, refs and extension flags after
 * the common 8-byte list prefix). Section-def bits 29/30/31 say which of
 * both/even/odd exist, and the lists are stored in that bit order — so an
 * even+odd section (0xc0000000) stores the even list first (verified
 * against Hangul 12.30 saves; rhwp `master_page_apply_to` tests). Only when
 * the bit count disagrees with the list count does the fallback order
 * both, odd, even apply. Lists past `maxMasterPages` are counted as dropped.
 *
 * Ported from rhwp (MIT) `src/parser/body_text.rs`
 * (`parse_master_pages_from_raw`, `master_page_apply_to`).
 */
function readMasterPages(node: HwpRecordNode, flags: number, env: BodyEnv, depth: number): HwpMasterPage[] {
  const lists = splitLists(node.children).filter((list) => {
    // A 0×0 area is not a master page (a misfiled memo/note text box).
    const r = new ByteReader(list.header.data);
    if (r.remaining < 16) return false;
    r.skip(8);
    return r.u32() > 0 || r.u32() > 0;
  });
  const flagged = ([[29, 'both'], [30, 'even'], [31, 'odd']] as const)
    .filter(([bit]) => (flags >>> bit) & 1)
    .map(([, apply]) => apply);
  const order: HwpPageApply[] = flagged.length === lists.length ? [...flagged] : ['both', 'odd', 'even'];
  const max = env.read.limits.maxMasterPages;
  if (lists.length > max) env.read.report.masterPagesDropped += lists.length - max;
  return lists.slice(0, max).map((list, i) => {
    const r = new ByteReader(list.header.data);
    r.skip(18);
    // 0 = regular; 3 = the section's last page; n + 3 = page n. Bit 1
    // marks an extension master page.
    const ext = r.remaining >= 2 ? r.u16() : 0;
    const page: HwpMasterPage = {
      apply: order[i] ?? 'both',
      paragraphs: env.parseParagraphs(list.paragraphs, depth + 1),
    };
    if (ext >= 3 || ext & 0x02) page.pageSpecific = true;
    return page;
  });
}

function readPageDef(data: Uint8Array): HwpPageDef {
  const r = new ByteReader(data);
  const width = r.u32();
  const height = r.u32();
  const marginLeft = r.u32();
  const marginRight = r.u32();
  const marginTop = r.u32();
  const marginBottom = r.u32();
  const marginHeader = r.u32();
  const marginFooter = r.u32();
  const marginGutter = r.u32();
  const attr = r.u32();
  return {
    width,
    height,
    landscape: (attr & 1) !== 0,
    marginLeft,
    marginRight,
    marginTop,
    marginBottom,
    marginHeader,
    marginFooter,
    marginGutter,
  };
}

/**
 * 표 150: 0 none, 1–3 top left/center/right, 4–6 bottom left/center/right,
 * 7 outer top, 8 outer bottom, 9 inner top, 10 inner bottom.
 */
function applyPageNumberPos(section: HwpSection, pos: number): boolean {
  if (pos === 0 || pos > 10 || section.pageNumberPosition) return false;
  const top = pos <= 3 || pos === 7 || pos === 9;
  let align: 'left' | 'center' | 'right';
  if (pos <= 6) align = (['left', 'center', 'right'] as const)[(pos - 1) % 3];
  else align = pos === 7 || pos === 8 ? 'right' : 'left';
  section.pageNumberPosition = top ? 'top' : 'bottom';
  section.pageNumberAlign = align;
  return true;
}

/** Visible decoration characters (NUL and whitespace mean none). */
function pageNumberDecoration(prefix: number, suffix: number, dash: number): HwpPageNumberDecoration | undefined {
  const decoration: HwpPageNumberDecoration = {};
  const visible = (code: number) => {
    const ch = code ? String.fromCharCode(code) : '';
    return ch.trim() ? ch : undefined;
  };
  const p = visible(prefix);
  const s = visible(suffix);
  const d = visible(dash);
  if (p) decoration.prefix = p;
  if (s) decoration.suffix = s;
  if (d) decoration.dash = d;
  return p || s || d ? decoration : undefined;
}
