/**
 * Docs blocks → `Contents/section0.xml` and on.
 *
 * Attribute sets and child order follow Hancom's OWPML model and what Hangul
 * itself saves. Line layout (`hp:linesegarray`) is a cache Hangul fills in and
 * is left out.
 */
import {
  PAPER_SIZES,
  getEffectiveDimensions,
  resolvePageSetup,
  type Block,
  type BlockStyle,
  type Document,
  type Footnote,
  type HeaderFooter,
  type ImageData,
  type Inline,
  type InlineStyle,
  type PageSetup,
  type TableCell,
} from '../../model/types.js';
import { regionSide, regionsOf, type RegionKey, type RegionSide } from '../../model/page-regions.js';
import { FOOTNOTE_SPACING, shownFootnotes, withoutFootnotes } from '../../model/footnotes.js';
import { blockStyleId, effectiveBlockSpacing, resolveStyleBlock, resolveStyleInline, type StyleId } from '../../model/named-styles.js';
import { listMarkerText, markerFontSize } from '../../model/list-geometry.js';
import { normalizeListLevel } from '../../model/list-level.js';
import { normalizeCellPadding } from '../../model/numeric-attrs.js';
import { normalizeRowHeight } from '../../model/row-height.js';
import { normalizeFloat } from '../../model/image-float.js';
import { normalizeRotation, turnedSize, visiblePart } from '../../model/image-crop.js';
import type { StoredColor } from '../../model/color.js';
import { cellPaddingY } from '../../view/table-geometry.js';
import { nextSetup, sectionSetup, textWidth } from '../../view/section-setup.js';
import { pxToHwpUnit } from '../../import/units.js';
import { imagePixelSize, sniffImage } from '../../import/hwp/images.js';
import { safeHref } from '../../import/hwp/hwp-to-document.js';
import type { HwpxImages } from './images.js';
import { OrderedLists } from './lists.js';
import { cellBorderFill, charShape, fontSizeOf, losesTextEffects, textlessFont, paraShape, RULE_BORDER, tabStops } from './map-style.js';
import type { HwpxExportReport } from './report.js';
import { NO_BORDER_ID, OUTLINE_NUMBERING_ID, type HeaderTables, type ParaShape } from './tables.js';
import { CONTENT_NAMESPACES, el, escapeXml, stripIllegalXml, XML_DECLARATION, type Attrs } from './xml.js';

/** Hangul's styles for each named style, in the order they are written. */
const STYLES: [StyleId, string, string][] = [
  ['normal', '바탕글', 'Normal'],
  ...[1, 2, 3, 4, 5, 6].map((n): [StyleId, string, string] => [`heading-${n}` as StyleId, `개요 ${n}`, `Outline ${n}`]),
  ['title', '제목', 'Title'],
  ['subtitle', '부제목', 'Subtitle'],
];

/** The id Hangul gives the field type `HYPERLINK`: the four letters `%hlk`. */
const HYPERLINK_FIELD_ID = 0x25686c6b;

/** Where a run of content is written. */
interface Container {
  /** px. */
  width: number;
  /** Fills behind the text, nearest first. */
  fills: (StoredColor | undefined)[];
  /** The body, where page breaks mean something. */
  body?: boolean;
  /** px an imported table may run on past `width`: the right margin of the page, or the padding of the cell. */
  overhang?: number;
}

type Margins = PageSetup['margins'];

/** What the first paragraph of a section carries, as the contents of runs. */
type Preamble = readonly string[];

const SUB_LIST: Attrs = {
  id: '', textDirection: 'HORIZONTAL', lineWrap: 'BREAK', vertAlign: 'TOP', linkListIDRef: 0,
  linkListNextIDRef: 0, textWidth: 0, textHeight: 0, hasTextRef: 0, hasNumRef: 0,
};

export class SectionWriter {
  private readonly styleIds = new Map<StyleId, number>();
  private paragraphs = 0;
  private objects = 0;
  /** The notes not referred to yet, by id, with their numbers. */
  private readonly notes: Map<string, { number: number; note: Footnote }>;
  /** Where the notes of the section go: across its page. */
  private noteArea: Container = { width: 0, fills: [] };

  constructor(
    private readonly doc: Document,
    private readonly tables: HeaderTables,
    private readonly images: HwpxImages,
    private readonly report: HwpxExportReport,
  ) {
    this.notes = new Map(shownFootnotes(doc).map((note, i) => [note.id, { number: i + 1, note }]));
    for (const [id, name, engName] of STYLES) this.styleIds.set(id, this.style(id, name, engName));
  }

  /** The section parts, in order: one, and another from wherever the page margins change. */
  write(): string[] {
    const setup = resolvePageSetup(this.doc.pageSetup);
    for (const [key, region] of regionsOf(this.doc)) {
      if (key.startsWith('first') && !isEmpty(region)) this.report.firstPageRegions++;
    }
    return this.sections(setup).map(({ setup: own, blocks }, i) => {
      const { margins } = own;
      const page = getEffectiveDimensions(own);
      const width = textWidth(own);
      const counted = { ...this.report };
      const regions = this.regions(width, margins);
      // Every section repeats them; what they lose counts once.
      if (i > 0) Object.assign(this.report, counted);
      const preamble = [this.sectionProperties(margins, page, own.orientation === 'landscape', i === 0), regions]
        .filter((run) => run !== '');
      this.noteArea = { width, fills: [], overhang: margins.right };
      const body = this.blocks(blocks, { width, fills: [], body: true, overhang: margins.right }, preamble);
      return XML_DECLARATION + `<hs:sec ${CONTENT_NAMESPACES}>${body}</hs:sec>`;
    });
  }

  /** A section begins on a new page, so it stands for the page break before it, which ends a numbered list as well. */
  private sections(setup: PageSetup): { setup: PageSetup; blocks: Block[] }[] {
    const sections = [{ setup, blocks: [] as Block[] }];
    this.doc.blocks.forEach((block, i) => {
      const last = sections[sections.length - 1];
      const next = block.style ? nextSetup(block, setup, last.setup) : last.setup;
      const turns = !!block.style && !!sectionSetup(block, setup);
      if (turns || next.margins.top !== last.setup.margins.top || next.margins.bottom !== last.setup.margins.bottom) {
        const afterBreak = last.blocks[last.blocks.length - 1]?.type === 'page-break';
        if (i === 0) last.setup = next;
        else if (afterBreak || turns) {
          if (afterBreak) last.blocks.pop();
          sections.push({ setup: next, blocks: [] });
        } else this.report.pageMarginChanges++;
      }
      sections[sections.length - 1].blocks.push(block);
    });
    return sections;
  }

  // ── Named styles ────────────────────────────────────────────────────────

  private style(id: StyleId, name: string, engName: string): number {
    const inline = resolveStyleInline(id, this.doc.styles) as InlineStyle;
    const level = /^heading-(\d)$/.exec(id);
    const block = {
      id: '',
      type: level ? 'heading' : id === 'normal' ? 'paragraph' : id,
      ...(level && { headingLevel: Number(level[1]) }),
      inlines: [{ text: '', style: {} }],
      style: { alignment: 'left', lineHeight: 1.5, marginTop: 0, marginBottom: 8, textIndent: 0, marginLeft: 0, ...resolveStyleBlock(id, this.doc.styles) },
    } as Block;
    return this.tables.style({
      name,
      engName,
      paraPrId: this.tables.paraPr(paraShape(block, effectiveBlockSpacing(block, this.doc.styles, SPACING), inline, 0, this.heading(block))),
      charPrId: this.tables.charPr(charShape(inline, [])),
    });
  }

  private heading(block: Block): ParaShape['heading'] | undefined {
    if (block.type !== 'heading') return undefined;
    // The outline of the section numbers it, which `idRef` 0 stands for.
    return { type: 'OUTLINE', idRef: 0, level: Math.min(6, Math.max(1, block.headingLevel ?? 1)) - 1 };
  }

  // ── Section ─────────────────────────────────────────────────────────────

  private sectionProperties(
    margins: Margins,
    page: { width: number; height: number },
    landscape: boolean,
    first: boolean,
  ): string {
    const area = (side: RegionSide, margin: number) => {
      // Of the regions `regions` writes.
      const edges = regionsOf(this.doc)
        .filter(([key, region]) => regionSide(key) === side && !key.startsWith('first') && !isEmpty(region))
        .map(([, region]) => region.marginFromEdge);
      // Hangul's margin starts after the header's band, whose height is what
      // is left of the margin above the body.
      const edge = edges.length === 0 ? margin : Math.min(margin, Math.max(0, Math.min(...edges) || 0));
      return { edge: pxToHwpUnit(edge), band: pxToHwpUnit(margin) - pxToHwpUnit(edge) };
    };
    const header = area('header', margins.top);
    const footer = area('footer', margins.bottom);
    const hidden = (key: RegionKey) => (first && this.doc[key] && isEmpty(this.doc[key]!) ? 1 : 0);
    const note = (name: string, line: Attrs, spacing: Attrs, place: string, suffix = ')') => el(`hp:${name}`, {},
      numberFormat(suffix)
      + el('hp:noteLine', { ...line, type: 'SOLID', width: '0.12 mm', color: '#000000' })
      + el('hp:noteSpacing', spacing)
      + el('hp:numbering', { type: 'CONTINUOUS', newNum: 1 })
      + el('hp:placement', { place, beneathText: 0 }));
    const { footnotes } = this.doc;
    const { spaceAbove, spaceBelow, spaceBetween } = { ...FOOTNOTE_SPACING, ...footnotes };
    const footnoteSpacing = footnotes
      ? { betweenNotes: pxToHwpUnit(spaceBetween), belowLine: pxToHwpUnit(spaceBelow), aboveLine: pxToHwpUnit(spaceAbove) }
      : { betweenNotes: 283, belowLine: 567, aboveLine: 850 };
    // `WIDELY` is Hangul's portrait; the size stays that of the upright sheet.
    const [width, height] = (landscape ? [page.height, page.width] : [page.width, page.height]).map(paperLength);
    // The text keeps its width: what the sheet has less than ours, the margin loses.
    const right = Math.max(0, pxToHwpUnit(margins.right) - pxToHwpUnit(page.width) + paperLength(page.width));
    const secPr = el('hp:secPr', {
      id: '', textDirection: 'HORIZONTAL', spaceColumns: 1134, tabStop: 8000, tabStopVal: 4000,
      tabStopUnit: 'HWPUNIT', outlineShapeIDRef: OUTLINE_NUMBERING_ID, memoShapeIDRef: 0,
      textVerticalWidthHead: 0, masterPageCnt: 0,
    }, el('hp:grid', { lineGrid: 0, charGrid: 0, wonggojiFormat: 0 })
      + el('hp:startNum', { pageStartsOn: 'BOTH', page: 0, pic: 0, tbl: 0, equation: 0 })
      + el('hp:visibility', {
        hideFirstHeader: hidden('firstHeader'), hideFirstFooter: hidden('firstFooter'), hideFirstMasterPage: 0,
        border: 'SHOW_ALL', fill: 'SHOW_ALL', hideFirstPageNum: 0, hideFirstEmptyLine: this.doc.blocks.some(({ style }) => style.hideAtPageTop) ? 1 : 0, showLineNumber: 0,
      })
      + el('hp:lineNumberShape', { restartType: 0, countBy: 0, distance: 0, startNumber: 0 })
      + el('hp:pagePr', {
        landscape: landscape ? 'NARROWLY' : 'WIDELY', width, height, gutterType: 'LEFT_ONLY',
      }, el('hp:margin', {
        header: header.band, footer: footer.band, gutter: 0,
        left: pxToHwpUnit(margins.left), right, top: header.edge, bottom: footer.edge,
      }))
      + note('footNotePr', { length: -1 }, footnoteSpacing, 'EACH_COLUMN', this.noteSuffix())
      + note('endNotePr', { length: 14692344 }, { betweenNotes: 0, belowLine: 567, aboveLine: 850 }, 'END_OF_DOCUMENT')
      + ['BOTH', 'EVEN', 'ODD'].map((type) => el('hp:pageBorderFill', {
        type, borderFillIDRef: NO_BORDER_ID, textBorder: 'PAPER', headerInside: 0, footerInside: 0, fillArea: 'PAPER',
      }, el('hp:offset', { left: 1417, right: 1417, top: 1417, bottom: 1417 }))).join(''));
    const columns = el('hp:colPr', { id: '', type: 'NEWSPAPER', layout: 'LEFT', colCount: 1, sameSz: 1, sameGap: 0 });
    return secPr + el('hp:ctrl', {}, columns);
  }

  private regions(width: number, margins: Margins): string {
    const controls: string[] = [];
    for (const [key, region] of regionsOf(this.doc)) {
      // A region without content leaves its pages bare, which is no control.
      if (key.startsWith('first') || isEmpty(region)) continue;
      const side = regionSide(key);
      const pages = key.startsWith('even') ? 'EVEN' : this.doc[side === 'header' ? 'evenHeader' : 'evenFooter'] ? 'ODD' : 'BOTH';
      const margin = side === 'header' ? margins.top : margins.bottom;
      const content = this.blocks(withoutFootnotes(region.blocks), { width, fills: [], overhang: margins.right });
      controls.push(el('hp:ctrl', {}, el(`hp:${side}`, { id: controls.length + 1, applyPageType: pages }, el('hp:subList', {
        ...SUB_LIST,
        vertAlign: side === 'header' ? 'TOP' : 'BOTTOM',
        textWidth: pxToHwpUnit(width),
        textHeight: pxToHwpUnit(Math.max(0, margin - region.marginFromEdge)),
      }, content))));
    }
    return controls.join('');
  }

  // ── Blocks ──────────────────────────────────────────────────────────────

  /** `blocks` as paragraphs, never none; `preamble` goes first in the first, in the look of its text or `preambleCharPrId`. */
  private blocks(blocks: readonly Block[], at: Container, preamble: Preamble = []): string {
    const lists = new OrderedLists(this.tables, () => this.report.listMarkers++);
    let out = '';
    let breakBefore = false;
    const emit = (paraPrId: number, styleId: number, charPrId: number, runs: string, preambleCharPrId = charPrId) => {
      out += el('hp:p', {
        id: this.paragraphs++, paraPrIDRef: paraPrId, styleIDRef: styleId, pageBreak: breakBefore ? 1 : 0, columnBreak: 0, merged: 0,
      }, preamble.map((content) => this.run(preambleCharPrId, content)).join('') + runs);
      preamble = [];
      breakBefore = false;
    };
    const emitEmpty = () => emit(this.tightParaPr(), 0, this.plainCharPr(), this.run(this.plainCharPr(), el('hp:t')));

    blocks.forEach((block, i) => {
      const numbering = lists.next(block, () => this.markerCharPr(block, at));
      if (block.type === 'page-break') {
        if (!at.body) return;
        // Two in a row leave a page empty, so the first needs a paragraph.
        if (breakBefore || out === '') emitEmpty();
        breakBefore = true;
        return;
      }
      if (block.type === 'table' && block.tableData) {
        // The paragraph a table hangs on is a line of its own in Hangul. A
        // table in the line fills it; one beside it needs it out of the way.
        const { anchorHeight, keepTogether } = block.tableData;
        const inLine = keepTogether === true && anchorHeight === undefined;
        const table = this.table(block, at, inLine);
        const left = inLine ? Math.max(0, block.style.marginLeft || 0) : 0;
        const charPrId = inLine ? this.plainCharPr() : this.tinyCharPr(anchorHeight);
        if (table) {
          // Before a table as wide as the line, what does not show has a line of its own in Hangul.
          emit(this.tightParaPr(left, inLine ? block.style.marginBottom : 0), 0, charPrId, this.run(charPrId, table + el('hp:t')), this.tinyCharPr());
        }
        return;
      }
      const spacing = effectiveBlockSpacing(block, this.doc.styles, { ...SPACING, prev: blocks[i - 1], next: blocks[i + 1] });
      const defaults = resolveStyleInline(blockStyleId(block), this.doc.styles);
      const inlines = block.inlines.map(({ text, style }) => ({ text, style: { ...defaults, ...style } }));
      const [first, ...others] = inlines.filter(({ style }) => !style.image).map(({ style }) => style);
      const picture = block.inlines.find(({ style }) => style.image && style.fontSize !== undefined)?.style;
      const font = others.reduce<InlineStyle>(
        (tallest, style) => (fontSizeOf(style) > fontSizeOf(tallest) ? style : tallest),
        first ?? (picture ? { ...defaults, ...picture, image: undefined } : textlessFont(block.style, defaults)),
      );
      // A picture is a character in Hangul: it has the look of the text beside
      // it, and a line of pictures only is as high as the text it would have.
      for (const inline of inlines) if (inline.style.image) inline.style = { ...(first ?? font), href: inline.style.href, image: inline.style.image };
      const heading = this.heading(block) ?? this.listHeading(block, numbering?.id, at);
      const shape = paraShape(block, spacing, font, this.tables.tabPr(tabStops(block.style)), heading);
      if (block.type === 'horizontal-rule') shape.borderFillId = this.tables.borderFill(RULE_BORDER);
      const runs = this.runs(inlines, at, block.style)
        || this.run(this.charPr(font, at, block.style), el('hp:t'));
      const start = this.charPr(inlines[0]?.style ?? font, at, block.style);
      // The paragraph mark has the look of the last run, and may make the last line higher.
      const { markFontSize, hangulWidths } = block.style;
      const mark = hangulWidths && markFontSize
        ? this.run(this.charPr({ ...inlines[inlines.length - 1]?.style, image: undefined, fontSize: markFontSize }, at, block.style), el('hp:t')) : '';
      emit(this.tables.paraPr(shape), this.styleIds.get(blockStyleId(block)) ?? 0, start, runs + mark);
    });
    if (breakBefore || out === '') emitEmpty();
    return out;
  }

  private listHeading(block: Block, numberingId: number | undefined, at: Container): ParaShape['heading'] | undefined {
    if (block.type !== 'list-item') return undefined;
    const level = normalizeListLevel(block.listLevel);
    if (numberingId !== undefined) return { type: 'NUMBER', idRef: numberingId, level };
    if (block.marker?.image) this.report.listMarkers++;
    // One character is what a bullet holds.
    const [char, ...rest] = stripIllegalXml(listMarkerText(block));
    if (rest.length > 0) this.report.listMarkers++;
    return { type: 'BULLET', idRef: this.tables.bullet(char ?? '●', this.markerCharPr(block, at)), level };
  }

  /** The look of a marker that has one of its own; else it takes the text's. */
  private markerCharPr(block: Block, at: Container): number | undefined {
    const { marker } = block;
    if (!marker || (marker.color === undefined && marker.fontSize === undefined && marker.sizeShare === undefined)) return undefined;
    const text = { ...resolveStyleInline('normal', this.doc.styles), ...block.inlines[0]?.style };
    return this.charPr({
      fontFamily: text.fontFamily, fontSize: markerFontSize(block), color: marker.color ?? text.color,
    }, at);
  }

  // ── Runs ────────────────────────────────────────────────────────────────

  private run(charPrId: number, content: string): string {
    return el('hp:run', { charPrIDRef: charPrId }, content);
  }

  private charPr(style: InlineStyle, at: Container, { halfEmSpaces, hangulWidths }: Partial<BlockStyle> = {}): number {
    const shape = charShape(style, at.fills, hangulWidths);
    if (halfEmSpaces) shape.fontSpaces = false;
    return this.tables.charPr(shape);
  }

  private plainCharPr(): number {
    return this.tables.charPr(charShape(resolveStyleInline('normal', this.doc.styles) as InlineStyle, []));
  }

  /** Text `height` px high, or the smallest Hangul sets, for a paragraph that should not show. */
  private tinyCharPr(height = 4 / 3): number {
    const text = charShape(resolveStyleInline('normal', this.doc.styles) as InlineStyle, []);
    return this.tables.charPr({ ...text, height: Math.max(100, pxToHwpUnit(height)) });
  }

  /** `gap` below 0 is how far the next line comes up over a table, which has no margin for it. */
  private tightParaPr(marginLeft = 0, gap = 0): number {
    const block = {
      id: '', type: 'paragraph', inlines: [],
      style: { alignment: 'left', lineHeight: 1, marginTop: 0, marginBottom: 0, textIndent: 0, marginLeft },
    } as Block;
    const shape = paraShape(block, { marginTop: 0, marginBottom: 0, lineHeight: 1 }, {}, 0);
    const size = fontSizeOf(resolveStyleInline('normal', this.doc.styles) as InlineStyle) * (96 / 72);
    return this.tables.paraPr({ ...shape, lineSpacing: { type: 'PERCENT', value: 100 + Math.max(-100, Math.round((Math.min(0, gap || 0) / size) * 100)) } });
  }

  private runs(inlines: readonly Inline[], at: Container, spaces: Partial<BlockStyle>): string {
    let out = '';
    let open: { href: string; end: string } | undefined;
    const close = () => {
      if (open) out += open.end;
      open = undefined;
    };
    for (const { text, style: raw } of inlines) {
      if (text === '' && !raw.image) continue;
      const href = safeHref(raw.href);
      if (raw.href && !href) this.report.linksDropped++;
      const style: InlineStyle = { ...raw, href };
      if (losesTextEffects(style)) this.report.textEffects++;
      const charPrId = this.charPr(style, at, spaces);
      if (open?.href !== href) {
        close();
        if (href) {
          const link = this.hyperlink(href, charPrId);
          out += link.begin;
          open = { href, end: link.end };
        }
      }
      if (style.image) out += this.picture(style.image, charPrId);
      else if (style.pageNumber) out += this.run(charPrId, PAGE_NUMBER);
      else if (style.footnote) out += this.footnote(style, at, spaces);
      else out += this.run(charPrId, el('hp:t', {}, textXml(style.caps ? text.toUpperCase() : text)));
    }
    close();
    return out;
  }

  private noteSuffix(): string {
    const { footnotes } = this.doc;
    // Hangul's own, for a document without notes yet.
    return footnotes ? footnotes.suffix ?? '' : ')';
  }

  /** A note where the text refers to it, which is where Hangul keeps it. */
  private footnote(style: InlineStyle, at: Container, spaces: Partial<BlockStyle>): string {
    const entry = this.notes.get(style.footnote!);
    // A second reference to one note would be a second note.
    if (!entry) return '';
    this.notes.delete(style.footnote!);
    const { number, note } = entry;
    const suffix = this.noteSuffix();
    const label = el('hp:ctrl', {}, el('hp:autoNum', { num: number, numType: 'FOOTNOTE' }, numberFormat(suffix)))
      // The importer takes this space off again.
      + el('hp:t', {}, ' ');
    const content = this.blocks(withoutFootnotes(note.blocks), this.noteArea, [label]);
    // Hangul raises the number by itself.
    return this.run(this.charPr({ ...style, superscript: undefined }, at, spaces), el('hp:ctrl', {}, el('hp:footNote', {
      number, ...(suffix && { suffixChar: suffix.charCodeAt(0) }), instId: this.objectId(),
    }, el('hp:subList', SUB_LIST, content))) + el('hp:t'));
  }

  /** A field around the runs of a link. It opens and closes in one paragraph. */
  private hyperlink(href: string, charPrId: number): { begin: string; end: string } {
    const id = this.objectId();
    // `;` separates the parts of the command and `\` escapes.
    const command = `${href.replace(/[\\:;?]/g, (char) => `\\${char}`)};1;0;0;`;
    const text = (name: string, value: string) => el('hp:stringParam', { name }, escapeXml(value));
    const begin = el('hp:fieldBegin', {
      id, type: 'HYPERLINK', name: '', editable: 0, dirty: 1, zorder: -1, fieldid: HYPERLINK_FIELD_ID,
    }, el('hp:parameters', { cnt: 6, name: '' }, el('hp:integerParam', { name: 'Prop' }, '0')
      + text('Command', command)
      + text('Path', href)
      + text('Category', 'HWPHYPERLINK_TYPE_URL')
      + text('TargetType', 'HWPHYPERLINK_TARGET_BOOKMARK')
      + text('DocOpenType', 'HWPHYPERLINK_JUMP_CURRENTTAB')));
    return {
      begin: this.run(charPrId, el('hp:ctrl', {}, begin)),
      end: this.run(charPrId, el('hp:ctrl', {}, el('hp:fieldEnd', { beginIDRef: id, fieldid: HYPERLINK_FIELD_ID }))),
    };
  }

  // ── Objects ─────────────────────────────────────────────────────────────

  /** Hangul's own ids are arbitrary 31-bit numbers; these only have to differ. */
  private objectId(): number {
    return 1_000_000_000 + this.objects++;
  }

  private picture(image: ImageData, charPrId: number): string {
    const file = this.images.get(image.src);
    // `collectImages` has counted the loss.
    if (typeof file !== 'object') return '';
    const box = { width: Math.max(1, pxToHwpUnit(image.width)), height: Math.max(1, pxToHwpUnit(image.height)) };
    // The whole picture, of which the crop shows a part, in its own size.
    const part = visiblePart(image) ?? { x: 0, y: 0, width: 1, height: 1 };
    const rotation = normalizeRotation(image.rotation) ?? 0;
    // Only an angle between the quarters needs the shape of the source.
    const pixels = rotation % 90 !== 0 ? imagePixelSize(file.bytes, sniffImage(file.bytes)) : undefined;
    const own = turnedSize(image, box.width, box.height, pixels ? (pixels.width * part.width) / (pixels.height * part.height) : NaN);
    const [width, height] = [Math.max(1, Math.round(own.width)), Math.max(1, Math.round(own.height))];
    const fullWidth = Math.max(1, image.originalWidth ? pxToHwpUnit(image.originalWidth) : Math.round(width / part.width));
    const fullHeight = Math.max(1, image.originalHeight ? pxToHwpUnit(image.originalHeight) : Math.round(height / part.height));
    const float = normalizeFloat(image.float);
    const id = this.objectId();
    const matrix = (name: string, [e1, e2, e3, e4, e5, e6]: readonly number[] = [1, 0, 0, 0, 1, 0]) => el(`hc:${name}`, { e1, e2, e3, e4, e5, e6 });
    // Turned about its middle, which is also that of the box.
    const round6 = (v: number) => Math.round(v * 1e6) / 1e6;
    const [sin, cos] = [Math.sin((rotation * Math.PI) / 180), Math.cos((rotation * Math.PI) / 180)].map(round6);
    const turn = [
      cos, -sin, round6((box.width - cos * width + sin * height) / 2),
      sin, cos, round6((box.height - sin * width - cos * height) / 2),
    ].map((v) => v || 0);
    const corner = (name: string, x: number, y: number) => el(`hc:${name}`, { x, y });
    return this.run(charPrId, el('hp:pic', {
      id, zOrder: this.objects, numberingType: 'PICTURE',
      textWrap: float ? (float.behind ? 'BEHIND_TEXT' : 'IN_FRONT_OF_TEXT') : 'TOP_AND_BOTTOM',
      textFlow: 'BOTH_SIDES', lock: 0, dropcapstyle: 'None', href: '', groupLevel: 0, instid: id, reverse: 0,
    }, el('hp:offset', { x: 0, y: 0 })
      + el('hp:orgSz', { width, height })
      + el('hp:curSz', { width, height })
      + el('hp:flip', { horizontal: 0, vertical: 0 })
      + el('hp:rotationInfo', { angle: Math.round(rotation), centerX: Math.round(box.width / 2), centerY: Math.round(box.height / 2), rotateimage: 1 })
      + el('hp:renderingInfo', {}, matrix('transMatrix') + matrix('scaMatrix') + matrix('rotMatrix', turn))
      + el('hp:imgRect', {}, corner('pt0', 0, 0) + corner('pt1', width, 0) + corner('pt2', width, height) + corner('pt3', 0, height))
      + el('hp:imgClip', {
        left: Math.round(part.x * fullWidth), right: Math.round((part.x + part.width) * fullWidth),
        top: Math.round(part.y * fullHeight), bottom: Math.round((part.y + part.height) * fullHeight),
      })
      + el('hp:inMargin', { left: 0, right: 0, top: 0, bottom: 0 })
      + el('hp:imgDim', { dimwidth: fullWidth, dimheight: fullHeight })
      + el('hc:img', { binaryItemIDRef: file.id, bright: 0, contrast: 0, effect: 'REAL_PIC', alpha: 0 })
      + el('hp:effects')
      + placement(box.width, box.height, float
        ? {
          treatAsChar: 0, flowWithText: 0, allowOverlap: 1, vertRelTo: float.fromPage ? 'PAPER' : 'PARA', horzRelTo: 'COLUMN',
          vertOffset: pxToHwpUnit(float.y), horzOffset: pxToHwpUnit(float.x),
        }
        : IN_LINE)
      + el('hp:outMargin', { left: 0, right: 0, top: 0, bottom: 0 })
      + (image.alt ? el('hp:shapeComment', {}, escapeXml(image.alt)) : '')) + el('hp:t'));
  }

  private table(block: Block, at: Container, inLine: boolean): string {
    const data = block.tableData!;
    const rowCount = data.rows.length;
    const colCount = Math.max(data.columnWidths.length, ...data.rows.map((row) => row.cells.length));
    if (rowCount === 0 || colCount === 0) return '';

    const marginLeft = Math.max(0, block.style.marginLeft || 0);
    const hangul = data.cellLayout === 'hwp';
    // The importer lets a table of Hangul's run into the margin, as Hangul does.
    const room = at.width + (hangul ? at.overhang ?? 0 : 0);
    const available = pxToHwpUnit(Math.max(1, room - marginLeft - Math.max(0, block.style.marginRight || 0)));
    const shares = Array.from({ length: colCount }, (_, i) => {
      const share = data.columnWidths[i];
      return Number.isFinite(share) && share > 0 ? share : 1 / colCount;
    });
    // Shares are of the whole width, whatever the indent.
    const scale = Math.min(pxToHwpUnit(at.width), available / shares.reduce((sum, share) => sum + share, 0));
    // From the running edge, so that rounding does not add up.
    const edges = [0];
    let running = 0;
    for (const share of shares) edges.push(Math.round((running += share) * scale));
    // Hangul stores 0 for a row as low as its text.
    const unsized = (cells: readonly TableCell[]) => (hangul ? 0 : emptyRowHeight(cells));
    const rows = data.rows.map((row, i) => normalizeRowHeight(data.rowHeights?.[i]) ?? unsized(row.cells))
      .map(pxToHwpUnit);
    const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
    // Only an import gives a table room of its own; it is the outer margin there.
    const outer = (authored: boolean | undefined, px: number) => (authored ? pxToHwpUnit(Math.max(0, px || 0)) : 0);
    const { authoredMarginTop, authoredMarginBottom, marginTop, marginBottom } = block.style;

    // Hangul repeats the first rows only.
    let headerRows = 0;
    while (headerRows < rowCount && data.rows[headerRows].repeatHeader) headerRows++;
    const unsplit = data.rows.filter((row) => row.cantSplit).length;
    if (data.rows.some((row) => row.exactHeight) || (unsplit > 0 && unsplit < rowCount)) this.report.tableRowRules++;

    const rowsXml = data.rows.map((row, r) => el('hp:tr', {}, row.cells.map((cell, c) => {
      if (cell.colSpan === 0 || cell.rowSpan === 0) return '';
      const colSpan = Math.min(colCount - c, Math.max(1, cell.colSpan ?? 1));
      const rowSpan = Math.min(rowCount - r, Math.max(1, cell.rowSpan ?? 1));
      return this.cell(cell, {
        r, c, colSpan, rowSpan, header: r < headerRows,
        width: edges[c + colSpan] - edges[c],
        height: sum(rows.slice(r, r + rowSpan)),
      }, at);
    }).join(''))).join('');

    return el('hp:tbl', {
      id: this.objectId(), zOrder: this.objects, numberingType: 'TABLE', textWrap: 'TOP_AND_BOTTOM', textFlow: 'BOTH_SIDES',
      lock: 0, dropcapstyle: 'None', pageBreak: unsplit === rowCount ? 'TABLE' : data.keepTogether ? 'NONE' : 'CELL',
      repeatHeader: headerRows > 0 ? 1 : 0, rowCnt: rowCount, colCnt: colCount, cellSpacing: 0,
      borderFillIDRef: NO_BORDER_ID, noAdjust: 0,
    }, placement(edges[colCount], sum(rows), inLine ? IN_LINE : {
      treatAsChar: 0, flowWithText: data.anchorHeight === undefined ? 1 : 0, allowOverlap: 0, vertRelTo: 'PARA', horzRelTo: 'COLUMN',
      vertOffset: 0, horzOffset: pxToHwpUnit(marginLeft),
    })
      + el('hp:outMargin', {
        left: 0, right: 0, top: outer(authoredMarginTop, marginTop), bottom: outer(authoredMarginBottom, marginBottom),
      })
      + el('hp:inMargin', { left: 300, right: 300, top: 300, bottom: 300 })
      + rowsXml);
  }

  private cell(
    cell: TableCell,
    at: { r: number; c: number; colSpan: number; rowSpan: number; header: boolean; width: number; height: number },
    outer: Container,
  ): string {
    const paddingX = normalizeCellPadding(cell.style?.padding) ?? 4;
    const paddingY = cellPaddingY(cell);
    const content = this.blocks(cell.blocks, {
      width: Math.max(1, at.width / 75 - paddingX * 2),
      overhang: paddingX,
      fills: [cell.style?.backgroundColor, ...outer.fills],
    });
    const align = { top: 'TOP', middle: 'CENTER', bottom: 'BOTTOM' }[cell.style?.verticalAlign ?? 'top'] ?? 'TOP';
    return el('hp:tc', {
      name: '', header: at.header ? 1 : 0, hasMargin: 1, protect: 0, editable: 0, dirty: 0,
      borderFillIDRef: this.tables.borderFill(cellBorderFill(cell.style ?? {})),
    }, el('hp:subList', {
      ...SUB_LIST, vertAlign: align, ...(cell.blocks.every((b) => b.style?.oneLine || b.type === 'table') && cell.blocks.some((b) => b.style?.oneLine) && { lineWrap: 'SQUEEZE' }),
    }, content)
      + el('hp:cellAddr', { colAddr: at.c, rowAddr: at.r })
      + el('hp:cellSpan', { colSpan: at.colSpan, rowSpan: at.rowSpan })
      + el('hp:cellSz', { width: at.width, height: at.height })
      + el('hp:cellMargin', {
        left: pxToHwpUnit(paddingX), right: pxToHwpUnit(paddingX), top: pxToHwpUnit(paddingY), bottom: pxToHwpUnit(paddingY),
      }));
  }
}

const SPACING = { namedStyleSpacing: true, contextualListSpacing: true };

const numberFormat = (suffixChar: string) =>
  el('hp:autoNumFormat', { type: 'DIGIT', userChar: '', prefixChar: '', suffixChar, supscript: 0 });

const PAGE_NUMBER = el('hp:ctrl', {}, el('hp:autoNum', { num: 1, numType: 'PAGE' }, numberFormat('')));

const IN_LINE: Attrs = {
  treatAsChar: 1, flowWithText: 1, allowOverlap: 0, vertRelTo: 'PARA', horzRelTo: 'COLUMN', vertOffset: 0, horzOffset: 0,
};

/** Size and place of an object, with the attributes in Hangul's order. */
function placement(width: number, height: number, at: Attrs): string {
  return el('hp:sz', { width, widthRelTo: 'ABSOLUTE', height, heightRelTo: 'ABSOLUTE', protect: 0 })
    + el('hp:pos', {
      treatAsChar: at.treatAsChar, affectLSpacing: 0, flowWithText: at.flowWithText, allowOverlap: at.allowOverlap,
      holdAnchorAndSO: 0, vertRelTo: at.vertRelTo, horzRelTo: at.horzRelTo, vertAlign: 'TOP', horzAlign: 'LEFT',
      vertOffset: at.vertOffset, horzOffset: at.horzOffset,
    });
}

/** The height of a row nobody sized: a line of text. It grows with its content. */
function emptyRowHeight(cells: readonly TableCell[]): number {
  return Math.max(...cells.map((cell) => cellPaddingY(cell) * 2), 0) + 11 * 96 / 72 * 1.15;
}

/** px of a sheet in HWPUNIT. Ours are whole px, which A4 is not. */
function paperLength(px: number): number {
  return px === PAPER_SIZES.A4.width ? 59528 : px === PAPER_SIZES.A4.height ? 84188 : pxToHwpUnit(px);
}

function isEmpty(region: HeaderFooter): boolean {
  return region.blocks.every((block) => block.type !== 'table' && block.type !== 'horizontal-rule'
    && block.inlines.every((inline) => inline.text === ''));
}

/** Text with what Hangul has elements for. A tab's width is filled in by it. */
function textXml(text: string): string {
  return escapeXml(text.replace(/\r\n?/g, '\n').replace(/\ufffc/g, ''))
    .replace(/\t/g, el('hp:tab', { width: 4000, leader: 0, type: 1 }))
    .replace(/\n/g, el('hp:lineBreak'))
    .replace(/\u00a0/g, el('hp:nbSpace'))
    .replace(/\u2007/g, el('hp:fwSpace'))
    .replace(/(?<!\d)([1-9]?)(\d)\u20DD/g, (_, tens: string, units: string) => (tens
      ? String.fromCodePoint(0xf0288 + Number(tens), 0xf0292 + Number(units))
      : String.fromCodePoint(0xf0288 + Number(units))))
    .replace(/(?<!\d)([1-9]?)(\d)\u20DE/g, (_, tens: string, units: string) => (tens
      ? String.fromCodePoint(0xf02b9 + Number(tens), 0xf02c3 + Number(units))
      : String.fromCodePoint(0xf02b0 + Number(units))));
}
