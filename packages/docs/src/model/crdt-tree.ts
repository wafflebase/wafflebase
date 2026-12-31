/**
 * The CRDT tree → `Document` read path, shared by every reader of a docs
 * Yorkie root.
 *
 * A docs document's body is a Yorkie `Tree`, so turning one back into a
 * `Document` means walking `doc > block > inline > text` (and, for tables,
 * `block > row > cell > block > …`). That walk existed only in
 * `packages/backend/src/yorkie/docs-tree.ts`, which a browser cannot import
 * — it is a NestJS module. The revision-history preview needs exactly the
 * same walk over a *parsed snapshot*, so it lives here instead, beside the
 * attribute codec (`crdt-attrs.ts`) it already depends on.
 *
 * **This module is deliberately CRDT-library-agnostic.** It reads
 * {@link DocsTreeNode}, a structural subset that both shapes of node satisfy,
 * so `@wafflebase/docs` gains no `@yorkie-js/sdk` dependency. There are two
 * such shapes, and they do not agree:
 *
 * | | live proxy (`tree.getRootTreeNode()`) | `YSON.parse` of a snapshot |
 * | --- | --- | --- |
 * | attribute key | `attributes` | `attrs` |
 * | attribute value | decoded (`center`) | JSON-encoded (`"center"`) |
 *
 * The live SDK path runs each attribute through `JSON.parse` on the way out
 * (`parseObjectValues`); `YSON.parse` assigns the raw map verbatim and its
 * `postprocessTreeNode` whitelists `{type, value, attrs, children}`. A reader
 * that ignored either difference would not throw — it would produce a
 * document whose every block fell back to `paragraph` with no style, which
 * renders as plausible-looking but silently wrong content. Snapshot callers
 * must therefore normalize first; see `normalizeYsonTreeNode` in the
 * frontend's `snapshot-adapters.ts`.
 */
import { parseCropAttrs } from './image-crop.js';
import { parseFloatAttrs } from './image-float.js';
import type {
  Block,
  BorderLineStyle,
  Document,
  Inline,
  TableCell,
  TableRow,
  Footnotes,
} from './types.js';
import { BORDER_LINE_STYLES } from './types.js';
import { parseAnchorHeight, parseBlockStyleAttrs, parseCellLayout, parseMarginFromEdgeAttr, parseMarkerAttrs, parseRowFlags } from './crdt-attrs.js';
import { normalizeListLevel } from './list-level.js';
import { normalizeRowHeight } from './row-height.js';
import {
  isPaintableImageSize,
  normalizeCellPadding,
  normalizeFontSize,
  normalizeTableSpan,
  parseColumnWidthsAttr,
  parseSpacingAttrs,
} from './numeric-attrs.js';
import { sanitizeDocStyles } from './named-styles.js';
import { isRegionKey } from './page-regions.js';
import { parseFootnoteFormat } from './footnotes.js';
import { MAX_TABLE_NESTING_DEPTH } from './table-nesting.js';

/**
 * The structural subset of a CRDT tree node this reader needs.
 *
 * Attribute values are the *decoded* strings — `center`, not `"center"`.
 */
export interface DocsTreeNode {
  type: string;
  /** Present on `text` nodes only. */
  value?: string;
  attributes?: Record<string, string>;
  children?: DocsTreeNode[];
}

function attrsOf(node: DocsTreeNode): Record<string, string> {
  return node.attributes ?? {};
}

function parseInlineStyle(
  attrs: Record<string, string> | undefined,
): Inline['style'] {
  const style: Inline['style'] = {};
  if (!attrs) return style;
  if ('bold' in attrs) style.bold = attrs.bold === 'true';
  if ('italic' in attrs) style.italic = attrs.italic === 'true';
  if ('underline' in attrs) style.underline = attrs.underline === 'true';
  if ('strikethrough' in attrs)
    style.strikethrough = attrs.strikethrough === 'true';
  if ('superscript' in attrs) style.superscript = attrs.superscript === 'true';
  if ('subscript' in attrs) style.subscript = attrs.subscript === 'true';
  // Banded for the same reason `listLevel` and `rowHeights` are, and through
  // the same sink: a run's font size becomes its line's height, a table
  // cell's line heights are summed into the row height, and the paginator
  // splits an oversized row one page per loop iteration. See
  // `normalizeFontSize`.
  if ('fontSize' in attrs) {
    const fontSize = normalizeFontSize(Number(attrs.fontSize));
    if (fontSize !== undefined) style.fontSize = fontSize;
  }
  Object.assign(style, parseSpacingAttrs(attrs));
  if ('fontFamily' in attrs) style.fontFamily = attrs.fontFamily;
  if ('color' in attrs) style.color = attrs.color;
  if ('backgroundColor' in attrs) style.backgroundColor = attrs.backgroundColor;
  if ('href' in attrs) style.href = attrs.href;
  if ('pageNumber' in attrs) style.pageNumber = attrs.pageNumber === 'true';
  if (attrs.footnote && typeof attrs.footnote === 'string') style.footnote = attrs.footnote;
  if ('image.src' in attrs) {
    // `isPaintableImageSize` adds a ceiling to the finite/positive check this
    // already had: an image height is a line height, so a `1e9` one reaches
    // the paginator's row-split loop the same way a font size does.
    const width = Number(attrs['image.width']);
    const height = Number(attrs['image.height']);
    if (isPaintableImageSize(width, height)) {
      const image: NonNullable<Inline['style']['image']> = {
        src: attrs['image.src'],
        width,
        height,
      };
      if ('image.alt' in attrs) image.alt = attrs['image.alt'];
      Object.assign(image, parseCropAttrs(attrs), parseFloatAttrs(attrs));
      style.image = image;
    }
  }
  return style;
}

/**
 * One `width,style,color` border attribute.
 *
 * Exported because the editor's live reader (`yorkie-doc-store.ts`) must use
 * this exact parser rather than its own: it kept a naive `split(',')` that
 * returns `undefined` for any `rgb(r, g, b)` colour, so the same table
 * rendered with its border in a revision preview and without one in the
 * editor behind it.
 */
export function parseBorderStyle(
  value: string,
): TableCell['style']['borderTop'] | undefined {
  // Border attributes serialize as `width,style,color`, but a CSS color
  // like `rgb(255, 128, 0)` itself contains commas. A naive `split(',')`
  // would yield 5 parts and drop the border. Locate the first two commas
  // only and treat everything after the second comma as the color.
  const firstComma = value.indexOf(',');
  if (firstComma === -1) return undefined;
  const secondComma = value.indexOf(',', firstComma + 1);
  if (secondComma === -1) return undefined;
  return {
    width: Number(value.slice(0, firstComma)),
    style: asBorderLineStyle(value.slice(firstComma + 1, secondComma)),
    color: value.slice(secondComma + 1),
  };
}

/**
 * A stored border kind; anything unrecognised (a value written by a newer
 * client, or junk) degrades to `solid` so the edge still renders.
 */
function asBorderLineStyle(value: string): BorderLineStyle {
  return (BORDER_LINE_STYLES as readonly string[]).includes(value)
    ? (value as BorderLineStyle)
    : 'solid';
}

function parseCellStyle(attrs: Record<string, string>): TableCell['style'] {
  const style: TableCell['style'] = {};
  if (attrs.backgroundColor) style.backgroundColor = attrs.backgroundColor;
  if (attrs.verticalAlign)
    style.verticalAlign = attrs.verticalAlign as 'top' | 'middle' | 'bottom';
  // Banded: `computeTableLayout` adds `padding * 2` to the cell's content
  // height, so an `Infinity` padding is an `Infinity` row height and the
  // paginator's row-split loop never terminates. See `normalizeCellPadding`.
  if (attrs.padding) {
    const padding = normalizeCellPadding(Number(attrs.padding));
    if (padding !== undefined) style.padding = padding;
  }
  if (attrs.paddingY) {
    const paddingY = normalizeCellPadding(Number(attrs.paddingY));
    if (paddingY !== undefined) style.paddingY = paddingY;
  }
  if (attrs.borderTop) style.borderTop = parseBorderStyle(attrs.borderTop);
  if (attrs.borderBottom)
    style.borderBottom = parseBorderStyle(attrs.borderBottom);
  if (attrs.borderLeft) style.borderLeft = parseBorderStyle(attrs.borderLeft);
  if (attrs.borderRight)
    style.borderRight = parseBorderStyle(attrs.borderRight);
  if (attrs.borderDiagonalDown)
    style.borderDiagonalDown = parseBorderStyle(attrs.borderDiagonalDown);
  if (attrs.borderDiagonalUp)
    style.borderDiagonalUp = parseBorderStyle(attrs.borderDiagonalUp);
  return style;
}

function treeNodeToInline(node: DocsTreeNode): Inline {
  if (node.type === 'text') {
    return { text: node.value ?? '', style: {} };
  }
  const text = (node.children ?? [])
    .filter((c) => c.type === 'text')
    .map((c) => c.value ?? '')
    .join('');
  return { text, style: parseInlineStyle(node.attributes) };
}

function treeNodeToCell(node: DocsTreeNode, depth: number): TableCell {
  const attrs = attrsOf(node);
  const blocks = (node.children ?? [])
    .filter((c) => c.type === 'block')
    .map((c) => treeNodeToBlock(c, depth));
  return {
    blocks:
      blocks.length > 0
        ? blocks
        : [
            {
              id: '',
              type: 'paragraph',
              inlines: [{ text: '', style: {} }],
              style: parseBlockStyleAttrs(undefined),
            },
          ],
    style: parseCellStyle(attrs),
    // Banded like every other numeric here, and for the sharpest sink of the
    // lot: a span widens the selected rectangle in `expandCellRangeForMerges`'s
    // fixed-point loop, so an `Infinity` one makes that loop's bound
    // `Infinity` and hangs the tab of anyone who selects cells in the table.
    // See `normalizeTableSpan`.
    colSpan: attrs.colSpan ? normalizeTableSpan(Number(attrs.colSpan)) : undefined,
    rowSpan: attrs.rowSpan ? normalizeTableSpan(Number(attrs.rowSpan)) : undefined,
  };
}

function treeNodeToRow(node: DocsTreeNode, depth: number): TableRow {
  const row: TableRow = {
    cells: (node.children ?? [])
      .filter((c) => c.type === 'cell')
      .map((c) => treeNodeToCell(c, depth)),
  };
  return Object.assign(row, parseRowFlags(attrsOf(node)));
}

/**
 * One `block` tree node as a `Block` (tables included, recursively).
 *
 * `depth` counts the tables already entered on the way here, and stops the
 * descent at `MAX_TABLE_NESTING_DEPTH`. Nesting is the one part of this shape
 * a peer can make arbitrarily deep with ordinary Tree writes, and every step
 * of it costs a stack frame here and two more in the layout, so without a cap
 * one peer's write is a stack overflow for every reader of the document. See
 * `table-nesting.ts`.
 */
export function treeNodeToBlock(node: DocsTreeNode, depth = 0): Block {
  const attrs = attrsOf(node);
  const blockType = (attrs.type as Block['type']) ?? 'paragraph';

  if (blockType === 'table') {
    const rows =
      depth >= MAX_TABLE_NESTING_DEPTH
        ? []
        : (node.children ?? [])
            .filter((c) => c.type === 'row')
            .map((c) => treeNodeToRow(c, depth + 1));
    // Banded on count *and* magnitude, not merely filtered for `NaN`: the
    // length is `computeTableLayout`'s `numCols`, which allocates a cell per
    // (row, column) pair, and `Number('1e400')` is an `Infinity` ratio that
    // `!isNaN` passes and the layout multiplies into `NaN` geometry. See
    // `parseColumnWidthsAttr`.
    const cols = parseColumnWidthsAttr(attrs.cols);
    // Clamped here for the same reason `listLevel` is, and with more at
    // stake: the paginator splits an oversized row one page per loop
    // iteration, so an `Infinity` height never terminates and a `1e9` one
    // builds a million pages. See `normalizeRowHeight`.
    const rowHeights = attrs.rowHeights
      ? attrs.rowHeights
          .split(',')
          .map((v) => (v === '' ? undefined : normalizeRowHeight(Number(v))))
      : undefined;
    return {
      id: attrs.id ?? '',
      type: 'table',
      inlines: [],
      style: parseBlockStyleAttrs(attrs),
      tableData: {
        rows,
        columnWidths: cols,
        ...(rowHeights ? { rowHeights } : {}),
        ...(attrs.keepTogether === 'true' ? { keepTogether: true } : {}),
        ...parseAnchorHeight(attrs.anchorHeight),
        ...(parseCellLayout(attrs.cellLayout) && { cellLayout: parseCellLayout(attrs.cellLayout) }),
      },
    };
  }

  const inlines = (node.children ?? [])
    .filter((c) => c.type === 'inline')
    .map(treeNodeToInline)
    // Invariant: an empty-text inline must never carry `style.image`.
    // `view/layout.ts` emits an image segment for any inline with
    // `style.image` regardless of text length, so such an inline paints a
    // ghost — usually a duplicate of the image beside it.
    //
    // This filter came from the editor's own reader (issue #182, "Fix
    // duplicate image after Enter / Backspace at end of inline images"),
    // where it normalizes legacy CRDTs written by a pre-fix split-after-image
    // bug. The producers were fixed then, so it only matters for trees
    // written *before* that fix — which is exactly the population a revision
    // preview renders. It must therefore live in the shared reader, not only
    // in the live one, or an old revision previews with doubled images while
    // the editor behind it shows them once.
    .filter((inl) => !(inl.text.length === 0 && inl.style.image));
  const block: Block = {
    id: attrs.id ?? '',
    type: blockType,
    inlines:
      inlines.length > 0
        ? inlines
        : blockType === 'horizontal-rule' || blockType === 'page-break'
          ? []
          : [{ text: '', style: {} }],
    style: parseBlockStyleAttrs(attrs),
  };
  if ('headingLevel' in attrs)
    block.headingLevel = Number(attrs.headingLevel) as Block['headingLevel'];
  if ('listKind' in attrs) block.listKind = attrs.listKind as Block['listKind'];
  // Clamped where the value enters the model, not at each consumer: this is
  // the collaborative read boundary (a peer's Tree attribute, or a snapshot
  // written by the backend's content ingest, which serializes whatever it is
  // handed), and every downstream reader multiplies the level into geometry
  // or repeats a string with it. See `normalizeListLevel`.
  if ('listLevel' in attrs)
    block.listLevel = normalizeListLevel(Number(attrs.listLevel));
  const marker = parseMarkerAttrs(attrs);
  if (marker) block.marker = marker;
  return block;
}

/**
 * The tree of footnotes beside the document's (`root.notes`), `undefined` when
 * it has none: `notes > footnote{id} > block*`.
 */
export function notesTreeToFootnotes(root: DocsTreeNode | undefined, format: unknown): Footnotes | undefined {
  const notes = (root?.children ?? [])
    .filter((child) => child.type === 'footnote' && attrsOf(child).id)
    .map((child) => ({
      id: attrsOf(child).id,
      blocks: (child.children ?? []).filter((c) => c.type === 'block').map((c) => treeNodeToBlock(c)),
    }));
  return notes.length > 0 ? { ...parseFootnoteFormat(format), notes } : undefined;
}

/**
 * The `doc` root node as a `Document` — body blocks plus the optional headers
 * and footers.
 *
 * `pageSetup` is not read here: it is a plain object on the Yorkie root
 * rather than a tree node, and the live reader has to walk it property by
 * property to avoid the proxy's double-encoding. Callers attach it.
 * `stylesJson` *is* accepted, because both callers decode it identically and
 * a divergence there would silently drop every named-style override.
 */
export function docsTreeToDocument(
  root: DocsTreeNode,
  opts?: { stylesJson?: string; notes?: DocsTreeNode; notesFormat?: unknown },
): Document {
  const doc: Document = { blocks: [] };
  for (const child of root.children ?? []) {
    if (isRegionKey(child.type)) {
      doc[child.type] = {
        // Wrapped rather than passed as the callback: `map` supplies the
        // element index as the second argument, which `treeNodeToBlock` now
        // reads as the nesting depth.
        blocks: (child.children ?? []).map((c) => treeNodeToBlock(c)),
        marginFromEdge: parseMarginFromEdgeAttr(attrsOf(child).marginFromEdge),
      };
    } else if (child.type === 'block') {
      doc.blocks.push(treeNodeToBlock(child));
    }
  }
  const footnotes = notesTreeToFootnotes(opts?.notes, opts?.notesFormat);
  if (footnotes) doc.footnotes = footnotes;
  // The `typeof` check is not redundant with the truthiness one: `stylesJson`
  // comes out of a CRDT, so it is only a string by convention. A number would
  // pass `JSON.parse` (via coercion) and land a non-object in `doc.styles`.
  if (typeof opts?.stylesJson === 'string' && opts.stylesJson.length > 0) {
    try {
      // Sanitized, not merely parsed. The registry is a peer-writable blob
      // (`root.stylesJson`, LWW) that the v1 `PUT` validator never inspects,
      // and it reaches the *same* sinks the attribute bands above guard:
      // `resolveStyleBlock` spreads it into `effectiveBlockSpacing`'s
      // `lineHeight`, and `resolveBlockInlines` merges its `inline` as the
      // base layer of every run's style — so an unbanded `fontSize` here is
      // an unbanded font size on every paragraph, and the bands above would
      // be bypassable by writing one string. See `sanitizeDocStyles`.
      doc.styles = sanitizeDocStyles(JSON.parse(opts.stylesJson));
    } catch {
      // Malformed registry → fall back to built-in styles.
    }
  }
  return doc;
}
