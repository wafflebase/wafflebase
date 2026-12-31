import {
  DEFAULT_HEADER_MARGIN_FROM_EDGE,
  DOCS_LAYOUT_OPTIONS,
  floatsOnPage,
  bodyPageSetup,
  computeCellLineLayouts,
  computeLayout,
  computeListCounters,
  docsLayoutOptions,
  contentWidths,
  pageMargins,
  normalizeBlockStyle,
  paginateLayout,
  resolvePageSetup,
  REGION_KEYS,
  SEPARATOR_WIDTH,
} from '@wafflebase/docs';
import type { Block, Document as DocsDocument, Footnote, PageNotes } from '@wafflebase/docs';
import {
  MAX_DECK_FONT_SCALE,
  bandSlidesDocumentNumerics,
  boundingBox,
  computeConnectorFrame,
  deckSlideHeight,
  defaultLight,
  estimateMeasurer,
  resolveBackgroundFill,
  resolveBackgroundImage,
  slideStaticElements,
  slideTheme,
  fieldContext,
  withLiveFields,
  SLIDE_WIDTH,
} from '@wafflebase/slides';
import type { Element, SlidesDocument, Theme } from '@wafflebase/slides';
import { fillOpacity, resolveFill, resolvePaint } from './color';
import { paintServer, pictureServer } from './paint';
import {
  defsMarkup,
  imageMarkup,
  MAX_SCENE_ELEMENTS,
  newStats,
  renderElements,
  textPaint,
  type SceneContext,
  type SceneImages,
  type SceneStats,
} from './scene';
import { attrs, svgDocument } from './svg';
import {
  docsImage,
  horizontalRule,
  newTextBudget,
  paintListMarker,
  paintLine,
  type TextPaint,
} from './text';

/**
 * What to render, as SVG in the model's own coordinates (slide px, board
 * world px, docs page px). The caller picks the output pixel size.
 */
export interface SvgScene {
  /** The drawing, sized to `viewBox`. */
  body: string;
  viewBox: { x: number; y: number; w: number; h: number };
  /** Human-readable target, e.g. "slide 3 of 10 (id s3)". */
  label: string;
  target: Record<string, unknown>;
  notes: string[];
}

/** A request the document cannot satisfy (unknown slide, page out of range). */
export class PreviewTargetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PreviewTargetError';
  }
}

export const NO_IMAGES: SceneImages = { href: () => undefined };

const TEXT_NOTE =
  'Approximate render: text is laid out with estimated glyph widths, so ' +
  'line breaks can differ slightly from the editor.';

function statNotes(stats: SceneStats): string[] {
  const out: string[] = [];
  if (stats.elementsSkipped > 0) {
    out.push(
      `${stats.elementsSkipped} element(s) not drawn: a preview draws at most ` +
        `${MAX_SCENE_ELEMENTS}. Pass a smaller region to see them.`,
    );
  }
  if (stats.imagePlaceholders > 0) {
    out.push(
      `${stats.imagePlaceholders} image(s) drawn as labelled placeholders (not fetchable server-side).`,
    );
  }
  if (stats.pictureFillsMissing > 0) {
    out.push(
      `${stats.pictureFillsMissing} picture fill(s) drawn as a plain colour (not fetchable server-side).`,
    );
  }
  if (stats.effectsSkipped > 0) {
    out.push(
      `${stats.effectsSkipped} shadow(s), glow(s), bevel(s) or compound outline(s) left out: too much to draw.`,
    );
  }
  if (stats.charts > 0) {
    out.push(`${stats.charts} chart(s) drawn as placeholders.`);
  }
  return out;
}

// ------------------------------------------------------------------ slides

function deckFontScale(pxPerPt: number | undefined): number {
  if (pxPerPt == null || !Number.isFinite(pxPerPt) || pxPerPt <= 0) return 1;
  return Math.min(MAX_DECK_FONT_SCALE, pxPerPt / (96 / 72));
}

/**
 * One slide. `slide` is a 1-based number or a slide id; default the first.
 */
export function slideScene(
  raw: SlidesDocument,
  slide: string | undefined,
  images: SceneImages = NO_IMAGES,
): SvgScene {
  const deck = bandSlidesDocumentNumerics(raw);
  const slides = Array.isArray(deck.slides) ? deck.slides : [];
  if (slides.length === 0)
    throw new PreviewTargetError('The deck has no slides');
  const wanted = slide?.trim() || '1';
  const index = /^\d+$/.test(wanted)
    ? Number(wanted) - 1
    : slides.findIndex((s) => s.id === wanted);
  const current = slides[index];
  if (!current) {
    throw new PreviewTargetError(
      `No slide "${wanted}"; the deck has ${slides.length} slide(s)`,
    );
  }
  const meta = deck.meta ?? ({} as SlidesDocument['meta']);
  const theme: Theme =
    slideTheme(current, deck) ?? deck.themes?.[0] ?? defaultLight;
  const width = SLIDE_WIDTH;
  const height = deckSlideHeight({ slideHeight: meta.slideHeight });
  const stats = newStats();
  const ctx: SceneContext = {
    theme,
    fontScale: deckFontScale(meta.pxPerPt),
    view: { w: width, h: height },
    measurer: estimateMeasurer(),
    images,
    stats,
    defs: new Map(),
    textBudget: newTextBudget(),
  };

  const parts: string[] = [];
  let bg = '#ffffff';
  try {
    const fill = resolveBackgroundFill(current, deck);
    const box = { x: 0, y: 0, w: width, h: height };
    const server = paintServer(fill, box, theme, ctx.defs);
    // White paper under a paint that may be translucent.
    if (server) {
      parts.push(`<rect ${attrs({ x: 0, y: 0, width, height, fill: bg })}/>`);
    }
    bg = server ?? resolveFill(fill, theme)?.color ?? bg;
  } catch {
    bg = resolvePaint({ kind: 'role', role: 'background' }, theme)?.color ?? bg;
  }
  parts.push(`<rect ${attrs({ x: 0, y: 0, width, height, fill: bg })}/>`);
  try {
    const bgImage = resolveBackgroundImage(current, deck);
    if (bgImage?.src) {
      const box = { x: 0, y: 0, w: width, h: height };
      const href = images.href(bgImage.src);
      if (href) {
        stats.imagesEmbedded += 1;
        const fill = pictureServer(
          bgImage,
          (src) => images.href(src),
          box,
          theme,
          ctx.defs,
        );
        parts.push(`<rect ${attrs({ x: 0, y: 0, width, height, fill })}/>`);
      } else {
        parts.push(imageMarkup(box, bgImage.src, 'background', 'fill', ctx));
      }
    }
  } catch {
    // A deck missing layouts/masters has no inherited background image.
  }
  const fields = fieldContext(current, { slides, meta });
  const statics = withLiveFields(slideStaticElements(current, deck), fields);
  if (statics.length > 0) parts.push(renderElements([...statics], ctx));
  const elements = withLiveFields(current.elements ?? [], fields);
  parts.push(renderElements([...elements], ctx));
  // Anything painted outside the slide is clipped, as in presentation mode.
  const body =
    `<defs><clipPath id="slide"><rect ${attrs({ x: 0, y: 0, width, height })}/></clipPath>${defsMarkup(ctx)}</defs>` +
    `<g clip-path="url(#slide)">${parts.join('')}</g>`;
  return {
    body,
    viewBox: { x: 0, y: 0, w: width, h: height },
    label: `slide ${index + 1} of ${slides.length} (id ${current.id})`,
    target: {
      kind: 'slide',
      slide: index + 1,
      slideId: current.id,
      slideCount: slides.length,
      elementCount: stats.elements + stats.elementsSkipped,
    },
    notes: [TEXT_NOTE, ...statNotes(stats)],
  };
}

// ------------------------------------------------------------------- board

export interface Region {
  x: number;
  y: number;
  w: number;
  h: number;
}

const BOARD_PAD = 48;

function elementBox(
  el: Element,
  byId: ReadonlyMap<string, Element>,
): Region | undefined {
  try {
    let b: Region;
    if (el.type === 'connector') {
      const f = computeConnectorFrame(el, byId as Map<string, Element>);
      b = { x: f.x, y: f.y, w: f.w, h: f.h };
    } else {
      if (!el.frame) return undefined;
      const f = boundingBox(el.frame);
      b = { x: f.x, y: f.y, w: f.w, h: f.h };
    }
    return Number.isFinite(b.x + b.y + b.w + b.h) ? b : undefined;
  } catch {
    return undefined;
  }
}

/** A board viewport: `region` in board coordinates, else every element. */
export function boardScene(
  board: { elements?: Element[] },
  region: Region | undefined,
  images: SceneImages = NO_IMAGES,
): SvgScene {
  const elements = Array.isArray(board?.elements) ? board.elements : [];
  const byId = new Map(
    elements.filter((e) => e && typeof e === 'object').map((e) => [e.id, e]),
  );
  const boxes = new Map<Element, Region | undefined>(
    elements.map((el) => [el, elementBox(el, byId)]),
  );
  let view = region;
  if (!view) {
    // A loop, not Math.min(...all): spreading a huge board overflows the stack.
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const b of boxes.values()) {
      if (!b) continue;
      x0 = Math.min(x0, b.x);
      y0 = Math.min(y0, b.y);
      x1 = Math.max(x1, b.x + b.w);
      y1 = Math.max(y1, b.y + b.h);
    }
    view =
      x0 === Infinity
        ? { x: 0, y: 0, w: 1600, h: 900 }
        : {
            x: x0 - BOARD_PAD,
            y: y0 - BOARD_PAD,
            w: Math.max(1, x1 - x0 + 2 * BOARD_PAD),
            h: Math.max(1, y1 - y0 + 2 * BOARD_PAD),
          };
  }
  const v = view;
  const stats = newStats();
  const ctx: SceneContext = {
    theme: defaultLight,
    fontScale: 1,
    view,
    measurer: estimateMeasurer(),
    images,
    stats,
    defs: new Map(),
    textBudget: newTextBudget(),
  };
  const drawn =
    `<rect ${attrs({ x: view.x, y: view.y, width: view.w, height: view.h, fill: '#ffffff' })}/>` +
    renderElements(elements, ctx, (el) => {
      // Only what can show in the viewport is drawn (and counts toward
      // MAX_SCENE_ELEMENTS), so a smaller region reaches every element.
      // An element with no computable box is drawn as before.
      const b = boxes.get(el);
      return (
        !b ||
        (b.x <= v.x + v.w &&
          b.x + b.w >= v.x &&
          b.y <= v.y + v.h &&
          b.y + b.h >= v.y)
      );
    });
  const body = `<defs>${defsMarkup(ctx)}</defs>${drawn}`;
  const r = (v: number) => Math.round(v);
  return {
    body,
    viewBox: view,
    label:
      `board ${region ? 'region' : 'overview'} x=${r(view.x)} y=${r(view.y)} ` +
      `w=${r(view.w)} h=${r(view.h)} (${elements.length} top-level element(s))`,
    target: {
      kind: 'board',
      region: {
        x: r(view.x),
        y: r(view.y),
        width: r(view.w),
        height: r(view.h),
      },
      elementCount: elements.length,
    },
    notes: [
      TEXT_NOTE,
      'Coordinates are board units; pass region to zoom into an area.',
      ...statNotes(stats),
    ],
  };
}

// -------------------------------------------------------------------- docs

/**
 * Bounds on the docs layout one preview runs. Finding page N lays out every
 * block before it, synchronously on the request path, so a huge document is
 * laid out only up to these (some 60 pages of ordinary prose); pages past
 * them are not rendered and the response says so.
 */
export const MAX_DOCS_LAYOUT_BLOCKS = 4000;
export const MAX_DOCS_LAYOUT_CHARS = 200_000;

/** The same for a header or footer, of which no more than a page can show. */
export const MAX_REGION_LAYOUT_BLOCKS = 200;
export const MAX_REGION_LAYOUT_CHARS = 10_000;

/** Characters a block contributes to layout, table cells included. */
function blockChars(block: Block, depth = 0): number {
  let n = 1;
  for (const inline of Array.isArray(block.inlines) ? block.inlines : []) {
    n += typeof inline?.text === 'string' ? inline.text.length : 0;
  }
  if (depth > 8) return n;
  for (const row of block.tableData?.rows ?? []) {
    for (const cell of row?.cells ?? []) {
      for (const inner of cell?.blocks ?? []) {
        if (inner && typeof inner === 'object') {
          n += blockChars(inner, depth + 1);
        }
      }
    }
  }
  return n;
}

/** `block` with its text cut to `budget` characters. */
function clipBlock(block: Block, budget: number): Block {
  let left = budget;
  const inlines = [];
  for (const inline of Array.isArray(block.inlines) ? block.inlines : []) {
    if (left <= 0) break;
    const text = typeof inline?.text === 'string' ? inline.text : '';
    inlines.push({ ...inline, text: text.slice(0, left) });
    left -= text.length;
  }
  return { ...block, inlines };
}

/**
 * The leading blocks within the layout bounds. The block that crosses the
 * character budget is clipped to it when it is plain text (so one giant
 * paragraph is bounded too) and dropped when it is a table.
 */
function layoutPrefix(
  blocks: Block[],
  maxBlocks: number,
  maxChars: number,
): Block[] {
  let chars = 0;
  const limit = Math.min(blocks.length, maxBlocks);
  for (let i = 0; i < limit; i++) {
    const n = blockChars(blocks[i]);
    if (chars + n > maxChars) {
      const head = blocks.slice(0, i);
      if (!blocks[i].tableData) {
        head.push(clipBlock(blocks[i], maxChars - chars));
      }
      return head;
    }
    chars += n;
  }
  return blocks.slice(0, limit);
}

/** A stored block list, within the layout bounds and safe to lay out. */
function layoutableBlocks(
  stored: unknown,
  maxBlocks = MAX_DOCS_LAYOUT_BLOCKS,
  maxChars = MAX_DOCS_LAYOUT_CHARS,
): {
  blocks: Block[];
  truncated: boolean;
} {
  const all = (Array.isArray(stored) ? (stored as Block[]) : []).filter(
    (b) => b && typeof b === 'object',
  );
  const prefix = layoutPrefix(all, maxBlocks, maxChars);
  return {
    blocks: prefix.map((b) => ({
      ...b,
      inlines: Array.isArray(b.inlines) ? b.inlines : [],
      style: normalizeBlockStyle(b.style ?? {}),
    })),
    // Short of every block, or the last one clipped.
    truncated: prefix.length < all.length || prefix.at(-1) !== all.at(-1),
  };
}

/** One page of a docs document, 1-based `page` (default 1). */
export function docsPageScene(
  doc: DocsDocument,
  page: number | undefined,
  images: SceneImages = NO_IMAGES,
): SvgScene {
  const { blocks, truncated } = layoutableBlocks(doc?.blocks);
  const setup = resolvePageSetup(doc?.pageSetup);
  const measurer = estimateMeasurer();
  // Not drawn, but one taller than its margin moves the body.
  let regionTruncated = false;
  // Those the shown blocks refer to are laid out one by one, as pages ask.
  const footnotes = doc?.footnotes && {
    ...doc.footnotes,
    notes: boundedNotes(doc.footnotes.notes, () => {
      regionTruncated = true;
    }),
  };
  const { layout } = computeLayout(
    blocks,
    measurer,
    contentWidths(blocks, setup),
    undefined,
    undefined,
    undefined,
    doc?.styles,
    docsLayoutOptions({ blocks, footnotes }),
  );
  const region = (hf: DocsDocument['header']) => {
    if (!hf) return undefined;
    const laid = layoutableBlocks(
      hf.blocks,
      MAX_REGION_LAYOUT_BLOCKS,
      MAX_REGION_LAYOUT_CHARS,
    );
    regionTruncated ||= laid.truncated;
    return {
      marginFromEdge: Number.isFinite(hf.marginFromEdge)
        ? hf.marginFromEdge
        : DEFAULT_HEADER_MARGIN_FROM_EDGE,
      blocks: laid.blocks,
    };
  };
  const paginated = paginateLayout(
    layout,
    bodyPageSetup(
      {
        ...Object.fromEntries(
          REGION_KEYS.map((key) => [key, region(doc?.[key])]),
        ),
        styles: doc?.styles,
        blocks,
        footnotes,
      },
      setup,
      measurer,
      DOCS_LAYOUT_OPTIONS,
    ),
  );
  const pageCount = paginated.pages.length;
  const index = (page ?? 1) - 1;
  const current = paginated.pages[index];
  if (!current) {
    throw new PreviewTargetError(
      (truncated
        ? `No page ${page} within the preview limit; only the first ` +
          `${pageCount} page(s) of this long document can be previewed`
        : `No page ${page}; the document has ${pageCount} page(s)`) +
        (regionTruncated
          ? ', counted without the end of its very long header, footer or footnote'
          : ''),
    );
  }
  const { width, height } = current;
  const { left, right } = pageMargins(paginated, index);
  const contentWidth = width - left - right;
  const stats = newStats();
  const ctx: SceneContext = {
    theme: defaultLight,
    fontScale: 1,
    view: { w: width, h: height },
    measurer,
    images,
    stats,
    defs: new Map(),
    textBudget: newTextBudget(),
  };
  const paint = {
    ...textPaint(ctx),
    ownUnderlines: false,
    defaultColor: '#000000',
    fills: [],
    defaultFont: undefined,
  };
  const labels = computeListCounters(blocks);
  const out: string[] = [
    `<rect ${attrs({ x: 0, y: 0, width, height, fill: '#ffffff' })}/>`,
  ];
  const floats = floatsOnPage(current, layout.blocks);
  const pushFloats = (behind: boolean) => {
    for (const { run, x, y, width: w, height: h, behind: under } of floats) {
      const image = run.inline.style.image;
      if (under === behind && image)
        out.push(docsImage({ x, y, w, h }, image, paint));
    }
  };
  pushFloats(true);
  for (const pl of current.lines) {
    const lb = layout.blocks[pl.blockIndex];
    if (!lb) continue;
    const block = lb.block;
    if (block.type === 'table' && lb.layoutTable && block.tableData) {
      out.push(docsTableRow(block, lb.layoutTable, pl, paint));
      continue;
    }
    if (block.type === 'horizontal-rule') {
      out.push(horizontalRule(pl.x, pl.y + pl.line.height / 2, contentWidth));
      continue;
    }
    out.push(
      paintLine(pl.line, pl.x + lb.x, pl.y, paint, block.style?.alignment),
    );
    if (pl.lineIndex === 0 && block.type === 'list-item') {
      out.push(
        paintListMarker(
          block,
          pl.line,
          pl.x + lb.x,
          pl.y,
          labels.get(block.id),
          paint,
        ),
      );
    }
  }
  pushFloats(false);
  if (current.notes) out.push(docsFootnotes(current.notes, left, paint));
  const notes = [
    TEXT_NOTE.replace('the editor', 'the editor (page breaks too)'),
    ...statNotes(stats),
  ];
  if (REGION_KEYS.some((key) => doc?.[key]?.blocks?.length)) {
    notes.push('Headers and footers are not drawn.');
  }
  if (regionTruncated) {
    notes.push(
      `Only the start of a very long header, footer or footnote was laid out (preview ` +
        `limit: ${MAX_REGION_LAYOUT_BLOCKS} blocks, ` +
        `${MAX_REGION_LAYOUT_CHARS} characters), so pages may break elsewhere.`,
    );
  }
  if (truncated) {
    notes.push(
      `Only the start of this long document was laid out (preview limit: ` +
        `${MAX_DOCS_LAYOUT_BLOCKS} blocks, ${MAX_DOCS_LAYOUT_CHARS} ` +
        `characters), so pages past page ${pageCount} are not rendered and ` +
        'the page count is a lower bound.',
    );
  }
  return {
    body: out.join(''),
    viewBox: { x: 0, y: 0, w: width, h: height },
    label: `page ${index + 1} of ${pageCount}`,
    target: { kind: 'page', page: index + 1, pageCount },
    notes,
  };
}

/** The stored notes, no more of them than the preview lays out. */
function boundedNotes(stored: unknown, onTruncated: () => void): Footnote[] {
  const all = (Array.isArray(stored) ? (stored as Footnote[]) : []).filter(
    (note) => note && typeof note.id === 'string',
  );
  let room = MAX_REGION_LAYOUT_CHARS;
  const notes: Footnote[] = [];
  for (const { id, blocks } of all) {
    if (notes.length >= MAX_REGION_LAYOUT_BLOCKS || room <= 0) {
      onTruncated();
      break;
    }
    const laid = layoutableBlocks(blocks, MAX_REGION_LAYOUT_BLOCKS, room);
    if (laid.truncated) onTruncated();
    room -= laid.blocks.reduce((sum, block) => sum + blockChars(block), 0);
    notes.push({ id, blocks: laid.blocks });
  }
  return notes;
}

/** The footnotes of a page, below their line. */
function docsFootnotes(
  { lineY, notes }: PageNotes,
  x: number,
  paint: TextPaint,
): string {
  const out = [horizontalRule(x, lineY, SEPARATOR_WIDTH)];
  notes.forEach(({ layout, label, y, from, to }) => {
    layout.blocks.forEach((lb, b) => {
      const top = y + lb.y;
      if (lb.layoutTable && lb.block.tableData) {
        const { rowYOffsets } = lb.layoutTable;
        rowYOffsets.forEach((offset, r) => {
          const pl = {
            blockIndex: b,
            lineIndex: r,
            x,
            y: top + offset,
          } as PageLineLike;
          out.push(docsTableRow(lb.block, lb.layoutTable!, pl, paint));
        });
        return;
      }
      lb.lines.forEach((line, i) => {
        const lineTop = lb.y + line.y;
        // Of a note that goes on to another page, the lines of this one.
        if (lineTop + line.height / 2 < from || lineTop + line.height / 2 > to)
          return;
        if (b === 0 && i === 0) {
          const numbered = { ...line, runs: [label] };
          out.push(paintLine(numbered, x + lb.x, y + lineTop, paint));
        }
        out.push(
          paintLine(line, x + lb.x, y + lineTop, paint, lb.block.style.alignment),
        );
      });
    });
  });
  return out.join('');
}

type LayoutTableLike = NonNullable<
  ReturnType<typeof computeLayout>['layout']['blocks'][number]['layoutTable']
>;
type PageLineLike = ReturnType<
  typeof paginateLayout
>['pages'][number]['lines'][number];

/** One table row as it falls on a page (split rows are drawn whole). */
function docsTableRow(
  block: Block,
  tl: LayoutTableLike,
  pl: PageLineLike,
  paint: TextPaint,
): string {
  const r = pl.lineIndex;
  const rows = block.tableData?.rows ?? [];
  const tableX = pl.x;
  const rowTop = pl.y - (pl.rowSplitOffset ?? 0);
  const out: string[] = [];
  const numCols = tl.columnPixelWidths.length;
  for (let c = 0; c < numCols; c++) {
    const lc = tl.cells[r]?.[c];
    const cell = rows[r]?.cells?.[c];
    if (!lc || lc.merged || !cell) continue;
    const padding = cell.style?.padding ?? 4;
    const colSpan = cell.colSpan ?? 1;
    const rowSpan = cell.rowSpan ?? 1;
    let w = 0;
    for (let s = 0; s < colSpan && c + s < numCols; s++) {
      w += tl.columnPixelWidths[c + s];
    }
    let h = 0;
    for (let s = 0; s < rowSpan && r + s < tl.rowHeights.length; s++) {
      h += tl.rowHeights[r + s];
    }
    const x = tableX + tl.columnXOffsets[c];
    const fill = paint.color(cell.style?.backgroundColor) ?? 'none';
    const cellPaint = { ...paint, fills: [cell.style?.backgroundColor] };
    out.push(
      `<rect ${attrs({ x, y: rowTop, width: w, height: h, fill, 'fill-opacity': fillOpacity(cell.style?.backgroundColor), stroke: '#9e9e9e', 'stroke-width': 1 })}/>`,
    );
    // Where the editor puts each line: alignment, spacing, merged rows.
    const placed = computeCellLineLayouts(
      lc.lines,
      cell,
      r,
      tl.rowYOffsets,
      tl.rowHeights,
    );
    lc.lines.forEach((line, li) => {
      if (line.nestedTable) return;
      let bi = 0;
      for (let i = lc.blockBoundaries.length - 1; i >= 0; i--) {
        if (li >= lc.blockBoundaries[i]) {
          bi = i;
          break;
        }
      }
      out.push(
        paintLine(
          line,
          x + padding,
          rowTop + placed[li].runLineY - tl.rowYOffsets[r],
          cellPaint,
          cell.blocks?.[bi]?.style?.alignment,
        ),
      );
    });
  }
  return out.join('');
}

/** A whole scene as an SVG document `outWidth` px wide (height follows the aspect). */
export function toSvg(
  scene: SvgScene,
  outWidth: number,
  maxHeight = 4096,
): { svg: string; width: number; height: number } {
  let width = Math.max(1, Math.round(outWidth));
  let height = Math.round((scene.viewBox.h / scene.viewBox.w) * width);
  if (height > maxHeight) {
    width = Math.max(1, Math.round((maxHeight / height) * width));
    height = maxHeight;
  }
  height = Math.max(1, height);
  return {
    svg: svgDocument(scene.viewBox, width, height, scene.body),
    width,
    height,
  };
}
