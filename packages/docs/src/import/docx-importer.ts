import JSZip from 'jszip';
import type { Document, Block, ImageData, Inline, TableData, TableRow, TableCell, HeaderFooter, PageSetup, Footnote, Footnotes } from '../model/types.js';
import { createBlock, getEffectiveDimensions, generateBlockId, resolvePageSetup, DEFAULT_BLOCK_STYLE, DEFAULT_BORDER_STYLE, DEFAULT_CELL_STYLE, isStructuralInline } from '../model/types.js';
import { normalizeInlines } from '../store/block-helpers.js';
import { normalizeCellPadding } from '../model/numeric-attrs.js';
import { liveImageIds, parseRelationships, parseHeaderFooterDistance, parseParagraph, parsePageSetup, type OpenField, type RelEntry } from './docx-parser.js';
import {
  mapTableCellProperties,
  mapTableLevelBorders,
  cellMargins,
  type TableLevelBorders,
} from './docx-style-map.js';
import { emusToPx, twipsToPx } from './units.js';
import { DocxNumbering, applyListLabels, type ListLabel } from './docx-numbering.js';
import { DocxNotes, NOTE_KINDS, type NoteKind } from './docx-notes.js';
import { columnBreakBlock, indexAfterBreaks, isBlank, isColumnBreak, pageBreakBlock, sectionEndedBy, sectionsEndingPage, splitAtPageBreaks, startsWithBackground } from './docx-page-breaks.js';
import { columnTable, flattened, hasSpanningBox, pageSection, readSections, type DocxSection } from './docx-columns.js';
import type { PageSize } from './docx-drawings.js';
import { estimateHeight } from './docx-estimate.js';
import { DocxFloats } from './docx-floating.js';
import { loadDiagrams, type Diagram } from './docx-shapes.js';
import { hasOwnLine } from '../view/font-metrics.js';
import { lineGrid, snapToGrid, type LineGrid } from './docx-line-grid.js';
import { paragraphGeometry, type ParagraphGeometry } from './docx-geometry.js';
import { DocxStyles } from './docx-styles.js';
import { textWidth } from '../view/section-setup.js';
import { isTurned, SectionMargins } from './section-margins.js';
import { TableFormats, type CellPlace } from './docx-table-styles.js';
import { activeHeaderFooterIds, frameAlignment, placeFrames, wordPartPath } from './docx-header-footer.js';
import { REGION_KEYS, regionSide, type RegionKey } from '../model/page-regions.js';
import { childElements, childNamed, isOn, wAttr } from './docx-xml.js';
import type { ImageConverter } from './hwp/hwp-to-document.js';
import { DISPLAYABLE_MIME, sniffImage, toDisplayable } from './hwp/images.js';
import { MAX_TABLE_NESTING_DEPTH } from '../model/table-nesting.js';
import { TABLE_SPACER_STYLE_ID, TABLE_SPACER_TWIPS } from '../export/docx-templates.js';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

/**
 * MIME types the backend image endpoint accepts, keyed by the lowercase
 * file extension recorded in a .docx .rels target. Used by `uploadImages`
 * to repackage JSZip's untyped blob before posting to `/images`.
 */
const EXT_TO_IMAGE_MIME: ReadonlyMap<string, string> = new Map([
  ['png', 'image/png'],
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['gif', 'image/gif'],
  ['webp', 'image/webp'],
]);

export type ImageUploader = (blob: Blob, filename: string) => Promise<string>;

/** Extensions of the formats `convertImage` is asked to re-encode. */
const CONVERTIBLE_EXT = new Set(['wmf', 'emf', 'bmp', 'tif', 'tiff']);

export interface DocxImportOptions {
  /**
   * Re-encode an image the editor cannot show (WMF, EMF, BMP, TIFF) as one it
   * can. Without it, or when it returns nothing, the image is skipped, but for
   * a BMP, which has a decoder of its own.
   */
  convertImage?: ImageConverter;
  /** Called once per image left out because its format cannot be shown. */
  onImageSkipped?: () => void;
}

type ResolvedImage = { src: string; width: number; height: number };

/** What the body, header and footer are all read with. */
interface SharedParts {
  styles: DocxStyles;
  numberingXml: string | undefined;
  page: PageSize | undefined;
  grid: LineGrid | undefined;
  geometry: ParagraphGeometry;
  addSpacing: boolean;
  halfEmSpaces: boolean;
  shrinkSpaces: boolean;
  /** Where tables go across the page; unknown without a page. */
  span?: PageSpan;
  setup?: PageSetup;
}

/** The text column of a page, in px. */
interface PageSpan {
  width: number;
  marginLeft: number;
  marginRight: number;
  /** Whether a table's edge, not its first cell's text, is what lines up (Word 2013 on). */
  edgeAligned: boolean;
}

/** The notes parts of a file. `upload` takes the pictures of one note: not every note is shown. */
type NoteParts = Partial<Record<NoteKind, { root: Element; part: PartContext; upload: (note: Element) => Promise<void> }>>;

/** What the blocks of one part (body, header, footer) are converted with. */
interface PartContext {
  images: Map<string, ResolvedImage>;
  rels: Map<string, RelEntry>;
  styles: DocxStyles;
  page: PageSize | undefined;
  grid: LineGrid | undefined;
  geometry: ParagraphGeometry;
  /** `w:doNotUseHTMLParagraphAutoSpacing`: gaps between paragraphs add up. */
  addSpacing: boolean;
  /** `w:balanceSingleByteDoubleByteWidth`; see `BlockStyle.halfEmSpaces`. */
  halfEmSpaces: boolean;
  /** Compatibility mode of Word 2013 or later; see `BlockStyle.shrinkSpaces`. */
  shrinkSpaces: boolean;
  span?: PageSpan;
  numbering: DocxNumbering;
  /** A field may span paragraphs; see `ParagraphContext`. */
  fields: OpenField[];
  livePageNumbers?: boolean;
  /** Per block: what only its neighbours can settle; see `finishBlocks`. */
  labels: Map<Block, ListLabel>;
  contextual: Map<Block, { styleId?: string; on: boolean; auto: { before: boolean; after: boolean } }>;
  /** Paragraphs Word does not show at all; `finishBlocks` takes them out. */
  hidden: Set<Block>;
  pageBreakBefore: Set<Block>;
  /** Set for the body, a header and a footer: what floats there is placed once all blocks are known. */
  floats?: DocxFloats;
  /** Paragraphs of the body that are a drawing of shapes. */
  diagrams?: Map<Element, Diagram>;
  /** Set for the body and the notes, the parts that can refer to notes. */
  notes?: DocxNotes;
  /** Number of the note being converted. */
  noteLabel?: string;
}

/**
 * Word leaves the larger of the space after a paragraph and the space before
 * the next one between them, where the model adds the two up. Dropping the
 * smaller one says the same in both, so the document exports as it came.
 */
function collapseSpacing(blocks: Block[]): void {
  for (let i = 1; i < blocks.length; i++) {
    const above = blocks[i - 1].style;
    const below = blocks[i].style;
    if (!above.authoredMarginBottom || !below.authoredMarginTop) continue;
    if (below.marginTop > above.marginBottom) above.marginBottom = 0;
    else below.marginTop = 0;
  }
}

/**
 * Give the sides Word spaces itself the 14 pt an HTML page has: none between
 * the items of a list, nor against the edge of a cell. Any length stored next
 * to the flag is ignored (ECMA-376 §17.3.1.33).
 */
function applyAutoSpacing(
  block: Block, above: Block | undefined, below: Block | undefined, part: PartContext, inCell: boolean,
): void {
  const auto = part.contextual.get(block)?.auto;
  const space = (other: Block | undefined) => {
    if (!other ? inCell : part.labels.has(block) && part.labels.has(other)) return 0;
    return twipsToPx(part.addSpacing ? 100 : 280);
  };
  if (auto?.before) {
    block.style.marginTop = space(above);
    block.style.authoredMarginTop = true;
  }
  if (auto?.after) {
    block.style.marginBottom = space(below);
    block.style.authoredMarginBottom = true;
  }
}

/**
 * Width of a table as a share of the text width, and how far right of the text
 * edge it starts. `gridTwips` is the width Word last laid the table out with.
 * `undefined` leaves the table as wide as the text: where the page is not
 * known, and where the table would run off it, which means the page it was
 * made for is another section's.
 */
function tablePlacement(
  props: (Element | null)[], gridTwips: number, cellMargin: number, { span, styles }: PartContext,
): { ratio: number; indent: number } | undefined {
  const last = (name: string) => props.map((el) => childNamed(el, name)).filter(Boolean).pop();
  // This package used to export a nominal width, without a `w:tblW`.
  if (!span || (!styles.hasDefaults && wAttr(last('tblW'), 'type') !== 'dxa')) return undefined;
  const width = twipsToPx(gridTwips);
  const spare = span.width - width;
  const jc = wAttr(last('jc'), 'val');
  let indent = 0;
  // A table text can stand beside says itself where it goes across the page.
  const place = last('tblpPr');
  const ofPage = wAttr(place, 'horzAnchor') === 'page';
  const at = parseInt(wAttr(place, 'tblpX') ?? '', 10);
  const side = wAttr(place, 'tblpXSpec') ?? (Number.isFinite(at) ? undefined : jc);
  if (place && side === 'center') indent = (spare + (ofPage ? span.marginRight - span.marginLeft : 0)) / 2;
  else if (place && (side === 'right' || side === 'outside')) indent = spare + (ofPage ? span.marginRight : 0);
  else if (place && Number.isFinite(at)) indent = twipsToPx(at) - (ofPage ? span.marginLeft : 0);
  else if (jc === 'center') indent = spare / 2;
  else if (jc === 'right' || jc === 'end') indent = spare;
  else if (!place) {
    const ind = last('tblInd');
    const own = wAttr(ind, 'type') === 'pct' ? NaN : parseInt(wAttr(ind, 'w') ?? '', 10);
    indent = Number.isFinite(own) ? twipsToPx(own) : 0;
    if (!span.edgeAligned && styles.hasDefaults) indent -= cellMargin;
  }
  if (!(span.width > 0) || indent + width > span.width + span.marginRight) return undefined;
  if (place && indent < -span.marginLeft) return undefined;
  return { ratio: width / span.width, indent };
}

/**
 * Whether Word leaves a table row out: `w:hidden`, with nothing in it but
 * hidden text. One that takes part in a vertical merge is kept.
 */
function isHiddenRow(trEl: Element): boolean {
  if (!isOn(childNamed(childNamed(trEl, 'trPr'), 'hidden'))) return false;
  if (trEl.getElementsByTagNameNS(W, 'vMerge').length > 0) return false;
  return Array.from(trEl.getElementsByTagNameNS(W, 'r')).every((run) =>
    isOn(childNamed(childNamed(run, 'rPr'), 'vanish')) || childElements(run).every((el) => el.localName === 'rPr'));
}

/**
 * Directory for a .rels file. Relationship targets are resolved relative to
 * the parent directory of the file the rels belong to:
 *   - word/_rels/document.xml.rels → word/
 *   - word/_rels/header1.xml.rels  → word/
 * Pre-computing this makes it easier to read image bytes from the zip.
 */
function relsDirFor(partPath: string): string {
  const idx = partPath.lastIndexOf('/');
  return idx >= 0 ? partPath.slice(0, idx + 1) : '';
}

/**
 * Build a placeholder "covered" cell for a grid position absorbed by a
 * horizontal or vertical merge. Downstream code expects the row's cells
 * array to be aligned with the table's grid column count and uses
 * `colSpan === 0` to distinguish placeholders from real owners.
 */
function makeCoveredCell(): TableCell {
  return {
    blocks: [{
      id: generateBlockId(),
      type: 'paragraph',
      inlines: [{ text: '', style: {} }],
      style: { ...DEFAULT_BLOCK_STYLE },
    }],
    style: { ...DEFAULT_CELL_STYLE },
    colSpan: 0,
  };
}

/**
 * Take out the paragraphs our export puts between and after tables
 * (`TABLE_SPACER`). The space above one is the margin the tables had.
 */
function withoutTableSpacers(blocks: Block[], { contextual }: PartContext): Block[] {
  return blocks.filter((block, i) => {
    const [above, below] = [blocks[i - 1], blocks[i + 1]];
    const isSpacer = block.type === 'paragraph' && above?.type === 'table' && (!below || below.type === 'table')
      && contextual.get(block)?.styleId === TABLE_SPACER_STYLE_ID
      && block.inlines.every(({ text, style }) => text === '' && !style.image);
    if (isSpacer && block.style.marginTop > 0) {
      const margin = block.style.marginTop + twipsToPx(TABLE_SPACER_TWIPS);
      if (below) Object.assign(below.style, { marginTop: margin, authoredMarginTop: true });
      else Object.assign(above.style, { marginBottom: margin, authoredMarginBottom: true });
    }
    return !isSpacer;
  });
}

export class DocxImporter {
  /**
   * Import a .docx ArrayBuffer into a Document.
   *
   * @param buffer - The .docx file as an ArrayBuffer.
   * @param imageUploader - Optional callback to upload images. If not provided,
   *   images are skipped.
   * @param onProgress - Optional callback invoked as images upload.
   *   Called once with (0, total) before any uploads begin, then once more
   *   per image with (done, total) after each upload completes.
   * @param options - Handling of images in formats the editor cannot show.
   */
  static async import(
    buffer: ArrayBuffer,
    imageUploader?: ImageUploader,
    onProgress?: (done: number, total: number) => void,
    options: DocxImportOptions = {},
  ): Promise<Document> {
    const zip = await JSZip.loadAsync(buffer);

    // Wrap the uploader once so progress is reported without threading a
    // counter through uploadImages/parseHeaderFooter. `total` is the
    // image-media count (a pragmatic denominator); `done` bumps in a
    // `finally` so a soft-failed upload still advances the bar.
    let uploader = imageUploader;
    let finish = () => {};
    if (onProgress) {
      const emit = onProgress;
      let total = 0;
      let done = 0;
      zip.forEach((path, file) => {
        if (file.dir || !path.startsWith('word/media/')) return;
        const ext = (path.split('.').pop() || '').toLowerCase();
        if (EXT_TO_IMAGE_MIME.has(ext) || ext === 'bmp' || (options.convertImage && CONVERTIBLE_EXT.has(ext))) total += 1;
      });
      emit(0, total);
      // Pictures left out never reach the uploader; do not end short of them.
      finish = () => { if (done < total) emit(total, total); };
      if (imageUploader) {
        const inner = imageUploader;
        uploader = async (data: Blob, filename: string): Promise<string> => {
          try {
            return await inner(data, filename);
          } finally {
            done += 1;
            emit(done, total);
          }
        };
      }
    }

    // Parse document.xml.rels (scoped to the document part).
    const relsXml = await zip.file('word/_rels/document.xml.rels')?.async('string');
    const rels = relsXml ? parseRelationships(relsXml) : new Map<string, RelEntry>();

    // Parse document.xml
    const docXml = await zip.file('word/document.xml')?.async('string');
    if (!docXml) throw new Error('Invalid .docx: missing word/document.xml');
    const xmlDoc = new DOMParser().parseFromString(docXml, 'text/xml');
    const body = xmlDoc.getElementsByTagNameNS(W, 'body')[0];
    if (!body) throw new Error('Invalid .docx: missing w:body');

    const sections = readSections([...DocxImporter.blockChildElements(body)]);
    const sectPrEl = pageSection(sections)?.sectPr;
    const pageSetup = sectPrEl && parsePageSetup(sectPrEl);
    const page = pageSetup && getEffectiveDimensions(pageSetup);

    const read = async (path: string) => zip.file(path)?.async('string');
    const themePath = [...rels.values()].find((rel) => rel.type === 'theme')?.target ?? 'theme/theme1.xml';
    const settings = await read('word/settings.xml');
    const theme = await read(wordPartPath(themePath));
    const settingsEl = settings ? new DOMParser().parseFromString(settings, 'text/xml').documentElement : null;
    const compat = childNamed(settingsEl, 'compat');
    const compatMode = childElements(compat).find((el) => wAttr(el, 'name') === 'compatibilityMode');
    const shared: SharedParts = {
      styles: new DocxStyles({
        styles: await read('word/styles.xml'),
        theme,
        settings,
      }),
      numberingXml: await read('word/numbering.xml'),
      page,
      grid: lineGrid(sectPrEl, settingsEl),
      geometry: paragraphGeometry(
        sectPrEl, settingsEl, pageSetup && page && page.width - pageSetup.margins.left - pageSetup.margins.right,
      ),
      addSpacing: isOn(childNamed(compat, 'doNotUseHTMLParagraphAutoSpacing')),
      halfEmSpaces: isOn(childNamed(compat, 'balanceSingleByteDoubleByteWidth')),
      shrinkSpaces: Number(wAttr(compatMode, 'val')) >= 15,
      setup: pageSetup,
      span: pageSetup && page && {
        width: page.width - pageSetup.margins.left - pageSetup.margins.right,
        marginLeft: pageSetup.margins.left,
        marginRight: pageSetup.margins.right,
        edgeAligned: Number(wAttr(compatMode, 'val')) >= 15,
      },
    };
    // Upload images referenced from the document part. Image rIds are
    // scoped per rels file, so header/footer parts keep their own maps.
    const imageUrls = new Map<string, ResolvedImage>();
    if (uploader) {
      await DocxImporter.uploadImages(zip, body, rels, 'word/', uploader, imageUrls, options, shared);
    }

    const noteParts = await DocxImporter.loadNoteParts(zip, rels, uploader, shared, options);
    const notes = new DocxNotes(
      { footnote: noteParts.footnote?.root, endnote: noteParts.endnote?.root },
      [
        DocxImporter.findDirectChild(body, 'sectPr'),
        settingsEl,
      ],
    );
    const part: PartContext = { ...DocxImporter.partContext(shared, imageUrls, rels), notes };
    part.floats = new DocxFloats(DocxImporter.blockChildElements(body), parsePageSetup, pageSetup);
    if (imageUploader) {
      part.diagrams = await loadDiagrams(
        DocxImporter.blockChildElements(body),
        { styles: shared.styles, theme, floats: part.floats },
        // Not in the progress count, which is of the pictures in the file.
        { convertImage: options.convertImage, upload: imageUploader, onSkipped: options.onImageSkipped },
      );
    }

    // Walk body children
    const blocks: Block[] = [];
    const pageEnds = sectionsEndingPage(body);
    let sectionAt = 0;
    let sectionStart = 0;
    const spanning = new Set<Block>();
    const pageMargins = new SectionMargins(pageSetup);
    const settled = { count: 0, height: 0 };
    const startsPage = () => {
      let last = blocks.length - 1;
      while (last >= 0 && part.hidden.has(blocks[last])) last--;
      // Among columns, a column break starts none.
      return last < 0 || (blocks[last].type === 'page-break' && !(sections.at(sectionAt)?.columns && isColumnBreak(blocks[last])));
    };
    const { page: documentPage, span: documentSpan, geometry: documentGeometry } = part;
    let entered: DocxSection | undefined;
    /** The page of the section being read: only one that is turned round has its own. */
    let setup = pageSetup;
    for (const el of DocxImporter.blockChildElements(body)) {
      const current = sections.at(sectionAt);
      if (current !== entered) {
        entered = current;
        const own = current && parsePageSetup(current.sectPr);
        const turned = own && isTurned(own, pageSetup);
        setup = turned ? own : pageSetup;
        part.page = turned ? getEffectiveDimensions(own) : documentPage;
        const width = turned ? textWidth(own) : undefined;
        part.span = documentSpan && turned
          ? { ...documentSpan, width: textWidth(own), marginLeft: own.margins.left, marginRight: own.margins.right } : documentSpan;
        part.geometry = width === undefined ? documentGeometry : { ...documentGeometry, textWidth: width };
      }
      if (el.localName === 'p') {
        const [block, ...boxes] = DocxImporter.convertParagraph(el, part, undefined, 0, true);
        const newPage = part.pageBreakBefore.has(block)
          || (!!part.page && !current?.columns && startsWithBackground(el, block, part.page));
        if (newPage && !startsPage()) blocks.push(pageBreakBlock());
        const ended = sectionEndedBy(el);
        // The break after it stands for a paragraph that only ends the
        // section. On a full page it would take one of its own.
        if (ended && pageEnds.has(ended) && !startsPage() && isBlank(el, block)) part.hidden.add(block);
        for (const piece of splitAtPageBreaks(block, part.labels.has(block))) {
          if (piece.type !== 'page-break') part.contextual.set(piece, part.contextual.get(block)!);
          blocks.push(piece);
        }
        blocks.push(...boxes);
        if (current?.columns && boxes.length > 0 && hasSpanningBox(el, current.columns)) boxes.forEach((box) => spanning.add(box));
      } else if (el.localName === 'tbl') {
        blocks.push(DocxImporter.convertTable(el, part));
      }
      if (current?.columnEnds.has(el)) blocks.push(columnBreakBlock());
      if (current && el === current.elements[current.elements.length - 1]) {
        DocxImporter.layOutSection(blocks, sectionStart, current, part, setup, spanning, settled);
        pageMargins.section(parsePageSetup(current.sectPr), blocks.slice(sectionStart).filter((block) => !part.hidden.has(block)));
        sectionAt++;
      }
      if (el.localName === 'p') {
        const section = sectionEndedBy(el);
        if (section && pageEnds.has(section) && !startsPage()) blocks.push(pageBreakBlock());
      }
      if (sections.at(sectionAt) !== current) sectionStart = blocks.length;
    }
    // Without a `w:sectPr` the end of the body belongs to no section.
    DocxImporter.layOutSection(blocks, sectionStart, undefined, part, pageSetup, spanning, settled);
    DocxImporter.finishBlocks(blocks, part, false);
    part.floats.place(blocks);
    pageMargins.mark(blocks);
    const { atEnd, footnotes } = await DocxImporter.convertNotes(notes, noteParts);
    blocks.push(...atEnd);
    // Leave the caret somewhere to land after a trailing break, or columns.
    const last = blocks[blocks.length - 1]?.type;
    if (last === 'page-break' || (last === 'table' && sections.some((section) => section.columns))) blocks.push(createBlock());

    // Go by the section references, not the first matching relationship:
    // Word files often carry header and footer parts nothing shows.
    const active = activeHeaderFooterIds(
      DocxImporter.blockChildElements(body), isOn(childNamed(settingsEl, 'evenAndOddHeaders')),
    );
    const distance = parseHeaderFooterDistance(sectPrEl, pageSetup);

    const regions: Partial<Record<RegionKey, HeaderFooter>> = {};
    for (const key of REGION_KEYS) {
      const id = active[key];
      if (id === undefined) continue;
      const side = regionSide(key);
      const region = await DocxImporter.parseHeaderFooter(
        zip, side, DocxImporter.headerFooterPath(id ?? undefined, rels, side), distance[side], uploader, shared, options,
        key.startsWith('even'),
      );
      // The first and even pages show nothing where their own part is missing.
      if (region) regions[key] = region;
      else if (key !== side) regions[key] = { blocks: [], marginFromEdge: distance[side] };
    }

    finish();
    return { blocks, pageSetup, ...regions, ...(footnotes && { footnotes }) };
  }

  /** Give the blocks from `start` on, all of one section, its columns if it can have them. */
  private static layOutSection(
    blocks: Block[],
    start: number,
    section: DocxSection | undefined,
    part: PartContext,
    pageSetup: PageSetup | undefined,
    spanning: ReadonlySet<Block>,
    /** How many blocks lie before the section, and their height since the last page break. */
    settled: { count: number; height: number },
  ): void {
    // A page break the first paragraph asked for stays in front of the columns.
    if (blocks[start]?.type === 'page-break' && !isColumnBreak(blocks[start])) start++;
    const own = blocks.splice(start);
    const { margins } = resolvePageSetup(pageSetup);
    const dimensions = getEffectiveDimensions(resolvePageSetup(pageSetup));
    const width = dimensions.width - margins.left - margins.right;
    const height = dimensions.height - margins.top - margins.bottom;
    for (; settled.count < blocks.length; settled.count++) {
      const block = blocks[settled.count];
      settled.height = block.type === 'page-break' ? 0 : settled.height + (part.hidden.has(block) ? 0 : estimateHeight(block, width));
    }
    const laidOut = section && columnTable(
      own.filter((block) => !part.hidden.has(block)), section, width, spanning, (block) => part.labels.has(block),
      (cell, atPageTop, left) => {
        DocxImporter.finishBlocks(cell, part, true);
        // A column is a cell only here: nothing keeps the columns with what follows.
        if (cell.length > 0) delete cell[0].style.keepNext;
        part.floats?.intoColumn(cell, left);
        part.floats?.place(cell, atPageTop);
      },
      part.floats,
      settled.height % Math.max(height, 1),
    );
    // Word joins two tables with nothing between them.
    if (laidOut?.[0].type === 'table' && blocks[start - 1]?.type === 'table') blocks.push(createBlock());
    // Not by spreading: a long section has more blocks than a call takes arguments.
    for (const block of laidOut ?? flattened(own, section)) blocks.push(block);
  }

  /** Zip path of a referenced header or footer part, if it is one. */
  private static headerFooterPath(
    rId: string | undefined,
    rels: Map<string, RelEntry>,
    type: 'header' | 'footer',
  ): string | undefined {
    const rel = rId ? rels.get(rId) : undefined;
    return rel?.type === type ? wordPartPath(rel.target) : undefined;
  }

  /** Each part counts its lists on its own: a header does not go on from the body. */
  private static partContext(
    shared: SharedParts,
    images: Map<string, ResolvedImage>,
    rels: Map<string, RelEntry>,
  ): PartContext {
    return {
      styles: shared.styles,
      page: shared.page,
      grid: shared.grid,
      geometry: shared.geometry,
      addSpacing: shared.addSpacing,
      halfEmSpaces: shared.halfEmSpaces,
      shrinkSpaces: shared.shrinkSpaces,
      span: shared.span,
      numbering: new DocxNumbering(shared.numberingXml),
      images,
      rels,
      fields: [],
      labels: new Map(),
      contextual: new Map(),
      hidden: new Set(),
      pageBreakBefore: new Set(),
    };
  }

  /** The footnotes and endnotes parts, with what their notes are converted with. */
  private static async loadNoteParts(
    zip: JSZip,
    rels: Map<string, RelEntry>,
    uploader: ImageUploader | undefined,
    shared: SharedParts,
    options: DocxImportOptions,
  ): Promise<NoteParts> {
    const out: NoteParts = {};
    for (const kind of NOTE_KINDS) {
      const target = [...rels.values()].find((rel) => rel.type === `${kind}s`)?.target ?? `${kind}s.xml`;
      const path = wordPartPath(target);
      const xml = await zip.file(path)?.async('string');
      const root = xml && new DOMParser().parseFromString(xml, 'text/xml').getElementsByTagNameNS(W, `${kind}s`)[0];
      if (!root) continue;
      const baseDir = relsDirFor(path);
      const relsXml = await zip.file(`${baseDir}_rels/${path.slice(baseDir.length)}.rels`)?.async('string');
      const partRels = relsXml ? parseRelationships(relsXml) : new Map<string, RelEntry>();
      const images = new Map<string, ResolvedImage>();
      out[kind] = {
        root,
        part: DocxImporter.partContext(shared, images, partRels),
        upload: async (note) => {
          if (uploader) await DocxImporter.uploadImages(zip, note, partRels, baseDir, uploader, images, options, shared);
        },
      };
    }
    return out;
  }

  /** The notes the document refers to: the footnotes, and under a rule for its end what is not kept as one, endnotes last. */
  private static async convertNotes(notes: DocxNotes, parts: NoteParts): Promise<{ atEnd: Block[]; footnotes?: Footnotes }> {
    const out: Block[] = [];
    const footnotes: Footnote[] = [];
    for (const kind of NOTE_KINDS) {
      // Grows while it is read: a footnote may itself refer to an endnote.
      for (const { el, label, id } of notes.used[kind]) {
        await parts[kind]!.upload(el);
        const part: PartContext = { ...parts[kind]!.part, notes, noteLabel: id ? '' : label, fields: [] };
        const blocks: Block[] = [];
        for (const child of DocxImporter.blockChildElements(el)) {
          if (child.localName === 'p') blocks.push(...DocxImporter.convertParagraph(child, part));
          else if (child.localName === 'tbl') blocks.push(DocxImporter.convertTable(child, part));
        }
        DocxImporter.finishBlocks(blocks, part, false);
        if (id) {
          // The space between the number and the text comes with the number.
          const first = blocks[0]?.inlines.find(({ text }) => text !== '');
          if (first && !isStructuralInline(first)) first.text = first.text.replace(/^[ \t]+/, '');
          if (blocks[0]) blocks[0].inlines = normalizeInlines(blocks[0].inlines);
          footnotes.push({ id, blocks: blocks.length > 0 ? blocks : [createBlock()] });
        } else out.push(...blocks);
      }
    }
    return {
      atEnd: out.length > 0 ? [createBlock('horizontal-rule'), ...out] : out,
      // Word has the line on a paragraph of its own, and nothing between notes.
      ...(footnotes.length > 0 && { footnotes: { spaceAbove: 10, spaceBelow: 6, spaceBetween: 0, notes: footnotes } }),
    };
  }

  /**
   * Settle what depends on neighbouring paragraphs, once a container's blocks
   * are all known: list labels, automatic spacing, `w:contextualSpacing`, which drops the gap
   * between two paragraphs of the same style, and what is left of the gap
   * (`collapseSpacing`). Hidden paragraphs go first,
   * as neighbours are what a reader sees.
   */
  private static finishBlocks(blocks: Block[], part: PartContext, inCell: boolean): void {
    const shown = withoutTableSpacers(blocks.filter((block) => !part.hidden.has(block)), part);
    // Not by spreading: a long document has more blocks than a call takes arguments.
    shown.forEach((block, i) => { blocks[i] = block; });
    blocks.length = shown.length;
    blocks.forEach((block, i) => applyAutoSpacing(block, blocks[i - 1], blocks[i + 1], part, inCell));
    blocks.forEach((block, i) => {
      const own = part.contextual.get(block);
      if (!own?.on) return;
      const sameStyle = (other: Block | undefined) => {
        const meta = other && part.contextual.get(other);
        return !!meta && meta.styleId === own.styleId;
      };
      if (sameStyle(blocks[i - 1])) {
        block.style.marginTop = 0;
        block.style.authoredMarginTop = true;
      }
      if (sameStyle(blocks[i + 1])) {
        block.style.marginBottom = 0;
        block.style.authoredMarginBottom = true;
      }
    });
    // In a cell only the first paragraph's counts: it keeps the row with the next.
    if (inCell) for (const block of blocks.slice(1)) delete block.style.keepNext;
    if (!part.addSpacing) collapseSpacing(blocks);
    applyListLabels(blocks, part.labels, inCell);
  }

  /**
   * One `<w:p>`, then the content of the text boxes anchored in it: the model
   * has no floating objects. `depth` counts the tables and boxes around it.
   */
  private static convertParagraph(
    pEl: Element,
    part: PartContext,
    tableStyleId?: string,
    depth = 0,
    /** Whether the caller splits the block at `PAGE_BREAK_CHAR`. */
    pageBreaks = false,
  ): Block[] {
    const imageUrls = part.images;
    const parsed = parseParagraph(pEl, { ...part, tableStyleId, pageBreaks });
    const { inlines, blockStyle, blockType, headingLevel, imageRefs } = parsed;

    // Resolve pending image references. Each pending placeholder inline is
    // matched in order against imageRefs from the same paragraph so that the
    // EMU extent parsed from <w:drawing> is preserved as CSS pixel dimensions.
    // Unresolved placeholders (e.g. when no uploader was supplied or when
    // the image belongs to a rels file we didn't walk) are dropped to avoid
    // leaving `__pending__:*` sources in the returned document.
    const backdrops = new Set<ImageData>();
    let refIdx = 0;
    const resolvedInlines: Inline[] = [];
    for (const inline of inlines) {
      if (inline.style.image?.src.startsWith('__pending__:')) {
        const rId = inline.style.image.src.replace('__pending__:', '');
        const uploaded = imageUrls.get(rId);
        const ref = imageRefs[refIdx++];
        if (uploaded) {
          const width = ref && ref.cx > 0 ? Math.max(1, Math.round(emusToPx(ref.cx))) : uploaded.width;
          const height = ref && ref.cy > 0 ? Math.max(1, Math.round(emusToPx(ref.cy))) : uploaded.height;
          const image = { src: uploaded.src, width, height, ...ref?.crop };
          part.floats?.addPicture(image, ref?.anchor);
          if (ref?.backdrop) backdrops.add(image);
          resolvedInlines.push({ text: inline.text, style: { ...inline.style, image } });
        }
        // else: drop the pending inline (no uploader or rId not in scope).
        continue;
      }
      resolvedInlines.push(inline);
    }

    const diagram = part.diagrams?.get(pEl);
    if (diagram) {
      part.floats?.addPicture(diagram.image, diagram.place);
      const drawn = { text: '\uFFFC', style: { image: diagram.image } };
      resolvedInlines.splice(indexAfterBreaks(resolvedInlines, diagram.breaksBefore), 0, drawn);
    }

    // Ensure the paragraph always has at least one inline so downstream
    // layout/rendering can assume a non-empty inlines array.
    if (resolvedInlines.length === 0) {
      resolvedInlines.push({ text: '', style: {} });
    }
    const block: Block = {
      id: generateBlockId(),
      type: blockType as Block['type'],
      inlines: resolvedInlines,
      style: blockStyle,
    };
    if (block.inlines.some(({ style }) => hasOwnLine(style.fontFamily))) blockStyle.namedFontLines = true;
    if (part.halfEmSpaces && block.inlines.some(({ text }) => /[\uAC00-\uD7A3]/.test(text))) blockStyle.halfEmSpaces = true;
    if (part.shrinkSpaces && blockStyle.alignment === 'justify' && !blockStyle.breakCjk) blockStyle.shrinkSpaces = true;
    if (part.grid && parsed.followsGrid) snapToGrid(block, part.grid.pitchPt);
    if (blockStyle.lineHeight > 1 && !blockStyle.lineHeightPt && !blockStyle.minLineHeightPt) blockStyle.spacingOverflow = true;
    if (headingLevel) block.headingLevel = headingLevel as Block['headingLevel'];
    part.contextual.set(block, { styleId: parsed.styleId, on: parsed.contextualSpacing, auto: parsed.autoSpacing });
    if (parsed.hidden) {
      // Word does not number it either.
      part.hidden.add(block);
    } else {
      if (parsed.pageBreakBefore) part.pageBreakBefore.add(block);
      const label = parsed.numberingRef && part.numbering.next(parsed.numberingRef);
      if (label) part.labels.set(block, label);
    }
    const boxes = (diagram ? [] : parsed.textBoxes).map((content) => ({ content, blocks: DocxImporter.convertTextBox(content, part, depth + 1) }));
    part.floats?.add(pEl, block, boxes);
    if (backdrops.size > 0) {
      const kept = block.inlines.filter(({ style: { image } }) => !image || image.float || !backdrops.has(image));
      block.inlines = kept.length > 0 ? kept : [{ text: '', style: {} }];
    }
    return [block, ...boxes.flatMap((box) => box.blocks)];
  }

  /** The blocks of a `<w:txbxContent>`; none when it holds nothing to see. */
  private static convertTextBox(content: Element, part: PartContext, depth: number): Block[] {
    // Boxes and tables nest in each other, so they share one cap.
    if (depth >= MAX_TABLE_NESTING_DEPTH) return [];
    // A box is a story of its own: no field around it reaches in, or out.
    const own = { ...part, fields: [] };
    const blocks: Block[] = [];
    for (const el of DocxImporter.blockChildElements(content)) {
      if (el.localName === 'p') blocks.push(...DocxImporter.convertParagraph(el, own, undefined, depth));
      else if (el.localName === 'tbl') blocks.push(DocxImporter.convertTable(el, own, depth));
    }
    const blank = blocks.every((b) => b.type !== 'table' && !part.labels.has(b) && b.inlines.every((i) => i.text.trim() === ''));
    return blank ? [] : blocks;
  }

  /**
   * One `<w:tbl>` as a table block.
   *
   * `depth` counts the tables already entered on the way here, the same count
   * the CRDT readers keep (`treeNodeToBlock`, `MAX_TABLE_NESTING_DEPTH`). A
   * .docx is untrusted input — `<w:tbl>` nests inside `<w:tc>` with no format
   * limit — so without the cap a crafted file overflows the stack right here,
   * during import and before any layout runs, and a file that stopped just
   * short of that would import into a model deeper than any reader will ever
   * materialize and deeper than the uncapped serializers
   * (`serialize/text.ts`, `serialize/markdown.ts`, the DOCX exporter) can walk.
   * Capping the producer is what makes those consumers safe for imported
   * content; the CRDT side is capped at its own readers.
   */
  private static convertTable(
    tblEl: Element,
    part: PartContext,
    depth = 0,
  ): Block {
    if (part.grid && !part.grid.inTables) part = { ...part, grid: undefined };
    // Parse grid columns for widths. The walk is direct-child only:
    // getElementsByTagNameNS recurses into nested tables, which used to
    // inflate the outer column count with the nested grids (a 1-col
    // outer table wrapping a 5-col nested table would have collapsed
    // to 1/6 of the content width in the real-world form.docx case).
    // The row walk below is also direct-child only, so keeping the
    // grid lookup symmetric avoids that class of leak.
    const tblPr = DocxImporter.findDirectChild(tblEl, 'tblPr');
    const tableStyleId = part.styles.tableStyleId(tblPr);
    const styleBorders: TableLevelBorders = {};
    // Word's own default: none above or below, 108 twips beside. A file of
    // this package's own export leaves out what is our default instead.
    const beside = part.styles.hasDefaults ? twipsToPx(108) : DEFAULT_CELL_STYLE.padding ?? 0;
    const tableMargins = { top: 0, bottom: 0, left: beside, right: beside };
    const tableProps = part.styles.tableProperties(tableStyleId);
    for (const props of [...tableProps, tblPr]) {
      if (!props) continue;
      if (props !== tblPr) Object.assign(styleBorders, mapTableLevelBorders(props));
      Object.assign(tableMargins, cellMargins(DocxImporter.findDirectChild(props, 'tblCellMar')));
    }

    let rowEls = [...DocxImporter.blockChildElements(tblEl)].filter((el) => el.localName === 'tr');
    const shown = rowEls.filter((el) => !isHiddenRow(el));
    if (shown.length > 0) rowEls = shown; // A table needs a row.
    const formats = new TableFormats(part.styles, tableStyleId, tblPr, rowEls.length);
    /** Where each cell is, for the borders its table style gives it. */
    const places = new Map<TableCell, CellPlace>();

    const colWidthsRaw: number[] = [];
    let validGrid = true;
    const tblGrid = DocxImporter.findDirectChild(tblEl, 'tblGrid');
    if (tblGrid) {
      for (let i = 0; i < tblGrid.childNodes.length; i++) {
        const n = tblGrid.childNodes[i];
        if (n.nodeType !== 1 || (n as Element).localName !== 'gridCol') continue;
        const el = n as Element;
        const w = el.getAttributeNS(W, 'w') || el.getAttribute('w:w');
        // Guard against missing or non-numeric w:w (parseInt('') / parseInt('auto')
        // return NaN, which would then propagate into columnWidths and silently
        // collapse the layout). Fall back to a unit weight so the column still
        // renders at the even share and malformed input degrades gracefully.
        const parsed = w ? parseInt(w, 10) : NaN;
        const valid = Number.isFinite(parsed) && parsed > 0;
        validGrid &&= valid;
        colWidthsRaw.push(valid ? parsed : 1);
      }
    }
    if (!validGrid) {
      // A grid without widths still says how many columns there are.
      const derived: number[] = [];
      DocxImporter.deriveColWidthsFromCells(tblEl, derived);
      if (derived.length === colWidthsRaw.length && derived.every((w) => w > 1)) {
        derived.forEach((width, i) => { colWidthsRaw[i] = width; });
        validGrid = true;
      }
    }
    let totalWidth = colWidthsRaw.reduce((a, b) => a + b, 0) || 1;
    let columnWidths = colWidthsRaw.map((w) => w / totalWidth);
    // Row-cell clamp target. When tblGrid is missing we cannot clamp
    // (we do not yet know how many columns exist), so numCols stays 0
    // and the clamp is effectively disabled.
    const numCols = columnWidths.length;

    // Parse rows — only direct child <w:tr> elements
    const rows: TableRow[] = [];
    // Sparse: only rows whose <w:trHeight> declares a non-auto height land
    // here; the field stays undefined if nothing constrains the row.
    const rowHeights: (number | undefined)[] = [];
    let hasRowHeight = false;
    // Track the currently-open vMerge group per column. Each group is
    // resolved (its rowSpan written) either when the column starts a new
    // group or at the end after all rows are walked. This handles multiple
    // stacked vMerge groups in the same column without overwriting earlier
    // trackers. `colSpan` records the owner's horizontal span so that a
    // subsequent continue cell whose gridSpan disagrees with the owner
    // still covers the full merged range.
    const vMergeTracker: Map<
      number,
      { startRow: number; count: number; colSpan: number }
    > = new Map();
    const resolveVMergeGroup = (
      colIdx: number,
      tracker: { startRow: number; count: number; colSpan: number },
    ) => {
      if (tracker.count > 1 && rows[tracker.startRow]) {
        const cell = rows[tracker.startRow].cells[colIdx];
        if (cell) cell.rowSpan = tracker.count;
      }
    };

    // Per row: does every paragraph of every cell keep with the next? Read
    // alongside `cantSplit` to recognise Word's keep-together idiom below.
    const rowKeepNext: boolean[] = [];

    for (const trEl of rowEls) {
      // <w:trPr> can declare w:gridBefore / w:gridAfter to leave N leading or
      // trailing grid columns empty. These rows ship fewer <w:tc> children
      // than the table has grid columns; without padding we would end up
      // with cells.length < numCols and click/layout would misalign. The
      // absorbed positions must be emitted as covered placeholders so every
      // row still has one entry per grid column.
      //
      // The skip markers are only meaningful when we know the grid
      // width: without a <w:tblGrid> (numCols === 0) we have no target
      // length to align to, and injecting covered cells from the skip
      // markers alone would change the row shape for the legacy
      // gridless path. Gate parsing on numCols > 0 to stay consistent
      // with the clamp and the final normalize below.
      const trPr = DocxImporter.findDirectChild(trEl, 'trPr');
      const gridBefore =
        numCols > 0 && trPr ? DocxImporter.readGridSkip(trPr, 'gridBefore') : 0;
      const gridAfter =
        numCols > 0 && trPr ? DocxImporter.readGridSkip(trPr, 'gridAfter') : 0;
      const rowIdx = rows.length;
      const flags: Omit<TableRow, 'cells'> = {};
      if (trPr) {
        const height = DocxImporter.readTrHeight(trPr);
        if (height !== null) {
          rowHeights[rowIdx] = height.px;
          hasRowHeight = true;
          if (height.exact) flags.exactHeight = true;
        }
        if (DocxImporter.readOnOff(trPr, 'cantSplit')) flags.cantSplit = true;
        // Rows below one that does not repeat are never repeated.
        if (DocxImporter.readOnOff(trPr, 'tblHeader') && (rowIdx === 0 || rows[rowIdx - 1].repeatHeader)) flags.repeatHeader = true;
      }

      const cells: TableCell[] = [];
      for (let s = 0; s < gridBefore; s++) cells.push(makeCoveredCell());
      let colIdx = gridBefore;
      let keepNext = true;
      /** Columns of a merged cell taken before the row's own cells for them came. */
      let taken = 0;
      const tcEls = [...DocxImporter.blockChildElements(trEl)].filter((el) => el.localName === 'tc');
      // Then the cells are as wide as they say, whatever they continue.
      const fillsGrid = numCols === tcEls.reduce((sum, tc) => {
        const props = DocxImporter.findDirectChild(tc, 'tcPr');
        return sum + ((props && mapTableCellProperties(props).colSpan) || 1);
      }, gridBefore + gridAfter);
      for (const tcEl of tcEls) {
        // Before the vMerge branch: a continuation cell's paragraph is part
        // of the row too (the exporter writes `<w:keepNext/>` there as well).
        if (keepNext && !DocxImporter.cellParagraphsKeepNext(tcEl)) keepNext = false;

        // Parse cell properties. Direct-child only: getElementsByTagNameNS
        // recurses, so an outer cell with no own <w:tcPr> would otherwise
        // inherit a nested table cell's tcPr (gridSpan/vMerge/shd/borders).
        const tcPr = DocxImporter.findDirectChild(tcEl, 'tcPr');
        let colSpan = 1;
        let vMerge: 'restart' | 'continue' | undefined;
        let cellProps: ReturnType<typeof mapTableCellProperties> = {};
        const place: CellPlace = {
          row: rowIdx, col: colIdx, first: tcEl === tcEls[0], last: tcEl === tcEls[tcEls.length - 1],
        };
        const styled = formats.cell(place);
        let margins = { ...tableMargins, ...styled.margins };
        if (tcPr) {
          margins = { ...margins, ...cellMargins(DocxImporter.findDirectChild(tcPr, 'tcMar')) };
          cellProps = mapTableCellProperties(tcPr);
          if (cellProps.colSpan) colSpan = cellProps.colSpan;
          vMerge = cellProps.vMerge;
        }

        // Exports up to v0.7.4 continued a merged cell column by column, with
        // empty cells. One with text is kept where that pushes no other cell
        // off the grid.
        const spare = !place.last || tcEl.getElementsByTagNameNS(W, 'r').length === 0;
        if (vMerge === 'continue' && fillsGrid && colSpan <= taken && spare) {
          taken -= colSpan;
          continue;
        }
        taken = 0;

        // Clamp colSpan to the remaining grid room. A malformed or
        // partially-edited docx can declare a gridSpan that overruns
        // numCols; without clamping, colIdx walks past the grid and
        // the row ends up longer than every other row. When tblGrid
        // is missing numCols is 0 and we leave the span alone.
        if (numCols > 0 && colIdx + colSpan > numCols) {
          colSpan = Math.max(1, numCols - colIdx);
        }

        // Handle vertical merge tracking
        if (vMerge === 'restart') {
          // If a previous group is still open for this column, close it
          // before starting a new one.
          const existing = vMergeTracker.get(colIdx);
          if (existing) resolveVMergeGroup(colIdx, existing);
          vMergeTracker.set(colIdx, {
            startRow: rows.length,
            count: 1,
            colSpan,
          });
        } else if (vMerge === 'continue') {
          const tracker = vMergeTracker.get(colIdx);
          if (tracker) {
            tracker.count++;
            // Mark as covered cells. A vMerge=continue tc can also have
            // gridSpan > 1, in which case every grid column it covers
            // must get its own placeholder so the row's cells array
            // stays aligned with numCols. If the continue cell
            // disagrees with the owner's span (Word can emit this when
            // the author edits a merged range without touching the
            // continuation), widen the placeholder count to the
            // owner's colSpan so the row still covers every merged
            // grid position — then clamp to the remaining grid room.
            let effectiveSpan = Math.max(colSpan, tracker.colSpan);
            if (numCols > 0 && colIdx + effectiveSpan > numCols) {
              effectiveSpan = Math.max(1, numCols - colIdx);
            }
            for (let s = 0; s < effectiveSpan; s++) {
              cells.push(makeCoveredCell());
            }
            colIdx += effectiveSpan;
            taken = effectiveSpan - colSpan;
            continue;
          }
          // Orphan continue: the column never saw a restart. Some
          // writers leave continuation cells behind when the anchor row
          // is deleted; fall through and treat the tc as a standalone
          // owner so its grid positions stay reachable instead of
          // becoming unclaimed covered placeholders.
        }

        // Parse cell content blocks
        const cellBlocks: Block[] = [];
        for (const childEl of DocxImporter.blockChildElements(tcEl)) {
          if (childEl.localName === 'p') {
            cellBlocks.push(...DocxImporter.convertParagraph(childEl, part, styled.styleId, depth + 1));
          } else if (childEl.localName === 'tbl') {
            // Past the cap the nested table is dropped rather than imported
            // empty: an imported document must never *contain* a table at a
            // depth the readers truncate, or a later full-document write would
            // carry that truncation into the CRDT. Its own cell text is lost
            // either way — the alternative is a stack overflow that loses the
            // whole file.
            if (depth + 1 < MAX_TABLE_NESTING_DEPTH) {
              cellBlocks.push(
                DocxImporter.convertTable(childEl, part, depth + 1),
              );
            }
          }
        }
        DocxImporter.finishBlocks(cellBlocks, part, true);
        if (cellBlocks.length === 0) {
          cellBlocks.push({
            id: generateBlockId(),
            type: 'paragraph',
            inlines: [{ text: '', style: {} }],
            style: { ...DEFAULT_BLOCK_STYLE },
          });
        }

        const cell: TableCell = {
          blocks: cellBlocks,
          style: {
            ...DEFAULT_CELL_STYLE,
            backgroundColor: childNamed(tcPr, 'shd') ? cellProps.backgroundColor : styled.backgroundColor,
            borderTop: cellProps.borderTop,
            borderBottom: cellProps.borderBottom,
            borderLeft: cellProps.borderLeft,
            borderRight: cellProps.borderRight,
            ...(cellProps.borderDiagonalDown && { borderDiagonalDown: cellProps.borderDiagonalDown }),
            ...(cellProps.borderDiagonalUp && { borderDiagonalUp: cellProps.borderDiagonalUp }),
            verticalAlign: cellProps.verticalAlign ?? styled.verticalAlign,
            // One value for both sides, so the larger: too small a one would
            // let text collide with the border.
            padding: normalizeCellPadding(Math.max(margins.left, margins.right)),
            // Half of both, which keeps the row as high as in Word.
            paddingY: normalizeCellPadding((margins.top + margins.bottom) / 2),
          },
          colSpan: colSpan > 1 ? colSpan : undefined,
        };
        cells.push(cell);
        places.set(cell, place);
        // Pad placeholders for horizontal merge so cells.length === numCols.
        // Downstream layout, rendering, and click handling all index
        // row.cells[c] by grid column and rely on `colSpan === 0` to mark
        // covered positions; without this, clicks on the right part of a
        // merged cell resolve to an undefined entry and the cursor cannot
        // land inside the merged cell.
        for (let s = 1; s < colSpan; s++) {
          cells.push(makeCoveredCell());
        }
        colIdx += colSpan;
      }
      for (let s = 0; s < gridAfter; s++) cells.push(makeCoveredCell());
      // Safety net: after honoring gridBefore/gridAfter and clamping
      // each owner span, the row should already be numCols long. If
      // upstream markup disagrees (short row with no gridAfter, extra
      // tcs that ran off the end, partially-edited fixtures), force
      // the row back to numCols so downstream layout and rendering
      // can trust cells.length === columnWidths.length.
      if (numCols > 0) {
        while (cells.length < numCols) cells.push(makeCoveredCell());
        if (cells.length > numCols) cells.length = numCols;
      }
      rows.push({ cells, ...flags });
      rowKeepNext.push(keepNext);
    }

    // Word keeps a table on one page with `w:cantSplit` on every row and
    // `w:keepNext` on every paragraph of every row but the last; that is what
    // the exporter writes for `keepTogether`. Read back, the pattern means
    // `keepTogether` and the per-row `cantSplit` it needed is dropped, so an
    // export→import cycle returns the table it started from. Two rows at
    // least: a single `cantSplit` row has no keepNext half and stays a
    // `cantSplit` row (it paginates the same either way). A table that was
    // both `keepTogether` and `cantSplit` on every row comes back as
    // `keepTogether` alone, which differs only for a table taller than a page
    // (its fallback row splitting may then split rows).
    const keepTogether = rows.length >= 2
      && rows.every((row) => row.cantSplit === true)
      && rowKeepNext.slice(0, -1).every(Boolean);
    if (keepTogether) {
      for (const row of rows) delete row.cantSplit;
      for (const { cells } of rows.slice(0, -1)) {
        for (const { blocks } of cells) for (const block of blocks) delete block.style.keepNext;
      }
    }

    // Resolve any still-open vMerge groups at end of table.
    for (const [colIdx, tracker] of vMergeTracker) {
      resolveVMergeGroup(colIdx, tracker);
    }

    // Direct formatting of the table beats its style, whose parts beat the whole.
    DocxImporter.applyTblBordersInheritance(rows, (tblPr && mapTableLevelBorders(tblPr)) ?? {});
    for (const [cell, place] of places) {
      const below = { ...place, row: place.row + Math.max(1, cell.rowSpan ?? 1) - 1 };
      cell.style.borderTop ??= formats.border('top', place);
      cell.style.borderBottom ??= formats.border('bottom', below);
      cell.style.borderLeft ??= formats.border('left', place);
      cell.style.borderRight ??= formats.border('right', place);
    }
    DocxImporter.applyTblBordersInheritance(rows, styleBorders);
    // Word draws no line a file does not ask for. This package's own export
    // leaves out what is our default instead: a line.
    if (part.styles.hasDefaults) {
      const none = { ...DEFAULT_BORDER_STYLE, style: 'none' as const };
      DocxImporter.applyTblBordersInheritance(rows, {
        top: none, bottom: none, left: none, right: none, insideH: none, insideV: none,
      });
    }

    // No <w:tblGrid> (malformed or hand-authored docx): derive column widths
    // for rendering from per-cell <w:tcW> dxa values, falling back to an even
    // share. This only sets the render-time `columnWidths`; the structural
    // shape-hardening above stays gated on `numCols` (0 here), so gridless
    // rows keep their original cell shape.
    if (columnWidths.length === 0) {
      const derived: number[] = [];
      DocxImporter.deriveColWidthsFromCells(tblEl, derived);
      totalWidth = derived.reduce((a, b) => a + b, 0) || 1;
      columnWidths = derived.map((w) => w / totalWidth);
      validGrid = derived.every((w) => w > 1);
    }

    const tableData: TableData = { rows, columnWidths, cellLayout: 'word' };
    if (hasRowHeight) tableData.rowHeights = rowHeights;
    if (keepTogether) tableData.keepTogether = true;

    const style = { ...DEFAULT_BLOCK_STYLE };
    const place = depth === 0 && validGrid
      ? tablePlacement([...tableProps, tblPr], totalWidth, tableMargins.left, part) : undefined;
    if (place) {
      tableData.columnWidths = columnWidths.map((ratio) => ratio * place.ratio);
      style.marginLeft = place.indent;
    }

    const block: Block = { id: generateBlockId(), type: 'table', inlines: [], style, tableData };
    part.floats?.add(tblEl, block);
    return block;
  }

  /**
   * Apply table-level <w:tblBorders> as a fallback for every cell side
   * that lacks an explicit <w:tcBorders> entry. Outer sides
   * (top/bottom/left/right) cover grid-edge cells; insideH and insideV
   * cover interior sides between cells. Covered merge placeholders are
   * skipped because the owning cell already handles the merged region's
   * borders.
   */
  private static applyTblBordersInheritance(
    rows: TableRow[],
    tblBorders: TableLevelBorders,
  ): void {
    const nRows = rows.length;
    for (let r = 0; r < nRows; r++) {
      const cells = rows[r].cells;
      const nCols = cells.length;
      for (let c = 0; c < nCols; c++) {
        const cell = cells[c];
        if (cell.colSpan === 0) continue;
        // Pick fallback sides from the owner's merged extent, not from
        // the iteration indices: an owner whose right side reaches the
        // grid edge should inherit tblBorders.right even when its
        // top-left position is interior.
        const endCol = Math.min(nCols - 1, c + Math.max(1, cell.colSpan ?? 1) - 1);
        const endRow = Math.min(nRows - 1, r + Math.max(1, cell.rowSpan ?? 1) - 1);
        const topFallback = r === 0 ? tblBorders.top : tblBorders.insideH;
        const bottomFallback =
          endRow === nRows - 1 ? tblBorders.bottom : tblBorders.insideH;
        const leftFallback = c === 0 ? tblBorders.left : tblBorders.insideV;
        const rightFallback =
          endCol === nCols - 1 ? tblBorders.right : tblBorders.insideV;
        if (!cell.style.borderTop && topFallback) {
          cell.style.borderTop = { ...topFallback };
        }
        if (!cell.style.borderBottom && bottomFallback) {
          cell.style.borderBottom = { ...bottomFallback };
        }
        if (!cell.style.borderLeft && leftFallback) {
          cell.style.borderLeft = { ...leftFallback };
        }
        if (!cell.style.borderRight && rightFallback) {
          cell.style.borderRight = { ...rightFallback };
        }
      }
    }
  }

  /**
   * Derive relative column weights from per-cell <w:tcW> values when a table
   * has no <w:tblGrid>. Walks direct-child rows and keeps the row that yields
   * the most grid columns (gridSpan-aware): a cell with gridSpan N spreads its
   * width across N columns, and cells without a usable dxa <w:tcW> contribute a
   * unit weight so the column still renders at an even share. Results are
   * pushed onto `out`; if every row is empty `out` is left untouched.
   */
  private static deriveColWidthsFromCells(tblEl: Element, out: number[]): void {
    let best: number[] = [];
    for (const trEl of DocxImporter.blockChildElements(tblEl)) {
      if (trEl.localName !== 'tr') continue;
      const weights: number[] = [];
      for (const tcEl of DocxImporter.blockChildElements(trEl)) {
        if (tcEl.localName !== 'tc') continue;
        // Direct-child only so a nested table's tcW/gridSpan never leaks into
        // the outer table's derived column widths.
        const tcPr = DocxImporter.findDirectChild(tcEl, 'tcPr');
        const props = tcPr ? mapTableCellProperties(tcPr) : {};
        const span = props.colSpan && props.colSpan > 1 ? props.colSpan : 1;
        const total = props.widthTwips && props.widthTwips > 0 ? props.widthTwips : 0;
        for (let s = 0; s < span; s++) {
          weights.push(total > 0 ? total / span : 1);
        }
      }
      if (weights.length > best.length) best = weights;
    }
    for (const w of best) out.push(w);
  }

  /**
   * Read <w:trHeight> and return a constraining row height in CSS px.
   * Returns null when the row is auto-sized: missing element, hRule="auto",
   * or a non-positive value. A height without hRule is a minimum: Word leaves
   * the attribute out when it writes "At least", although ECMA-376 names
   * "auto" as its default.
   * `exact` is for "exact" (`TableRow.exactHeight`); all others are a minimum.
   */
  private static readTrHeight(trPr: Element): { px: number; exact: boolean } | null {
    const el = DocxImporter.findDirectChild(trPr, 'trHeight');
    if (!el) return null;
    const hRule =
      el.getAttributeNS(W, 'hRule') || el.getAttribute('w:hRule') || 'atLeast';
    if (hRule === 'auto') return null;
    const val = el.getAttributeNS(W, 'val') || el.getAttribute('w:val');
    if (!val) return null;
    const twips = parseInt(val, 10);
    if (!Number.isFinite(twips) || twips <= 0) return null;
    return { px: twipsToPx(twips), exact: hRule === 'exact' };
  }

  /**
   * True when every direct `<w:p>` of a `<w:tc>` carries a direct
   * `<w:pPr><w:keepNext/>`. Only direct formatting counts: keepNext
   * inherited from a paragraph style is not read anywhere else in the
   * importer either. Paragraphs of a nested table belong to that table.
   */
  private static cellParagraphsKeepNext(tcEl: Element): boolean {
    for (const child of DocxImporter.blockChildElements(tcEl)) {
      if (child.localName !== 'p') continue;
      const pPr = DocxImporter.findDirectChild(child, 'pPr');
      if (!pPr || !DocxImporter.readOnOff(pPr, 'keepNext')) return false;
    }
    return true;
  }

  /**
   * Read an OOXML on/off child such as <w:cantSplit/>: present with no
   * w:val (or any value but "0"/"false"/"off") means on.
   */
  private static readOnOff(parent: Element, localName: string): boolean {
    const el = DocxImporter.findDirectChild(parent, localName);
    if (!el) return false;
    const val = el.getAttributeNS(W, 'val') || el.getAttribute('w:val');
    return val !== '0' && val !== 'false' && val !== 'off';
  }

  /**
   * Read the integer value of a <w:trPr> skip marker such as
   * <w:gridBefore w:val="2"/> or <w:gridAfter w:val="2"/>. A missing
   * element, missing w:val, or non-positive parse returns 0 so callers
   * can add the result unconditionally to the cells array length.
   */
  private static readGridSkip(trPr: Element, localName: string): number {
    const el = DocxImporter.findDirectChild(trPr, localName);
    if (!el) return 0;
    const val = el.getAttributeNS(W, 'val') || el.getAttribute('w:val');
    if (!val) return 0;
    const parsed = parseInt(val, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }

  /**
   * Yield the effective children of a container, transparently unwrapping
   * content controls: a <w:sdt> exposes whatever sits inside its
   * <w:sdtContent> as if it were a direct child. Word forms and some Google
   * Docs exports wrap block content (paragraphs/tables in the body, table
   * cell, or header/footer root) as well as table rows (<w:tr>) and cells
   * (<w:tc>) this way; without unwrapping, the enclosed content would never be
   * enumerated and would vanish on import. Callers filter the yielded elements
   * by local name (p/tbl/sectPr, tr, tc). Nested sdts are unwrapped
   * recursively.
   */
  private static *blockChildElements(parent: Element): Iterable<Element> {
    for (let i = 0; i < parent.childNodes.length; i++) {
      const node = parent.childNodes[i];
      if (node.nodeType !== 1) continue;
      const el = node as Element;
      if (el.localName === 'sdt') {
        const content = DocxImporter.findDirectChild(el, 'sdtContent');
        if (content) yield* DocxImporter.blockChildElements(content);
        continue;
      }
      yield el;
    }
  }

  /**
   * Return the first direct-child element with the given local name, or
   * null. Unlike getElementsByTagNameNS this does not recurse, which is
   * what we want for table structure lookups where nested tables must
   * stay fully scoped to their own walk.
   */
  private static findDirectChild(parent: Element, localName: string): Element | null {
    for (let i = 0; i < parent.childNodes.length; i++) {
      const n = parent.childNodes[i];
      if (n.nodeType === 1 && (n as Element).localName === localName) {
        return n as Element;
      }
    }
    return null;
  }

  /**
   * Walk the image relationships of a single .rels file and upload each
   * referenced image via the caller-supplied uploader. Image relationship
   * targets are resolved relative to the parent directory of the owning
   * part (e.g. word/_rels/header1.xml.rels → word/media/image1.png).
   *
   * imageUrls is a map scoped to the same rels file because OOXML rIds
   * are only unique within a given .rels document; collisions between
   * document.xml.rels and header1.xml.rels are legal.
   */
  private static async uploadImages(
    zip: JSZip,
    root: Element,
    rels: Map<string, RelEntry>,
    baseDir: string,
    uploader: ImageUploader,
    imageUrls: Map<string, ResolvedImage>,
    options: DocxImportOptions,
    { styles, page }: SharedParts,
  ): Promise<void> {
    const live = liveImageIds(root, styles, page);
    for (const [rId, rel] of rels) {
      if (rel.type !== 'image') continue;
      // Word leaves relationships of deleted pictures behind.
      if (!live.has(rId) || imageUrls.has(rId)) continue;
      const file = zip.file(wordPartPath(rel.target, baseDir));
      if (!file) continue;

      const image = await DocxImporter.displayableImage(
        await file.async('uint8array'), rel.target, options,
      );
      if (!image) {
        options.onImageSkipped?.();
        continue;
      }
      // The upload needs a concrete image/* type: the backend rejects
      // application/octet-stream, which a bare JSZip blob is posted as.
      const data = new Blob([image.bytes as BlobPart], { type: image.mime });
      const filename = `${rId.replace(/[^A-Za-z0-9_-]/g, '_')}.${image.ext}`;
      const url = await uploader(data, filename);

      // Dimensions are filled per-reference in convertParagraph using the
      // <wp:extent> cx/cy values returned by parseParagraph.
      imageUrls.set(rId, { src: url, width: 0, height: 0 });
    }
  }

  /**
   * An embedded image in a format the editor shows, converted if need be, or
   * `undefined` when there is none. One picture in an old format must not
   * fail the document, which is what uploading it anyway did.
   */
  private static async displayableImage(
    bytes: Uint8Array,
    target: string,
    options: DocxImportOptions,
  ): Promise<{ bytes: Uint8Array; mime: string; ext: string } | undefined> {
    const declared = (target.split('.').pop() || 'png').toLowerCase();
    const byName = EXT_TO_IMAGE_MIME.get(declared);
    // Unrecognised bytes: the extension is all there is to go by.
    if (byName && sniffImage(bytes) === 'unknown') return { bytes, mime: byName, ext: declared };
    const image = await toDisplayable(bytes, options.convertImage).catch(() => undefined);
    return image && { bytes: image.bytes, mime: DISPLAYABLE_MIME[image.kind]!, ext: image.kind };
  }

  /**
   * Parse a specific header/footer part and return its blocks. The caller
   * resolves the part path from the section references so that real Word
   * documents — which may have multiple unused header/footer rels — land
   * on the actual referenced part rather than the first match in
   * iteration order.
   *
   * This also parses the part-local .rels file and uploads any images
   * referenced from the header/footer into a scoped imageUrls map so that
   * rId collisions with document.xml.rels do not bleed across parts.
   */
  private static async parseHeaderFooter(
    zip: JSZip,
    type: 'header' | 'footer',
    targetFile: string | undefined,
    marginFromEdge: number,
    imageUploader: ImageUploader | undefined,
    shared: SharedParts,
    options: DocxImportOptions,
    evenPages: boolean,
  ): Promise<HeaderFooter | undefined> {
    if (!targetFile) return undefined;

    const xml = await zip.file(targetFile)?.async('string');
    if (!xml) return undefined;

    // Load the part-scoped rels file and upload any referenced images.
    // Example: targetFile = "word/header1.xml" →
    //          relsPath   = "word/_rels/header1.xml.rels"
    const baseDir = relsDirFor(targetFile);
    const partFilename = targetFile.slice(baseDir.length);
    const relsPath = `${baseDir}_rels/${partFilename}.rels`;
    const relsXml = await zip.file(relsPath)?.async('string');
    const partRels = relsXml ? parseRelationships(relsXml) : new Map<string, RelEntry>();

    const xmlDoc = new DOMParser().parseFromString(xml, 'text/xml');
    const rootTag = type === 'header' ? 'hdr' : 'ftr';
    const root = xmlDoc.getElementsByTagNameNS(W, rootTag)[0];
    if (!root) return undefined;

    const partImageUrls = new Map<string, ResolvedImage>();
    if (imageUploader) {
      await DocxImporter.uploadImages(zip, root, partRels, baseDir, imageUploader, partImageUrls, options, shared);
    }
    const part = DocxImporter.partContext(shared, partImageUrls, partRels);
    part.livePageNumbers = true;
    const setup = resolvePageSetup(shared.setup);
    part.floats = DocxFloats.inRegion(DocxImporter.blockChildElements(root), setup);

    let blocks: Block[] = [];
    const frames = new Map<Block, 'left' | 'center' | 'right'>();
    for (const el of DocxImporter.blockChildElements(root)) {
      if (el.localName === 'p') {
        const converted = DocxImporter.convertParagraph(el, part);
        const alignment = frameAlignment(el, evenPages);
        if (alignment) for (const block of converted) frames.set(block, alignment);
        blocks.push(...converted);
      } else if (el.localName === 'tbl') {
        // Headers and footers can contain tables (e.g. a logo/contact
        // layout grid). Reuse the body table converter with the part-scoped
        // image map so cell images resolve against the header/footer rels.
        blocks.push(DocxImporter.convertTable(el, part));
      }
    }

    if (blocks.length === 0) return undefined;
    blocks = placeFrames(blocks, frames);
    DocxImporter.finishBlocks(blocks, part, false);
    part.floats.placeInRegion(blocks, type, marginFromEdge, getEffectiveDimensions(setup).height);

    return { blocks, marginFromEdge };
  }
}
