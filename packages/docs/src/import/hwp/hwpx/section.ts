/**
 * `Contents/sectionN.xml` → `HwpSection`.
 *
 * Structure: `hs:sec > hp:p > hp:run > (hp:t | hp:ctrl | object…)`.
 * Section properties (`hp:secPr`) ride inside the first run; headers,
 * footers, footnotes, fields and page numbers are `hp:ctrl` children;
 * tables, pictures, equations and drawing objects are direct run children.
 * Element names are matched by local name (real files use generated
 * prefixes such as `ns1:`). Unknown elements are skipped, never fatal.
 */
import {
  MAX_TEXT_COLUMNS,
  type HwpCellZone,
  type HwpColumns,
  type HwpControl,
  type HwpHeaderFooter,
  type HwpHidden,
  hiddenParts,
  type HwpInline,
  type HwpMasterPage,
  type HwpObjectPosition,
  type HwpPageApply,
  type HwpPageDef,
  type HwpParagraph,
  type HwpPlacement,
  type HwpSection,
  type HwpShape,
  type HwpTable,
  type HwpTableCell,
  type HwpTablePageBreak,
  type HwpTextBoxFrame,
  hasTable,
  laidOutBottom,
  laidOutLines,
  type HwpTextWrap,
  noteHidden,
  pushBesideHidden,
} from '../ir.js';
import { checkDepth, HwpImportError, type HwpReadContext } from '../limits.js';
import { memberBox } from '../drawing.js';
import { shapeDrawing, shapeMatrix, shapeOutline } from './drawing.js';
import { resolveId, type HwpxHeader } from './header.js';
import {
  attr,
  boolAttr,
  child,
  children,
  descendant,
  elementChildren,
  intAttr,
  isElement,
  isText,
  localName,
  pickSwitchBranch,
  signedAttr,
  textOf,
} from './xml.js';

/** Drawing objects that become `HwpShape`. */
const SHAPE_ELEMENTS = new Set([
  'rect',
  'ellipse',
  'line',
  'arc',
  'polygon',
  'curve',
  'connectLine',
  'textart',
  'container',
]);

/** Form controls (누름 단추, 체크 박스…): no IR equivalent. */
const FORM_ELEMENTS = new Set(['btn', 'radioBtn', 'checkBtn', 'comboBox', 'listBox', 'edit', 'scrollBar']);

/** Inline markers inside `hp:t` / runs that carry no content of their own. */
const SILENT_ELEMENTS = new Set([
  'markpenBegin',
  'markpenEnd',
  'titleMark',
  'insertBegin',
  'insertEnd',
  'deleteBegin',
  'deleteEnd',
  'linesegarray',
  'bookmark',
  'newNum',
  'pageNumCtrl',
  'indexmark',
  'colPr',
]);

/** Controls that show nothing where they stand, yet are a character there. */
const HIDDEN_CONTROLS = new Set([
  'header', 'footer', 'pageNum', 'fieldBegin', 'bookmark', 'newNum', 'pageNumCtrl', 'pageHiding', 'indexmark',
]);

/** Strip C0 controls (tab handled separately) from source text. */
const CONTROL_CHARS = /[\u0000-\u0008\u000a-\u001f\u007f]/g;

interface FieldFrame {
  id?: string;
  href?: string;
  /** Text that is only a hint of what to fill in. */
  hint?: string;
}

/** `hp:colPr`: columns of one width, or a `hp:colSz` for each. */
function readColumns(el: Element): HwpColumns {
  const sizes = children(el, 'colSz').map((size): [number, number] => [intAttr(size, 'width', 0), Math.max(0, intAttr(size, 'gap', 0))]);
  return {
    count: Math.min(MAX_TEXT_COLUMNS, Math.max(1, intAttr(el, 'colCount', 1))),
    gap: Math.max(0, intAttr(el, 'sameGap', 0)),
    ...(sizes.length > 0 && !boolAttr(el, 'sameSz') && { sizes }),
  };
}

/** Accumulates one paragraph's inline sequence, merging adjacent text. */
class InlineBuilder {
  readonly inlines: HwpInline[] = [];
  /** Whether a control that shows nothing came right before. */
  private hidden = false;

  /** The char shape of the first run that has anything to show. */
  lead?: number;

  /** What the last column definition in it says. */
  columns?: HwpColumns;

  constructor(readonly fields: FieldFrame[]) {}

  get href(): string | undefined {
    for (let i = this.fields.length - 1; i >= 0; i--) {
      if (this.fields[i].href !== undefined) return this.fields[i].href;
    }
    return undefined;
  }

  text(text: string, charShapeId: number): void {
    const clean = text.replace(CONTROL_CHARS, '');
    if (clean === '' || clean === this.fields[this.fields.length - 1]?.hint) return;
    const href = this.href;
    const last = this.inlines[this.inlines.length - 1];
    if (last && last.kind === 'text' && last.charShapeId === charShapeId && last.href === href) {
      last.text += clean;
      return;
    }
    this.inlines.push(href === undefined ? { kind: 'text', charShapeId, text: clean } : { kind: 'text', charShapeId, text: clean, href });
  }

  push(inline: HwpInline): void {
    pushBesideHidden(this.inlines, inline, this.hidden);
    this.hidden = false;
  }

  /** A control that shows nothing. */
  hide(): void {
    this.hidden = true;
    noteHidden(this.inlines);
  }
}

export class SectionReader {
  readonly section: HwpSection = { headers: [], footers: [], paragraphs: [] };
  /** `outlineShapeIDRef` of the section's `hp:secPr`, if declared. */
  outlineShapeIdRef?: string;
  /** Manifest ids of the section's master pages (`hp:secPr > hp:masterPage@idRef`). */
  readonly masterPageRefs: string[] = [];
  /** What the paragraph of the body being read hides on its page. */
  private hides: HwpHidden | undefined;
  private sawSecPr = false;
  private sawColPr = false;

  constructor(
    private readonly ctx: HwpReadContext,
    private readonly header: HwpxHeader,
  ) {}

  read(root: Element): HwpSection {
    this.section.paragraphs = this.paragraphList(root, 0);
    return this.section;
  }

  /**
   * A `Contents/masterpageN.xml` part (root `masterPage`, content in its
   * `hp:subList`) → appended to the section's master pages. `type` is
   * BOTH/EVEN/ODD, or LAST_PAGE/OPTIONAL_PAGE for page-bound ones.
   */
  readMasterPage(root: Element): void {
    if (localName(root) !== 'masterPage') return;
    const type = (attr(root, 'type') ?? 'BOTH').toUpperCase().replace(/[^A-Z]/g, '');
    const page: HwpMasterPage = {
      apply: type === 'EVEN' ? 'even' : type === 'ODD' ? 'odd' : 'both',
      paragraphs: this.subListParagraphs(root, 0),
    };
    if (type === 'LASTPAGE' || type === 'OPTIONALPAGE') page.pageSpecific = true;
    (this.section.masterPages ??= []).push(page);
  }

  // -------------------------------------------------------------------------
  // Paragraphs

  /** Paragraphs that are direct children of `container` (a `hs:sec` or `hp:subList`). */
  private paragraphList(container: Element, depth: number): HwpParagraph[] {
    checkDepth(this.ctx, depth);
    const fields: FieldFrame[] = [];
    const out: HwpParagraph[] = [];
    const visit = (el: Element) => {
      for (const c of elementChildren(el)) {
        const name = localName(c);
        if (name === 'p') out.push(this.paragraph(c, depth, fields));
        else if (name === 'switch') {
          const branch = pickSwitchBranch(c, () => false);
          if (branch) visit(branch);
        }
      }
    };
    visit(container);
    return out;
  }

  /** Paragraphs of the first `hp:subList` child of `el` (header, cell, note…). */
  private subListParagraphs(el: Element, depth: number): HwpParagraph[] {
    const sub = child(el, 'subList');
    return sub ? this.paragraphList(sub, depth + 1) : [];
  }

  private paragraph(p: Element, depth: number, fields: FieldFrame[]): HwpParagraph {
    const para: HwpParagraph = {
      paraShapeId: resolveId(this.header.maps.paraPr, attr(p, 'paraPrIDRef')) ?? 0,
      styleId: resolveId(this.header.maps.style, attr(p, 'styleIDRef')) ?? 0,
      inlines: [],
    };
    if (boolAttr(p, 'pageBreak')) para.breakBefore = 'page';
    else if (boolAttr(p, 'columnBreak')) para.breakBefore = 'column';

    const b = new InlineBuilder(fields);
    const visit = (el: Element) => {
      for (const c of elementChildren(el)) {
        const name = localName(c);
        if (name === 'run') this.run(c, b, depth);
        else if (name === 'switch') {
          const branch = pickSwitchBranch(c, () => false);
          if (branch) visit(branch);
        }
      }
    };
    visit(p);
    para.inlines = b.inlines;
    if (b.columns) para.columns = b.columns;
    const firstRun = child(p, 'run');
    // Also for tabs and line breaks before any text, which have no shape of their own.
    const lead = para.inlines.find((i) => i.kind !== 'control');
    if (firstRun && lead?.kind !== 'text') {
      const runShape = b.lead ?? resolveId(this.header.maps.charPr, attr(firstRun, 'charPrIDRef'));
      if (runShape !== undefined) para.charShapeId = runShape;
    }
    // The mark has the look of the last run, which holds nothing else when its own differs.
    const lastRun = children(p, 'run').at(-1);
    const markShape = lastRun && resolveId(this.header.maps.charPr, attr(lastRun, 'charPrIDRef'));
    if (markShape !== undefined) para.markCharShapeId = markShape;
    const lines = child(p, 'linesegarray');
    const bottom = lines && laidOutBottom(
      children(lines, 'lineseg').map((line) => [intAttr(line, 'vertpos', 0), intAttr(line, 'vertsize', 0)] as const));
    if (bottom !== undefined) para.laidOutBottom = bottom;
    const laidOut = lines && laidOutLines(children(lines, 'lineseg').map((line) => [
      signedAttr(line, 'vertpos', 0), signedAttr(line, 'horzpos', 0), signedAttr(line, 'horzsize', 0),
    ] as const));
    if (laidOut) para.laidOut = laidOut;
    if (lines && laidOut && hasTable(para)) {
      laidOut.sizes = children(lines, 'lineseg').map((line) => [signedAttr(line, 'vertpos', 0), signedAttr(line, 'vertsize', 0), signedAttr(line, 'spacing', 0)] as const);
    }
    // Controls count for more than one character, and not all of them are kept.
    const plain = para.inlines.every(({ kind }) => kind === 'text' || kind === 'lineBreak')
      && children(p, 'run').every((run) => elementChildren(run).every((c) => localName(c) === 't'));
    if (lines && laidOut && plain) {
      para.lines = children(lines, 'lineseg').map((line) => ({ start: intAttr(line, 'textpos', 0), width: signedAttr(line, 'horzsize', 0) }));
    }
    if (depth === 0 && this.hides) {
      para.hides = this.hides;
      this.hides = undefined;
    }
    return para;
  }

  private run(run: Element, b: InlineBuilder, depth: number): void {
    const cs = resolveId(this.header.maps.charPr, attr(run, 'charPrIDRef')) ?? 0;
    for (const c of elementChildren(run)) {
      if (localName(c) === 'ctrl') {
        for (const g of elementChildren(c)) this.item(g, cs, b, depth);
      } else {
        this.item(c, cs, b, depth);
      }
      if (b.lead === undefined && b.inlines.some((i) => i.kind !== 'control')) b.lead = cs;
    }
  }

  /** One run child (or `hp:ctrl` child). */
  private item(el: Element, cs: number, b: InlineBuilder, depth: number): void {
    const name = localName(el);
    const report = this.ctx.report;
    if (HIDDEN_CONTROLS.has(name)) b.hide();
    switch (name) {
      case 't':
        this.textElement(el, cs, b);
        return;
      case 'secPr':
        this.secPr(el);
        return;
      case 'pageHiding':
        this.hides = { ...this.hides, ...hiddenParts(boolAttr(el, 'hideHeader'), boolAttr(el, 'hideFooter'), boolAttr(el, 'hidePageNum')) };
        return;
      case 'colPr':
        // Those of the body are its section's.
        if (depth > 0) b.columns = readColumns(el);
        if (!this.sawColPr) {
          this.sawColPr = true;
          this.section.columnCount = readColumns(el).count;
        }
        return;
      case 'header':
      case 'footer':
        this.headerFooter(el, name, depth);
        return;
      case 'pageNum':
        this.pageNum(el);
        return;
      case 'autoNum':
        this.autoNum(el, cs, b);
        return;
      case 'fieldBegin':
        this.fieldBegin(el, b);
        return;
      case 'fieldEnd':
        this.fieldEnd(el, b);
        return;
      case 'footNote':
      case 'endNote':
        b.push({
          kind: 'control',
          control: { kind: name === 'footNote' ? 'footnote' : 'endnote', paragraphs: this.subListParagraphs(el, depth) },
        });
        return;
      case 'compose': {
        const text = attr(el, 'composeText');
        if (text) b.text(text, cs);
        return;
      }
      case 'dutmal': {
        const main = child(el, 'mainText');
        if (main) b.text(textOf(main), cs);
        return;
      }
      case 'tab':
        b.push({ kind: 'tab' });
        return;
      case 'lineBreak':
        b.push({ kind: 'lineBreak' });
        return;
      case 'switch': {
        // Objects with a modern and a legacy encoding (chart vs. OLE
        // preview): the first case carries the richer one.
        const branch = pickSwitchBranch(el, () => true);
        if (branch) for (const g of elementChildren(branch)) this.item(g, cs, b, depth);
        return;
      }
      case 'hiddenComment':
        report.unknownControls++;
        b.push({ kind: 'control', control: { kind: 'unsupported', name: 'memo' } });
        return;
    }
    if (SILENT_ELEMENTS.has(name)) return;
    const control = this.object(el, depth);
    if (control) {
      b.push({ kind: 'control', control });
      return;
    }
    // Unknown element: only worth a notice when it carries paragraphs.
    if (descendant(el, 'p')) {
      report.unknownControls++;
      b.push({ kind: 'control', control: { kind: 'unsupported', name } });
    }
  }

  /** `hp:t`: text nodes interleaved with tab / line-break / space markers. */
  private textElement(t: Element, cs: number, b: InlineBuilder): void {
    const nodes = t.childNodes;
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (isText(n)) {
        const value = n.nodeValue ?? '';
        if (value.includes('\t')) {
          value.split('\t').forEach((part, k) => {
            if (k > 0) b.push({ kind: 'tab' });
            b.text(part, cs);
          });
        } else {
          b.text(value, cs);
        }
        continue;
      }
      if (!isElement(n)) continue;
      switch (localName(n)) {
        case 'tab':
          b.push({ kind: 'tab' });
          break;
        case 'lineBreak':
          b.push({ kind: 'lineBreak' });
          break;
        case 'nbSpace':
          b.text('\u00a0', cs);
          break;
        case 'fwSpace':
          b.text('\u2007', cs);
          break;
        case 'hyphen':
          b.text('-', cs);
          break;
        default:
          // markpen / titleMark / track-change markers: no text of their own.
          break;
      }
    }
  }

  // -------------------------------------------------------------------------
  // Controls

  private secPr(el: Element): void {
    if (this.sawSecPr) return;
    this.sawSecPr = true;
    const outline = attr(el, 'outlineShapeIDRef');
    if (outline !== undefined) this.outlineShapeIdRef = outline;
    for (const ref of children(el, 'masterPage')) {
      const id = attr(ref, 'idRef');
      if (id) this.masterPageRefs.push(id);
    }
    const visibility = child(el, 'visibility');
    if (visibility && boolAttr(visibility, 'hideFirstEmptyLine')) this.section.hideEmptyAtPageTop = true;
    const hidden = visibility && hiddenParts(
      boolAttr(visibility, 'hideFirstHeader'), boolAttr(visibility, 'hideFirstFooter'), boolAttr(visibility, 'hideFirstPageNum'));
    if (hidden) this.section.hidesFirst = hidden;
    const pagePr = child(el, 'pagePr');
    if (pagePr) {
      const margin = child(pagePr, 'margin');
      const pageDef: HwpPageDef = {
        width: intAttr(pagePr, 'width', 59528),
        height: intAttr(pagePr, 'height', 84188),
        // Ported from rhwp (MIT): WIDELY = portrait, NARROWLY = landscape.
        landscape: (attr(pagePr, 'landscape') ?? '').toUpperCase() === 'NARROWLY',
        marginLeft: intAttr(margin, 'left', 8504),
        marginRight: intAttr(margin, 'right', 8504),
        marginTop: intAttr(margin, 'top', 5668),
        marginBottom: intAttr(margin, 'bottom', 4252),
        marginHeader: intAttr(margin, 'header', 4252),
        marginFooter: intAttr(margin, 'footer', 4252),
        marginGutter: intAttr(margin, 'gutter', 0),
      };
      this.section.pageDef = pageDef;
    }
    const notes = child(el, 'footNotePr');
    if (notes) {
      const spacing = child(notes, 'noteSpacing');
      const suffix = attr(child(notes, 'autoNumFormat') ?? notes, 'suffixChar');
      this.section.footnotes = {
        above: intAttr(spacing, 'aboveLine', 850), below: intAttr(spacing, 'belowLine', 567), between: intAttr(spacing, 'betweenNotes', 283),
        ...((suffix === ')' || suffix === '.') && { suffix }),
      };
    }
    // Some writers nest the column definition inside secPr.
    const colPr = child(el, 'colPr');
    if (colPr && !this.sawColPr) {
      this.sawColPr = true;
      this.section.columnCount = readColumns(colPr).count;
    }
  }

  private headerFooter(el: Element, kind: 'header' | 'footer', depth: number): void {
    const type = (attr(el, 'applyPageType') ?? 'BOTH').toUpperCase();
    const apply: HwpPageApply = type === 'EVEN' ? 'even' : type === 'ODD' ? 'odd' : 'both';
    const hf: HwpHeaderFooter = { kind, apply, paragraphs: this.subListParagraphs(el, depth) };
    (kind === 'header' ? this.section.headers : this.section.footers).push(hf);
  }

  private pageNum(el: Element): void {
    const pos = (attr(el, 'pos') ?? 'BOTTOM_CENTER').toUpperCase();
    if (pos === 'NONE') return;
    this.section.pageNumberPosition = pos.includes('TOP') ? 'top' : 'bottom';
    this.section.pageNumberAlign = pos.endsWith('LEFT') || pos.startsWith('INSIDE')
      ? 'left'
      : pos.endsWith('RIGHT') || pos.startsWith('OUTSIDE')
        ? 'right'
        : 'center';
    // `sideChar` is the dash ("- 1 -"); empty or blank means none.
    const side = (attr(el, 'sideChar') ?? '').trim().charAt(0);
    if (side) this.section.pageNumberDecoration = { dash: side };
    else delete this.section.pageNumberDecoration;
  }

  private autoNum(el: Element, cs: number, b: InlineBuilder): void {
    const type = (attr(el, 'numType') ?? 'PAGE').toUpperCase();
    switch (type) {
      case 'PAGE':
        b.push({ kind: 'pageNumber', charShapeId: cs });
        return;
      case 'FOOTNOTE':
      case 'ENDNOTE':
        // The note's own number; the mapper numbers notes itself.
        return;
      case 'TOTAL_PAGE':
        this.ctx.report.fieldsDropped++;
        return;
      default: {
        // Figure/table/equation captions: keep the stored number as text.
        const num = attr(el, 'num');
        if (num) b.text(num, cs);
      }
    }
  }

  private fieldBegin(el: Element, b: InlineBuilder): void {
    const frames = b.fields;
    const type = (attr(el, 'type') ?? '').toUpperCase();
    const frame: FieldFrame = { id: attr(el, 'id') };
    if (type === 'HYPERLINK') {
      const href = hyperlinkTarget(el);
      // An unparseable target still opens a frame so its fieldEnd pops it.
      frame.href = href;
    } else {
      this.ctx.report.fieldsDropped++;
      // Hangul does not print the hint of a field nobody has filled.
      if (type === 'CLICK_HERE' && !boolAttr(el, 'dirty')) frame.hint = fieldParameters(el).get('Direction');
    }
    frames.push(frame);
  }

  private fieldEnd(el: Element, b: InlineBuilder): void {
    const frames = b.fields;
    if (frames.length === 0) return;
    const ref = attr(el, 'beginIDRef');
    if (ref !== undefined) {
      for (let i = frames.length - 1; i >= 0; i--) {
        if (frames[i].id === ref) {
          frames.splice(i, 1);
          return;
        }
      }
    }
    frames.pop();
  }

  // -------------------------------------------------------------------------
  // Objects

  private object(el: Element, depth: number): HwpControl | undefined {
    const name = localName(el);
    const report = this.ctx.report;
    switch (name) {
      case 'tbl':
        return this.table(el, depth);
      case 'pic':
        return this.picture(el, depth);
      case 'equation': {
        const size = objectSize(el);
        const script = child(el, 'script');
        return {
          kind: 'equation',
          script: script ? textOf(script) : (attr(el, 'script') ?? ''),
          width: size.width,
          height: size.height,
          placement: placementOf(el),
        };
      }
      case 'ole':
        report.oleObjects++;
        return { kind: 'unsupported', name: 'ole' };
      case 'chart':
        report.charts++;
        return { kind: 'unsupported', name: 'chart' };
      case 'video':
        report.unknownControls++;
        return { kind: 'unsupported', name: 'video' };
    }
    if (SHAPE_ELEMENTS.has(name)) return this.shape(el, depth);
    if (FORM_ELEMENTS.has(name)) {
      report.unknownControls++;
      return { kind: 'unsupported', name: 'form' };
    }
    return undefined;
  }

  private caption(el: Element, depth: number): HwpParagraph[] | undefined {
    const cap = child(el, 'caption');
    if (!cap) return undefined;
    const paras = this.subListParagraphs(cap, depth);
    return paras.length > 0 ? paras : undefined;
  }

  private table(el: Element, depth: number): HwpTable {
    checkDepth(this.ctx, depth + 1);
    const { maxTableCells } = this.ctx.limits;
    const declaredRows = Math.max(0, intAttr(el, 'rowCnt', 0));
    const declaredCols = Math.max(0, intAttr(el, 'colCnt', 0));
    const tableMargin = child(el, 'inMargin');
    const cells: HwpTableCell[] = [];
    let rowIndex = 0;
    for (const tr of children(el, 'tr')) {
      let colIndex = 0;
      for (const tc of children(tr, 'tc')) {
        if (cells.length >= maxTableCells) {
          throw new HwpImportError('limit', 'Table has too many cells');
        }
        const addr = child(tc, 'cellAddr');
        const span = child(tc, 'cellSpan');
        const size = child(tc, 'cellSz');
        const sub = child(tc, 'subList');
        const cell: HwpTableCell = {
          row: Math.max(0, intAttr(addr, 'rowAddr', rowIndex)),
          col: Math.max(0, intAttr(addr, 'colAddr', colIndex)),
          rowSpan: Math.max(1, intAttr(span, 'rowSpan', 1)),
          colSpan: Math.max(1, intAttr(span, 'colSpan', 1)),
          width: intAttr(size, 'width', 0),
          // Below 0 it is none; the old format wrote that as 32 bits without a sign.
          height: Math.max(0, intAttr(size, 'height', 0) | 0),
          verticalAlign: verticalAlignOf(sub ? attr(sub, 'vertAlign') : undefined),
          paragraphs: sub ? this.paragraphList(sub, depth + 1) : [],
        };
        if (sub && attr(sub, 'lineWrap')?.toUpperCase() === 'SQUEEZE') cell.oneLine = true;
        if (boolAttr(el, 'repeatHeader') && boolAttr(tc, 'header')) cell.repeats = true;
        const bf = resolveId(this.header.maps.borderFill, attr(tc, 'borderFillIDRef'));
        if (bf !== undefined) cell.borderFillId = bf;
        const margin = boolAttr(tc, 'hasMargin') ? child(tc, 'cellMargin') : (tableMargin ?? child(tc, 'cellMargin'));
        if (margin) {
          cell.padding = [
            Math.max(0, signedAttr(margin, 'left', 0)),
            Math.max(0, signedAttr(margin, 'right', 0)),
            Math.max(0, signedAttr(margin, 'top', 0)),
            Math.max(0, signedAttr(margin, 'bottom', 0)),
          ];
        }
        cells.push(cell);
        colIndex = cell.col + cell.colSpan;
      }
      rowIndex++;
    }
    // Ported from rhwp (MIT) `clamp_declared_row_count`: a declared row/col
    // count beyond the cells actually stored is not trusted (it would make
    // consumers allocate a huge empty grid).
    const usedRows = cells.reduce((m, c) => Math.max(m, c.row + c.rowSpan), rowIndex);
    const usedCols = cells.reduce((m, c) => Math.max(m, c.col + c.colSpan), 0);
    const rowCount = declaredRows > 0 && declaredRows <= usedRows ? declaredRows : usedRows || declaredRows;
    const colCount = declaredCols > 0 && declaredCols <= usedCols ? declaredCols : usedCols || declaredCols;
    if (rowCount * colCount > maxTableCells) {
      throw new HwpImportError('limit', `Table too large (${rowCount}×${colCount})`);
    }
    const sz = child(el, 'sz');
    const table: HwpTable = {
      kind: 'table',
      rowCount,
      colCount,
      cells,
      placement: placementOf(el),
    };
    const position = positionOf(el);
    if (position) table.position = position;
    const outerMargin = outerMarginOf(el);
    if (outerMargin) table.outerMargin = outerMargin;
    const pageBreak = pageBreakOf(attr(el, 'pageBreak'));
    if (pageBreak) table.pageBreak = pageBreak;
    const bf = resolveId(this.header.maps.borderFill, attr(el, 'borderFillIDRef'));
    if (bf !== undefined) table.borderFillId = bf;
    const zoneList = child(el, 'cellzoneList');
    const zones = (zoneList ? children(zoneList, 'cellzone') : []).flatMap((zone): HwpCellZone[] => {
      const borderFillId = resolveId(this.header.maps.borderFill, attr(zone, 'borderFillIDRef'));
      const at = (name: string) => intAttr(zone, name, 0);
      return borderFillId === undefined ? [] : [{
        startRow: at('startRowAddr'), startCol: at('startColAddr'), endRow: at('endRowAddr'), endCol: at('endColAddr'), borderFillId,
      }];
    });
    if (zones.length > 0) table.zones = zones;
    if (sz) {
      table.width = intAttr(sz, 'width', 0);
      table.height = intAttr(sz, 'height', 0);
    }
    const caption = this.caption(el, depth);
    if (caption) {
      const cap = child(el, 'caption')!;
      const side = attr(cap, 'side')?.toLowerCase();
      table.caption = caption;
      if (side === 'left' || side === 'right' || side === 'top' || side === 'bottom') table.captionSide = side;
      table.captionGap = intAttr(cap, 'gap', 0);
    }
    return table;
  }

  private picture(el: Element, depth: number): HwpControl {
    const img = descendant(el, 'img');
    const binDataId = img ? (attr(img, 'binaryItemIDRef') ?? '') : '';
    const size = objectSize(el);
    const pic: HwpControl = {
      kind: 'picture',
      binDataId,
      width: size.width,
      height: size.height,
      placement: placementOf(el),
    };
    const position = positionOf(el);
    if (position) pic.position = position;
    const outerMargin = outerMarginOf(el);
    if (outerMargin) pic.outerMargin = outerMargin;
    // `hp:sz` is that of the turned picture. A negative height in `hp:curSz`
    // alone is no flip: Hangul draws such pictures upright.
    const rotation = signedAttr(child(el, 'rotationInfo'), 'angle', 0);
    if (rotation) pic.rotation = rotation;
    const crop = cropOf(el);
    if (crop) pic.crop = crop;
    const comment = child(el, 'shapeComment');
    const alt = comment && textOf(comment).trim();
    if (alt) pic.alt = alt;
    const caption = this.caption(el, depth);
    if (caption) pic.caption = caption;
    return pic;
  }

  private shape(el: Element, depth: number): HwpShape {
    checkDepth(this.ctx, depth + 1);
    const name = localName(el);
    const size = objectSize(el);
    const shape: HwpShape = {
      kind: 'shape',
      shapeType: name,
      width: size.width,
      height: size.height,
      placement: placementOf(el),
    };
    const position = positionOf(el);
    if (position) shape.position = position;
    const outerMargin = outerMarginOf(el);
    if (outerMargin) shape.outerMargin = outerMargin;
    const drawText = child(el, 'drawText');
    if (drawText) {
      const paras = this.subListParagraphs(drawText, depth);
      if (paras.length > 0) {
        shape.textParagraphs = paras;
        shape.textBox = textBoxFrameOf(el, drawText);
      }
    } else if (name === 'textart') {
      const text = attr(el, 'text');
      if (text) {
        shape.textParagraphs = [
          { paraShapeId: 0, styleId: 0, inlines: [{ kind: 'text', charShapeId: 0, text: text.replace(CONTROL_CHARS, '') }] },
        ];
      }
    }
    if (name !== 'textart') {
      const drawing = shapeDrawing(el, size.width, size.height, this.ctx.limits.maxDrawingPoints);
      if (drawing) shape.drawing = drawing;
    }
    if (name === 'container') {
      const kids: HwpControl[] = [];
      for (const c of elementChildren(el)) {
        const control = this.object(c, depth + 1);
        if (!control) continue;
        if (control.kind === 'picture' || control.kind === 'shape') {
          const org = child(c, 'orgSz');
          const box = memberBox(
            shapeMatrix(c, control.width, control.height),
            intAttr(org, 'width', 0) || control.width,
            intAttr(org, 'height', 0) || control.height,
          );
          Object.assign(control, box);
        }
        kids.push(control);
      }
      if (kids.length > 0) shape.children = kids;
    }
    return shape;
  }
}

// ---------------------------------------------------------------------------
// Helpers

function verticalAlignOf(value: string | undefined): HwpTableCell['verticalAlign'] {
  const v = (value ?? '').toUpperCase();
  return v === 'CENTER' ? 'middle' : v === 'BOTTOM' ? 'bottom' : 'top';
}

/**
 * `hp:tbl/@pageBreak` → IR page-break policy. HWPX names read opposite to
 * their meaning: `TABLE` is HWP5 value 1 (split between rows only) and
 * `CELL` is value 2 (split mid-row) — rhwp (MIT) `serializer/hwpx/table.rs`.
 */
function pageBreakOf(value: string | undefined): HwpTablePageBreak | undefined {
  switch (value?.toUpperCase()) {
    case 'NONE':
      return 'none';
    case 'TABLE':
      return 'cell';
    case 'CELL':
    case 'ROW':
      return 'split';
    default:
      return undefined;
  }
}

/** `hp:pos treatAsChar="1"` (글자처럼 취급) → inline; everything else floats. */
function placementOf(el: Element): HwpPlacement {
  const pos = child(el, 'pos');
  return pos && boolAttr(pos, 'treatAsChar') ? 'inline' : 'floating';
}

const POS_VERT_REL: Record<string, HwpObjectPosition['vertRelTo']> = { PAPER: 'paper', PAGE: 'page', PARA: 'para' };
const POS_HORZ_REL: Record<string, HwpObjectPosition['horzRelTo']> = {
  PAPER: 'paper',
  PAGE: 'page',
  COLUMN: 'column',
  PARA: 'para',
};
const TEXT_WRAP: Record<string, HwpTextWrap> = {
  SQUARE: 'beside', TIGHT: 'beside', THROUGH: 'beside',
  TOP_AND_BOTTOM: 'topBottom', BEHIND_TEXT: 'behind', IN_FRONT_OF_TEXT: 'front',
};
const POS_ALIGN = new Set(['TOP', 'CENTER', 'BOTTOM', 'LEFT', 'RIGHT', 'INSIDE', 'OUTSIDE']);

/**
 * `hp:pos` of a floating object → its placement; undefined when inline or
 * absent (a group member carries `hp:offset` instead). Missing relative-to
 * values default to `PARA`, as Hangul writes them.
 */
function positionOf(el: Element): HwpObjectPosition | undefined {
  const pos = child(el, 'pos');
  if (!pos || boolAttr(pos, 'treatAsChar')) return undefined;
  const up = (name: string) => (attr(pos, name) ?? '').toUpperCase();
  const vAlign = POS_ALIGN.has(up('vertAlign')) ? up('vertAlign') : 'TOP';
  const hAlign = POS_ALIGN.has(up('horzAlign')) ? up('horzAlign') : 'LEFT';
  const wrap = TEXT_WRAP[(attr(el, 'textWrap') ?? '').toUpperCase()];
  return {
    horzRelTo: POS_HORZ_REL[up('horzRelTo')] ?? 'para',
    horzAlign: (hAlign === 'TOP' || hAlign === 'BOTTOM' ? 'left' : hAlign.toLowerCase()) as HwpObjectPosition['horzAlign'],
    horzOffset: signedAttr(pos, 'horzOffset', 0),
    vertRelTo: POS_VERT_REL[up('vertRelTo')] ?? 'para',
    vertAlign: (vAlign === 'LEFT' || vAlign === 'RIGHT' ? 'top' : vAlign.toLowerCase()) as HwpObjectPosition['vertAlign'],
    vertOffset: signedAttr(pos, 'vertOffset', 0),
    inPage: boolAttr(pos, 'flowWithText'),
    zOrder: signedAttr(el, 'zOrder', 0),
    ...(wrap && { wrap }),
  };
}

/** `hp:outMargin` of an object. */
function outerMarginOf(el: Element): [number, number, number, number] | undefined {
  const m = child(el, 'outMargin');
  return m && [intAttr(m, 'left', 0), intAttr(m, 'right', 0), intAttr(m, 'top', 0), intAttr(m, 'bottom', 0)];
}

/** `hp:drawText` → the box's inner margins (`hp:textMargin`), alignment and outline. */
function textBoxFrameOf(el: Element, drawText: Element): HwpTextBoxFrame {
  const margin = child(drawText, 'textMargin');
  const frame: HwpTextBoxFrame = {
    marginLeft: signedAttr(margin, 'left', 0),
    marginRight: signedAttr(margin, 'right', 0),
    marginTop: signedAttr(margin, 'top', 0),
    marginBottom: signedAttr(margin, 'bottom', 0),
    verticalAlign: verticalAlignOf(attr(child(drawText, 'subList') ?? drawText, 'vertAlign')),
  };
  const { stroke, fill } = shapeOutline(el);
  if (stroke) frame.stroke = stroke;
  if (fill) frame.fill = fill;
  return frame;
}

/** Displayed size: `hp:sz`, else a non-zero `hp:curSz`, else `hp:orgSz`. */
function objectSize(el: Element): { width: number; height: number } {
  for (const name of ['sz', 'curSz', 'orgSz']) {
    const s = child(el, name);
    if (!s) continue;
    const width = intAttr(s, 'width', 0);
    const height = intAttr(s, 'height', 0);
    if (width > 0 && height > 0) return { width, height };
  }
  const s = child(el, 'sz') ?? child(el, 'orgSz');
  return { width: Math.max(0, intAttr(s, 'width', 0)), height: Math.max(0, intAttr(s, 'height', 0)) };
}

/**
 * `hp:imgClip` holds the visible rectangle in the image's `hp:imgDim`
 * coordinate space (falls back to `hp:orgSz`). Returns insets as fractions,
 * or undefined when nothing is cropped.
 */
function cropOf(el: Element): { left: number; top: number; right: number; bottom: number } | undefined {
  const clip = child(el, 'imgClip');
  if (!clip) return undefined;
  const dim = child(el, 'imgDim');
  const org = child(el, 'orgSz');
  const w = intAttr(dim, 'dimwidth', 0) || intAttr(org, 'width', 0);
  const h = intAttr(dim, 'dimheight', 0) || intAttr(org, 'height', 0);
  if (w <= 0 || h <= 0) return undefined;
  const l = signedAttr(clip, 'left', 0);
  const r = signedAttr(clip, 'right', w);
  const t = signedAttr(clip, 'top', 0);
  const btm = signedAttr(clip, 'bottom', h);
  if (r <= l || btm <= t) return undefined;
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  const crop = {
    left: clamp(l / w),
    top: clamp(t / h),
    right: clamp((w - r) / w),
    bottom: clamp((h - btm) / h),
  };
  const eps = 1e-4;
  if (crop.left < eps && crop.top < eps && crop.right < eps && crop.bottom < eps) return undefined;
  if (crop.left + crop.right >= 1 || crop.top + crop.bottom >= 1) return undefined;
  return crop;
}

function fieldParameters(field: Element): Map<string, string> {
  const params = new Map<string, string>();
  const parameters = child(field, 'parameters');
  if (parameters) {
    for (const p of elementChildren(parameters)) {
      const name = attr(p, 'name');
      if (name) params.set(name, textOf(p));
    }
  }
  return params;
}

/**
 * Hyperlink URL from a `hp:fieldBegin type="HYPERLINK"`: the `Path`
 * parameter when present, else the `Command` parameter up to its first
 * unescaped `;` with `\:`-style escapes removed (rhwp (MIT) parity), else a
 * legacy `HYPERLINK "url"` command.
 */
export function hyperlinkTarget(field: Element): string | undefined {
  const params = fieldParameters(field);
  const path = params.get('Path')?.trim();
  if (path) return path;
  const command = params.get('Command') ?? attr(field, 'command') ?? '';
  const quoted = /HYPERLINK\s+"([^"]*)"/i.exec(command);
  if (quoted) return quoted[1] || undefined;
  let url = '';
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (ch === '\\' && i + 1 < command.length) {
      url += command[++i];
      continue;
    }
    if (ch === ';') break;
    url += ch;
  }
  url = url.trim();
  return url || undefined;
}
