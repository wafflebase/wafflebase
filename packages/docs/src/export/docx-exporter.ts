import { normalizeCrop, normalizeRotation, turnedSize, visiblePart, type ImageCrop } from '../model/image-crop.js';
import { imagePixelSize, sniffImage } from '../import/hwp/images.js';
import JSZip from 'jszip';
import type { Document, Block, BlockStyle, CellStyle, ImageData, Inline, TableData, PageSetup, HeaderFooter, Footnote } from '../model/types.js';
import { DEFAULT_BORDER_STYLE, DEFAULT_CELL_STYLE, DEFAULT_HEADER_MARGIN_FROM_EDGE, getEffectiveDimensions, resolvePageSetup } from '../model/types.js';
import { normalizeCellPadding, normalizeFontSize } from '../model/numeric-attrs.js';
import { readDefaultTab } from '../model/tab-stops.js';
import { normalizeRowHeight } from '../model/row-height.js';
import {
  buildRunPropertiesXml,
  buildParagraphPropertiesXml,
  toDocxHexColor,
  buildCellBordersXml,
  escapeXmlAttr,
} from './docx-style-map.js';
import { blockListsOf, shownFootnotes, withReferencesApart } from '../model/footnotes.js';
import { normalizeFloat } from '../model/image-float.js';
import { pxToTwips, pxToEmus } from '../import/units.js';
import { cellPaddingY } from '../view/table-geometry.js';
import { CONTENT_TYPES, ROOT_RELS, STYLES, SETTINGS, DOC_RELS, LOW_LINE, TABLE_SPACER, TABLE_SPACER_TWIPS } from './docx-templates.js';
import { externalHref } from '../import/docx-links.js';
import { blockTextIndents, listMarkerX } from '../model/list-geometry.js';
import { hangulForWord, passesHangingIndent, needsHangingStop } from './docx-hangul.js';
import { DocxLists } from './docx-lists.js';
import { stripIllegalXml } from './hwpx/xml.js';
import { hasEvenPageRegions, regionReferencesXml } from './docx-regions.js';
import { regionSide, regionsOf, type RegionKey } from '../model/page-regions.js';
import { nextSetup, sectionSetup, textWidth } from '../view/section-setup.js';
// The reporter's contract — "supplying it is what opts into dropping a failed
// image" — is one rule for both exporters, so it has one definition.
import type { ImageErrorReporter } from './pdf-image-painter.js';

/** The `Blob` has to implement `arrayBuffer()`, which jsdom's does not. */
export type ImageFetcher = (url: string) => Promise<Blob>;

/** What is cropped off a picture, in thousandths of a percent. */
function srcRect(image: ImageCrop): string {
  const crop = normalizeCrop(image);
  const edges = ([['l', crop.cropLeft], ['t', crop.cropTop], ['r', crop.cropRight], ['b', crop.cropBottom]] as const)
    .filter(([, value]) => value !== undefined)
    .map(([edge, value]) => ` ${edge}="${Math.round(value! * 100000)}"`);
  return edges.length > 0 ? `<a:srcRect${edges.join('')}/>` : '';
}

/** `image` as Word has it: in its own size, about the middle of the box it takes when turned, and by how much. */
function upright(image: ImageData, pixels: ImageEntry['pixels']): { image: ImageData; turn: string; around: string } {
  const rotation = normalizeRotation(image.rotation);
  if (rotation === undefined) return { image, turn: '', around: '' };
  const shown = visiblePart(image) ?? { width: 1, height: 1 };
  const aspect = pixels ? (pixels.width * shown.width) / (pixels.height * shown.height) : NaN;
  const { width, height } = turnedSize(image, image.width, image.height, aspect);
  const [side, end] = [(image.width - width) / 2, (image.height - height) / 2];
  const { float } = image;
  const room = (px: number) => Math.max(0, pxToEmus(px));
  return {
    image: { ...image, width, height, ...(float && { float: { ...float, x: float.x + side, y: float.y + end } }) },
    turn: ` rot="${Math.round(rotation * 60000)}"`,
    around: `<wp:effectExtent l="${room(side)}" t="${room(end)}" r="${room(side)}" b="${room(end)}"/>`,
  };
}

/** The element around a picture: in the line, or anchored behind or in front of the text. */
function frameOf(image: ImageData): { open: string; wrap: string; close: string } {
  const none = 'distT="0" distB="0" distL="0" distR="0"';
  const float = normalizeFloat(image.float);
  if (!float) return { open: `<wp:inline ${none}>`, wrap: '', close: '</wp:inline>' };
  const at = (axis: string, from: string, px: number) =>
    `<wp:position${axis} relativeFrom="${from}"><wp:posOffset>${pxToEmus(px)}</wp:posOffset></wp:position${axis}>`;
  return {
    open: `<wp:anchor ${none} simplePos="0" relativeHeight="1" behindDoc="${float.behind ? 1 : 0}" locked="0" layoutInCell="1" allowOverlap="1">
          <wp:simplePos x="0" y="0"/>${at('H', 'column', float.x)}${at('V', float.fromPage ? 'page' : 'paragraph', float.y)}`,
    wrap: '<wp:wrapNone/>',
    close: '</wp:anchor>',
  };
}

/**
 * One image collected into the zip — or, when `rId` is empty, one image the
 * export could not fetch. A failed entry is still recorded so the src is not
 * retried, and so `inlineToXml` can tell "this image was dropped" (emit no
 * run) from "no fetcher ran at all" (a caller bug, which still throws).
 */
type ImageEntry = { rId: string; path: string; ext: string; src: string; pixels?: { width: number; height: number } };

/** One `.xml` part that holds blocks, with what its `.rels` has to name. */
interface Part {
  images: ImageEntry[];
  /** Link target → relationship id. */
  links: Map<string, string>;
  nextRId: () => string;
  /** Shared by all parts of the file. */
  lists: DocxLists;
  /** Of the body only, the notes not referred to yet: `Footnote.id` → `w:id`. */
  notes?: Map<string, number>;
}

const RELATIONSHIPS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

/** The relationships of a part to its pictures and links. */
function partRels({ images, links }: Part): string[] {
  return [
    // An entry without an rId is an image whose fetch failed: there is no file.
    ...images.filter((e) => e.rId)
      .map((e) => `  <Relationship Id="${e.rId}" Type="${RELATIONSHIPS}/image" Target="${e.path}"/>`),
    ...[...links].map(([href, rId]) =>
      `  <Relationship Id="${rId}" Type="${RELATIONSHIPS}/hyperlink" Target="${escapeXmlAttr(href)}" TargetMode="External"/>`),
  ];
}

const MIME_TO_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/bmp': 'bmp',
};

function deriveExt(blob: Blob): string {
  const mime = blob.type.toLowerCase();
  return MIME_TO_EXT[mime] || 'bin';
}

export class DocxExporter {
  /**
   * Export a Document to a .docx Blob.
   *
   * @param doc - The document to export.
   * @param imageFetcher - Required when the document contains image inlines.
   *   Called once per unique image src to fetch the raw image Blob. If omitted
   *   and the document contains image inlines, export will throw.
   * @param onProgress - Progress callback, `(done, total, phase)`.
   * @param onImageError - Opt in to surviving an image the fetcher could not
   *   deliver: the failure is reported here and the run is omitted. Omit it —
   *   as the browser exporter does — and a failed image fails the export, so
   *   the caller's error path reports it instead of the user receiving a
   *   silently incomplete document. The CLI passes one because its SSRF guard
   *   makes a refused `src` an ordinary outcome.
   */
  static async export(
    doc: Document,
    imageFetcher?: ImageFetcher,
    onProgress?: (done: number, total: number, phase: string) => void,
    onImageError?: ImageErrorReporter,
  ): Promise<Blob> {
    doc = hangulForWord({ ...doc, blocks: withReferencesApart(doc.blocks) });
    const zip = new JSZip();
    // rIds are scoped per .rels file in OOXML, so give each part its own
    // counter and entry list. Header and footer images live in separate
    // `.rels` documents from the main document's image relationships.
    // The media filename counter is shared across parts so that header
    // and footer media do not collide with main-document media in the
    // `word/media/` directory.
    const makeCounter = () => {
      let n = 10; // Start after reserved IDs
      return () => `rId${n++}`;
    };
    const nextDocRId = makeCounter();
    const lists = new DocxLists();
    const footnotes = shownFootnotes(doc);
    const docPart: Part = { images: [], links: new Map(), nextRId: nextDocRId, lists, notes: new Map(footnotes.map(({ id }, i) => [id, i + 1])) };
    let mediaSeq = 0;
    const nextMediaName = (ext: string) => `media/image_${++mediaSeq}.${ext}`;

    // Progress: only report when we will actually fetch images — i.e. both a
    // fetcher and a callback are present. Reporting on `onProgress` alone
    // would emit `(0, N)` and then never advance (no fetches happen), leaving
    // the bar stuck. total = unique image srcs per part (matches the per-part
    // dedupe in collectImages). Wrap the fetcher to emit after each fetch, in
    // a `finally` so a failed fetch still advances the bar.
    const reportProgress = Boolean(imageFetcher && onProgress);
    let imagesDone = 0;
    const imagesTotal = reportProgress
      ? [doc.blocks, ...regionsOf(doc).map(([, region]) => region.blocks), footnotes.flatMap(({ blocks }) => blocks)]
          .reduce((sum, blocks) => sum + DocxExporter.countImageSrcs(blocks), 0)
      : 0;
    if (reportProgress) onProgress!(0, imagesTotal, 'images');
    const fetcher: ImageFetcher | undefined = reportProgress
      ? async (url: string) => {
          try {
            return await imageFetcher!(url);
          } finally {
            imagesDone += 1;
            onProgress!(imagesDone, imagesTotal, 'images');
          }
        }
      : imageFetcher;

    // Collect and fetch images referenced from the main document body.
    if (fetcher) {
      for (const block of doc.blocks) {
        await DocxExporter.collectImages(block, fetcher, zip, docPart.images, nextDocRId, nextMediaName, onImageError);
      }
    }

    // Through the resolver, not raw — same argument as the PDF exporter.
    // A stored page setup reaches export without ever passing the validated
    // write path (`.docx` import via `setDocument`, or a collaborator's CRDT
    // write, which `YorkieDocStore.readPageSetup` renders as `NaN` for any
    // missing field). Read raw, that NaN is written straight into
    // `<w:pgSz w:w="NaN"/>` — not a smaller page, but a file Word refuses.
    const setup = resolvePageSetup(doc.pageSetup);
    const textTwips = pxToTwips(textWidth(setup));

    // Build header/footer. Each part's rels file uses rIds for the
    // header/footer parts as well as any image relationships referenced
    // from within that part.
    const hfContentTypes: string[] = [];
    const regionRIds: Partial<Record<RegionKey, string>> = {};
    const regionRels: string[] = [];
    const partCount = { header: 0, footer: 0 };
    for (const [key, region] of regionsOf(doc)) {
      if (region.blocks.length === 0) continue;
      const side = regionSide(key);
      const part = `${side}${++partCount[side]}.xml`;
      const content: Part = { images: [], links: new Map(), nextRId: makeCounter(), lists };
      const rId = nextDocRId();
      if (fetcher) {
        for (const block of region.blocks) {
          await DocxExporter.collectImages(block, fetcher, zip, content.images, content.nextRId, nextMediaName, onImageError);
        }
      }
      zip.file(`word/${part}`, DocxExporter.buildHeaderFooterXml(region, side, content, textTwips));
      zip.file(`word/_rels/${part}.rels`, DocxExporter.buildPartRelsXml(content));
      hfContentTypes.push(`  <Override PartName="/word/${part}" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${side}+xml"/>`);
      regionRIds[key] = rId;
      regionRels.push(`  <Relationship Id="${rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${side}" Target="${part}"/>`);
    }

    if (footnotes.length > 0) {
      const content: Part = { images: [], links: new Map(), nextRId: makeCounter(), lists };
      if (fetcher) {
        for (const block of footnotes.flatMap(({ blocks }) => blocks)) {
          await DocxExporter.collectImages(block, fetcher, zip, content.images, content.nextRId, nextMediaName, onImageError);
        }
      }
      zip.file('word/footnotes.xml', DocxExporter.buildFootnotesXml(footnotes, content, textTwips));
      zip.file('word/_rels/footnotes.xml.rels', DocxExporter.buildPartRelsXml(content));
      hfContentTypes.push('  <Override PartName="/word/footnotes.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml"/>');
      regionRels.push(`  <Relationship Id="${nextDocRId()}" Type="${RELATIONSHIPS}/footnotes" Target="footnotes.xml"/>`);
    }

    // Relationships of document.xml. Its pictures and links join once the
    // body is written; those of a header or footer live in its own .rels.
    const docRels: string[] = [];
    docRels.push(...regionRels);
    const allBlocks = blockListsOf(doc).flat();
    const defaultTab = firstStyle(allBlocks, (style) => readDefaultTab(style.defaultTab));
    const spacing = {
      halfEmSpaces: firstStyle(allBlocks, (style) => style.halfEmSpaces || undefined),
      shrinkSpaces: firstStyle(allBlocks, (style) => style.shrinkSpaces || undefined),
    };
    // A setting of the whole file, and the text of a list stands at that stop.
    const hasBlock = (is: (block: Block) => boolean) => firstStyle(allBlocks, (_, block) => is(block) || undefined) === true;
    const noHangingStop = hasBlock(passesHangingIndent)
      && !hasBlock((block) => block.type === 'list-item' || needsHangingStop(block));
    const evenPages = hasEvenPageRegions(doc);
    if (defaultTab !== undefined || evenPages || noHangingStop || spacing.halfEmSpaces || spacing.shrinkSpaces) {
      zip.file('word/settings.xml', SETTINGS(defaultTab === undefined ? undefined : pxToTwips(defaultTab), evenPages, { ...spacing, noHangingStop }));
      hfContentTypes.push('  <Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>');
      docRels.push(`  <Relationship Id="${nextDocRId()}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>`);
    }

    // Build document.xml
    const references = regionReferencesXml(doc, regionRIds);
    let section = setup;
    // Only the first section refers to the headers: later ones take them over.
    let refersToRegions = true;
    const endSection = () => {
      const xml = DocxExporter.buildSectPrXml(
        section, refersToRegions ? references : { references: '', titlePage: '' },
        (doc.header ?? doc.firstHeader ?? doc.evenHeader)?.marginFromEdge,
        (doc.footer ?? doc.firstFooter ?? doc.evenFooter)?.marginFromEdge,
      );
      refersToRegions = false;
      return xml;
    };
    lists.add(doc.blocks);
    const body: string[] = [];
    for (const [i, block] of doc.blocks.entries()) {
      const next = block.style ? nextSetup(block, setup, section) : section;
      const turns = !!block.style && !!sectionSetup(block, setup);
      const { top, bottom } = section.margins;
      const afterBreak = doc.blocks[i - 1]?.type === 'page-break';
      // A section begins on a new page, so it stands for the break before it.
      if (turns || ((i === 0 || afterBreak) && (next.margins.top !== top || next.margins.bottom !== bottom))) {
        if (afterBreak) body[body.length - 1] = `    <w:p><w:pPr>${LOW_LINE}${endSection()}</w:pPr></w:p>`;
        // Without a break it needs a paragraph to hang on, which is to take no room.
        else if (i > 0) body.push(`    <w:p><w:pPr>${LOW_LINE}${endSection()}</w:pPr></w:p>`);
        section = next;
      }
      else if (followsTable(doc.blocks, i)) body.push(`    ${spacerXml(doc.blocks[i - 1], block)}`);
      body.push(DocxExporter.blockToXml(block, docPart, pxToTwips(textWidth(section))));
    }
    // Word would add a paragraph of its own, which may be one page more.
    if (isTable(doc.blocks[doc.blocks.length - 1])) body.push(`    ${spacerXml()}`);
    const bodyXml = body.join('\n');
    const sectPr = endSection();
    const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
            xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
            xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
            xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
            xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
  <w:body>
${bodyXml}
    ${sectPr}
  </w:body>
</w:document>`;

    zip.file('word/document.xml', documentXml);
    zip.file('word/styles.xml', STYLES);
    docRels.push(...partRels(docPart));
    const numbering = lists.xml();
    if (numbering) {
      zip.file('word/numbering.xml', numbering);
      hfContentTypes.push('  <Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>');
      docRels.push(`  <Relationship Id="${nextDocRId()}" Type="${RELATIONSHIPS}/numbering" Target="numbering.xml"/>`);
    }

    zip.file('word/_rels/document.xml.rels', DOC_RELS(docRels.join('\n')));
    zip.file('_rels/.rels', ROOT_RELS);
    zip.file('[Content_Types].xml', CONTENT_TYPES(hfContentTypes.join('\n')));

    // Generate as an ArrayBuffer first, then wrap in a Blob. This avoids
    // environment-specific issues where a JSZip-produced Blob may not
    // implement Blob.prototype.arrayBuffer (notably in jsdom).
    const buffer = await zip.generateAsync({ type: 'arraybuffer' });
    return new Blob([buffer], {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
  }

  /**
   * Blocks that have no page break among them: those of a cell, a header, a
   * footer or a note. Word calls a file broken where one ends in a table.
   */
  private static blocksToXml(
    blocks: readonly Block[], part: Part, textTwips: number, separator: string, keepNext = false, lead = '',
  ): string {
    const xml = blocks.flatMap((block, i) => [
      ...(followsTable(blocks, i) ? [`    ${spacerXml(blocks[i - 1], block, keepNext)}`] : []),
      DocxExporter.blockToXml(block, part, textTwips, keepNext, i === 0 ? lead : ''),
    ]);
    const last = blocks[blocks.length - 1];
    if (isTable(last)) xml.push(`    ${spacerXml(last, undefined, keepNext)}`);
    return xml.join(separator);
  }

  private static blockToXml(
    block: Block,
    part: Part,
    /** Width of the text column the block sits in. */
    textTwips: number,
    keepNext = false,
    /** Runs that go before those of the block, which is a paragraph. */
    lead = '',
  ): string {
    if (block.type === 'table' && block.tableData) {
      return DocxExporter.tableToXml(block.tableData, part, textTwips, block.style.marginLeft);
    }
    // `keepNext` reaches every paragraph a block writes, these two included:
    // the importer reads a keep-together row as one whose paragraphs all
    // keep with the next, so one bare paragraph would break the pattern.
    const keep = keepNext ? '<w:keepNext/>' : '';
    if (block.type === 'page-break') {
      // As low as it can be: on a full page it would go to the next one, and leave that empty.
      return `    <w:p><w:pPr>${keep}${LOW_LINE}</w:pPr><w:r><w:br w:type="page"/></w:r></w:p>`;
    }
    if (block.type === 'horizontal-rule') {
      return `    <w:p><w:pPr>${keep}<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="auto"/></w:pBdr></w:pPr></w:p>`;
    }

    const list = part.lists.referenceOf(block);
    let { style } = block;
    if (list) {
      const { marginLeft } = blockTextIndents(block);
      style = { ...style, marginLeft, textIndent: listMarkerX(block) - marginLeft };
    }
    const pPr = buildParagraphPropertiesXml(
      style,
      block.type === 'heading' ? block.headingLevel : undefined,
      { listItem: block.type === 'list-item', list, keepNext, markXml: DocxExporter.markXml(block) },
    );
    const runs = DocxExporter.inlinesToXml(block.inlines, part);
    return `    <w:p>${pPr}${lead}${runs}</w:p>`;
  }

  /** The runs of a paragraph; neighbours with one target share a `w:hyperlink`. */
  private static inlinesToXml(inlines: readonly Inline[], part: Part): string {
    let xml = '';
    let open: string | undefined;
    for (const inline of inlines) {
      // The importer's own allowlist: a stored target may be anything.
      const target = typeof inline.style.href === 'string' ? externalHref(inline.style.href) : undefined;
      // Without a character XML cannot hold it would be another target.
      const href = target !== undefined && stripIllegalXml(target) === target ? target : undefined;
      if (href !== open) {
        if (open !== undefined) xml += '</w:hyperlink>';
        if (href !== undefined) {
          const rId = part.links.get(href) ?? part.nextRId();
          part.links.set(href, rId);
          xml += `<w:hyperlink r:id="${rId}">`;
        }
        open = href;
      }
      xml += DocxExporter.inlineToXml(inline, part);
    }
    return open === undefined ? xml : `${xml}</w:hyperlink>`;
  }

  /** What the paragraph mark shows: the look of an empty line, and of a list's marker. */
  private static markXml(block: Block): string {
    const [first] = block.inlines;
    const empty = block.inlines.every((inline) => inline.text === '');
    const fontSize = normalizeFontSize(block.style.markFontSize ?? (empty ? first?.style.fontSize : undefined));
    if (block.type !== 'list-item') {
      // A line of a least pitch is as high as its mark, which is 11 pt Arial where nothing says so.
      const { minLineHeightPt, hangulWidths } = block.style;
      const text = !empty && minLineHeightPt && hangulWidths !== undefined
        ? [...block.inlines].reverse().find((inline) => inline.text !== '' && !inline.style.image)?.style : undefined;
      const style = {
        ...(empty && first?.style), ...(text && { fontFamily: text.fontFamily }),
        fontSize: fontSize ?? normalizeFontSize(text?.fontSize),
      };
      return Object.values(style).some(Boolean) ? buildRunPropertiesXml(style) : '';
    }
    // Like the editor, Word draws a marker in the style of the text unless it has its own.
    const { fontFamily, color, fontSize: textSize, bold, italic } = first?.style ?? {};
    // Bold and italic only for numbers of a scheme (`listMarkerFont`).
    const face = block.listKind === 'ordered' && block.marker?.numbering ? { bold, italic } : {};
    const style = { fontSize: fontSize ?? normalizeFontSize(textSize), fontFamily, color, ...face };
    return Object.values(style).some(Boolean) ? buildRunPropertiesXml(style) : '';
  }

  private static inlineToXml(
    inline: Inline,
    part: Part,
  ): string {
    const rPr = buildRunPropertiesXml(inline.style);
    const { footnote } = inline.style;
    if (footnote) {
      const id = part.notes?.get(footnote);
      // Word has a reference to each note, and only in the body.
      if (id === undefined) return '';
      part.notes!.delete(footnote);
      return `<w:r>${rPr}<w:footnoteReference w:id="${id}"/></w:r>`;
    }
    // Image inline
    if (inline.style.image) {
      const entry = part.images.find((e) => e.src === inline.style.image!.src);
      if (!entry) {
        throw new Error(
          `DOCX export: image inline references ${inline.style.image.src} but no matching media entry was collected. ` +
          `Did you forget to pass an imageFetcher to DocxExporter.export()?`,
        );
      }
      // The fetch for this src failed and was reported; emit no run rather
      // than a picture pointing at a relationship that does not exist.
      if (!entry.rId) return '';
      const { image, turn, around } = upright(inline.style.image, entry.pixels);
      const cx = pxToEmus(image.width);
      const cy = pxToEmus(image.height);
      const { open, wrap, close } = frameOf(image);
      // The line of a picture has the height of its font at least.
      return `<w:r>${rPr}<w:drawing>${open}
          <wp:extent cx="${cx}" cy="${cy}"/>${around}${wrap}
          <wp:docPr id="1" name="Image"/>
          <a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
            <pic:pic><pic:nvPicPr><pic:cNvPr id="1" name="Image"/><pic:cNvPicPr/></pic:nvPicPr>
            <pic:blipFill><a:blip r:embed="${entry.rId}"/>${srcRect(inline.style.image)}<a:stretch><a:fillRect/></a:stretch></pic:blipFill>
            <pic:spPr><a:xfrm${turn}><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>
            <a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>
          </a:graphicData></a:graphic>${close}</w:drawing></w:r>`;
    }

    // Regular text run
    if (inline.style.pageNumber) {
      const part = (xml: string) => `<w:r>${rPr}${xml}</w:r>`;
      return part('<w:fldChar w:fldCharType="begin"/>')
        + part('<w:instrText xml:space="preserve"> PAGE </w:instrText>')
        + part('<w:fldChar w:fldCharType="separate"/>')
        + part('<w:t>1</w:t>')
        + part('<w:fldChar w:fldCharType="end"/>');
    }
    const escapedText = stripIllegalXml(inline.text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/\t/g, '</w:t><w:tab/><w:t xml:space="preserve">')
      // A line feed in the text would show as a space.
      .replace(/\r\n?|\n/g, '</w:t><w:br/><w:t xml:space="preserve">');
    return `<w:r>${rPr}<w:t xml:space="preserve">${escapedText}</w:t></w:r>`;
  }

  private static tableToXml(
    tableData: TableData,
    part: Part,
    totalTwips: number,
    indentPx: number | undefined,
  ): string {
    // Hangul has columns without a width, which only merged cells cross. A grid
    // that names 0 has no width at all to Word and to our importer.
    const gridTwips = tableData.columnWidths.map((w) => Math.max(1, Math.round((w ?? 0) * totalTwips) || 0));
    const gridCols = gridTwips.map((w) => `<w:gridCol w:w="${w}"/>`).join('');

    // Word has no table-level "keep together": it keeps a table on one page
    // when no row may split (`w:cantSplit`) and every paragraph of every row
    // but the last keeps with the next (`w:keepNext`), chaining the rows
    // together. The importer recognises the same pattern and restores
    // `keepTogether` (`DocxImporter.convertTable`).
    const keepTogether = tableData.keepTogether === true;
    const lastRow = tableData.rows.length - 1;
    // Per covered position below a merged cell: the columns of that cell.
    const mergedFrom: ({ first: number; end: number; last: number; style: CellStyle } | undefined)[][] = tableData.rows.map(() => []);
    tableData.rows.forEach(({ cells }, r) => cells.forEach(({ colSpan = 1, rowSpan = 1, style }, c) => {
      if (colSpan === 0) return;
      const last = Math.min(r + rowSpan, tableData.rows.length) - 1;
      const owner = { first: c, end: Math.min(c + Math.max(1, colSpan), cells.length), last, style };
      for (let below = r + 1; below <= last; below++) {
        for (let at = owner.first; at < owner.end; at++) {
          if (tableData.rows[below].cells[at]?.colSpan === 0) mergedFrom[below][at] = owner;
        }
      }
    }));
    const widthOf = (first: number, end: number) => gridTwips.slice(first, end).reduce((sum, w) => sum + w, 0);
    const widthXml = (first: number, end: number) => {
      const twips = widthOf(first, end);
      return twips > 0 ? `<w:tcW w:w="${twips}" w:type="dxa"/>` : '';
    };
    const rows = tableData.rows.map((row, rowIdx) => {
      const nCols = row.cells.length;
      const keepNext = keepTogether && rowIdx < lastRow;
      const emptyPara = keepNext ? '<w:p><w:pPr><w:keepNext/></w:pPr></w:p>' : '<w:p/>';

      // Classify every covered (`colSpan === 0`) position so we can emit
      // the right OOXML for each one, instead of unconditionally writing
      // <w:vMerge/> like a naive walk would. There are three distinct
      // sources for a covered position:
      //   - horizontal merge absorption: an earlier cell in the row has
      //     gridSpan > 1 that already covers this column; the OOXML form
      //     is to emit no <w:tc> at all for it.
      //   - vertical merge continuation: a cell in an earlier row at this
      //     column has rowSpan that reaches this row; the OOXML form is a
      //     <w:tc> with <w:vMerge/>.
      //   - row skip markers: leading or trailing covered positions with
      //     neither a horizontal owner in this row nor a vertical owner
      //     above; the OOXML form is <w:trPr><w:gridBefore/> or
      //     <w:gridAfter/> with the skip count, and no <w:tc>.
      const hAbsorbed = new Array(nCols).fill(false);
      for (let c = 0; c < nCols; c++) {
        const span = row.cells[c].colSpan;
        if (span && span > 1) {
          for (let k = 1; k < span && c + k < nCols; k++) {
            hAbsorbed[c + k] = true;
          }
        }
      }
      const hasVOwnerAbove = (c: number) => mergedFrom[rowIdx][c] !== undefined;

      let gridBefore = 0;
      while (gridBefore < nCols) {
        const c = gridBefore;
        if (hAbsorbed[c]) break;
        if (row.cells[c].colSpan !== 0) break;
        if (hasVOwnerAbove(c)) break;
        gridBefore++;
      }
      let gridAfter = 0;
      while (gridAfter < nCols - gridBefore) {
        const c = nCols - 1 - gridAfter;
        if (hAbsorbed[c]) break;
        if (row.cells[c].colSpan !== 0) break;
        if (hasVOwnerAbove(c)) break;
        gridAfter++;
      }

      const cells: string[] = [];
      for (let c = gridBefore; c < nCols - gridAfter; c++) {
        if (hAbsorbed[c]) continue;
        const cell = row.cells[c];
        if (cell.colSpan === 0) {
          // One cell as wide as the merged one: Word joins only what lines up.
          const owner = mergedFrom[rowIdx][c];
          let end = c + 1;
          while (owner && end < nCols - gridAfter && !hAbsorbed[end] && mergedFrom[rowIdx][end] === owner) end++;
          const span = end - c > 1 ? `<w:gridSpan w:val="${end - c}"/>` : '';
          // Word draws the lines of each of them, not those of the first one all around.
          const lines = owner ? buildCellBordersXml({
            borderLeft: owner.style.borderLeft, borderRight: owner.style.borderRight,
            borderBottom: owner.last === rowIdx ? owner.style.borderBottom : undefined,
          }) : '';
          cells.push(`<w:tc><w:tcPr>${widthXml(c, end)}${span}<w:vMerge/>${lines}</w:tcPr>${emptyPara}</w:tc>`);
          c = end - 1;
          continue;
        }

        const tcPrParts: string[] = [];
        // <w:tcW> preferred cell width (dxa), summed over spanned columns so a
        // consumer that honors tcW over the grid still gets the right widths.
        // Per CT_TcPr ordering, tcW precedes gridSpan.
        const span = cell.colSpan && cell.colSpan > 1 ? cell.colSpan : 1;
        const cellTwips = widthOf(c, Math.min(c + span, nCols));
        if (cellTwips > 0) tcPrParts.push(widthXml(c, Math.min(c + span, nCols)));
        if (cell.colSpan && cell.colSpan > 1) tcPrParts.push(`<w:gridSpan w:val="${cell.colSpan}"/>`);
        if (cell.rowSpan && cell.rowSpan > 1) tcPrParts.push(`<w:vMerge w:val="restart"/>`);
        // CT_TcPr order: tcW, gridSpan, vMerge, tcBorders, shd, tcMar, vAlign.
        const tcBorders = buildCellBordersXml(cell.style);
        if (tcBorders) tcPrParts.push(tcBorders);
        // Same sink as the run-level `<w:shd w:fill>` — a cell background
        // is an untrusted string (DOCX import copies `w:shd/@w:fill`
        // verbatim, HTML paste copies CSS), so it goes through the shared
        // `ST_HexColor` normalizer instead of a bare `#` strip. Anything
        // that is not a hex color drops the attribute rather than
        // injecting into document.xml / header1.xml / footer1.xml.
        const cellFill = toDocxHexColor(cell.style.backgroundColor);
        if (cellFill) {
          tcPrParts.push(`<w:shd w:val="clear" w:color="auto" w:fill="${cellFill}"/>`);
        }
        // Above and below because Word has none by default; beside only when it
        // is not our own default, which the table has.
        const beside = cell.style.padding;
        const besideSet = beside !== undefined && beside !== DEFAULT_CELL_STYLE.padding;
        const margin = (px?: number) => Math.round(pxToTwips(normalizeCellPadding(px) ?? 0));
        const marginY = margin(cellPaddingY(cell));
        const sides = [
          ['top', marginY > 0, marginY],
          ['left', besideSet, margin(beside)],
          ['bottom', marginY > 0, marginY],
          ['right', besideSet, margin(beside)],
        ] as const;
        const tcMar = sides.filter(([, set]) => set)
          .map(([side, , w]) => `<w:${side} w:w="${w}" w:type="dxa"/>`).join('');
        if (tcMar) tcPrParts.push(`<w:tcMar>${tcMar}</w:tcMar>`);
        if (cell.style.verticalAlign === 'middle') tcPrParts.push('<w:vAlign w:val="center"/>');
        if (cell.style.verticalAlign === 'bottom') tcPrParts.push('<w:vAlign w:val="bottom"/>');
        const tcPr = tcPrParts.length > 0 ? `<w:tcPr>${tcPrParts.join('')}</w:tcPr>` : '';

        const cellTextTwips = Math.max(0, cellTwips - 2 * margin(beside)) || cellTwips || totalTwips;
        part.lists.add(cell.blocks, true);
        const cellContent = DocxExporter.blocksToXml(cell.blocks, part, cellTextTwips, '', keepNext);
        cells.push(`<w:tc>${tcPr}${cellContent || emptyPara}</w:tc>`);
      }

      const trPrParts: string[] = [];
      if (gridBefore > 0) trPrParts.push(`<w:gridBefore w:val="${gridBefore}"/>`);
      if (gridAfter > 0) trPrParts.push(`<w:gridAfter w:val="${gridAfter}"/>`);
      if (row.cantSplit || keepTogether) trPrParts.push('<w:cantSplit/>');
      const height = normalizeRowHeight(tableData.rowHeights?.[rowIdx]);
      if (height !== undefined) {
        trPrParts.push(`<w:trHeight w:val="${pxToTwips(height)}" w:hRule="${row.exactHeight ? 'exact' : 'atLeast'}"/>`);
      }
      if (row.repeatHeader) trPrParts.push('<w:tblHeader/>');
      const trPr = trPrParts.length > 0 ? `<w:trPr>${trPrParts.join('')}</w:trPr>` : '';

      return `<w:tr>${trPr}${cells.join('')}</w:tr>`;
    }).join('');

    const width = widthOf(0, gridTwips.length);
    const indent = pxToTwips(indentPx ?? 0);
    const tblInd = indent ? `<w:tblInd w:w="${indent}" w:type="dxa"/>` : '';
    return `    <w:tbl><w:tblPr><w:tblW w:w="${width}" w:type="dxa"/>${tblInd}${tableBordersXml(tableData)}<w:tblLayout w:type="fixed"/>${TABLE_CELL_MARGINS}</w:tblPr><w:tblGrid>${gridCols}</w:tblGrid>${rows}</w:tbl>`;
  }

  private static buildSectPrXml(
    setup: PageSetup,
    { references, titlePage }: ReturnType<typeof regionReferencesXml>,
    headerDistance?: number,
    footerDistance?: number,
  ): string {
    const edge = (px: number | undefined) =>
      pxToTwips(px !== undefined && Number.isFinite(px) && px >= 0 ? px : DEFAULT_HEADER_MARGIN_FROM_EDGE);
    // Word stores the size of the page as turned.
    const page = getEffectiveDimensions(setup);
    const w = pxToTwips(page.width);
    const h = pxToTwips(page.height);
    const orient = setup.orientation === 'landscape' ? ' w:orient="landscape"' : '';
    const pgSz = `<w:pgSz w:w="${w}" w:h="${h}"${orient}/>`;
    const pgMar = `<w:pgMar w:top="${pxToTwips(setup.margins.top)}" w:right="${pxToTwips(setup.margins.right)}" w:bottom="${pxToTwips(setup.margins.bottom)}" w:left="${pxToTwips(setup.margins.left)}" w:header="${edge(headerDistance)}" w:footer="${edge(footerDistance)}"/>`;

    return `<w:sectPr>${references}${pgSz}${pgMar}${titlePage}</w:sectPr>`;
  }

  private static buildHeaderFooterXml(
    hf: HeaderFooter,
    type: 'header' | 'footer',
    part: Part,
    textTwips: number,
  ): string {
    const tag = type === 'header' ? 'hdr' : 'ftr';
    part.lists.add(hf.blocks);
    const blocks = DocxExporter.blocksToXml(hf.blocks, part, textTwips, '\n');
    return DocxExporter.partXml(tag, blocks);
  }

  /** `word/footnotes.xml`: the two lines Word wants to find there, then the notes. */
  private static buildFootnotesXml(footnotes: readonly Footnote[], part: Part, textTwips: number): string {
    const line = (type: string, id: number, mark: string) =>
      `  <w:footnote w:type="${type}" w:id="${id}"><w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:${mark}/></w:r></w:p></w:footnote>`;
    const number = '<w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:footnoteRef/></w:r><w:r><w:t xml:space="preserve"> </w:t></w:r>';
    const notes = footnotes.map(({ blocks }, i) => {
      // There are no pages to break inside a note.
      const own = blocks.filter(({ type }) => type !== 'page-break');
      part.lists.add(own);
      const holds = own.length > 0 && own[0].type !== 'table' && own[0].type !== 'horizontal-rule';
      const xml = DocxExporter.blocksToXml(own, part, textTwips, '\n', false, holds ? number : '');
      return `  <w:footnote w:id="${i + 1}">\n${holds ? '' : `    <w:p>${number}</w:p>\n`}${xml}\n  </w:footnote>`;
    });
    return DocxExporter.partXml('footnotes', [
      line('separator', -1, 'separator'), line('continuationSeparator', 0, 'continuationSeparator'), ...notes,
    ].join('\n'));
  }

  /** With the namespaces of drawings, for a picture among the blocks. */
  private static partXml(tag: string, content: string): string {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:${tag} xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
          xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
          xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
          xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
          xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
${content}
</w:${tag}>`;
  }

  /**
   * Build a part-scoped .rels file with the part's images and links. Used for `word/_rels/header1.xml.rels` and
   * `word/_rels/footer1.xml.rels` so that images referenced from header
   * or footer parts resolve correctly when opened in Word.
   */
  private static buildPartRelsXml(part: Part): string {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${partRels(part).join('\n')}
</Relationships>`;
  }

  /** Unique image srcs in a block list (incl. table cells), matching the
   *  per-part dedupe in `collectImages` so the count equals fetch calls. */
  private static countImageSrcs(blocks: Block[] | undefined): number {
    if (!blocks) return 0;
    const srcs = new Set<string>();
    const walk = (block: Block): void => {
      for (const inline of block.inlines) {
        if (inline.style.image) srcs.add(inline.style.image.src);
      }
      if (block.tableData) {
        for (const row of block.tableData.rows) {
          for (const cell of row.cells) {
            for (const cellBlock of cell.blocks) walk(cellBlock);
          }
        }
      }
    };
    for (const block of blocks) walk(block);
    return srcs.size;
  }

  private static async collectImages(
    block: Block,
    fetcher: ImageFetcher,
    zip: JSZip,
    entries: ImageEntry[],
    nextRId: () => string,
    nextMediaName: (ext: string) => string,
    onImageError?: ImageErrorReporter,
  ): Promise<void> {
    for (const inline of block.inlines) {
      if (inline.style.image) {
        const src = inline.style.image.src;
        // Skip if this src was already fetched for the same part (dedupe).
        if (entries.some((e) => e.src === src)) continue;
        // A caller that supplied `onImageError` would rather lose one image
        // than the export — the URL is document content (stale, external, or
        // blocked by the CLI's SSRF guard), while the export is what the user
        // asked for. It is reported there and recorded as a failed entry so
        // the run is omitted instead of referencing a relationship that was
        // never written. With no reporter the failure propagates, so a caller
        // that never opted in cannot hand its user a quietly incomplete file.
        let blob: Blob;
        try {
          blob = await fetcher(src);
        } catch (error) {
          if (!onImageError) throw error;
          onImageError(src, error);
          entries.push({ rId: '', path: '', ext: '', src });
          continue;
        }
        const ext = deriveExt(blob);
        const rId = nextRId();
        const path = nextMediaName(ext);
        // JSZip reads a Blob through `FileReader`, which Node does not have.
        const bytes = new Uint8Array(await blob.arrayBuffer());
        zip.file(`word/${path}`, bytes);
        entries.push({ rId, path, ext, src, pixels: imagePixelSize(bytes, sniffImage(bytes)) });
      }
    }
    // Also check table cells
    if (block.tableData) {
      for (const row of block.tableData.rows) {
        for (const cell of row.cells) {
          for (const cellBlock of cell.blocks) {
            await DocxExporter.collectImages(cellBlock, fetcher, zip, entries, nextRId, nextMediaName, onImageError);
          }
        }
      }
    }
  }
}

/** The paragraph below `above`, as high as the margins it and `below` were imported with. */
function spacerXml(above?: Block, below?: Block, keepNext = false): string {
  const margins = (above?.style.authoredMarginBottom ? above.style.marginBottom : 0)
    + (below?.style.authoredMarginTop ? below.style.marginTop : 0);
  return TABLE_SPACER(Math.max(0, pxToTwips(margins || 0) - TABLE_SPACER_TWIPS), keepNext);
}

/**
 * The line of a side no cell says anything about, which is one here and none in
 * Word. Not for a table whose cells name all of theirs.
 */
function tableBordersXml({ rows }: TableData): string {
  const complete = rows.every(({ cells }) => cells.every(({ colSpan, style }) => colSpan === 0
    || (style.borderTop && style.borderLeft && style.borderBottom && style.borderRight)));
  if (complete) return '';
  const { width } = DEFAULT_BORDER_STYLE;
  return `<w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
    .map((side) => `<w:${side} w:val="single" w:sz="${width * 8}" w:space="0" w:color="auto"/>`).join('')}</w:tblBorders>`;
}

/** Our default beside the text of a cell; Word's is 5.4 pt. */
const TABLE_CELL_MARGINS = `<w:tblCellMar>${['left', 'right']
  .map((side) => `<w:${side} w:w="${pxToTwips(DEFAULT_CELL_STYLE.padding!)}" w:type="dxa"/>`).join('')}</w:tblCellMar>`;

const isTable = (block: Block | undefined) => block?.type === 'table' && !!block.tableData;

/** Whether block `i` is a table right under another one. */
const followsTable = (blocks: readonly Block[], i: number) => isTable(blocks[i]) && isTable(blocks[i - 1]);

/** The first that `read` finds in the styles of `blocks`, for what Word has once for the whole file. */
function firstStyle<T>(blocks: readonly Block[], read: (style: BlockStyle, block: Block) => T | undefined): T | undefined {
  for (const block of blocks) {
    const cells = block.tableData?.rows.flatMap((row) => row.cells.flatMap((cell) => cell.blocks)) ?? [];
    const found = read(block.style, block) ?? firstStyle(cells, read);
    if (found !== undefined) return found;
  }
  return undefined;
}
