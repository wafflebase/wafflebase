import type { Document as YorkieDocument } from '@yorkie-js/react';
import yorkie, { type ElementNode, type TreeNode } from '@yorkie-js/sdk';

const { Tree } = yorkie;
import type {
  DocStore,
  Document,
  Block,
  BlockType,
  HeadingLevel,
  Inline,
  BlockStyle,
  InlineStyle,
  ImageData,
  PageSetup,
  HeaderFooter,
  TableRow,
  TableCell,
  CellStyle,
  DocPosition,
  DocRange,
  DocStyles,
  Footnote,
  NamedStyleDef,
  StyleId,
} from '@wafflebase/docs';
import {
  resolvePageSetup,
  normalizeBlockStyle,
  DEFAULT_BLOCK_STYLE,
  SECTION_MARK_FIELDS,
  withoutSectionMark,
  resolveOffset,
  isStructuralInline,
  applyInsertText,
  applyDeleteText,
  applyInlineStyleHelper,
  resolveScriptExclusion,
  applyInsertInline,
  applySplitBlock,
  applyMergeBlocks,
  mergeDropsHeadingMemory,
  splitMovesHeadingMemory,
  blockStyleId,
  materializeBlockSpacing,
  normalizeStyleClears,
  normalizeCellStyleClears,
  serializeBlockStyleAttrs,
  MARKER_ATTRS,
  serializeMarkerAttrs,
  parseBlockStyleAttrs,
  parseAnchorHeight,
  parseCellLayout,
  parseRowFlags,
  serializeRowFlags,
  parseMarkerAttrs,
  serializeMarginFromEdgeAttrs,
  parseMarginFromEdgeAttr,
  parseBorderStyle,
  normalizeListLevel,
  normalizeRowHeight,
  normalizeFontSize,
  parseSpacingAttrs,
  normalizeCellPadding,
  isPaintableImageSize,
  normalizeTableSpan,
  parseColumnWidthsAttr,
  MAX_TABLE_NESTING_DEPTH,
  IMAGE_CROP_ATTRS,
  IMAGE_FLOAT_ATTRS,
  parseCropAttrs,
  parseFloatAttrs,
  serializeCropAttrs,
  serializeFloatAttrs,
  sanitizeDocStyles,
  isRegionKey,
  regionTreeIndex,
  regionsOf,
  besideStyle,
  blockListsOf,
  parseFootnoteFormat,
  serializeFootnoteFormat,
  type RegionKey,
} from '@wafflebase/docs';
import type { YorkieDocsRoot } from '@/types/docs-document';
import type { DocsPresence } from '@/types/users';

/** Plain-object selection range mirror of the engine `DocRange`, as stored
 *  in `DocsPresence.activeSelection`. */
type DocsSelection = NonNullable<DocsPresence['activeSelection']>;

/** The presence channel `doc.update()` hands its callback. Narrowed to the
 *  one method this store uses so a batch can park it in a field. */
type DocsPresenceProxy = {
  set(presence: Partial<DocsPresence>, option?: { addToHistory?: boolean }): void;
};

/** `'notes'` is a tree of its own beside the document's; the others are parts of that one. */
type DocRegion = 'body' | RegionKey | 'notes';

/** The tree a region's blocks are in, which their paths start from. */
function treeOf(root: YorkieDocsRoot, region: DocRegion): YorkieDocsRoot['content'] {
  // Without the tree of notes there are no notes, so no block resolves to it.
  return region === 'notes' ? root.notes! : root.content;
}

type TreePosRange = ReturnType<YorkieDocsRoot['content']['indexRangeToPosRange']>;

type AnchoredDocPosition = {
  region: DocRegion;
  blockId: string;
  offset: number;
  /** Index of the top-level region block that contained the caret at anchor time. */
  regionTopIndex: number;
  yorkiePosition: TreePosRange;
  lineAffinity?: 'forward' | 'backward';
};

type AnchoredDocRange = {
  anchor: AnchoredDocPosition;
  focus: AnchoredDocPosition;
  tableCellRange?: DocRange['tableCellRange'];
};

// Enable with: localStorage.setItem('DOCS_DEBUG', '1')
const isDebug = () => {
  if (typeof localStorage === 'undefined') return false;
  if (typeof localStorage.getItem !== 'function') return false;
  return localStorage.getItem('DOCS_DEBUG') === '1';
};

/** Summarize a block's inline text for debug logging. */
function describeBlock(block: Block): string {
  const text = block.inlines.map((i) => i.text).join('');
  return `[${block.id.slice(0, 6)}:${block.type}] "${text.length > 40 ? text.slice(0, 40) + '…' : text}"`;
}

/** Summarize the Yorkie Tree node for a block path. */
function describeTreeBlock(node: TreeNode): string {
  const el = node as ElementNode;
  const id = (el.attributes as Record<string, string>)?.id ?? '?';
  const inlines = (el.children ?? []).filter((c) => c.type === 'inline') as ElementNode[];
  const text = inlines.flatMap((i) =>
    (i.children ?? [])
      .filter((c): c is { type: 'text'; value: string } => c.type === 'text')
      .map((t) => t.value),
  ).join('');
  return `[${id.slice(0, 6)}:${(el.attributes as Record<string, string>)?.type ?? '?'}] "${text.length > 40 ? text.slice(0, 40) + '…' : text}"`;
}

// ---------------------------------------------------------------------------
// Helpers: attribute serialization
//
// Yorkie Tree attributes are always strings. We convert numbers with String()
// and parse them back with Number(). Booleans use "true"/"false".
// ---------------------------------------------------------------------------

function setIfDefined(attrs: Record<string, string>, key: string, value: unknown): void {
  if (value !== undefined) {
    attrs[key] = String(value);
  }
}

function serializeInlineStyle(style: InlineStyle): Record<string, string> {
  const attrs: Record<string, string> = {};
  setIfDefined(attrs, 'bold', style.bold);
  setIfDefined(attrs, 'italic', style.italic);
  setIfDefined(attrs, 'underline', style.underline);
  setIfDefined(attrs, 'strikethrough', style.strikethrough);
  setIfDefined(attrs, 'superscript', style.superscript);
  setIfDefined(attrs, 'subscript', style.subscript);
  setIfDefined(attrs, 'fontSize', style.fontSize);
  setIfDefined(attrs, 'letterSpacing', style.letterSpacing);
  setIfDefined(attrs, 'wordSpacing', style.wordSpacing);
  setIfDefined(attrs, 'charScale', style.charScale);
  setIfDefined(attrs, 'hangulFaces', style.hangulFaces);
  setIfDefined(attrs, 'caps', style.caps);
  if (style.fontFamily !== undefined) attrs.fontFamily = style.fontFamily;
  // Yorkie attribute payload is a flat string map. Docs / sheets only
  // ever store hex strings, so we serialize plain strings verbatim and
  // ignore the StoredColor object form (slides themed authoring keeps
  // its theme bindings on the slide-element layer, not on docs Tree
  // attributes).
  if (typeof style.color === 'string') attrs.color = style.color;
  if (typeof style.backgroundColor === 'string') attrs.backgroundColor = style.backgroundColor;
  if (style.href !== undefined) attrs.href = style.href;
  setIfDefined(attrs, 'pageNumber', style.pageNumber);
  if (style.footnote) attrs.footnote = style.footnote;
  if (style.image !== undefined) {
    attrs['image.src'] = style.image.src;
    attrs['image.width'] = String(style.image.width);
    attrs['image.height'] = String(style.image.height);
    if (style.image.alt !== undefined) {
      attrs['image.alt'] = style.image.alt;
    }
    Object.assign(attrs, serializeCropAttrs(style.image), serializeFloatAttrs(style.image));
  }
  return attrs;
}

/**
 * Yorkie's `styleByPath` only merges attributes — it can never delete one.
 * When a caller clears a style by passing the key explicitly set to
 * `undefined` (e.g. `removeLink` → `{ href: undefined }`), the key is dropped
 * by `serializeInlineStyle`, so the merge silently keeps the old value on the
 * Tree node. This returns the Yorkie attribute names to pass to
 * `removeStyleByPath` so the clear actually lands in the CRDT.
 */
function removedInlineStyleAttrs(style: Partial<InlineStyle>): string[] {
  const toRemove: string[] = [];
  const clear = (key: keyof InlineStyle, ...attrNames: string[]): void => {
    if (key in style && style[key] === undefined) toRemove.push(...attrNames);
  };
  clear('bold', 'bold');
  clear('italic', 'italic');
  clear('underline', 'underline');
  clear('strikethrough', 'strikethrough');
  clear('superscript', 'superscript');
  clear('subscript', 'subscript');
  clear('fontSize', 'fontSize');
  clear('letterSpacing', 'letterSpacing');
  clear('wordSpacing', 'wordSpacing');
  clear('charScale', 'charScale');
  clear('hangulFaces', 'hangulFaces');
  clear('caps', 'caps');
  clear('fontFamily', 'fontFamily');
  clear('color', 'color');
  clear('backgroundColor', 'backgroundColor');
  clear('href', 'href');
  clear('pageNumber', 'pageNumber');
  clear('footnote', 'footnote');
  clear('image', 'image.src', 'image.width', 'image.height', 'image.alt', ...IMAGE_CROP_ATTRS, ...IMAGE_FLOAT_ATTRS);
  if (style.image) {
    // An edge no longer cropped, or a picture put back in its line, is written by leaving it out.
    const kept = { ...serializeCropAttrs(style.image), ...serializeFloatAttrs(style.image) };
    toRemove.push(...[...IMAGE_CROP_ATTRS, ...IMAGE_FLOAT_ATTRS].filter((attr) => !(attr in kept)));
  }
  return toRemove;
}

function parseInlineStyle(attrs: Record<string, string> | undefined): InlineStyle {
  if (!attrs) return {};
  const style: InlineStyle = {};
  if ('bold' in attrs) style.bold = attrs.bold === 'true';
  if ('italic' in attrs) style.italic = attrs.italic === 'true';
  if ('underline' in attrs) style.underline = attrs.underline === 'true';
  if ('strikethrough' in attrs) style.strikethrough = attrs.strikethrough === 'true';
  if (attrs.superscript !== undefined) style.superscript = attrs.superscript === 'true';
  if (attrs.subscript !== undefined) style.subscript = attrs.subscript === 'true';
  // Banded like `rowHeights` below, and through the same sink: a run's font
  // size becomes its line's height, a table cell's line heights are summed
  // into the row height, and the paginator splits an oversized row one page
  // per loop iteration. See `normalizeFontSize`.
  if ('fontSize' in attrs) {
    const fontSize = normalizeFontSize(Number(attrs.fontSize));
    if (fontSize !== undefined) style.fontSize = fontSize;
  }
  Object.assign(style, parseSpacingAttrs(attrs));
  if ('fontFamily' in attrs) style.fontFamily = attrs.fontFamily;
  if ('color' in attrs) style.color = attrs.color;
  if ('backgroundColor' in attrs) style.backgroundColor = attrs.backgroundColor;
  if (attrs.href !== undefined) style.href = attrs.href;
  if (attrs.pageNumber !== undefined) style.pageNumber = attrs.pageNumber === 'true';
  if (attrs.footnote && typeof attrs.footnote === 'string') style.footnote = attrs.footnote;
  if ('image.src' in attrs) {
    // Guard against NaN / non-positive sizes from missing or malformed
    // attributes so that invalid image data is dropped instead of being
    // materialised into the in-memory document (and persisted back).
    // `isPaintableImageSize` adds the ceiling to that check: an image height
    // is a line height, so a `1e9` one reaches the paginator's row-split loop
    // the same way a font size does.
    const width = Number(attrs['image.width']);
    const height = Number(attrs['image.height']);
    if (isPaintableImageSize(width, height)) {
      const image: ImageData = {
        src: attrs['image.src'],
        width,
        height,
      };
      if ('image.alt' in attrs) {
        image.alt = attrs['image.alt'];
      }
      Object.assign(image, parseCropAttrs(attrs), parseFloatAttrs(attrs));
      style.image = image;
    }
  }
  return style;
}

// Block-level style — and the header/footer `marginFromEdge` alongside it — is
// encoded by the shared codec in `@wafflebase/docs` (`model/crdt-attrs.ts`)
// rather than a local copy: the backend's `docs-tree.ts` (v1 content REST
// endpoint) writes the same Yorkie Tree attributes, and a divergence between
// the two encodings would make one writer's output unreadable by the other's
// reader. See that module for the partial-on-the-wire contract — absent fields
// are omitted rather than written as the literal string `"undefined"`, and a
// non-finite number or unknown alignment reads back as the block default
// instead of poisoning the layout with `NaN`.
const serializeBlockStyle = serializeBlockStyleAttrs;
const parseBlockStyle = parseBlockStyleAttrs;
const serializeMarginFromEdge = serializeMarginFromEdgeAttrs;
const parseMarginFromEdge = parseMarginFromEdgeAttr;

// ---------------------------------------------------------------------------
// Cell style serialization
// ---------------------------------------------------------------------------

function serializeCellStyle(cell: TableCell): Record<string, string> {
  const attrs: Record<string, string> = {};
  if (cell.colSpan !== undefined && cell.colSpan !== 1) attrs.colSpan = String(cell.colSpan);
  if (cell.rowSpan !== undefined && cell.rowSpan !== 1) attrs.rowSpan = String(cell.rowSpan);
  return { ...attrs, ...serializeCellStyleKeys(cell.style) };
}

/** The style half of `serializeCellStyle`: only the keys `s` carries. */
function serializeCellStyleKeys(s: Partial<CellStyle>): Record<string, string> {
  const attrs: Record<string, string> = {};
  if (s.backgroundColor) attrs.backgroundColor = s.backgroundColor;
  if (s.verticalAlign) attrs.verticalAlign = s.verticalAlign;
  if (s.padding !== undefined) attrs.padding = String(s.padding);
  if (s.paddingY !== undefined) attrs.paddingY = String(s.paddingY);
  if (s.borderTop) attrs.borderTop = `${s.borderTop.width},${s.borderTop.style},${s.borderTop.color}`;
  if (s.borderBottom) attrs.borderBottom = `${s.borderBottom.width},${s.borderBottom.style},${s.borderBottom.color}`;
  if (s.borderLeft) attrs.borderLeft = `${s.borderLeft.width},${s.borderLeft.style},${s.borderLeft.color}`;
  if (s.borderRight) attrs.borderRight = `${s.borderRight.width},${s.borderRight.style},${s.borderRight.color}`;
  if (s.borderDiagonalDown) attrs.borderDiagonalDown = `${s.borderDiagonalDown.width},${s.borderDiagonalDown.style},${s.borderDiagonalDown.color}`;
  if (s.borderDiagonalUp) attrs.borderDiagonalUp = `${s.borderDiagonalUp.width},${s.borderDiagonalUp.style},${s.borderDiagonalUp.color}`;
  return attrs;
}

/**
 * Cell-style counterpart of `removedInlineStyleAttrs`: the Yorkie attribute
 * names to hand `removeNodeStyle` when the caller cleared a key by
 * passing it explicitly as `undefined` (the cell "No fill" reset, or the
 * `''` sentinel `normalizeCellStyleClears` folds into that same form).
 * `serializeCellStyleKeys` drops those keys, and `styleByPath` only merges, so
 * without this the previous value stays on the Tree node.
 */
const CELL_STYLE_ATTR_KEYS = [
  'backgroundColor', 'verticalAlign', 'padding', 'paddingY',
  'borderTop', 'borderBottom', 'borderLeft', 'borderRight',
  'borderDiagonalDown', 'borderDiagonalUp',
] as const satisfies readonly (keyof CellStyle)[];

function removedCellStyleAttrs(style: Partial<CellStyle>): string[] {
  return CELL_STYLE_ATTR_KEYS.filter(
    (key) => key in style && style[key] === undefined,
  );
}

/**
 * Remove attributes from the element node at `path` — and from nothing inside
 * it.
 *
 * `removeStyleByPath(path, path+1, …)` looks node-scoped but is not: that path
 * range spans the node's whole subtree, and Yorkie applies the removal to
 * every element node in it. Clearing a cell's `backgroundColor` that way would
 * also strip the text highlight of every inline in the cell and the fill of
 * every nested-table cell; clearing a block's `listKind` would strip it from
 * every list-item block nested in a table cell inside it. Yorkie has no
 * single-node removal (`Tree.removeStyle` takes an index range —
 * `@yorkie-js/sdk` `Tree.removeStyle(fromIdx, toIdx, attrs)`), so use the
 * index range covering the node's opening tag alone: a child node starts
 * exactly at `idx + 1`, a zero-width overlap the range walk excludes.
 */
function removeNodeStyle(
  tree: YorkieDocsRoot['content'],
  path: number[],
  attrsToRemove: string[],
): void {
  if (attrsToRemove.length === 0) return;
  const from = tree.pathToIndex(path);
  tree.removeStyle(from, from + 1, attrsToRemove);
}

// Border parsing is shared with `@wafflebase/docs` rather than kept here.
// This copy used a naive `split(',')` with a `length !== 3` guard, so any
// `rgb(r, g, b)` colour yielded 5 parts and the border was silently dropped —
// while the backend reader (and now the revision preview, which uses the
// shared one) parsed it correctly. The two disagreed about the same table.

function parseCellStyle(attrs: Record<string, string>): CellStyle {
  const style: CellStyle = {};
  if (attrs.backgroundColor) style.backgroundColor = attrs.backgroundColor;
  if (attrs.verticalAlign) style.verticalAlign = attrs.verticalAlign as 'top' | 'middle' | 'bottom';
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
  if (attrs.borderBottom) style.borderBottom = parseBorderStyle(attrs.borderBottom);
  if (attrs.borderLeft) style.borderLeft = parseBorderStyle(attrs.borderLeft);
  if (attrs.borderRight) style.borderRight = parseBorderStyle(attrs.borderRight);
  if (attrs.borderDiagonalDown) style.borderDiagonalDown = parseBorderStyle(attrs.borderDiagonalDown);
  if (attrs.borderDiagonalUp) style.borderDiagonalUp = parseBorderStyle(attrs.borderDiagonalUp);
  return style;
}

// ---------------------------------------------------------------------------
// Tree node builders (plain objects consumed by Yorkie Tree API)
// ---------------------------------------------------------------------------

function buildInlineNode(inline: Inline): ElementNode {
  const children: TreeNode[] =
    inline.text.length > 0
      ? [{ type: 'text' as const, value: inline.text }]
      : [];
  return {
    type: 'inline',
    attributes: serializeInlineStyle(inline.style),
    children,
  };
}

function serializeTableAttrs(
  cols: number[],
  rowHeights?: (number | undefined)[],
): Record<string, string> {
  const attrs: Record<string, string> = { cols: cols.join(',') };
  if (rowHeights && rowHeights.length > 0) {
    attrs.rowHeights = rowHeights.map(h => h ?? '').join(',');
  }
  return attrs;
}

/**
 * One `Block` as a tree node.
 *
 * `depth` counts the tables already entered, mirroring the reader below: a
 * table at `MAX_TABLE_NESTING_DEPTH` is written with no rows, because that is
 * all any reader will ever materialize from it anyway. Without the cap a model
 * that never came out of this CRDT — a DOCX import, a paste — could write a
 * chain deeper than every reader's stack, i.e. a document nobody can open to
 * repair. `writeFullDocument` additionally *refuses* a document that reaches
 * the cap, since there the rows being dropped would be a peer's.
 *
 * It is **required**, with no default, because a default is wrong for most
 * callers here: every incremental writer (`updateBlock`, `insertBlockAfter`,
 * `insertBlocksAfter`, `splitBlock`) edits at a path that may sit inside an
 * arbitrarily deep cell, so a counter that restarted at 0 would let those
 * paths write straight past the cap — the cap would bind full-document writes
 * only. `blockPathNestingDepth` turns the tree path each of them already holds
 * into that count.
 *
 * Note the explicit arrow at each `map`: passing this function to `map`
 * directly would hand it the array index as `depth`.
 */
function buildBlockNode(block: Block, depth: number): ElementNode {
  // Table block: children are row → cell → block nodes
  if (block.type === 'table' && block.tableData) {
    return {
      type: 'block',
      attributes: {
        id: block.id,
        type: 'table',
        ...serializeTableAttrs(block.tableData.columnWidths, block.tableData.rowHeights),
        ...(block.tableData.keepTogether ? { keepTogether: 'true' } : {}),
        ...(block.tableData.anchorHeight !== undefined && { anchorHeight: String(block.tableData.anchorHeight) }),
        ...(parseCellLayout(block.tableData.cellLayout) && { cellLayout: block.tableData.cellLayout }),
        ...serializeBlockStyle(block.style),
      },
      children:
        depth >= MAX_TABLE_NESTING_DEPTH
          ? []
          : block.tableData.rows.map((row) => buildRowNode(row, depth + 1)),
    };
  }

  const attrs: Record<string, string> = {
    id: block.id,
    type: block.type,
    ...serializeBlockStyle(block.style),
  };
  if (block.headingLevel !== undefined) {
    attrs.headingLevel = String(block.headingLevel);
  }
  if (block.listKind !== undefined) {
    attrs.listKind = block.listKind;
  }
  if (block.listLevel !== undefined) {
    attrs.listLevel = String(block.listLevel);
  }
  Object.assign(attrs, serializeMarkerAttrs(block.marker));
  return {
    type: 'block',
    attributes: attrs,
    children: block.inlines.map(buildInlineNode),
  };
}

function buildCellNode(cell: TableCell, depth: number): ElementNode {
  return {
    type: 'cell' as const,
    attributes: serializeCellStyle(cell),
    children: cell.blocks.map((b) => buildBlockNode(b, depth)),
  };
}

function buildRowNode(row: TableRow, depth: number): ElementNode {
  return {
    type: 'row' as const,
    attributes: serializeRowFlags(row),
    children: row.cells.map((c) => buildCellNode(c, depth)),
  };
}

/**
 * Whether any table in `blocks` sits at or past `MAX_TABLE_NESTING_DEPTH` —
 * the depth at which `treeNodeToBlock` stops descending and reports the table
 * as one with no rows.
 *
 * This is the read cap seen from the write side. `getDocument()` returns the
 * *truncated* model, so any path that takes that model and rewrites the whole
 * tree from it would replace a peer's deep rows with nothing — turning a
 * read-time truncation this reader applies for its own safety into a deletion
 * every replica then receives. A document that trips this is already
 * pathological (32 nested tables; Word stops authors at about 20), so the full
 * write refuses rather than guessing.
 */
function hasTableAtNestingCap(blocks: Block[], depth = 0): boolean {
  for (const block of blocks) {
    if (block.type !== 'table' || !block.tableData) continue;
    if (depth >= MAX_TABLE_NESTING_DEPTH) return true;
    for (const row of block.tableData.rows) {
      for (const cell of row.cells) {
        if (hasTableAtNestingCap(cell.blocks, depth + 1)) return true;
      }
    }
  }
  return false;
}

/**
 * Whether the CRDT subtree at `node` holds rows this reader never read — a
 * `table` block node at or past `MAX_TABLE_NESTING_DEPTH` that *does* have row
 * children in the tree, which `treeNodeToBlock` hands back as `rows: []`.
 *
 * This is the question the model alone cannot answer. `hasTableAtNestingCap`
 * says "the model has a table at the cap", which is true both of a table the
 * reader truncated and of one the caller just built; only the tree
 * distinguishes them. A writer that *replaces* a range asks this before
 * overwriting it, so a truncation stays a local read-time omission instead of
 * becoming a deletion every replica receives, while the same writer inserting
 * fresh content next to it still degrades to a rowless table (`buildBlockNode`)
 * rather than failing an edit nobody's rows depend on.
 *
 * `depth` counts the tables already entered, the same count
 * `buildBlockNode`/`treeNodeToBlock` keep: rows, and so the blocks in their
 * cells, sit one deeper than the table block that owns them.
 */
function treeHasTruncatedRows(node: TreeNode | undefined, depth: number): boolean {
  if (!node || node.type === 'text') return false;
  const el = node as ElementNode;
  const children = el.children ?? [];
  if (el.type === 'inline') return false;
  if (el.type === 'block') {
    const attrs = (el.attributes ?? {}) as Record<string, string>;
    if (attrs.type !== 'table') return false;
    const rows = children.filter((c) => c.type === 'row');
    if (rows.length === 0) return false;
    if (depth >= MAX_TABLE_NESTING_DEPTH) return true;
    return rows.some((r) => treeHasTruncatedRows(r, depth + 1));
  }
  // row / cell / header / footer: the depth passes through to the children.
  return children.some((c) => treeHasTruncatedRows(c, depth));
}

/** The refusal `writeFullDocument` raises. */
function truncatedRowsError(): Error {
  return new Error(
    'refusing to rewrite the document: a table is nested at or past ' +
      `${MAX_TABLE_NESTING_DEPTH} levels, where the reader stops ` +
      'descending, so the write would delete rows it never read',
  );
}

/**
 * The same refusal on an *incremental* writer, which declines the write
 * instead of throwing.
 *
 * `writeFullDocument` is reached from `setDocument`/`replaceDocument` — an
 * import or a restore, one call that either happened or did not — so throwing
 * there reports a failure to a caller shaped to receive one. `updateBlock`,
 * `updateTableCell`, `insertTableRow` and `insertTableColumn` are the opposite:
 * every one of them is reached through a `Doc` mutator from the middle of an
 * editor command (a delete that has already cleared three cells, a paste
 * half-applied), and none of those callers — nor `MemDocStore`, which cannot
 * refuse at all — has ever had to handle a throwing store. An exception there
 * would abandon the command between two writes.
 *
 * So the writer leaves the CRDT *and* its cache untouched and returns: the
 * store still describes exactly what the tree holds, `Doc.refresh()` reads the
 * unchanged document back, and the edit is the only thing lost — the direction
 * the whole cap takes. The warning is what makes it observable, since a
 * document that reaches 32 levels of nested tables is pathological and nobody
 * should have to infer the refusal from a missing edit.
 */
function warnDeclinedTruncatedRowsWrite(what: string): void {
  console.warn(
    `[docs] declined ${what}: a table is nested at or past ` +
      `${MAX_TABLE_NESTING_DEPTH} levels, where the reader stops descending, ` +
      'so the write would delete rows it never read',
  );
}

// ---------------------------------------------------------------------------
// Tree traversal: read tree nodes back into Document model
// ---------------------------------------------------------------------------

function treeNodeToInline(node: TreeNode): Inline {
  if (node.type === 'text') {
    // Bare text node — shouldn't happen under normal structure
    return { text: (node as { value: string }).value, style: {} };
  }
  const el = node as ElementNode;
  const text = (el.children ?? [])
    .filter((c): c is { type: 'text'; value: string } => c.type === 'text')
    .map((c) => c.value)
    .join('');
  return {
    text,
    style: parseInlineStyle(el.attributes as Record<string, string> | undefined),
  };
}

function treeNodeToRow(node: TreeNode, depth: number): TableRow {
  const el = node as ElementNode;
  const row: TableRow = {
    cells: (el.children ?? [])
      .filter((c) => c.type === 'cell')
      .map((c) => treeNodeToCell(c, depth)),
  };
  const attrs = (el.attributes ?? {}) as Record<string, string>;
  return Object.assign(row, parseRowFlags(attrs));
}

function treeNodeToCell(node: TreeNode, depth: number): TableCell {
  const el = node as ElementNode;
  const attrs = (el.attributes ?? {}) as Record<string, string>;
  const blocks = (el.children ?? [])
    .filter((c) => c.type === 'block')
    .map((c) => treeNodeToBlock(c, depth));
  return {
    blocks: blocks.length > 0
      ? blocks
      : [{ id: '', type: 'paragraph', inlines: [{ text: '', style: {} }], style: { ...DEFAULT_BLOCK_STYLE } }],
    style: parseCellStyle(attrs),
    // Banded like `rowHeights` below, and for a sharper sink still: a span
    // widens the rectangle `expandCellRangeForMerges` grows in a fixed-point
    // loop, so a peer-written `Infinity` makes that loop's bound `Infinity`
    // and hangs the tab of anyone who selects cells in the table. See
    // `normalizeTableSpan`.
    colSpan: attrs.colSpan ? normalizeTableSpan(Number(attrs.colSpan)) : undefined,
    rowSpan: attrs.rowSpan ? normalizeTableSpan(Number(attrs.rowSpan)) : undefined,
  };
}

function treeNodeToBlock(node: TreeNode, depth = 0): Block {
  const el = node as ElementNode;
  const attrs = (el.attributes ?? {}) as Record<string, string>;
  const blockType = (attrs.type as Block['type']) ?? 'paragraph';

  // Table block: parse row → cell → block children
  if (blockType === 'table') {
    // Capped like the engine reader's `treeNodeToBlock`, and for the one part
    // of this shape that no attribute band can reach: nesting is structural,
    // a peer can write `block > row > cell > block > table > …` to any depth
    // with ordinary Tree writes, and every level costs a stack frame here and
    // two more in `computeTableLayout`. Past the cap the table reads as one
    // with no rows, so the document still opens. See `MAX_TABLE_NESTING_DEPTH`.
    const rows =
      depth >= MAX_TABLE_NESTING_DEPTH
        ? []
        : (el.children ?? [])
            .filter((c) => c.type === 'row')
            .map((c) => treeNodeToRow(c, depth + 1));
    // Banded on count *and* magnitude rather than merely filtered for `NaN`:
    // the length is `computeTableLayout`'s `numCols`, which allocates a cell
    // per (row, column) pair, and `Number('1e400')` is an `Infinity` ratio
    // that `!isNaN` passes straight into `NaN` geometry. Shared with the
    // engine reader so both boundaries parse it identically.
    const cols = parseColumnWidthsAttr(attrs.cols);
    const rowHeightsAttr = attrs.rowHeights;
    // Clamped like `listLevel` below, and for a sharper reason: the
    // paginator splits an oversized row one page per loop iteration, so a
    // peer-written `Infinity` height never terminates. See
    // `normalizeRowHeight`.
    const rowHeights = rowHeightsAttr
      ? rowHeightsAttr.split(',').map(v => v === '' ? undefined : normalizeRowHeight(Number(v)))
      : undefined;
    return {
      id: attrs.id ?? '',
      type: 'table',
      inlines: [],
      style: parseBlockStyle(attrs),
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

  const inlines = (el.children ?? [])
    .filter((c) => c.type === 'inline')
    .map(treeNodeToInline)
    // Invariant: an empty-text inline must never carry style.image.
    // layout.ts:507 emits an image segment for any inline with style.image
    // regardless of text length, so a ghost would render. Drop here as a
    // defense in depth (also normalizes legacy CRDTs from a pre-fix
    // split-after-image bug that wrote such inlines into the tree).
    .filter((inl) => !(inl.text.length === 0 && inl.style.image));
  const block: Block = {
    id: attrs.id ?? '',
    type: blockType,
    inlines: inlines.length > 0
      ? inlines
      : blockType === 'horizontal-rule' || blockType === 'page-break'
        ? []
        : [{ text: '', style: {} }],
    style: parseBlockStyle(attrs),
  };
  if ('headingLevel' in attrs) {
    block.headingLevel = Number(attrs.headingLevel) as Block['headingLevel'];
  }
  if ('listKind' in attrs) {
    block.listKind = attrs.listKind as Block['listKind'];
  }
  if ('listLevel' in attrs) {
    // Clamped here, where a peer's Tree attribute enters the model: every
    // downstream reader (layout, paint, markdown, PDF) multiplies the level
    // into geometry or repeats a string with it, and they run on first
    // render — before any gesture could repair a poisoned value. Mirrors
    // `treeNodeToBlock`'s boundary in the engine.
    block.listLevel = normalizeListLevel(Number(attrs.listLevel));
  }
  const marker = parseMarkerAttrs(attrs);
  if (marker) block.marker = marker;
  return block;
}

function buildRegionNode(key: RegionKey, region: HeaderFooter): ElementNode {
  return {
    type: key,
    attributes: serializeMarginFromEdge(region.marginFromEdge),
    children: region.blocks.map((b) => buildBlockNode(b, 0)),
  };
}

function buildFootnoteNode({ id, blocks }: Footnote): ElementNode {
  return { type: 'footnote', attributes: { id }, children: blocks.map((b) => buildBlockNode(b, 0)) };
}

/** Every note of the tree, also one a peer broke, so that an index here is a path there. */
function treeToNotes(root: TreeNode): Footnote[] {
  return ((root as ElementNode).children ?? []).map((note) => ({
    id: ((note as ElementNode).attributes as Record<string, string> | undefined)?.id ?? '',
    blocks: ((note as ElementNode).children ?? []).map((c) => treeNodeToBlock(c)),
  }));
}

function isTree(tree: YorkieDocsRoot['content'] | undefined): tree is YorkieDocsRoot['content'] {
  return typeof tree?.getRootTreeNode === 'function';
}

function treeToDocument(root: TreeNode): Document {
  const el = root as ElementNode;
  const doc: Document = { blocks: [] };
  for (const child of el.children ?? []) {
    if (isRegionKey(child.type)) {
      const attrs = (child as ElementNode).attributes ?? {};
      doc[child.type] = {
        // Wrapped rather than passed as the callback: `map` supplies the
        // element index as the second argument, which `treeNodeToBlock` reads
        // as the nesting depth.
        blocks: ((child as ElementNode).children ?? []).map((c) => treeNodeToBlock(c)),
        marginFromEdge: parseMarginFromEdge(attrs.marginFromEdge),
      };
    } else if (child.type === 'block') {
      doc.blocks.push(treeNodeToBlock(child));
    }
  }
  return doc;
}

// ---------------------------------------------------------------------------
// Deep-clone helper for undo/redo snapshots
// ---------------------------------------------------------------------------

function cloneDocument(doc: Document): Document {
  return JSON.parse(JSON.stringify(doc));
}

/**
 * Read PageSetup from a Yorkie proxy object by accessing properties directly.
 * Yorkie proxies double-encode when passed through JSON.stringify, so we
 * manually copy each field.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Yorkie proxy type is untyped
function readPageSetup(proxy: any): PageSetup {
  const ps = proxy.paperSize;
  const m = proxy.margins;
  return {
    paperSize: { name: ps?.name, width: Number(ps?.width), height: Number(ps?.height) },
    orientation: proxy.orientation ?? 'portrait',
    margins: {
      top: Number(m?.top),
      bottom: Number(m?.bottom),
      left: Number(m?.left),
      right: Number(m?.right),
    },
  };
}

/**
 * One entry of Yorkie's undo stack — the reverse operations of a single
 * change, i.e. exactly what one Cmd+Z applies. `HistoryOperation` itself is
 * declared but not exported by the SDK, so the type is read back off the
 * accessor.
 */
type UndoStackEntry = ReturnType<
  YorkieDocument<YorkieDocsRoot>['getUndoStackForTest']
>[number];

/**
 * Mirrors the SDK's `MaxUndoRedoStackDepth`, which it does not export. Read
 * only as "the stack can have dropped an entry" — never as an index — so
 * drifting from the SDK is not a correctness hazard: a *larger* real cap
 * still satisfies the comparison at the point entries start falling off, and
 * a smaller one just leaves `canUndo()` on its depth fallback, which refuses
 * an undo rather than allowing one past the initial load.
 */
const YORKIE_MAX_UNDO_DEPTH = 50;

// ---------------------------------------------------------------------------
// YorkieDocStore
// ---------------------------------------------------------------------------

export class YorkieDocStore implements DocStore {
  private doc: YorkieDocument<YorkieDocsRoot>;
  private cachedDoc: Document | null = null;
  private dirty = true;
  private pendingCursorPos: DocPosition | null = null;
  private localCursorAnchor: AnchoredDocPosition | null = null;
  private localSelectionAnchor: AnchoredDocRange | null = null;
  private compositionStartAnchor: AnchoredDocPosition | null = null;
  /**
   * The top entry of the initial-load prefix — the boundary users must not
   * undo past. Null when the stack was empty at load time, i.e. nothing to
   * protect.
   *
   * Held by **identity**, not as a depth. Yorkie caps the undo stack at 50
   * entries (`MaxUndoRedoStackDepth`) and `pushUndo` `shift()`s the oldest
   * one once it is full, so a depth recorded at load time stops describing
   * the same boundary the moment anything falls off the bottom — `canUndo()`
   * then refused undos that were still perfectly reachable (issue #1045). An
   * entry that has been dropped is simply not found, which is exactly the
   * "the floor is gone, so everything left is above it" answer.
   *
   * Identity is a load-bearing assumption about `getUndoStackForTest()` —
   * that it hands back the live internal array rather than a copy of freshly
   * built entries. It does today (`History.getUndoStackForTest` returns
   * `this.undoStack`, and `pushUndo` stores the caller's array by reference),
   * but the name says it is not a contract. So it is *verified* at mark time
   * rather than trusted: see {@link undoFloorIdentityUsable}, and
   * {@link undoFloorDepth} for what happens when it does not hold.
   */
  private undoFloorMark: UndoStackEntry | null = null;
  /**
   * The floor expressed as a stack depth: the number of entries at or below
   * the floor, i.e. `canUndo()` is false at exactly this length.
   *
   * Kept alongside the identity mark for two reasons. It is refreshed from
   * the mark's live index on every successful lookup, so it tracks entries
   * shifting off the bottom instead of going stale at its load-time value;
   * and it is the fallback whenever the mark cannot be located by identity,
   * which is the pre-#1045 behaviour — occasionally over-restrictive, never
   * wrong in the destructive direction.
   */
  private undoFloorDepth = 0;
  /**
   * Whether `getUndoStackForTest()` was observed to return identity-stable
   * entries when the floor was marked. False disables the identity path
   * entirely and leaves {@link undoFloorDepth} in charge, so an SDK that
   * starts copying the stack degrades to refusing an undo rather than
   * silently allowing one past the initial load.
   */
  private undoFloorIdentityUsable = false;
  /**
   * The live Yorkie root for the duration of a top-level `batch()`. Set
   * while the batch's single `doc.update` is open; every write routes
   * through `withUpdate`, which reuses this root instead of opening its own
   * `doc.update`. That collapses a batch of N writes into ONE Yorkie change
   * — hence one `doc.history` entry. Null outside a batch. Mirrors
   * `YorkieSlidesStore` (docs/design/slides/slides-native-undo.md).
   */
  private activeRoot: YorkieDocsRoot | null = null;
  /**
   * The batch's ambient presence proxy, captured alongside `activeRoot`.
   * Presence writes fold into this rather than opening a nested
   * `doc.update`, which Yorkie does not support. Presence `set` without
   * `addToHistory` is not part of the document change, so this never adds
   * to the batch's undo unit.
   */
  private activePresence: DocsPresenceProxy | null = null;
  /**
   * The last live-caret publish {@link skipNonHistoryPresence} held back
   * while a batch was open, replayed once the batch commits.
   *
   * The skip itself is required (a plain presence write folded into the
   * batch's change erases the reverse presence `recordHistoryPresence`
   * staged there), but dropping the value outright loses the publish
   * entirely: `TextEditor.withUndoUnit` now wraps `cursor.moveTo()` — whose
   * subscriber is the view's throttled `updateCursorPos` — inside the batch,
   * so on slow typing every leading-edge publish fell inside one and the
   * throttle recorded it as sent, scheduling no trailing timer. Holding the
   * last one and replaying it after the `doc.update` returns puts it in its
   * own change, exactly where it landed before the batching.
   */
  private deferredCursorPublish: {
    pos: DocPosition | null;
    selection: DocsSelection | null;
  } | null = null;

  /**
   * Optional callback invoked when a remote change is detected.
   * The host component should set this to trigger a re-render.
   */
  onRemoteChange?: () => void;

  /**
   * Unsubscribe for the document subscription opened in the constructor.
   * Kept (rather than discarded) so {@link dispose} can release it: the
   * Yorkie document outlives any one store — it belongs to the
   * `CollabDocumentProvider` — so a store that is replaced while the document
   * stays attached would otherwise keep receiving `remote-change` and keep
   * driving the editor it was built for, long after that editor was
   * disposed. Null once disposed.
   */
  private unsubscribeDoc: (() => void) | null = null;

  /**
   * A read-only mount publishes no presence. Presence is written with
   * `doc.update()`, so the next `PushPull` carries it with verb `rw` — which
   * the Yorkie auth webhook, enforcing by default, refuses to a share-link
   * `viewer`, wedging that viewer's own sync. `readOnlyDocStore` bounds the
   * *document* mutators (and only inside the engine); the cursor publish runs
   * from `docs-view` on the raw store, so the gate has to live here.
   *
   * It suppresses the presence write only, never the caret **anchoring** that
   * shares those methods: `localCursorAnchor` / `localSelectionAnchor` are
   * view-local bookkeeping that `resolveAnchoredLocalCursor` reads to keep a
   * viewer's caret and selection where they were across a peer's edit. See
   * {@link updateCursorPos}.
   */
  private readonly readOnly: boolean;

  constructor(doc: YorkieDocument<YorkieDocsRoot>, readOnly = false) {
    this.doc = doc;
    this.readOnly = readOnly;
    // Whatever already exists in the doc when this store is constructed
    // (e.g. content set via client.attach({ initialRoot }), or a legacy
    // ensureTree() doc.update) is treated as the initial state. Users
    // must not be able to undo past it — doing so would destroy blocks
    // the cursor still references.
    this.markUndoFloor();

    // Invalidate cache on remote changes. `snapshot` replaces the whole root
    // without a `remote-change` (a client catching up past the server's
    // snapshot threshold), so it takes the same path.
    this.unsubscribeDoc = doc.subscribe((event) => {
      if (event.type === 'remote-change' || event.type === 'snapshot') {
        this.dirty = true;
        this.onRemoteChange?.();
      }
    });
  }

  /**
   * Detach this store from the Yorkie document.
   *
   * Call it whenever the store is discarded while its document remains
   * attached — the host effect rebuilding the editor (a permission change,
   * for instance). Idempotent, and it clears `onRemoteChange` as well as the
   * subscription so an already-queued callback cannot reach the disposed
   * editor either. The store is unusable afterwards: reads still work off
   * the live root, but nothing refreshes the cache, so callers must drop it.
   */
  dispose(): void {
    this.unsubscribeDoc?.();
    this.unsubscribeDoc = null;
    this.onRemoteChange = undefined;
  }

  // -----------------------------------------------------------------------
  // Reads
  // -----------------------------------------------------------------------

  /**
   * The root every read in this class goes through — the counterpart of
   * `withUpdate` for the read side.
   *
   * Inside a top-level `batch()` the batch's single `doc.update` is still
   * open, and a read taken from `this.doc.getRoot()` there would be a
   * *different* proxy over the clone the update is mutating. Yorkie builds
   * that proxy over the same clone root, so in practice it observes the
   * in-progress writes — but the whole batch's correctness would then rest
   * on that SDK internal. Reading the ambient root directly removes the
   * assumption: a batched read observes exactly what the batched writes
   * just did, by construction.
   */
  private readRoot(): YorkieDocsRoot {
    return this.activeRoot ?? this.doc.getRoot();
  }

  getDocument(): Document {
    if (!this.dirty && this.cachedDoc) {
      return cloneDocument(this.cachedDoc);
    }
    const root = this.readRoot();
    const tree = root.content;
    if (!tree || typeof tree.getRootTreeNode !== 'function') {
      this.cachedDoc = { blocks: [] };
      this.dirty = false;
      return { blocks: [] };
    }
    const treeRoot = tree.getRootTreeNode();
    const parsed = treeToDocument(treeRoot);
    // Attach pageSetup from the root object (stored outside the tree).
    // Yorkie proxy objects double-encode with JSON.stringify, so read
    // properties directly.
    parsed.pageSetup = root.pageSetup
      ? readPageSetup(root.pageSetup)
      : undefined;
    const notes = isTree(root.notes) ? treeToNotes(root.notes.getRootTreeNode()) : [];
    if (notes.length > 0) parsed.footnotes = { ...parseFootnoteFormat(root.notesFormat), notes };
    const styles = this.readDocStyles();
    parsed.styles = Object.keys(styles).length > 0 ? styles : undefined;
    this.cachedDoc = parsed;
    this.dirty = false;
    return cloneDocument(parsed);
  }

  /**
   * Read the named-style registry from the Yorkie root. The registry is
   * stored as a single JSON string (`root.stylesJson`) rather than a nested
   * CRDT object: it is tiny and rarely concurrently edited, so whole-blob LWW
   * is acceptable, and a scalar string sidesteps Yorkie proxy double-encoding
   * and the variable/`StoredColor` key shapes inside a style definition.
   */
  private readDocStyles(): DocStyles {
    const root = this.readRoot();
    const json = root.stylesJson;
    if (!json) return {};
    try {
      // Sanitized, not merely parsed: the registry is a peer-writable LWW
      // string that reaches the same line-height sinks the attribute bands
      // above guard — `resolveStyleBlock`'s `lineHeight` and, as the base
      // layer of every run, `resolveStyleInline`'s `fontSize`. Without the
      // band here one string bypasses all of them at once. Mirrors
      // `docsTreeToDocument`'s boundary in the engine.
      return sanitizeDocStyles(JSON.parse(json));
    } catch {
      return {};
    }
  }

  private findBlockRecursive(blocks: Block[], id: string): Block | undefined {
    for (const block of blocks) {
      if (block.id === id) return block;
      if (block.tableData) {
        for (const row of block.tableData.rows) {
          for (const cell of row.cells) {
            const found = this.findBlockRecursive(cell.blocks, id);
            if (found) return found;
          }
        }
      }
    }
    return undefined;
  }

  getBlock(id: string): Block | undefined {
    const document = this.getDocument();
    for (const blocks of blockListsOf(document)) {
      const found = this.findBlockRecursive(blocks, id);
      if (found) return found;
    }
    return undefined;
  }

  getPageSetup(): PageSetup {
    const root = this.readRoot();
    return resolvePageSetup(
      root.pageSetup ? readPageSetup(root.pageSetup) : undefined,
    );
  }

  getDocStyles(): DocStyles {
    return this.readDocStyles();
  }

  getHeader(): HeaderFooter | undefined {
    const doc = this.getDocument();
    return doc.header;
  }

  getFooter(): HeaderFooter | undefined {
    const doc = this.getDocument();
    return doc.footer;
  }

  setHeader(header: HeaderFooter | undefined): void {
    this.setRegion('header', header);
  }

  setFooter(footer: HeaderFooter | undefined): void {
    this.setRegion('footer', footer);
  }

  setRegion(key: RegionKey, region: HeaderFooter | undefined): void {
    const doc = this.getDocument();
    const old = doc[key];

    // If tree is not initialized yet, fall back to full document write.
    const root = this.readRoot();
    const tree = root.content;
    if (!tree || typeof tree.getRootTreeNode !== 'function') {
      doc[key] = region;
      this.writeFullDocument(doc);
      this.cachedDoc = cloneDocument(doc);
      this.dirty = false;
      return;
    }

    const at = regionTreeIndex(doc, key);
    // Replacing an existing region rewrites every block under it, so it owes
    // the same refusal the full write does — the blocks being replaced came
    // out of `getDocument()`, where a table at the cap lost its rows. Keyed on
    // the *old* region for the reason `updateBlock` is: the replacement need
    // not carry the deep table for the write to delete it.
    if (
      region &&
      old &&
      hasTableAtNestingCap(old.blocks, 0) &&
      this.replacesTruncatedRows([at], 0, key)
    ) {
      warnDeclinedTruncatedRowsWrite(`setRegion(${key})`);
      return;
    }

    this.withUpdate((root) => {
      const end = old ? at + 1 : at;
      if (region) root.content.editByPath([at], [end], buildRegionNode(key, region));
      else if (old) root.content.editByPath([at], [end]);
    });

    if (region) doc[key] = region;
    else delete doc[key];
    this.cachedDoc = doc;
    this.dirty = false;
  }

  // -----------------------------------------------------------------------
  // Writes — all mutations go through doc.update()
  // -----------------------------------------------------------------------

  setDocument(doc: Document): void {
    // Guarded before the write, not after: `markUndoFloor()` below reads the
    // undo stack once the write has landed, which inside a batch is not until
    // the batch's single `doc.update` closes. The floor would land one entry
    // low and the whole loaded document would become undoable. No caller does
    // this today, but the coupling is invisible from `batch()`, so it is
    // enforced rather than documented.
    if (this.activeRoot) {
      throw new Error('setDocument() must not be called inside batch()');
    }
    this.writeFullDocument(doc);
    // Cache the document we just wrote so the next getDocument() returns it
    // even if the Yorkie Tree read doesn't reflect changes immediately
    // (e.g., stale documents whose content field was a plain object).
    this.cachedDoc = cloneDocument(doc);
    this.dirty = false;
    // Mark the undo floor so users cannot undo past the initial document
    // load. Yorkie's CRDT redo of writeFullDocument can conflict with
    // subsequent text insertions.
    // Reads the stack *after* the write — see the batch guard at the top.
    this.markUndoFloor();
  }

  /**
   * Re-arm the undo floor at the current top of Yorkie's undo stack:
   * everything on it now belongs to the initial load and must stay
   * un-undoable. See {@link undoFloorMark} for why this holds an entry
   * rather than a depth.
   */
  private markUndoFloor(): void {
    const stack = this.doc.getUndoStackForTest();
    this.undoFloorDepth = stack.length;
    this.undoFloorMark = stack.length > 0 ? stack[stack.length - 1] : null;
    // Prove the assumption instead of relying on it. A second read has to
    // hand back the same entry object at the same index for the identity
    // lookup in `canUndo()` to mean anything; if it does not — a copying
    // accessor, a rebuilt entry — `undoFloorDepth` alone decides.
    this.undoFloorIdentityUsable =
      this.undoFloorMark !== null &&
      this.doc.getUndoStackForTest()[stack.length - 1] === this.undoFloorMark;
  }

  replaceDocument(doc: Document): void {
    // The editor calls replaceDocument() after mutations with the updated
    // document state. Cache it so getDocument() returns consistent data
    // even if the Yorkie Tree read fails (e.g., stale documents).
    this.cachedDoc = cloneDocument(doc);
    this.dirty = false;
  }

  /**
   * Tree child offset for body blocks.
   * When a header container exists as tree child [0], body blocks start at [1].
   */
  private bodyTreeOffset(doc: Document): number {
    return doc.header ? 1 : 0;
  }

  /**
   * Search for a block inside a table block's cells (recursively for nested
   * tables). Returns the sub-path within the table if found:
   * `[rowIdx, cellIdx, blockIdx]` or deeper for nested tables.
   */
  private findBlockInTable(
    block: Block,
    blockId: string,
  ): number[] | undefined {
    if (!block.tableData) return undefined;
    for (let r = 0; r < block.tableData.rows.length; r++) {
      const row = block.tableData.rows[r];
      for (let c = 0; c < row.cells.length; c++) {
        const cell = row.cells[c];
        for (let b = 0; b < cell.blocks.length; b++) {
          if (cell.blocks[b].id === blockId) {
            return [r, c, b];
          }
          // Recurse into nested tables
          const nested = this.findBlockInTable(cell.blocks[b], blockId);
          if (nested) {
            return [r, c, b, ...nested];
          }
        }
      }
    }
    return undefined;
  }

  /**
   * Resolve a block ID to its Yorkie tree path prefix.
   * - Header block:      [0, blockIdx]
   * - Body block:        [blockIdx + bodyOffset]
   * - Other region block: [regionTreeIndex, blockIdx]
   * - Footnote block:    [noteIdx, blockIdx], in the tree of notes
   * - Table cell block:  [...tablePath, rowIdx, cellIdx, blockIdx]
   *   (recursively for nested tables)
   */
  private resolveBlockTreePath(
    blockId: string,
    doc: Document,
  ): { path: number[]; region: DocRegion } {
    const bodyOffset = this.bodyTreeOffset(doc);
    const bodyIdx = doc.blocks.findIndex((b) => b.id === blockId);
    if (bodyIdx !== -1) {
      return { path: [bodyIdx + bodyOffset], region: 'body' };
    }
    // Search inside table blocks in body
    for (let i = 0; i < doc.blocks.length; i++) {
      const sub = this.findBlockInTable(doc.blocks[i], blockId);
      if (sub) return { path: [i + bodyOffset, ...sub], region: 'body' };
    }
    const lists = [
      ...regionsOf(doc).map(([region, { blocks }]) => ({ region, blocks, at: regionTreeIndex(doc, region) })),
      ...(doc.footnotes?.notes ?? []).map(({ blocks }, at) => ({ region: 'notes' as const, blocks, at })),
    ];
    for (const { region, blocks, at } of lists) {
      const idx = blocks.findIndex((b) => b.id === blockId);
      if (idx !== -1) return { path: [at, idx], region };
      // Search inside its table blocks
      for (let i = 0; i < blocks.length; i++) {
        const sub = this.findBlockInTable(blocks[i], blockId);
        if (sub) return { path: [at, i, ...sub], region };
      }
    }
    throw new Error(`Block not found: ${blockId}`);
  }

  /**
   * Navigate the tree to find the block node at the given path.
   */
  private getTreeBlockNode(treeRoot: TreeNode, blockPath: number[]): TreeNode {
    let node = treeRoot;
    for (const idx of blockPath) {
      node = ((node as ElementNode).children ?? [])[idx];
    }
    return node;
  }

  /**
   * Resolve a block-level character offset into (inlineIndex, charOffset)
   * by walking the inline children of a given block TreeNode.
   * This is a generalized version of resolveTreeOffset that works for any
   * region (header, body, footer).
   */
  private resolveBlockNodeOffset(
    blockNode: TreeNode,
    offset: number,
  ): { inlineIndex: number; charOffset: number } {
    const el = blockNode as ElementNode;
    const inlineChildren = (el.children ?? []).filter(
      (c): c is ElementNode => c.type === 'inline',
    );
    let remaining = offset;
    for (let i = 0; i < inlineChildren.length; i++) {
      const textLen = (inlineChildren[i].children ?? [])
        .filter((c): c is { type: 'text'; value: string } => c.type === 'text')
        .reduce((sum, t) => sum + t.value.length, 0);
      if (remaining <= textLen) {
        return { inlineIndex: i, charOffset: remaining };
      }
      remaining -= textLen;
    }
    const lastIdx = inlineChildren.length - 1;
    const lastLen = (inlineChildren[lastIdx]?.children ?? [])
      .filter((c): c is { type: 'text'; value: string } => c.type === 'text')
      .reduce((sum, t) => sum + t.value.length, 0);
    return { inlineIndex: Math.max(0, lastIdx), charOffset: lastLen };
  }

  private blockTextLength(block: Block): number {
    return block.inlines.reduce((sum, inline) => sum + inline.text.length, 0);
  }

  private anchorDocPosition(
    pos: DocPosition,
    lineAffinity?: 'forward' | 'backward',
  ): AnchoredDocPosition | null {
    const root = this.readRoot();
    if (!isTree(root.content)) return null;

    const currentDoc = this.getDocument();
    const { path: blockPath, region } = this.resolveBlockTreePath(pos.blockId, currentDoc);
    const tree = treeOf(root, region);
    const block = this.getBlockByRegion(currentDoc, blockPath, region);
    const blockNode = this.getTreeBlockNode(tree.getRootTreeNode(), blockPath);
    const clampedOffset = Math.max(0, Math.min(pos.offset, this.blockTextLength(block)));
    const { inlineIndex, charOffset } = this.resolveBlockNodeOffset(blockNode, clampedOffset);
    const index = tree.pathToIndex([...blockPath, inlineIndex, charOffset]);
    const regionTopIndex = this.topLevelRegionIndex(currentDoc, region, pos.blockId);

    return {
      region,
      blockId: pos.blockId,
      offset: clampedOffset,
      regionTopIndex,
      yorkiePosition: tree.indexRangeToPosRange([index, index]),
      lineAffinity,
    };
  }

  /**
   * Clamp a document position's offset to its block's model text length.
   *
   * The local caret can legitimately sit past the model length during IME
   * composition, because the in-progress composing text is rendered
   * view-locally (injected into the layout) but never written to the
   * shared model. Peers do not have that text, so publishing the raw,
   * out-of-model offset into presence would point their cursor overlay at
   * a position that does not exist in the shared document. Clamp before
   * publishing so presence always references a valid model position. The
   * anchors already clamp via `anchorDocPosition`; this keeps the raw
   * presence offset consistent with them. Best-effort: an unresolvable
   * block id falls through unchanged.
   */
  private clampPosToModel(pos: DocPosition): DocPosition {
    try {
      const currentDoc = this.getDocument();
      const { path, region } = this.resolveBlockTreePath(pos.blockId, currentDoc);
      const block = this.getBlockByRegion(currentDoc, path, region);
      if (!block) return pos;
      const len = this.blockTextLength(block);
      // Spread rather than assign, here and on every other resolve path: a
      // position that carries no affinity has to come back the exact shape it
      // went in as. `lineAffinity: undefined` is an OWN property, which
      // `deepStrictEqual` — what the caret-anchoring integration tests use —
      // reads as different from an absent one.
      return {
        blockId: pos.blockId,
        offset: Math.max(0, Math.min(pos.offset, len)),
        ...(pos.lineAffinity ? { lineAffinity: pos.lineAffinity } : {}),
      };
    } catch {
      return pos;
    }
  }

  private topLevelRegionIndex(
    currentDoc: Document,
    region: DocRegion,
    blockId: string,
  ): number {
    const topBlocks = this.regionBlocksFor(currentDoc, region, blockId);
    for (let i = 0; i < topBlocks.length; i++) {
      if (topBlocks[i].id === blockId) return i;
      if (topBlocks[i].type === 'table' && this.findBlockInTable(topBlocks[i], blockId)) {
        return i;
      }
    }
    return -1;
  }

  private anchorDocRange(selection: DocRange | null | undefined): AnchoredDocRange | null {
    if (!selection) return null;
    // Endpoints carry their own wrap-boundary affinity when a click or
    // caret move produced one. Left unset, the endpoint keeps the
    // default reading once it is resolved back and painted.
    const anchor = this.anchorDocPosition(
      selection.anchor, selection.anchor.lineAffinity,
    );
    const focus = this.anchorDocPosition(
      selection.focus, selection.focus.lineAffinity,
    );
    if (!anchor || !focus) return null;
    return {
      anchor,
      focus,
      tableCellRange: selection.tableCellRange,
    };
  }

  private treeNodeAtPath(treeRoot: TreeNode, path: number[]): TreeNode | undefined {
    let node: TreeNode | undefined = treeRoot;
    for (const idx of path) {
      node = ((node as ElementNode | undefined)?.children ?? [])[idx];
      if (!node) return undefined;
    }
    return node;
  }

  private findContainingBlockPath(treeRoot: TreeNode, path: number[]): number[] | null {
    for (let len = path.length; len >= 0; len--) {
      const candidate = path.slice(0, len);
      const node = this.treeNodeAtPath(treeRoot, candidate);
      if (node?.type !== 'block') continue;
      const attrs = ((node as ElementNode).attributes ?? {}) as Record<string, string>;
      if (attrs.id) return candidate;
    }
    return null;
  }

  private blockOffsetFromPath(blockNode: TreeNode, pathInBlock: number[]): number {
    const el = blockNode as ElementNode;
    const inlineChildren = (el.children ?? []).filter(
      (c): c is ElementNode => c.type === 'inline',
    );
    const inlineIndex = Math.max(0, Math.min(pathInBlock[0] ?? 0, inlineChildren.length - 1));
    const charOffset = Math.max(0, pathInBlock[1] ?? 0);
    let offset = 0;
    for (let i = 0; i < inlineIndex; i++) {
      offset += (inlineChildren[i].children ?? [])
        .filter((c): c is { type: 'text'; value: string } => c.type === 'text')
        .reduce((sum, text) => sum + text.value.length, 0);
    }
    const inlineLength = (inlineChildren[inlineIndex]?.children ?? [])
      .filter((c): c is { type: 'text'; value: string } => c.type === 'text')
      .reduce((sum, text) => sum + text.value.length, 0);
    return offset + Math.min(charOffset, inlineLength);
  }

  private resolveAnchoredDocPosition(anchor: AnchoredDocPosition): DocPosition {
    const root = this.readRoot();
    const tree = treeOf(root, anchor.region);
    if (!tree || typeof tree.getRootTreeNode !== 'function') {
      return {
        blockId: anchor.blockId,
        offset: anchor.offset,
        ...(anchor.lineAffinity ? { lineAffinity: anchor.lineAffinity } : {}),
      };
    }

    try {
      const [index] = tree.posRangeToIndexRange(anchor.yorkiePosition);
      const path = tree.indexToPath(index);
      const treeRoot = tree.getRootTreeNode();
      const blockPath = this.findContainingBlockPath(treeRoot, path);
      if (!blockPath) return this.fallbackAnchoredDocPosition(anchor);

      const blockNode = this.getTreeBlockNode(treeRoot, blockPath);
      const attrs = ((blockNode as ElementNode).attributes ?? {}) as Record<string, string>;
      const blockId = attrs.id;
      if (!blockId) return this.fallbackAnchoredDocPosition(anchor);
      return {
        blockId,
        offset: this.blockOffsetFromPath(blockNode, path.slice(blockPath.length)),
        ...(anchor.lineAffinity ? { lineAffinity: anchor.lineAffinity } : {}),
      };
    } catch {
      return this.fallbackAnchoredDocPosition(anchor);
    }
  }

  /** The top-level blocks beside `blockId`: those of its own note, when it is in one. */
  private regionBlocksFor(currentDoc: Document, region: DocRegion, blockId: string): Block[] {
    if (region === 'notes') {
      return currentDoc.footnotes?.notes.find(({ blocks }) => this.findBlockRecursive(blocks, blockId))?.blocks ?? [];
    }
    return region === 'body' ? currentDoc.blocks : currentDoc[region]?.blocks ?? [];
  }

  private firstEditableTopBlock(blocks: Block[]): Block | null {
    for (const block of blocks) {
      if (block.inlines.length > 0) return block;
      if (block.type === 'table') return block;
    }
    return blocks[0] ?? null;
  }

  private endOfTopBlock(block: Block): DocPosition {
    if (block.type === 'table' && block.tableData) {
      const rows = block.tableData.rows;
      const lastRow = rows[rows.length - 1];
      const lastCell = lastRow?.cells[lastRow.cells.length - 1];
      const lastInner = lastCell?.blocks[lastCell.blocks.length - 1];
      if (lastInner) {
        return { blockId: lastInner.id, offset: this.blockTextLength(lastInner) };
      }
    }
    return { blockId: block.id, offset: this.blockTextLength(block) };
  }

  private startOfTopBlock(block: Block): DocPosition {
    if (block.type === 'table' && block.tableData) {
      const firstCell = block.tableData.rows[0]?.cells[0];
      const firstInner = firstCell?.blocks[0];
      if (firstInner) {
        return { blockId: firstInner.id, offset: 0 };
      }
    }
    return { blockId: block.id, offset: 0 };
  }

  private fallbackAnchoredDocPosition(anchor: AnchoredDocPosition): DocPosition {
    const currentDoc = this.getDocument();
    const sameBlock = this.getBlock(anchor.blockId);
    if (sameBlock) {
      return {
        blockId: anchor.blockId,
        offset: Math.min(anchor.offset, this.blockTextLength(sameBlock)),
        ...(anchor.lineAffinity ? { lineAffinity: anchor.lineAffinity } : {}),
      };
    }

    const regionTop = this.regionBlocksFor(currentDoc, anchor.region, anchor.blockId);
    if (anchor.regionTopIndex >= 0) {
      const previousTop = regionTop[anchor.regionTopIndex - 1];
      if (previousTop) {
        return this.endOfTopBlock(previousTop);
      }
      const nextTop = regionTop[anchor.regionTopIndex];
      if (nextTop) {
        return this.startOfTopBlock(nextTop);
      }
    }

    const regionFallback = this.firstEditableTopBlock(regionTop);
    if (regionFallback) {
      return this.startOfTopBlock(regionFallback);
    }

    const bodyFallback = this.firstEditableTopBlock(currentDoc.blocks);
    if (bodyFallback) {
      return this.startOfTopBlock(bodyFallback);
    }
    return { blockId: anchor.blockId, offset: 0 };
  }

  /**
   * Pure read: resolve the locally anchored caret / selection /
   * composition-start back to {@link DocPosition}. Does not touch
   * presence. Call {@link publishResolvedLocalCursor} after pushing the
   * resolved values into the editor when the broadcast is desired.
   */
  resolveAnchoredLocalCursor(): {
    cursor: DocPosition | null;
    selection: DocRange | null;
    compositionStart: DocPosition | null;
  } {
    const cursor = this.localCursorAnchor
      ? this.resolveAnchoredDocPosition(this.localCursorAnchor)
      : null;
    const selection = this.localSelectionAnchor
      ? {
          anchor: this.resolveAnchoredDocPosition(this.localSelectionAnchor.anchor),
          focus: this.resolveAnchoredDocPosition(this.localSelectionAnchor.focus),
          tableCellRange: this.localSelectionAnchor.tableCellRange,
        }
      : null;
    const compositionStart = this.compositionStartAnchor
      ? this.resolveAnchoredDocPosition(this.compositionStartAnchor)
      : null;
    return { cursor, selection, compositionStart };
  }

  /**
   * Broadcast a previously resolved caret / selection to peers via
   * Yorkie presence. Split out from {@link resolveAnchoredLocalCursor}
   * so the resolve path stays a pure read and callers opt into the
   * side effect explicitly.
   */
  publishResolvedLocalCursor(resolved: {
    cursor: DocPosition | null;
    selection: DocRange | null;
  }): void {
    if (!resolved.cursor && !resolved.selection) return;
    if (this.readOnly) return;
    if (this.skipNonHistoryPresence()) return;
    this.withUpdate((_, p) => {
      p.set({
        activeCursorPos: resolved.cursor ?? undefined,
        activeSelection: resolved.selection ?? undefined,
      } as Partial<DocsPresence>);
    });
  }

  /**
   * Capture or clear the IME composition start anchor. Pass null on
   * compositionend so subsequent remote changes do not resolve a stale
   * composition anchor.
   */
  setCompositionStart(pos: DocPosition | null): void {
    this.compositionStartAnchor = pos ? this.anchorDocPosition(pos) : null;
  }

  /**
   * Like resolveBlockNodeOffset but skips image inlines to prevent
   * splitLevel=2 from splitting through an image element.
   * When the resolved inline has image attributes, we move to the
   * start of the next inline so the image stays in the "before" block.
   */
  private resolveBlockNodeOffsetForSplit(
    blockNode: TreeNode,
    offset: number,
  ): { inlineIndex: number; charOffset: number } {
    const result = this.resolveBlockNodeOffset(blockNode, offset);
    const el = blockNode as ElementNode;
    const inlineChildren = (el.children ?? []).filter(
      (c): c is ElementNode => c.type === 'inline',
    );
    const resolved = inlineChildren[result.inlineIndex];
    const hasImage = resolved?.attributes && Object.keys(resolved.attributes).some(
      (k) => k.startsWith('image.'),
    );
    const textLen = (resolved?.children ?? [])
      .filter((c): c is { type: 'text'; value: string } => c.type === 'text')
      .reduce((sum, t) => sum + t.value.length, 0);
    // Only skip when charOffset equals textLen (the end-of-image boundary
    // caused by resolveOffset's <= semantics).  charOffset < textLen means
    // the cursor is before the image and should not be moved.
    if (hasImage && result.charOffset === textLen && result.inlineIndex + 1 < inlineChildren.length) {
      return { inlineIndex: result.inlineIndex + 1, charOffset: 0 };
    }
    return result;
  }

  /** Log the Yorkie Tree state at a given block path for debugging. */
  private logTreeState(op: string, blockPath: number[], region: DocRegion): void {
    try {
      const root = this.readRoot();
      const tree = treeOf(root, region);
      if (!tree || typeof tree.getRootTreeNode !== 'function') return;
      const treeRoot = tree.getRootTreeNode();
      const blockNode = this.getTreeBlockNode(treeRoot, blockPath);
      console.log(`[DOC]   tree AFTER:  ${describeTreeBlock(blockNode)} (${op})`);
    } catch {
      console.log(`[DOC]   tree AFTER:  <error reading path [${blockPath}]> (${op})`);
    }
  }

  /**
   * Get the top-level blocks array and index for a region.
   */
  private getRegionBlocks(
    doc: Document,
    blockPath: number[],
    region: DocRegion,
  ): { blocks: Block[]; topIndex: number } {
    if (region === 'notes') {
      return { blocks: doc.footnotes!.notes[blockPath[0]].blocks, topIndex: blockPath[1] };
    }
    if (region !== 'body') {
      return { blocks: doc[region]!.blocks, topIndex: blockPath[1] };
    }
    return { blocks: doc.blocks, topIndex: blockPath[0] - this.bodyTreeOffset(doc) };
  }

  /**
   * Navigate into a table block's cell hierarchy to find the target block.
   * `cellPath` is the sub-path within the table: [rowIdx, cellIdx, blockIdx, ...]
   * For nested tables, the pattern repeats: [r, c, b, r, c, b, ...]
   */
  private getCellBlock(tableBlock: Block, cellPath: number[]): Block {
    let block = tableBlock;
    for (let i = 0; i < cellPath.length; i += 3) {
      const r = cellPath[i];
      const c = cellPath[i + 1];
      const b = cellPath[i + 2];
      block = block.tableData!.rows[r].cells[c].blocks[b];
    }
    return block;
  }

  /**
   * Set a block inside a table block's cell hierarchy.
   */
  private setCellBlock(tableBlock: Block, cellPath: number[], value: Block): void {
    let block = tableBlock;
    for (let i = 0; i < cellPath.length - 3; i += 3) {
      const r = cellPath[i];
      const c = cellPath[i + 1];
      const b = cellPath[i + 2];
      block = block.tableData!.rows[r].cells[c].blocks[b];
    }
    const lastR = cellPath[cellPath.length - 3];
    const lastC = cellPath[cellPath.length - 2];
    const lastB = cellPath[cellPath.length - 1];
    block.tableData!.rows[lastR].cells[lastC].blocks[lastB] = value;
  }

  /**
   * Get the Block[] array that contains the target block.
   * For top-level blocks, returns doc.blocks (or header/footer blocks).
   * For cell-internal blocks, returns cell.blocks of the parent cell.
   */
  private getBlocksArrayForPath(
    doc: Document,
    blockPath: number[],
    region: DocRegion,
  ): Block[] {
    const { blocks, topIndex } = this.getRegionBlocks(doc, blockPath, region);
    if (!this.isCellBlockPath(blockPath, region)) {
      return blocks;
    }
    // Navigate into the table cell and return cell.blocks
    const cellPath = this.getCellSubPath(blockPath, region);
    let block = blocks[topIndex];
    // Walk through nested tables, stopping before the last (r, c, b) triplet
    for (let i = 0; i < cellPath.length - 3; i += 3) {
      const r = cellPath[i];
      const c = cellPath[i + 1];
      const b = cellPath[i + 2];
      block = block.tableData!.rows[r].cells[c].blocks[b];
    }
    const lastR = cellPath[cellPath.length - 3];
    const lastC = cellPath[cellPath.length - 2];
    return block.tableData!.rows[lastR].cells[lastC].blocks;
  }

  /**
   * Check if a block path points to a cell-internal block.
   * Cell paths have more than 1 element (body) or 2 elements (header/footer).
   */
  private isCellBlockPath(
    blockPath: number[],
    region: DocRegion,
  ): boolean {
    const topLevelLen = region === 'body' ? 1 : 2;
    return blockPath.length > topLevelLen;
  }

  /**
   * How many tables a block at `blockPath` already sits inside — the `depth`
   * every `buildBlockNode` call on an incremental write path has to pass.
   *
   * `resolveBlockTreePath` appends one `[rowIdx, cellIdx, blockIdx]` triplet
   * per table entered on top of the region prefix (1 segment for the body, 2
   * for header/footer), so the count is just how many triplets the path
   * carries. Without it every incremental writer would restart the counter at
   * 0 and write past `MAX_TABLE_NESTING_DEPTH` at a path already deeper than
   * the cap — the cap would bind `writeFullDocument` alone.
   *
   * The same count the reader keeps: a block in a top-level table's cell is at
   * depth 1, which is the depth `treeNodeToBlock` hands it.
   */
  private blockPathNestingDepth(
    blockPath: number[],
    region: DocRegion,
  ): number {
    const topLevelLen = region === 'body' ? 1 : 2;
    return Math.max(0, Math.floor((blockPath.length - topLevelLen) / 3));
  }

  /**
   * Whether a write that *replaces* the tree node at `treePath` would delete
   * rows this reader truncated.
   *
   * `writeFullDocument` refuses the same thing for the whole tree; every
   * writer that overwrites an existing range has the same exposure over its
   * own slice of it, because the model it is handed came out of a
   * `getDocument()` that reports a table at the cap as one with no rows.
   * Writing that back at the same path is no longer a local omission but a
   * deletion of a peer's rows, replicated to everyone.
   *
   * Asked against the tree rather than the model on purpose (see
   * `treeHasTruncatedRows`): "the model has a table at the cap" is also true
   * of content the caller just built, and refusing *that* would break the
   * documented "degrade, do not vanish" behaviour of the insert paths.
   *
   * Callers gate this on the cheap model-side test first — and that test is
   * asked of the content being **replaced**, never of the replacement. The
   * replacement is the wrong question: a writer that swaps a cell's contents
   * for a plain paragraph (`Doc.deleteBlock` on the last block in a cell, the
   * cell-rectangle delete in `text-editor.ts`, `Doc.setBlockStyle` on a
   * paragraph that sits beside the deep table) carries no table at the cap at
   * all, and would have walked straight past a gate keyed on it while still
   * deleting the peer's rows.
   */
  private replacesTruncatedRows(treePath: number[], depth: number, region: DocRegion): boolean {
    const tree = treeOf(this.readRoot(), region);
    if (!tree || typeof tree.getRootTreeNode !== 'function') return false;
    const node = this.getTreeBlockNode(tree.getRootTreeNode(), treePath);
    return treeHasTruncatedRows(node, depth);
  }

  /**
   * Resolve the local array index for a block within its containing
   * Block[] (doc.blocks, header.blocks, footer.blocks, or cell.blocks).
   *
   * For cell-internal blocks the last path segment is already relative
   * to the cell's blocks array.  For top-level blocks we need
   * `getRegionBlocks().topIndex` which adjusts for the header tree
   * offset in the body region.
   */
  private localBlockIndex(
    doc: Document,
    blockPath: number[],
    region: DocRegion,
  ): number {
    return this.isCellBlockPath(blockPath, region)
      ? blockPath[blockPath.length - 1]
      : this.getRegionBlocks(doc, blockPath, region).topIndex;
  }

  /**
   * Extract the cell sub-path from a full block path.
   * For body: [tableTreeIdx, r, c, b, ...] → [r, c, b, ...]
   * For header/footer: [regionIdx, tableIdx, r, c, b, ...] → [r, c, b, ...]
   */
  private getCellSubPath(
    blockPath: number[],
    region: DocRegion,
  ): number[] {
    const topLevelLen = region === 'body' ? 1 : 2;
    return blockPath.slice(topLevelLen);
  }

  /**
   * Get the block from the correct region of the cached document.
   * Handles top-level blocks and cell-internal blocks.
   */
  private getBlockByRegion(
    doc: Document,
    blockPath: number[],
    region: DocRegion,
  ): Block {
    const { blocks, topIndex } = this.getRegionBlocks(doc, blockPath, region);
    if (this.isCellBlockPath(blockPath, region)) {
      const cellPath = this.getCellSubPath(blockPath, region);
      return this.getCellBlock(blocks[topIndex], cellPath);
    }
    return blocks[topIndex];
  }

  /**
   * Set a block in the correct region of the cached document.
   * Handles top-level blocks and cell-internal blocks.
   */
  private setBlockByRegion(
    doc: Document,
    blockPath: number[],
    region: DocRegion,
    block: Block,
  ): void {
    const { blocks, topIndex } = this.getRegionBlocks(doc, blockPath, region);
    if (this.isCellBlockPath(blockPath, region)) {
      const cellPath = this.getCellSubPath(blockPath, region);
      this.setCellBlock(blocks[topIndex], cellPath, block);
    } else {
      blocks[topIndex] = block;
    }
  }

  updateBlock(id: string, block: Block): void {
    const currentDoc = this.getDocument();
    const { path: blockPath, region } = this.resolveBlockTreePath(id, currentDoc);
    const blockDepth = this.blockPathNestingDepth(blockPath, region);

    // This replaces the whole block node, nested tables and all, so it is the
    // incremental twin of `writeFullDocument`'s refusal: a table at the cap
    // came back from `getDocument()` with no rows, and writing it here would
    // delete a peer's. Asked of the block being *replaced* rather than of the
    // replacement — the replacement need not carry the deep table at all for
    // the write to delete it. The model test is the cheap one and gates the
    // tree read, so an ordinary keystroke pays nothing.
    const replaced = this.getBlockByRegion(currentDoc, blockPath, region);
    if (
      replaced &&
      hasTableAtNestingCap([replaced], blockDepth) &&
      this.replacesTruncatedRows(blockPath, blockDepth, region)
    ) {
      warnDeclinedTruncatedRowsWrite(`updateBlock(${id})`);
      return;
    }

    const endPath = [...blockPath];
    endPath[endPath.length - 1] += 1;

    const cursorForHistory = this.consumePendingCursor();
    this.withUpdate((root, p) => {
      if (cursorForHistory) {
        this.recordHistoryPresence(p, cursorForHistory);
      }
      const tree = treeOf(root, region);
      if (!tree || typeof tree.getRootTreeNode !== 'function') return;
      tree.editByPath(blockPath, endPath, buildBlockNode(block, blockDepth));
    });
    // Update cache in-place
    this.setBlockByRegion(currentDoc, blockPath, region, block);
    this.cachedDoc = currentDoc;
    this.dirty = false;
  }

  setBlockType(
    blockId: string,
    type: BlockType,
    opts?: { headingLevel?: HeadingLevel; listKind?: 'ordered' | 'unordered'; listLevel?: number },
  ): void {
    const currentDoc = this.getDocument();
    const { path: blockPath, region } = this.resolveBlockTreePath(blockId, currentDoc);
    const block = this.getBlockByRegion(currentDoc, blockPath, region);
    const prevStyleId = blockStyleId(block);

    // Build only type-specific attributes (style is added below only when the
    // named style changes).
    const attrs: Record<string, string> = { type };
    if (type === 'heading') {
      attrs.headingLevel = String(opts?.headingLevel ?? 1);
    }
    if (type === 'list-item') {
      attrs.listKind = opts?.listKind ?? 'unordered';
      attrs.listLevel = String(opts?.listLevel ?? 0);
    }
    // A bulleted heading remembers its level so removing the list restores the
    // heading instead of flattening it to body text (see `Block`). The
    // attribute is already on the node, so only the removal below changes.
    const keepHeadingLevel =
      type === 'list-item' && block.headingLevel !== undefined;

    // Applying a different named style re-materializes the block's style-owned
    // spacing into the same styleByPath write (Google Docs parity). A bullet
    // toggle (both 'normal') leaves spacing untouched.
    const nextHeadingLevel = type === 'heading' ? (opts?.headingLevel ?? 1) : undefined;
    const nextBlock = { ...block, type, headingLevel: nextHeadingLevel } as Block;
    const nextStyleId = blockStyleId(nextBlock);
    let materializedStyle: BlockStyle | undefined;
    if (nextStyleId !== prevStyleId) {
      materializedStyle = normalizeBlockStyle(
        materializeBlockSpacing(nextBlock, this.readDocStyles()),
      );
      Object.assign(attrs, serializeBlockStyle(materializedStyle));
    }

    // Determine stale attributes to remove (styleByPath merges, not replaces)
    const toRemove: string[] = [];
    if (type !== 'heading' && !keepHeadingLevel) toRemove.push('headingLevel');
    if (type !== 'list-item') toRemove.push('listKind', 'listLevel', ...MARKER_ATTRS);

    const cursorForHistory = this.consumePendingCursor();
    this.withUpdate((root, p) => {
      if (cursorForHistory) {
        this.recordHistoryPresence(p, cursorForHistory);
      }
      const tree = treeOf(root, region);
      if (!tree || typeof tree.getRootTreeNode !== 'function') return;
      tree.styleByPath(blockPath, attrs);

      // Remove stale type-specific attributes from previous block type.
      // Node-scoped: a path range spans this block's whole subtree, so on a
      // table block it would also strip `listKind`/`listLevel`/`headingLevel`
      // from every block nested in its cells.
      removeNodeStyle(tree, blockPath, toRemove);

      // For HR/page-break, clear all inlines
      if (type === 'horizontal-rule' || type === 'page-break') {
        const treeRoot = tree.getRootTreeNode();
        const blockNode = this.getTreeBlockNode(treeRoot, blockPath) as ElementNode;
        const childCount = (blockNode.children ?? []).length;
        if (childCount > 0) {
          tree.editByPath([...blockPath, 0], [...blockPath, childCount]);
        }
      } else if (type !== 'table' && block.inlines.length === 0) {
        // Ensure at least one empty inline. Never for a table: a table node's
        // children are its rows (`block.inlines` is always `[]`), so inserting
        // an inline at index 0 would splice a text node in front of row 0 and
        // shift every `[...tablePath, row, cell, …]` path by one.
        tree.editByPath(
          [...blockPath, 0],
          [...blockPath, 0],
          buildInlineNode({ text: '', style: {} }),
        );
      }
    });

    // Update cache
    const prevHeadingLevel = block.headingLevel;
    block.type = type;
    delete block.headingLevel;
    delete block.listKind;
    delete block.listLevel;
    if (type === 'heading') block.headingLevel = opts?.headingLevel ?? 1;
    if (type !== 'list-item') delete block.marker;
    if (type === 'list-item') {
      if (keepHeadingLevel) block.headingLevel = prevHeadingLevel;
      block.listKind = opts?.listKind ?? 'unordered';
      block.listLevel = opts?.listLevel ?? 0;
    }
    if (type === 'horizontal-rule' || type === 'page-break') {
      block.inlines = [];
    } else if (type !== 'table' && block.inlines.length === 0) {
      block.inlines = [{ text: '', style: {} }];
    }
    if (materializedStyle) block.style = materializedStyle;
    this.setBlockByRegion(currentDoc, blockPath, region, block);
    this.cachedDoc = currentDoc;
    this.dirty = false;
  }

  applyBlockStyle(blockId: string, style: Partial<BlockStyle>): void {
    const currentDoc = this.getDocument();
    const { path: blockPath, region } = this.resolveBlockTreePath(blockId, currentDoc);
    const block = this.getBlockByRegion(currentDoc, blockPath, region);

    const merged = normalizeBlockStyle({ ...block.style, ...style });
    const attrs = serializeBlockStyle(merged);
    // Undo gives an attribute its old value back but does not take a new one
    // away, and the start of a section left behind would turn a page. So each
    // has a value that reads as none before it is set.
    const absent = Object.fromEntries(SECTION_MARK_FIELDS
      .filter((field) => attrs[field] && block.style[field] === undefined)
      .map((field) => [field, 'none']));

    const cursorForHistory = this.consumePendingCursor();
    this.withUpdate((root, p) => {
      if (cursorForHistory) {
        this.recordHistoryPresence(p, cursorForHistory);
      }
      const tree = treeOf(root, region);
      if (!tree || typeof tree.getRootTreeNode !== 'function') return;
      if (Object.keys(absent).length > 0) tree.styleByPath(blockPath, absent);
      tree.styleByPath(blockPath, attrs);
    });

    // Update cache
    block.style = merged;
    this.setBlockByRegion(currentDoc, blockPath, region, block);
    this.cachedDoc = currentDoc;
    this.dirty = false;
  }

  insertImageInline(blockId: string, offset: number, inline: Inline): void {
    const currentDoc = this.getDocument();
    const { path: blockPath, region } = this.resolveBlockTreePath(blockId, currentDoc);
    const block = this.getBlockByRegion(currentDoc, blockPath, region);

    const cursorForHistory = this.consumePendingCursor();
    this.withUpdate((root, p) => {
      if (cursorForHistory) {
        this.recordHistoryPresence(p, { blockId, offset: offset + 1 });
      }
      const tree = treeOf(root, region);
      if (!tree || typeof tree.getRootTreeNode !== 'function') return;

      const treeRoot = tree.getRootTreeNode();
      const blockNode = this.getTreeBlockNode(treeRoot, blockPath);
      const { inlineIndex, charOffset } = this.resolveBlockNodeOffset(blockNode, offset);

      const newNode = buildInlineNode(inline);

      // Determine inline text length to detect end boundary
      const inlineEl = ((blockNode as ElementNode).children ?? [])
        .filter((c): c is ElementNode => c.type === 'inline')[inlineIndex];
      const inlineTextLen = (inlineEl?.children ?? [])
        .filter((c): c is { type: 'text'; value: string } => c.type === 'text')
        .reduce((sum, t) => sum + t.value.length, 0);

      if (charOffset === 0) {
        // Insert before current inline
        tree.editByPath(
          [...blockPath, inlineIndex],
          [...blockPath, inlineIndex],
          newNode,
        );
      } else if (charOffset === inlineTextLen) {
        // At inline end boundary: insert after without splitting
        tree.editByPath(
          [...blockPath, inlineIndex + 1],
          [...blockPath, inlineIndex + 1],
          newNode,
        );
      } else {
        // Split at charOffset, then insert after the first half
        tree.editByPath(
          [...blockPath, inlineIndex, charOffset],
          [...blockPath, inlineIndex, charOffset],
          undefined,
          1,
        );
        tree.editByPath(
          [...blockPath, inlineIndex + 1],
          [...blockPath, inlineIndex + 1],
          newNode,
        );
      }
    });

    // Update cache
    const updated = applyInsertInline(block, offset, inline);
    this.setBlockByRegion(currentDoc, blockPath, region, updated);
    this.cachedDoc = currentDoc;
    this.dirty = false;
  }

  insertText(blockId: string, offset: number, text: string): void {
    const currentDoc = this.getDocument();
    const { path: blockPath, region } = this.resolveBlockTreePath(blockId, currentDoc);
    const block = this.getBlockByRegion(currentDoc, blockPath, region);
    // A table block has no inlines; text operations target a paragraph
    // inside a cell, never the table block itself. Guard against a stray
    // caret on a table block (e.g. a header/footer table whose cell
    // hit-testing is not yet wired) so a keystroke is a safe no-op rather
    // than crashing in resolveOffset / corrupting the table tree node.
    if (block.type === 'table') return;
    if (isDebug()) {
      console.log(`[DOC] insertText blockId=${blockId.slice(0, 6)} offset=${offset} text="${text}" path=[${blockPath}] region=${region}`);
      console.log(`[DOC]   cache BEFORE: ${describeBlock(block)}`);
    }

    // Use cache-based resolveOffset for image detection only
    const cacheResolved = resolveOffset(block, offset);
    const targetInline = block.inlines[cacheResolved.inlineIndex];

    const cursorForHistory = this.consumePendingCursor();
    this.withUpdate((root, p) => {
      if (cursorForHistory) {
        this.recordHistoryPresence(p, { blockId, offset: offset + text.length });
      }
      const tree = treeOf(root, region);
      if (!tree || typeof tree.getRootTreeNode !== 'function') return;

      const treeRoot = tree.getRootTreeNode();
      const blockNode = this.getTreeBlockNode(treeRoot, blockPath);
      const el = blockNode as ElementNode;
      const hasInlineChildren = (el.children ?? []).some(
        (c) => c.type === 'inline',
      );

      // If the block has no inline children (e.g. empty block left after
      // a split or concurrent edit), insert a new inline node with the text.
      if (!hasInlineChildren) {
        // Drop the structural styles: a new text node must not inherit
        // what makes the inline an object, from the one the caret resolved to.
        const style = besideStyle(targetInline?.style ?? {});
        tree.editByPath(
          [...blockPath, 0],
          [...blockPath, 0],
          buildInlineNode({ text, style }),
        );
        return;
      }

      // Resolve offset from the actual Yorkie tree structure
      const { inlineIndex, charOffset } = this.resolveBlockNodeOffset(blockNode, offset);

      // Structural inlines must not absorb typed text — the new text goes in
      // its own inline node beside this one. Mirrors `applyInsertText`, which
      // updates the cache below: the two must agree, or the screen (cache)
      // and what is stored and synced (tree) disagree until the next reload.
      if (isStructuralInline(targetInline)) {
        const plainStyle = besideStyle(targetInline.style);
        const newNode = buildInlineNode({ text, style: plainStyle });
        if (charOffset === 0) {
          tree.editByPath(
            [...blockPath, inlineIndex],
            [...blockPath, inlineIndex],
            newNode,
          );
        } else {
          tree.editByPath(
            [...blockPath, inlineIndex + 1],
            [...blockPath, inlineIndex + 1],
            newNode,
          );
        }
      } else {
        tree.editByPath(
          [...blockPath, inlineIndex, charOffset],
          [...blockPath, inlineIndex, charOffset],
          { type: 'text', value: text },
        );
      }
    });

    // Update cache in-place
    const updated = applyInsertText(block, offset, text);
    this.setBlockByRegion(currentDoc, blockPath, region, updated);
    this.cachedDoc = currentDoc;
    this.dirty = false;
    if (isDebug()) {
      console.log(`[DOC]   cache AFTER:  ${describeBlock(updated)}`);
      this.logTreeState('insertText', blockPath, region);
    }
  }

  deleteText(blockId: string, offset: number, length: number): void {
    const currentDoc = this.getDocument();
    const { path: blockPath, region } = this.resolveBlockTreePath(blockId, currentDoc);
    const block = this.getBlockByRegion(currentDoc, blockPath, region);
    // See insertText: never run a text op against a table block.
    if (block.type === 'table') return;
    if (isDebug()) {
      console.log(`[DOC] deleteText blockId=${blockId.slice(0, 6)} offset=${offset} length=${length} path=[${blockPath}] region=${region}`);
      console.log(`[DOC]   cache BEFORE: ${describeBlock(block)}`);
    }

    const cursorForHistory = this.consumePendingCursor();
    this.withUpdate((root, p) => {
      if (cursorForHistory) {
        this.recordHistoryPresence(p, { blockId, offset });
      }
      const tree = treeOf(root, region);
      if (!tree || typeof tree.getRootTreeNode !== 'function') return;

      // Resolve delete segments from the actual Yorkie tree structure
      const treeRoot = tree.getRootTreeNode();
      const blockNode = this.getTreeBlockNode(treeRoot, blockPath);
      const treeStart = this.resolveBlockNodeOffset(blockNode, offset);
      const treeEnd = this.resolveBlockNodeOffset(blockNode, offset + length);

      // Single-range delete on the Yorkie tree
      tree.editByPath(
        [...blockPath, treeStart.inlineIndex, treeStart.charOffset],
        [...blockPath, treeEnd.inlineIndex, treeEnd.charOffset],
      );

      // Remove any inlines that became empty after deletion, but keep at least 1
      const updatedBlockNode = this.getTreeBlockNode(tree.getRootTreeNode(), blockPath) as ElementNode;
      const inlines = (updatedBlockNode.children ?? []).filter((c) => c.type === 'inline') as ElementNode[];
      for (let i = inlines.length - 1; i >= 0 && inlines.length > 1; i--) {
        const textLen = (inlines[i].children ?? [])
          .filter((c): c is { type: 'text'; value: string } => c.type === 'text')
          .reduce((sum, t) => sum + t.value.length, 0);
        if (textLen === 0) {
          tree.editByPath([...blockPath, i], [...blockPath, i + 1]);
          inlines.splice(i, 1);
        }
      }
      // The run that is kept to type in is no longer a footnote's number.
      const [last] = inlines;
      if (inlines.length === 1 && (last.children ?? []).length === 0 && (last.attributes as Record<string, string> | undefined)?.footnote) {
        tree.removeStyleByPath([...blockPath, 0], [...blockPath, 1], ['footnote', 'superscript']);
      }
    });

    // Update cache in-place
    const updated = applyDeleteText(block, offset, length);
    this.setBlockByRegion(currentDoc, blockPath, region, updated);
    this.cachedDoc = currentDoc;
    this.dirty = false;
    if (isDebug()) {
      console.log(`[DOC]   cache AFTER:  ${describeBlock(updated)}`);
      this.logTreeState('deleteText', blockPath, region);
    }
  }

  applyStyle(
    blockId: string,
    fromOffset: number,
    toOffset: number,
    style: Partial<InlineStyle>,
  ): void {
    const currentDoc = this.getDocument();
    const { path: blockPath, region } = this.resolveBlockTreePath(blockId, currentDoc);
    const block = this.getBlockByRegion(currentDoc, blockPath, region);

    const updated = applyInlineStyleHelper(block, fromOffset, toOffset, style);

    const cursorForHistory = this.consumePendingCursor();
    this.withUpdate((root, p) => {
      if (cursorForHistory) {
        this.recordHistoryPresence(p, cursorForHistory);
      }
      const tree = treeOf(root, region);
      if (!tree || typeof tree.getRootTreeNode !== 'function') return;
      this.applyStyleInTree(tree, blockPath, fromOffset, toOffset, style);
    });

    // Update cache in-place
    this.setBlockByRegion(currentDoc, blockPath, region, updated);
    this.cachedDoc = currentDoc;
    this.dirty = false;
  }

  /**
   * Apply inline style to multiple (possibly cross-block) character ranges
   * as a single `doc.update()` — i.e. one Yorkie undo unit. Used by callers
   * that need to write several distinct ranges to different effective
   * values in one user action (e.g. relative font-size stepping over a
   * mixed selection), where looping `applyStyle()` would otherwise produce
   * one undo unit per range.
   */
  applyStyles(
    edits: Array<{
      blockId: string;
      fromOffset: number;
      toOffset: number;
      style: Partial<InlineStyle>;
    }>,
  ): void {
    if (edits.length === 0) return;
    const currentDoc = this.getDocument();
    // Resolve tree paths up front, against the pre-edit snapshot — block
    // identity/position is stable across style-only writes (no block is
    // inserted, deleted, or reordered), so this is safe even when several
    // edits target the same block.
    const resolved = edits.map((edit) => {
      const { path: blockPath, region } = this.resolveBlockTreePath(edit.blockId, currentDoc);
      return { blockPath, region, fromOffset: edit.fromOffset, toOffset: edit.toOffset, style: edit.style };
    });

    const cursorForHistory = this.consumePendingCursor();
    this.withUpdate((root, p) => {
      if (cursorForHistory) {
        this.recordHistoryPresence(p, cursorForHistory);
      }
      if (!isTree(root.content)) return;
      for (const r of resolved) {
        const tree = treeOf(root, r.region);
        this.applyStyleInTree(tree, r.blockPath, r.fromOffset, r.toOffset, r.style);
      }
    });

    // Update cache in-place, sequentially against the same mutable
    // `currentDoc` — reading each block back via getBlockByRegion right
    // before updating it so edits that target the same block compose
    // instead of the later write clobbering the earlier one.
    for (const r of resolved) {
      const block = this.getBlockByRegion(currentDoc, r.blockPath, r.region);
      const updated = applyInlineStyleHelper(block, r.fromOffset, r.toOffset, r.style);
      this.setBlockByRegion(currentDoc, r.blockPath, r.region, updated);
    }
    this.cachedDoc = currentDoc;
    this.dirty = false;
  }

  /**
   * Core per-range tree mutation shared by `applyStyle`/`applyStyles`: split
   * inlines at the range boundaries, style the enclosed inlines, and clean
   * up any empty inlines the boundary splits produced. Must run inside an
   * already-open `doc.update()` transaction.
   */
  private applyStyleInTree(
    tree: YorkieDocsRoot['content'],
    blockPath: number[],
    fromOffset: number,
    toOffset: number,
    style: Partial<InlineStyle>,
  ): void {
    // Helper to get the text length of an inline node
    const inlineTextLen = (node: ElementNode): number =>
      (node.children ?? [])
        .filter((c): c is { type: 'text'; value: string } => c.type === 'text')
        .reduce((sum, t) => sum + t.value.length, 0);

    // Helper to read current block node from tree
    const readBlockNode = (): ElementNode =>
      this.getTreeBlockNode(tree.getRootTreeNode(), blockPath) as ElementNode;

    // Step 1: Resolve offsets to (inlineIndex, charOffset) positions
    let blockNode = readBlockNode();
    const toPos = this.resolveBlockNodeOffset(blockNode, toOffset);
    const fromPos = this.resolveBlockNodeOffset(blockNode, fromOffset);

    // Step 2: Split at toOffset first, then fromOffset.
    // Order matters: splitting at toOffset doesn't shift fromPos because
    // the split only affects inlines at or after toPos.inlineIndex.
    // When both offsets are in the same inline, the toOffset split shortens
    // it but fromPos.charOffset remains valid (it's before the split point).
    const toInline = ((blockNode as ElementNode).children ?? []).filter(
      (c): c is ElementNode => c.type === 'inline',
    )[toPos.inlineIndex];
    if (toInline && toPos.charOffset > 0 && toPos.charOffset < inlineTextLen(toInline)) {
      tree.editByPath(
        [...blockPath, toPos.inlineIndex, toPos.charOffset],
        [...blockPath, toPos.inlineIndex, toPos.charOffset],
        undefined,
        1,
      );
    }

    // Re-read block node after potential split
    blockNode = readBlockNode();

    // Split at fromOffset
    const fromInline = ((blockNode as ElementNode).children ?? []).filter(
      (c): c is ElementNode => c.type === 'inline',
    )[fromPos.inlineIndex];
    if (fromInline && fromPos.charOffset > 0 && fromPos.charOffset < inlineTextLen(fromInline)) {
      tree.editByPath(
        [...blockPath, fromPos.inlineIndex, fromPos.charOffset],
        [...blockPath, fromPos.inlineIndex, fromPos.charOffset],
        undefined,
        1,
      );
    }

    // Step 3: Re-read block after all splits
    blockNode = readBlockNode();
    const inlines = ((blockNode as ElementNode).children ?? []).filter(
      (c): c is ElementNode => c.type === 'inline',
    );

    // Step 4: Find the inline range that falls within [fromOffset, toOffset)
    let accum = 0;
    let startIdx = -1;
    let endIdx = -1; // exclusive
    for (let i = 0; i < inlines.length; i++) {
      const len = inlineTextLen(inlines[i]);
      if (startIdx === -1 && accum + len > fromOffset) {
        startIdx = i;
      }
      if (startIdx === -1 && accum + len === fromOffset && fromOffset === toOffset) {
        // zero-width range at boundary — no inlines to style
        break;
      }
      if (accum + len >= toOffset && startIdx !== -1) {
        // Check if this inline's start is already at or past toOffset
        if (accum >= toOffset) {
          endIdx = i;
        } else {
          endIdx = i + 1;
        }
        break;
      }
      accum += len;
    }

    if (startIdx === -1 || endIdx === -1) return;

    // Step 5: Apply style via styleByPath to each inline in the range.
    // styleByPath only merges, so keys explicitly cleared to `undefined`
    // (e.g. removeLink → { href: undefined }, and since issue #749 every
    // B/I/U/S toggle-off) must also be removed via removeStyleByPath;
    // otherwise the old attribute survives on the node.
    //
    // Undo of that remove is load-bearing now that it sits on the hottest
    // editing path: Yorkie's TreeStyleOperation builds the reverse of a
    // remove from the attributes it displaced, so Cmd+Z restores the flag.
    // Guarded by 'applyStyle clearing a key → undo → key restored' in
    // tests/app/docs/yorkie-doc-store.test.ts.
    //
    // Two normalizations, both required and independent — their key sets are
    // disjoint (colours vs the two script flags), so the order is not
    // load-bearing. `normalizeStyleClears` routes a colour picker's "None"
    // (`''`) into that same removal path instead of writing an empty
    // attribute (#793). `resolveScriptExclusion`
    // then applies the same resolution `applyInlineStyleHelper` applies to the
    // local cache: without it, `{ superscript: true }` left `subscript`
    // standing on the Tree node while the cache had dropped it, so the two
    // disagreed until reload.
    //
    // Only the patch's own attributes are sent. Re-asserting the node's
    // existing attributes would make every style write — including a pure
    // clear, which is now every B/I/U/S toggle-off — a full rewrite that
    // clobbers a concurrent remote change to an attribute this patch does
    // not mention.
    const resolved = resolveScriptExclusion(normalizeStyleClears(style));
    const styleAttrs = serializeInlineStyle(resolved as InlineStyle);
    const removeAttrs = removedInlineStyleAttrs(resolved);
    for (let i = startIdx; i < endIdx; i++) {
      if (Object.keys(styleAttrs).length > 0) {
        tree.styleByPath([...blockPath, i], styleAttrs);
      }
      if (removeAttrs.length > 0) {
        tree.removeStyleByPath([...blockPath, i], [...blockPath, i + 1], removeAttrs);
      }
    }

    // Step 6: Clean up empty inlines produced by boundary splits
    // Re-read after styling
    const finalBlockNode = readBlockNode();
    const finalInlines = ((finalBlockNode as ElementNode).children ?? []).filter(
      (c): c is ElementNode => c.type === 'inline',
    );
    // Delete empty inlines from back to front, but keep at least 1
    for (let i = finalInlines.length - 1; i >= 0 && finalInlines.length > 1; i--) {
      if (inlineTextLen(finalInlines[i]) === 0) {
        tree.editByPath([...blockPath, i], [...blockPath, i + 1]);
        finalInlines.splice(i, 1);
      }
    }
  }

  addFootnotes(notes: Footnote[]): void {
    const currentDoc = this.getDocument();
    const stored = currentDoc.footnotes?.notes ?? [];
    const had = new Set(stored.filter(({ blocks }) => blocks.length > 0).map(({ id }) => id));
    const added = notes.filter(({ id }) => !had.has(id));
    if (added.length === 0) return;
    const cursorForHistory = this.consumePendingCursor();
    this.withUpdate((root, p) => {
      if (cursorForHistory) this.recordHistoryPresence(p, cursorForHistory);
      const nodes = added.map(buildFootnoteNode);
      if (isTree(root.notes)) root.notes.editBulkByPath([stored.length], [stored.length], nodes);
      else root.notes = new Tree({ type: 'notes', children: nodes });
    });
    currentDoc.footnotes = { ...currentDoc.footnotes, notes: [...stored, ...structuredClone(added)] };
    this.cachedDoc = currentDoc;
    this.dirty = false;
  }

  insertBlock(index: number, block: Block): void {
    const currentDoc = this.getDocument();
    const off = this.bodyTreeOffset(currentDoc);
    const cursorForHistory = this.consumePendingCursor();
    this.withUpdate((root, p) => {
      if (cursorForHistory) {
        this.recordHistoryPresence(p, cursorForHistory);
      }
      const tree = root.content;
      if (!tree || typeof tree.getRootTreeNode !== 'function') return;
      // A body top-level insert, so no table has been entered.
      tree.editByPath([index + off], [index + off], buildBlockNode(block, 0));
    });
    // Update cache in-place
    currentDoc.blocks.splice(index, 0, block);
    this.cachedDoc = currentDoc;
    this.dirty = false;
  }

  insertBlockAfter(siblingBlockId: string, block: Block): void {
    const currentDoc = this.getDocument();
    const { path: siblingPath, region } = this.resolveBlockTreePath(siblingBlockId, currentDoc);

    // Insert position is immediately after the sibling
    const insertPath = [...siblingPath];
    insertPath[insertPath.length - 1] += 1;

    const cursorForHistory = this.consumePendingCursor();
    this.withUpdate((root, p) => {
      if (cursorForHistory) {
        this.recordHistoryPresence(p, cursorForHistory);
      }
      const tree = treeOf(root, region);
      if (!tree || typeof tree.getRootTreeNode !== 'function') return;
      // The insert lands beside the sibling, so it inherits the sibling's
      // nesting depth — a table pasted into a cell 31 tables deep is written
      // at 31, not at 0.
      tree.editByPath(
        insertPath,
        insertPath,
        buildBlockNode(block, this.blockPathNestingDepth(siblingPath, region)),
      );
    });

    // Update cache in-place
    const blocksArray = this.getBlocksArrayForPath(currentDoc, siblingPath, region);
    const localIdx = this.localBlockIndex(currentDoc, siblingPath, region);
    blocksArray.splice(localIdx + 1, 0, block);
    this.cachedDoc = currentDoc;
    this.dirty = false;
  }

  /**
   * Batched sibling insert — the multi-block paste path.
   *
   * Looping `insertBlockAfter()` was quadratic and coarse in three separate
   * ways, all of which this collapses to one:
   *
   * - `getDocument()` clones the whole document (`JSON.parse(JSON.stringify)`)
   *   on every call, so an N-block paste deep-copied the document N times.
   *   Measured at ~63% of a large paste's cost.
   * - Each `doc.update()` is one CRDT change on the wire, so a 1000-block
   *   paste pushed 1000 changes to every peer.
   * - Yorkie counts one `doc.update()` as one undo unit, so that same paste
   *   took 1000 Cmd+Z presses to undo.
   *
   * `editBulkByPath` splices all N nodes in a single tree operation, so the
   * whole batch is one change and one undo unit.
   */
  insertBlocksAfter(siblingBlockId: string, blocks: Block[]): void {
    if (blocks.length === 0) return;
    const currentDoc = this.getDocument();
    const { path: siblingPath, region } = this.resolveBlockTreePath(siblingBlockId, currentDoc);

    const insertPath = [...siblingPath];
    insertPath[insertPath.length - 1] += 1;

    // Same as `insertBlockAfter`: the batch lands beside the sibling, so the
    // sibling's nesting depth is where these blocks start counting.
    const siblingDepth = this.blockPathNestingDepth(siblingPath, region);
    const nodes = blocks.map((b) => buildBlockNode(b, siblingDepth));
    const cursorForHistory = this.consumePendingCursor();
    this.withUpdate((root, p) => {
      if (cursorForHistory) {
        this.recordHistoryPresence(p, cursorForHistory);
      }
      const tree = treeOf(root, region);
      if (!tree || typeof tree.getRootTreeNode !== 'function') return;
      tree.editBulkByPath(insertPath, insertPath, nodes);
    });

    // Update cache in-place
    const blocksArray = this.getBlocksArrayForPath(currentDoc, siblingPath, region);
    const localIdx = this.localBlockIndex(currentDoc, siblingPath, region);
    blocksArray.splice(localIdx + 1, 0, ...blocks);
    this.cachedDoc = currentDoc;
    this.dirty = false;
  }

  deleteBlock(id: string): void {
    const currentDoc = this.getDocument();
    const { path: blockPath, region } = this.resolveBlockTreePath(id, currentDoc);

    const endPath = [...blockPath];
    endPath[endPath.length - 1] += 1;

    const cursorForHistory = this.consumePendingCursor();
    this.withUpdate((root, p) => {
      if (cursorForHistory) {
        this.recordHistoryPresence(p, cursorForHistory);
      }
      const tree = treeOf(root, region);
      if (!tree || typeof tree.getRootTreeNode !== 'function') return;
      tree.editByPath(blockPath, endPath);
    });

    // Update cache in-place
    const blocksArray = this.getBlocksArrayForPath(currentDoc, blockPath, region);
    const localIdx = this.localBlockIndex(currentDoc, blockPath, region);
    blocksArray.splice(localIdx, 1);
    this.cachedDoc = currentDoc;
    this.dirty = false;
  }

  deleteBlockByIndex(index: number): void {
    const currentDoc = this.getDocument();
    const off = this.bodyTreeOffset(currentDoc);
    const cursorForHistory = this.consumePendingCursor();
    this.withUpdate((root, p) => {
      if (cursorForHistory) {
        this.recordHistoryPresence(p, cursorForHistory);
      }
      const tree = root.content;
      if (!tree || typeof tree.getRootTreeNode !== 'function') return;
      tree.editByPath([index + off], [index + off + 1]);
    });
    // Update cache in-place
    currentDoc.blocks.splice(index, 1);
    this.cachedDoc = currentDoc;
    this.dirty = false;
  }

  splitBlock(
    blockId: string,
    offset: number,
    newBlockId: string,
    newBlockType: BlockType,
  ): void {
    const currentDoc = this.getDocument();
    const { path: blockPath, region } = this.resolveBlockTreePath(blockId, currentDoc);
    const block = this.getBlockByRegion(currentDoc, blockPath, region);
    if (isDebug()) {
      console.log(`[DOC] splitBlock blockId=${blockId.slice(0, 6)} offset=${offset} newId=${newBlockId.slice(0, 6)} newType=${newBlockType} path=[${blockPath}] region=${region}`);
      console.log(`[DOC]   cache BEFORE: ${describeBlock(block)}`);
    }

    if (block.type === 'table' || block.type === 'horizontal-rule' || block.type === 'page-break') {
      throw new Error(`splitBlock does not support ${block.type} blocks`);
    }

    // Neither half of a split is ever a table (the guard above), so the depth
    // changes nothing here — passed anyway so no `buildBlockNode` call site in
    // this file restarts the counter at 0 by omission.
    const blockDepth = this.blockPathNestingDepth(blockPath, region);

    // Splitting a bulleted heading at offset 0 moves the remembered level onto
    // the block that takes the heading text, so the attribute has to move in
    // the tree too (`applySplitBlock` moves it in the cache below).
    const movesHeadingMemory = splitMovesHeadingMemory(block, offset, newBlockType);

    const cursorForHistory = this.consumePendingCursor();
    this.withUpdate((root, p) => {
      if (cursorForHistory) {
        this.recordHistoryPresence(p, { blockId: newBlockId, offset: 0 });
      }
      const tree = treeOf(root, region);
      if (!tree || typeof tree.getRootTreeNode !== 'function') return;

      if (movesHeadingMemory) {
        const endPath = [...blockPath];
        endPath[endPath.length - 1] += 1;
        tree.removeStyleByPath(blockPath, endPath, ['headingLevel']);
      }

      const treeRoot = tree.getRootTreeNode();
      const blockNode = this.getTreeBlockNode(treeRoot, blockPath);
      const el = blockNode as ElementNode;
      const hasInlineChildren = (el.children ?? []).some(
        (c) => c.type === 'inline',
      );

      const afterPath = [...blockPath];
      afterPath[afterPath.length - 1] += 1;

      if (!hasInlineChildren) {
        // Block has no inline children — can't use CRDT split.
        // Ensure the current block has an inline, then insert a new block.
        tree.editByPath(
          [...blockPath, 0],
          [...blockPath, 0],
          buildInlineNode({ text: '', style: {} }),
        );
        const afterAttrs: Record<string, string> = {
          id: newBlockId,
          type: newBlockType,
          ...serializeBlockStyle(withoutSectionMark(block.style)),
        };
        if (newBlockType === 'list-item' && block.listKind !== undefined) {
          afterAttrs.listKind = block.listKind;
          if (block.listLevel !== undefined) {
            afterAttrs.listLevel = String(block.listLevel);
          }
        }
        if (
          (newBlockType === 'heading' || movesHeadingMemory) &&
          block.headingLevel !== undefined
        ) {
          afterAttrs.headingLevel = String(block.headingLevel);
        }
        tree.editByPath(afterPath, afterPath, buildBlockNode({
          id: newBlockId,
          type: newBlockType,
          inlines: [{ text: '', style: {} }],
          style: withoutSectionMark(block.style),
          marker: block.marker,
        }, blockDepth));
        tree.styleByPath(afterPath, afterAttrs);
      } else {
        // Manual two-step split (avoids splitLevel=2 which breaks undo/redo):
        // Step 1: Delete "after" content from the original block
        // Step 2: Insert a new block with that content
        const { inlineIndex, charOffset } = this.resolveBlockNodeOffsetForSplit(blockNode, offset);
        const inlineChildren = (el.children ?? []).filter(
          (c): c is ElementNode => c.type === 'inline',
        );

        // Build the "after" inlines from the tree data
        const afterInlines: Inline[] = [];
        for (let i = inlineIndex; i < inlineChildren.length; i++) {
          const inl = inlineChildren[i];
          const text = (inl.children ?? [])
            .filter((c): c is { type: 'text'; value: string } => c.type === 'text')
            .map((c) => c.value)
            .join('');
          const style = parseInlineStyle(inl.attributes as Record<string, string> | undefined);
          if (i === inlineIndex) {
            // Only the portion after charOffset
            const afterText = text.slice(charOffset);
            if (afterText.length > 0) {
              afterInlines.push({ text: afterText, style });
            } else if (i === inlineChildren.length - 1) {
              // Empty trailing inline at split point: drop the object's style so
              // the new block does not render a ghost duplicate of the image
              // (mirrors getSplitPointStyle on the cache path).
              afterInlines.push({ text: '', style: besideStyle(style) });
            }
          } else {
            afterInlines.push({ text, style });
          }
        }
        if (afterInlines.length === 0) {
          afterInlines.push({ text: '', style: {} });
        }

        // Step 1: Delete text from split point to end of block.
        const lastInlineIdx = inlineChildren.length - 1;
        const lastText = (inlineChildren[lastInlineIdx].children ?? [])
          .filter((c): c is { type: 'text'; value: string } => c.type === 'text')
          .reduce((sum, t) => sum + t.value.length, 0);

        if (inlineIndex === 0 && charOffset === 0) {
          // Split at start: delete all inlines, then add empty one
          tree.editByPath([...blockPath, 0], [...blockPath, inlineChildren.length]);
          tree.editByPath([...blockPath, 0], [...blockPath, 0], buildInlineNode({ text: '', style: {} }));
        } else if (charOffset === 0) {
          // Split at inline boundary: delete from inlineIndex to end
          tree.editByPath([...blockPath, inlineIndex], [...blockPath, inlineChildren.length]);
        } else {
          // Split mid-inline: delete text after charOffset, then remove subsequent inlines
          tree.editByPath(
            [...blockPath, inlineIndex, charOffset],
            [...blockPath, lastInlineIdx, lastText],
          );
          // Remove any now-empty inlines after the split inline
          const updatedBlockNode = this.getTreeBlockNode(tree.getRootTreeNode(), blockPath) as ElementNode;
          const updatedInlines = (updatedBlockNode.children ?? []).filter((c) => c.type === 'inline') as ElementNode[];
          for (let i = updatedInlines.length - 1; i > inlineIndex && updatedInlines.length > 1; i--) {
            const tLen = (updatedInlines[i].children ?? [])
              .filter((c): c is { type: 'text'; value: string } => c.type === 'text')
              .reduce((sum, t) => sum + t.value.length, 0);
            if (tLen === 0) {
              tree.editByPath([...blockPath, i], [...blockPath, i + 1]);
            }
          }
        }

        // Step 2: Insert new block with the "after" content
        tree.editByPath(afterPath, afterPath, buildBlockNode({
          id: newBlockId,
          type: newBlockType,
          inlines: afterInlines,
          style: withoutSectionMark(block.style),
          marker: block.marker,
          ...(newBlockType === 'list-item' && block.listKind !== undefined
            ? { listKind: block.listKind, listLevel: block.listLevel }
            : {}),
          ...((newBlockType === 'heading' || movesHeadingMemory) &&
          block.headingLevel !== undefined
            ? { headingLevel: block.headingLevel }
            : {}),
        }, blockDepth));
      }
    });

    // Update cache in-place using the pure-function result
    const [before, after] = applySplitBlock(block, offset, newBlockId, newBlockType);
    const blocksArray = this.getBlocksArrayForPath(currentDoc, blockPath, region);
    const localIdx = this.localBlockIndex(currentDoc, blockPath, region);
    blocksArray[localIdx] = before;
    blocksArray.splice(localIdx + 1, 0, after);
    this.cachedDoc = currentDoc;
    this.dirty = false;
    if (isDebug()) {
      console.log(`[DOC]   cache AFTER:  before=${describeBlock(before)} after=${describeBlock(after)}`);
      this.logTreeState('splitBlock', blockPath, region);
    }
  }

  mergeBlock(blockId: string, nextBlockId: string): void {
    if (blockId === nextBlockId) throw new Error('Cannot merge a block with itself');
    const currentDoc = this.getDocument();
    const { path: blockPath, region } = this.resolveBlockTreePath(blockId, currentDoc);
    const { path: nextPath, region: nextRegion } = this.resolveBlockTreePath(nextBlockId, currentDoc);

    if (region !== nextRegion || (region === 'notes' && blockPath[0] !== nextPath[0])) throw new Error('Cannot merge blocks across regions');

    const firstBlock = this.getBlockByRegion(currentDoc, blockPath, region);
    const nextBlock = this.getBlockByRegion(currentDoc, nextPath, nextRegion);
    if (isDebug()) {
      console.log(`[DOC] mergeBlock first=${blockId.slice(0, 6)} next=${nextBlockId.slice(0, 6)} path=[${blockPath}] nextPath=[${nextPath}] region=${region}`);
      console.log(`[DOC]   cache BEFORE first: ${describeBlock(firstBlock)}`);
      console.log(`[DOC]   cache BEFORE next:  ${describeBlock(nextBlock)}`);
    }

    // Verify blocks are adjacent (last path segment differs by 1)
    const blockLastIdx = blockPath[blockPath.length - 1];
    const nextLastIdx = nextPath[nextPath.length - 1];
    if (nextLastIdx !== blockLastIdx + 1) {
      throw new Error('Blocks to merge must be adjacent and in order');
    }

    // An emptied bulleted heading absorbing the next block's text no longer
    // holds the heading it remembers, so the attribute has to leave the tree
    // as well as the cache (`applyMergeBlocks` drops it there).
    const dropHeadingMemory = mergeDropsHeadingMemory(firstBlock);

    const cursorForHistory = this.consumePendingCursor();
    this.withUpdate((root, p) => {
      if (cursorForHistory) {
        const mergeOffset = firstBlock.inlines.reduce((sum, i) => sum + i.text.length, 0);
        this.recordHistoryPresence(p, { blockId, offset: mergeOffset });
      }
      const tree = treeOf(root, region);
      if (!tree || typeof tree.getRootTreeNode !== 'function') return;
      if (dropHeadingMemory) {
        const endPath = [...blockPath];
        endPath[endPath.length - 1] += 1;
        tree.removeStyleByPath(blockPath, endPath, ['headingLevel']);
      }
      // Read inline count from the actual tree, not the cache, because
      // previous split/merge operations can leave the tree with a different
      // number of inline nodes than the cache (e.g. split fragments).
      const treeRoot = tree.getRootTreeNode();
      const blockNode = this.getTreeBlockNode(treeRoot, blockPath) as ElementNode;
      const nextBlockNode = this.getTreeBlockNode(treeRoot, nextPath) as ElementNode;
      const treeInlineCount = (blockNode.children ?? []).filter(
        (c) => c.type === 'inline',
      ).length;

      // Workaround for yorkie-js-sdk Phase 3 Range Narrowing bug:
      // A single cross-boundary editByPath fails on blocks created by
      // splitLevel>=2 because the insNextID chain causes the collection
      // range to be narrowed to empty. Instead, decompose into two
      // same-parent operations: (1) delete the next block, (2) insert
      // its inline children at the end of the first block.
      const parentPath = blockPath.slice(0, -1);
      const inlineChildren = (nextBlockNode.children ?? []).filter(
        (c): c is ElementNode => c.type === 'inline',
      );

      // Step 1: Delete the next block element (same-parent edit).
      tree.editByPath(nextPath, [...parentPath, nextLastIdx + 1]);

      // Step 2: Insert the next block's inlines at the end of the first
      // block. Deep-clone nodes so Yorkie creates fresh CRDT nodes.
      if (inlineChildren.length > 0) {
        const cloned = inlineChildren.map((n) =>
          JSON.parse(JSON.stringify(n)) as TreeNode,
        );
        tree.editBulkByPath(
          [...blockPath, treeInlineCount],
          [...blockPath, treeInlineCount],
          cloned,
        );
      }
    });

    const merged = applyMergeBlocks(firstBlock, nextBlock);

    // Update cache in-place
    const blocksArray = this.getBlocksArrayForPath(currentDoc, blockPath, region);
    const localIdx = this.localBlockIndex(currentDoc, blockPath, region);
    const nextLocalIdx = this.localBlockIndex(currentDoc, nextPath, nextRegion);
    blocksArray[localIdx] = merged;
    blocksArray.splice(nextLocalIdx, 1);
    this.cachedDoc = currentDoc;
    this.dirty = false;
    if (isDebug()) {
      console.log(`[DOC]   cache AFTER:  ${describeBlock(merged)}`);
      this.logTreeState('mergeBlock', blockPath, region);
    }
  }

  // -----------------------------------------------------------------------
  // Table granular updates
  // -----------------------------------------------------------------------

  /**
   * Resolve a table block's tree path. A table is just a block, so this
   * delegates to the region-aware `resolveBlockTreePath`, which covers body,
   * header, and footer (and nested tables). Returns:
   * - Body top-level table:    `[treeIdx]`
   * - Header top-level table:  `[0, blockIdx]`
   * - Footer top-level table:  `[footerTreeIdx, blockIdx]`
   * - Nested table:            `[...regionPrefix, rowIdx, cellIdx, blockIdx, ...]`
   */
  private resolveTableTreePath(tableBlockId: string): { path: number[]; region: DocRegion } {
    return this.resolveBlockTreePath(tableBlockId, this.getDocument());
  }

  /**
   * The table's tree path plus the depth its *rows* are written at.
   *
   * The row/cell writers below build subtrees of their own, so they need the
   * same counter `buildBlockNode` keeps or a nested table inside the row or
   * cell they write would restart it at 0 and sail past
   * `MAX_TABLE_NESTING_DEPTH`. A table block at depth `d` has its rows at
   * `d + 1`, exactly as `buildBlockNode` recurses.
   */
  private resolveTableRowDepth(tableBlockId: string): {
    path: number[];
    region: DocRegion;
    rowDepth: number;
    doc: Document;
  } {
    const doc = this.getDocument();
    const { path, region } = this.resolveBlockTreePath(tableBlockId, doc);
    return { path, region, rowDepth: this.blockPathNestingDepth(path, region) + 1, doc };
  }

  /**
   * Whether the table at `rowDepth` is one whose rows no reader ever
   * materializes — its block sits at or past `MAX_TABLE_NESTING_DEPTH`, so
   * `treeNodeToBlock` hands it back as `rows: []`.
   *
   * The row/cell writers below are the two paths that add rows to a table
   * *without* going through `buildBlockNode`, which truncates at the cap. Past
   * it they would write rows straight into the CRDT that every reader —
   * including the one that asked for the insert, working from a `rows: []`
   * model — then declines to read: content nobody can see, repair, or delete,
   * and which permanently blocks every replacing write over the block that
   * holds it. So they decline instead, the same direction
   * `Doc.insertTableInCell` takes for the interactive producer.
   *
   * A table block at depth `d` has its rows at `d + 1`, so the block is past
   * the cap exactly when `rowDepth > MAX_TABLE_NESTING_DEPTH`.
   */
  private isPastReadableNesting(rowDepth: number): boolean {
    return rowDepth > MAX_TABLE_NESTING_DEPTH;
  }

  /** Returns body array index and tree-adjusted index for a table block. */
  private findTableIndex(tableBlockId: string): { bodyIdx: number; treeIdx: number } {
    const { path } = this.resolveTableTreePath(tableBlockId);
    if (path.length === 1) {
      const currentDoc = this.getDocument();
      return { bodyIdx: path[0] - this.bodyTreeOffset(currentDoc), treeIdx: path[0] };
    }
    throw new Error(
      `Cannot use findTableIndex for nested table ${tableBlockId}; use resolveTableTreePath instead`,
    );
  }

  /**
   * Resolve the table Block from the cached document using the tree path
   * returned by resolveTableTreePath(). Region-aware: the path of a table in a
   * header or footer starts `[regionTreeIndex, blockIdx]`, and a body table path starts `[treeIdx]` (= bodyArrayIdx +
   * bodyTreeOffset). Nested tables append [rowIdx, colIdx, blockIdx] triplets.
   */
  private resolveTableBlock(treePath: number[], region: DocRegion, doc: Document): Block {
    const { blocks, topIndex } = this.getRegionBlocks(doc, treePath, region);
    let block = blocks[topIndex];
    const nestedStart = region === 'body' ? 1 : 2;
    // Walk deeper for nested tables: [rowIdx, colIdx, blockIdx] triplets.
    for (let i = nestedStart; i < treePath.length; i += 3) {
      const r = treePath[i];
      const c = treePath[i + 1];
      const b = treePath[i + 2];
      block = block.tableData!.rows[r].cells[c].blocks[b];
    }
    return block;
  }

  insertTableRow(tableBlockId: string, atIndex: number, row: TableRow): void {
    const { path: tablePath, region, rowDepth } = this.resolveTableRowDepth(tableBlockId);
    if (this.isPastReadableNesting(rowDepth)) {
      warnDeclinedTruncatedRowsWrite(`insertTableRow(${tableBlockId})`);
      return;
    }
    const rowNode = buildRowNode(row, rowDepth);
    const cursorForHistory = this.consumePendingCursor();
    this.withUpdate((root, p) => {
      if (cursorForHistory) {
        this.recordHistoryPresence(p, cursorForHistory);
      }
      treeOf(root, region).editByPath([...tablePath, atIndex], [...tablePath, atIndex], rowNode);
    });
    const currentDoc = this.getDocument();
    const block = this.resolveTableBlock(tablePath, region, currentDoc);
    block.tableData!.rows.splice(atIndex, 0, row);
    this.cachedDoc = currentDoc;
    this.dirty = false;
  }

  deleteTableRow(tableBlockId: string, rowIndex: number): void {
    const { path: tablePath, region } = this.resolveTableTreePath(tableBlockId);
    const cursorForHistory = this.consumePendingCursor();
    this.withUpdate((root, p) => {
      if (cursorForHistory) {
        this.recordHistoryPresence(p, cursorForHistory);
      }
      treeOf(root, region).editByPath([...tablePath, rowIndex], [...tablePath, rowIndex + 1]);
    });
    const currentDoc = this.getDocument();
    const block = this.resolveTableBlock(tablePath, region, currentDoc);
    block.tableData!.rows.splice(rowIndex, 1);
    this.cachedDoc = currentDoc;
    this.dirty = false;
  }

  insertTableColumn(tableBlockId: string, atIndex: number, cells: TableCell[]): void {
    const { path: tablePath, region, rowDepth } = this.resolveTableRowDepth(tableBlockId);
    if (this.isPastReadableNesting(rowDepth)) {
      warnDeclinedTruncatedRowsWrite(`insertTableColumn(${tableBlockId})`);
      return;
    }
    const cursorForHistory = this.consumePendingCursor();
    this.withUpdate((root, p) => {
      if (cursorForHistory) {
        this.recordHistoryPresence(p, cursorForHistory);
      }
      const tree = treeOf(root, region);
      for (let r = 0; r < cells.length; r++) {
        tree.editByPath(
          [...tablePath, r, atIndex],
          [...tablePath, r, atIndex],
          buildCellNode(cells[r], rowDepth),
        );
      }
    });
    const currentDoc = this.getDocument();
    const block = this.resolveTableBlock(tablePath, region, currentDoc);
    const td = block.tableData!;
    td.rows.forEach((row, i) => {
      row.cells.splice(atIndex, 0, cells[i]);
    });
    this.cachedDoc = currentDoc;
    this.dirty = false;
  }

  deleteTableColumn(tableBlockId: string, colIndex: number): void {
    const { path: tablePath, region } = this.resolveTableTreePath(tableBlockId);
    const currentDoc = this.getDocument();
    const block = this.resolveTableBlock(tablePath, region, currentDoc);
    const rowCount = block.tableData!.rows.length;
    const cursorForHistory = this.consumePendingCursor();
    this.withUpdate((root, p) => {
      if (cursorForHistory) {
        this.recordHistoryPresence(p, cursorForHistory);
      }
      const tree = treeOf(root, region);
      for (let r = 0; r < rowCount; r++) {
        tree.editByPath([...tablePath, r, colIndex], [...tablePath, r, colIndex + 1]);
      }
    });
    block.tableData!.rows.forEach((row) => {
      row.cells.splice(colIndex, 1);
    });
    this.cachedDoc = currentDoc;
    this.dirty = false;
  }

  updateTableCell(
    tableBlockId: string, rowIndex: number, colIndex: number, cell: TableCell,
  ): void {
    const {
      path: tablePath,
      region,
      rowDepth,
      doc: docBeforeWrite,
    } = this.resolveTableRowDepth(tableBlockId);
    // Replaces the cell node whole, so it carries the same refusal
    // `updateBlock` does: the cell's old contents may include a table this
    // reader truncated, and the replacement would delete its rows. Keyed on
    // the cell being *replaced* — a writer that swaps those contents for a
    // plain paragraph (the cell-rectangle delete) carries no table at the cap
    // itself and would otherwise walk straight past the gate.
    const replaced = this.resolveTableBlock(tablePath, region, docBeforeWrite)
      .tableData?.rows[rowIndex]?.cells[colIndex];
    if (
      replaced &&
      hasTableAtNestingCap(replaced.blocks, rowDepth) &&
      this.replacesTruncatedRows([...tablePath, rowIndex, colIndex], rowDepth, region)
    ) {
      warnDeclinedTruncatedRowsWrite(
        `updateTableCell(${tableBlockId}, ${rowIndex}, ${colIndex})`,
      );
      return;
    }
    const cellNode = buildCellNode(cell, rowDepth);
    const cursorForHistory = this.consumePendingCursor();
    this.withUpdate((root, p) => {
      if (cursorForHistory) {
        this.recordHistoryPresence(p, cursorForHistory);
      }
      treeOf(root, region).editByPath(
        [...tablePath, rowIndex, colIndex],
        [...tablePath, rowIndex, colIndex + 1],
        cellNode,
      );
    });
    const currentDoc = this.getDocument();
    const block = this.resolveTableBlock(tablePath, region, currentDoc);
    block.tableData!.rows[rowIndex].cells[colIndex] = cell;
    this.cachedDoc = currentDoc;
    this.dirty = false;
  }

  applyCellStyle(
    tableBlockId: string, rowIndex: number, colIndex: number,
    style: Partial<CellStyle>,
  ): void {
    const { path: tablePath, region } = this.resolveTableTreePath(tableBlockId);
    const currentDoc = this.getDocument();
    const block = this.resolveTableBlock(tablePath, region, currentDoc);
    const cell = block.tableData!.rows[rowIndex].cells[colIndex];
    // `styleByPath` only merges, so a key cleared by passing it explicitly
    // as `undefined` (the "No fill" reset of issue #728) is dropped by
    // `serializeCellStyleKeys` and the stale attribute survives on the node.
    // Remove those keys the same way the inline-style path does.
    // `normalizeCellStyleClears` folds the picker's `''` sentinel into that
    // same explicitly-undefined form first, so both spellings of "clear"
    // take the one removal path (issue #793).
    const clearedStyle = normalizeCellStyleClears(style);
    const removeAttrs = removedCellStyleAttrs(clearedStyle);
    const merged: CellStyle = { ...cell.style, ...clearedStyle };
    // Keep the local cache in step with the node: an explicitly-undefined key
    // would otherwise survive the spread as a present-but-undefined property.
    for (const key of removeAttrs) delete merged[key as keyof CellStyle];

    // Write only the keys this edit names. Attributes resolve last-writer-wins
    // per key, so re-sending the cell's other styles or its spans would undo a
    // peer's concurrent change to them (e.g. bring back a removed `colSpan`).
    const attrs = serializeCellStyleKeys(clearedStyle);

    const cursorForHistory = this.consumePendingCursor();
    this.withUpdate((root, p) => {
      if (cursorForHistory) {
        this.recordHistoryPresence(p, cursorForHistory);
      }
      const tree = treeOf(root, region);
      if (!tree || typeof tree.getRootTreeNode !== 'function') return;
      const cellPath = [...tablePath, rowIndex, colIndex];
      // A clear-only edit serializes to nothing; don't spend an op setting an
      // empty attribute map. `applyCellSpan` guards the same call.
      if (Object.keys(attrs).length > 0) {
        tree.styleByPath(cellPath, attrs);
      }
      // Node-scoped: a path range would also strip the highlight of every
      // inline in the cell and the fill of every nested-table cell inside it.
      removeNodeStyle(tree, cellPath, removeAttrs);
    });

    // Update cache after Yorkie update succeeds
    cell.style = merged;

    this.cachedDoc = currentDoc;
    this.dirty = false;
  }

  applyCellSpan(
    tableBlockId: string, rowIndex: number, colIndex: number,
    span: { colSpan?: number; rowSpan?: number },
  ): void {
    const { path: tablePath, region } = this.resolveTableTreePath(tableBlockId);
    const currentDoc = this.getDocument();
    const block = this.resolveTableBlock(tablePath, region, currentDoc);
    const cell = block.tableData!.rows[rowIndex].cells[colIndex];

    const cellPath = [...tablePath, rowIndex, colIndex];
    const attrsToSet: Record<string, string> = {};
    const attrsToRemove: string[] = [];

    if (span.colSpan !== undefined) {
      if (span.colSpan !== 1) {
        attrsToSet.colSpan = String(span.colSpan);
      } else {
        attrsToRemove.push('colSpan');
      }
    }
    if (span.rowSpan !== undefined) {
      if (span.rowSpan !== 1) {
        attrsToSet.rowSpan = String(span.rowSpan);
      } else {
        attrsToRemove.push('rowSpan');
      }
    }

    const cursorForHistory = this.consumePendingCursor();
    this.withUpdate((root, p) => {
      if (cursorForHistory) {
        this.recordHistoryPresence(p, cursorForHistory);
      }
      const tree = treeOf(root, region);
      if (!tree || typeof tree.getRootTreeNode !== 'function') return;
      if (Object.keys(attrsToSet).length > 0) {
        tree.styleByPath(cellPath, attrsToSet);
      }
      // Node-scoped: a path range would drop `colSpan`/`rowSpan` from every
      // nested-table cell inside this one too.
      removeNodeStyle(tree, cellPath, attrsToRemove);
    });

    // Update cache after Yorkie update succeeds
    if (span.colSpan !== undefined) {
      cell.colSpan = span.colSpan === 1 ? undefined : span.colSpan;
    }
    if (span.rowSpan !== undefined) {
      cell.rowSpan = span.rowSpan === 1 ? undefined : span.rowSpan;
    }

    this.cachedDoc = currentDoc;
    this.dirty = false;
  }

  updateTableAttrs(tableBlockId: string, attrs: { cols: number[]; rowHeights?: (number | undefined)[] }): void {
    const { path: tablePath, region } = this.resolveTableTreePath(tableBlockId);
    const currentDoc = this.getDocument();
    const block = this.resolveTableBlock(tablePath, region, currentDoc);
    block.tableData!.columnWidths = attrs.cols;
    if (attrs.rowHeights !== undefined) {
      block.tableData!.rowHeights = attrs.rowHeights;
    }

    // styleByPath merges attributes — it never removes existing keys.
    // No call site currently transitions rowHeights from set → unset,
    // so removeStyleByPath is not needed here. If that changes, add:
    //   tree.removeStyleByPath(tablePath, endPath, ['rowHeights']);
    const nodeAttrs = serializeTableAttrs(attrs.cols, attrs.rowHeights);

    const cursorForHistory = this.consumePendingCursor();
    this.withUpdate((root, p) => {
      if (cursorForHistory) {
        this.recordHistoryPresence(p, cursorForHistory);
      }
      const tree = treeOf(root, region);
      if (!tree || typeof tree.getRootTreeNode !== 'function') return;
      tree.styleByPath(tablePath, nodeAttrs);
    });

    this.cachedDoc = currentDoc;
    this.dirty = false;
  }

  setPageSetup(setup: PageSetup): void {
    this.withUpdate((root) => {
      root.pageSetup = {
        paperSize: { ...setup.paperSize },
        orientation: setup.orientation,
        margins: { ...setup.margins },
      };
    });
    this.dirty = true;
    this.cachedDoc = null;
  }

  setDocStyles(styles: DocStyles): void {
    // Re-materialize spacing across every styled block (one undo unit) so
    // "Use my default styles" applies paragraph spacing too — inline defaults
    // reflow lazily, but block spacing is materialized.
    this.writeStylesAndRematerialize(styles ?? {}, undefined);
  }

  updateStyleDefinition(styleId: StyleId, def: NamedStyleDef): void {
    const next: DocStyles = { ...this.readDocStyles(), [styleId]: def };
    this.writeStylesAndRematerialize(next, styleId);
  }

  resetStyle(styleId: StyleId): void {
    const next: DocStyles = { ...this.readDocStyles() };
    delete next[styleId];
    this.writeStylesAndRematerialize(next, styleId);
  }

  resetAllStyles(): void {
    this.writeStylesAndRematerialize({}, undefined);
  }

  /**
   * Persist the registry and re-materialize block spacing onto every affected
   * block — body, header/footer, and table cells (recursively) — in a single
   * `doc.update` so the whole change is one undo unit. Pass `styleId` to limit
   * re-materialization to one style; omit it to re-materialize every styled
   * block ("Reset all"). Mirrors `rematerializeDocSpacing` in the model so the
   * Mem and Yorkie stores agree on which blocks are touched.
   */
  private writeStylesAndRematerialize(next: DocStyles, styleId: StyleId | undefined): void {
    const currentDoc = this.getDocument();
    const edits: Array<{ path: number[]; region: DocRegion; attrs: Record<string, string> }> = [];
    const collect = (blocks: Block[]) => {
      for (const block of blocks) {
        if (!styleId || blockStyleId(block) === styleId) {
          const merged = normalizeBlockStyle(
            materializeBlockSpacing(block, next, { keepAuthoredLeading: true }),
          );
          const { path, region } = this.resolveBlockTreePath(block.id, currentDoc);
          edits.push({ path, region, attrs: serializeBlockStyle(merged) });
          block.style = merged;
        }
        if (block.tableData) {
          for (const row of block.tableData.rows) {
            for (const cell of row.cells) {
              collect(cell.blocks);
            }
          }
        }
      }
    };
    for (const blocks of blockListsOf(currentDoc)) collect(blocks);

    this.withUpdate((root) => {
      root.stylesJson = JSON.stringify(next);
      if (isTree(root.content)) {
        for (const { path, region, attrs } of edits) treeOf(root, region).styleByPath(path, attrs);
      }
    });

    currentDoc.styles = Object.keys(next).length > 0 ? next : undefined;
    this.cachedDoc = currentDoc;
    this.dirty = false;
  }

  // -----------------------------------------------------------------------
  // Batch + Undo / Redo (Yorkie-native via doc.history)
  // -----------------------------------------------------------------------

  /**
   * Run `fn` against the batch's ambient root when a top-level `batch()` is
   * open, otherwise open a standalone `doc.update`. **Every** write in this
   * class goes through this instead of calling `this.doc.update` directly.
   *
   * That is not a style preference: a `doc.update` nested inside another
   * one builds a second `ChangeContext` and pushes its change while the
   * outer one is still open, which splits the batch's undo unit and clears
   * the SDK's `isUpdating` flag early. Reads have the mirror-image rule and
   * their own seam, {@link readRoot}: inside a batch they read the ambient
   * root too, so a batched read observes the batch's own writes without
   * depending on how `getRoot()` happens to build its proxy.
   */
  private withUpdate(
    fn: (root: YorkieDocsRoot, p: DocsPresenceProxy) => void,
  ): void {
    if (this.activeRoot) {
      fn(this.activeRoot, this.activePresence!);
    } else {
      this.doc.update((root, p) => fn(root, p));
    }
  }

  batch(fn: () => void): void {
    // Nested batch: we are already inside the ambient `doc.update`, so just
    // run the body. Opening a second update would split the work into two
    // undo units and break "one batch = one undo unit".
    //
    // Keyed on `activeRoot` — the same sentinel `withUpdate` reads — so the
    // two can never disagree. A separate depth counter would: it would still
    // read "in a batch" during the SDK's post-updater work (change push and
    // the synchronous `local-change` publish), which runs after the ambient
    // root is gone, and a subscriber that re-entered `batch()` there would
    // take this fast path with no root and get one undo unit per write.
    if (this.activeRoot) {
      fn();
      return;
    }
    let committed = false;
    try {
      // ONE doc.update for the whole batch → one Yorkie change → one
      // `doc.history` entry. Writes run against `activeRoot` via
      // `withUpdate`; presence writes fold into `activePresence`.
      this.doc.update((root, p) => {
        this.activeRoot = root;
        this.activePresence = p;
        try {
          fn();
        } finally {
          this.activeRoot = null;
          this.activePresence = null;
        }
      });
      committed = true;
    } finally {
      // A throw rolls the whole update back (Yorkie discards the clone), so
      // the optimistic cache each write left behind describes state that
      // never landed. On the happy path the writes kept it current.
      if (!committed) {
        this.dirty = true;
        this.cachedDoc = null;
        // The writes the held caret described never landed, so publishing it
        // would point peers at a position this replica does not hold either.
        this.deferredCursorPublish = null;
      }
    }
    // Outside the `doc.update` now: replay the live-caret publish the batch
    // held back, so a typing keystroke still broadcasts its caret.
    this.flushDeferredCursorPublish();
  }

  snapshot(): void {
    // Yorkie tracks undo units via doc.update() — no-op. Grouping several
    // writes into one undo unit is `batch()`.
  }

  undo(): void {
    if (!this.canUndo()) return;
    this.doc.history.undo();
    this.dirty = true;
    this.cachedDoc = null;
  }

  redo(): void {
    if (!this.canRedo()) return;
    this.doc.history.redo();
    this.dirty = true;
    this.cachedDoc = null;
  }

  canUndo(): boolean {
    if (!this.doc.history.canUndo()) return false;
    if (this.undoFloorMark === null && this.undoFloorDepth === 0) return true;
    const stack = this.doc.getUndoStackForTest();
    if (this.undoFloorIdentityUsable && this.undoFloorMark !== null) {
      // Where the floor is *now*, not how deep it was when it was recorded:
      // Yorkie drops the oldest entry once the stack is full, so the floor
      // sinks toward index 0 as edits accumulate.
      const index = stack.lastIndexOf(this.undoFloorMark);
      if (index >= 0) {
        // Cache it, so the depth fallback below is never staler than the
        // last time the floor was actually seen.
        this.undoFloorDepth = index + 1;
        return stack.length > index + 1;
      }
      // Gone. Three ways that can happen, and only one of them is a floor
      // that still exists:
      //
      //  - `pushUndo` `shift()`ed it off the bottom, which needs a stack at
      //    the cap. The entries below the floor no longer exist either, so
      //    there is nothing left to undo *past* — the branch below.
      //  - `History.clearHistory()` emptied the stack (a snapshot, or an
      //    `initialRoot` attach). Same conclusion, and the stack is short, so
      //    it falls through to the depth instead. Over-restrictive by the
      //    load-time prefix, never destructive.
      //  - It was popped by an undo — which `canUndo()` itself prevents for
      //    the floor entry, since it only ever answers true with at least one
      //    entry above it.
      //
      // What is NOT on that list is the SDK rebuilding an entry in place.
      // Entries are the `undoOps` arrays `pushUndo` stores by reference and
      // `getUndoStackForTest()` hands back live (proven at mark time, see
      // `undoFloorIdentityUsable`); `reconcileCreatedAt` / `reconcileTextEdit`
      // mutate the *operations* inside an entry but never replace the entry
      // itself, and `redo()` builds a new array only for the entry it is
      // re-pushing. So a found-then-missing mark means the floor is gone,
      // which is why the cap test below is a safe latch rather than a guess.
      if (stack.length >= YORKIE_MAX_UNDO_DEPTH) {
        // Dropped for good. Latch it — the next call sees a shorter stack (an
        // undo popped one) and would otherwise fall to the stale depth and
        // start refusing reachable undos again (#1045).
        this.undoFloorMark = null;
        this.undoFloorDepth = 0;
        this.undoFloorIdentityUsable = false;
        return true;
      }
      // Cleared, then, or an SDK that broke one of the assumptions above.
      // Fall through to the depth, which is the pre-#1045 behaviour:
      // over-restrictive at worst, never destructive.
    }
    return stack.length > this.undoFloorDepth;
  }

  canRedo(): boolean {
    return this.doc.history.canRedo();
  }

  // -----------------------------------------------------------------------
  // Internal: write a full document to the Yorkie tree
  // -----------------------------------------------------------------------

  /**
   * Replace the entire tree content with the given document.
   * This deletes all existing blocks and inserts new ones.
   *
   * Refuses a document that reached the read cap. Every caller here hands over
   * a model that came out of `getDocument()` (`setRegion` on the
   * treeless path) or out of an importer, and the reader truncates a table
   * nested at `MAX_TABLE_NESTING_DEPTH` to no rows. Rewriting the whole tree
   * from that model would push the truncation into the CRDT, where it is no
   * longer this reader declining to descend but a *deletion* of rows a peer
   * wrote, replicated to everyone. Nothing legitimate reaches 32 levels of
   * nested tables, so the header edit is refused instead — the one thing lost
   * is the edit, not the document.
   */
  /** Make the notes and their format those of `document`. */
  private writeNotes(root: YorkieDocsRoot, { footnotes }: Document): void {
    const nodes = (footnotes?.notes ?? []).map(buildFootnoteNode);
    if (isTree(root.notes)) {
      const count = ((root.notes.getRootTreeNode() as ElementNode).children ?? []).length;
      if (count > 0) root.notes.editByPath([0], [count]);
      if (nodes.length > 0) root.notes.editBulkByPath([0], [0], nodes);
    } else {
      root.notes = new Tree({ type: 'notes', children: nodes });
    }
    const format = serializeFootnoteFormat(footnotes);
    if (format) root.notesFormat = format;
    else if (root.notesFormat !== undefined) delete root.notesFormat;
  }

  private writeFullDocument(document: Document): void {
    if (blockListsOf(document).some((blocks) => hasTableAtNestingCap(blocks))) {
      throw truncatedRowsError();
    }
    this.withUpdate((root) => {
      const tree = root.content;

      // Build the full list of children: header?, block*, the other regions
      const buildTreeChildren = (): ElementNode[] => {
        const children = document.blocks.map((b) => buildBlockNode(b, 0));
        // In tree order, so each index is final when its region goes in.
        for (const [key, region] of regionsOf(document)) {
          children.splice(regionTreeIndex(document, key), 0, buildRegionNode(key, region));
        }
        return children;
      };

      // Named-style registry (a JSON string outside the tree) — written in
      // every full-document path, including the treeless initial-load branch
      // below, so a styled document isn't silently dropped on first write.
      const writeStylesJson = (): void => {
        if (document.styles && Object.keys(document.styles).length > 0) {
          root.stylesJson = JSON.stringify(document.styles);
        } else if (root.stylesJson !== undefined) {
          delete root.stylesJson;
        }
      };

      this.writeNotes(root, document);

      // If tree isn't a Tree CRDT yet, create one with the document content.
      if (!tree || typeof tree.getRootTreeNode !== 'function') {
        const children = buildTreeChildren();
        root.content = new Tree({
          type: 'doc',
          children: children.length > 0 ? children : [],
        });

        if (document.pageSetup) {
          root.pageSetup = {
            paperSize: { ...document.pageSetup.paperSize },
            orientation: document.pageSetup.orientation,
            margins: { ...document.pageSetup.margins },
          };
        }
        writeStylesJson();
        return;
      }

      const treeRoot = tree.getRootTreeNode() as ElementNode;
      const childCount = (treeRoot.children ?? []).length;

      // Delete all existing children (header, blocks, footer)
      if (childCount > 0) {
        tree.editByPath([0], [childCount]);
      }

      // Insert all new children
      const children = buildTreeChildren();
      if (children.length > 0) {
        tree.editBulkByPath([0], [0], children);
      }

      // Update pageSetup outside the tree
      if (document.pageSetup) {
        root.pageSetup = {
          paperSize: { ...document.pageSetup.paperSize },
          orientation: document.pageSetup.orientation,
          margins: { ...document.pageSetup.margins },
        };
      }

      writeStylesJson();
    });
  }

  /**
   * Save the current cursor position (and, optionally, the active selection
   * range) so the next mutation includes them in Yorkie's undo history.
   * Called by the editor before each mutation.
   *
   * The selection is flushed to presence synchronously here (via
   * `updateCursorPos`) rather than relying on the throttled live cursor
   * publish: Yorkie captures the *current* presence as the reverse of the
   * mutation's `addToHistory` set, so the pre-edit selection must already be
   * in presence when the mutation runs. Without this flush, select-then-
   * immediately-type could record a stale/collapsed selection as the reverse.
   */
  setCursorForHistory(
    pos: DocPosition,
    selection?: DocsSelection | null,
  ): void {
    this.pendingCursorPos = pos;
    this.updateCursorPos(pos, selection ?? null);
  }

  /**
   * Record the caret + selection into Yorkie's undo history for the current
   * mutation. Yorkie reverses BOTH keys to their pre-edit presence values on
   * undo, and re-applies these post-edit values on redo. `selection` is the
   * post-edit selection; it defaults to a concrete collapsed range at the
   * caret (never `undefined`) so `activeSelection` is always a tracked key
   * whose reverse is recorded, and a collapsed range reads as "no selection".
   *
   * `cursor` is a full {@link DocPosition}, affinity included: this write
   * runs on every mutation, so narrowing it to `{blockId, offset}` erased
   * the wrap-boundary reading from presence after each edit — and again
   * from what undo/redo restores.
   */
  private recordHistoryPresence(
    p: { set(presence: Partial<DocsPresence>, option?: { addToHistory?: boolean }): void },
    cursor: DocPosition,
    selection?: DocsSelection | null,
  ): void {
    p.set(
      {
        activeCursorPos: cursor,
        activeSelection: selection ?? { anchor: cursor, focus: cursor },
      },
      { addToHistory: true },
    );
  }

  /**
   * Read the cursor position from Yorkie presence. After undo/redo,
   * this returns the restored cursor position.
   */
  getPresenceCursorPos(): DocPosition | undefined {
    // In attached mode getMyPresence() works, but in offline/test mode
    // the public API returns {}. Fall back to getPresenceForTest() which
    // returns presence regardless of online status.
    const presence = this.doc.getMyPresence();
    const fromPublic = (presence as Record<string, unknown>)?.activeCursorPos as
      | DocPosition
      | undefined;
    if (fromPublic) return fromPublic;

    const actorId = this.doc.getChangeID().getActorID();
    if (actorId) {
      const testPresence = this.doc.getPresenceForTest(actorId);
      return (testPresence as Record<string, unknown>)?.activeCursorPos as
        | DocPosition
        | undefined;
    }
    return undefined;
  }

  /**
   * Read the selection range from Yorkie presence. After undo/redo, this
   * returns the restored selection range (mirrors `getPresenceCursorPos`,
   * including the offline/test fallback).
   */
  getPresenceSelection(): DocsSelection | undefined {
    const presence = this.doc.getMyPresence();
    const fromPublic = (presence as Record<string, unknown>)?.activeSelection as
      | DocsSelection
      | undefined;
    if (fromPublic) return fromPublic;

    const actorId = this.doc.getChangeID().getActorID();
    if (actorId) {
      const testPresence = this.doc.getPresenceForTest(actorId);
      return (testPresence as Record<string, unknown>)?.activeSelection as
        | DocsSelection
        | undefined;
    }
    return undefined;
  }

  /**
   * Consume the pending cursor position, returning it (or null).
   * The caller passes it to `recordHistoryPresence(p, postCursor)` inside
   * the mutation's `doc.update()`, which records caret + selection with
   * `{ addToHistory: true }`. Yorkie saves the pre-mutation presence as the
   * reverse, so undo restores the caret and selection that were active
   * before the edit.
   */
  private consumePendingCursor(): DocPosition | null {
    const cursor = this.pendingCursorPos;
    this.pendingCursorPos = null;
    return cursor;
  }

  /**
   * Update this client's cursor position in Yorkie presence.
   * Called from DocsView when the local cursor moves.
   */
  updateCursorPos(
    pos: DocPosition | null,
    selection?: DocsSelection | null,
  ): void {
    // Skip entirely while a composition is in progress. `pos` may be a
    // view-local, not-yet-committed composing offset, and this write has
    // no addToHistory guard — if it lands between setCursorForHistory()
    // staging the pre-edit position and the syllable's own commit, it
    // corrupts the value Yorkie's undo restores (see
    // docs-intent-preserving-edits.md, "Caret Restoration on Undo Races
    // Against the Live-Cursor Publisher", issue #609). clampPosToModel
    // below masks this at end-of-block but not when there is trailing
    // content. The syllable's own commit (insertText → recordHistoryPresence)
    // republishes the real position once it lands, so peers still see it.
    if (this.compositionStartAnchor !== null) return;
    // Clamp to the model before publishing so an out-of-model offset (e.g.
    // the caret sitting after view-local IME composing text) never leaks
    // into peer presence. See clampPosToModel.
    const clampedPos = pos ? this.clampPosToModel(pos) : null;
    const clampedSelection = selection
      ? {
          ...selection,
          anchor: this.clampPosToModel(selection.anchor),
          focus: this.clampPosToModel(selection.focus),
        }
      : selection;
    this.localCursorAnchor = clampedPos
      ? this.anchorDocPosition(clampedPos, clampedPos.lineAffinity)
      : null;
    this.localSelectionAnchor = this.anchorDocRange(clampedSelection ?? null);
    // The anchors above are view-local bookkeeping and always run; only the
    // presence write is held back inside a batch — or on a read-only mount,
    // where publishing it is the `rw` PushPull the auth webhook refuses a
    // viewer (see the `readOnly` field).
    if (this.readOnly) return;
    if (this.skipNonHistoryPresence()) {
      // Held, not dropped — see `deferredCursorPublish`. Last write wins:
      // the caret the action ends on is the one peers must see.
      this.deferredCursorPublish = {
        pos: clampedPos ?? null,
        selection: clampedSelection ?? null,
      };
      return;
    }
    this.withUpdate((_, p) => {
      p.set({
        activeCursorPos: clampedPos ?? undefined,
        activeSelection: clampedSelection ?? undefined,
      });
    });
  }

  /**
   * Publish the caret {@link updateCursorPos} held back during a batch, in a
   * change of its own. Called by {@link batch} after its `doc.update` has
   * committed, so this is an ordinary non-history presence write again — the
   * batch's own reverse presence is already sealed and cannot be erased by
   * it, which is the whole reason the write had to wait.
   */
  private flushDeferredCursorPublish(): void {
    const deferred = this.deferredCursorPublish;
    this.deferredCursorPublish = null;
    if (!deferred) return;
    if (this.readOnly) return;
    // A nested batch would put us right back where we started.
    if (this.skipNonHistoryPresence()) return;
    this.withUpdate((_, p) => {
      p.set({
        activeCursorPos: deferred.pos ?? undefined,
        activeSelection: deferred.selection ?? undefined,
      });
    });
  }

  /**
   * Whether a presence write made *without* `addToHistory` must be skipped
   * because a batch is open.
   *
   * Yorkie's `ChangeContext.setReversePresence` **deletes** keys from the
   * change's reverse presence when `addToHistory` is falsy. Across two
   * separate `doc.update`s that is harmless — each has its own context. Fold
   * both into one change, as a batch does, and a plain cursor publish erases
   * the reverse presence an earlier `recordHistoryPresence` staged in the
   * same batch, so undo restores the post-edit caret instead of the
   * pre-edit one.
   *
   * Skipping loses nothing: presence is last-write-wins and the next cursor
   * move republishes. `recordHistoryPresence` is unaffected — it passes
   * `addToHistory` and is exactly what must stay inside the batch.
   */
  private skipNonHistoryPresence(): boolean {
    return this.activeRoot !== null;
  }

  /**
   * Get other peers' presences (cursor positions + user info).
   */
  getPresences(): Array<{
    clientID: string;
    presence: DocsPresence;
  }> {
    return this.doc.getOthersPresences();
  }
}
