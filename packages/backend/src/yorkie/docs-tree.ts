/**
 * Yorkie Tree <-> docs `Document` serialization for the backend.
 *
 * This is a deliberate, narrowly-scoped mirror of the writer/reader logic in
 * `packages/frontend/src/app/docs/yorkie-doc-store.ts`. It exists because the
 * docs Yorkie root is a `Tree` CRDT and the editor's serializer is tied to
 * React/browser code paths we cannot import from a NestJS process.
 *
 * Limitations (Phase 3):
 *   - No undo/redo history coordination — these endpoints replace the entire
 *     content tree. Concurrent collaborators may lose live edits, which is
 *     acceptable for the CLI's import flow (`safety: destructive` upstream).
 *   - Header/footer round-trips work for plain block children but do not
 *     attempt to mirror every editor-side migration of legacy shapes.
 *   - Inline images are stored as opaque attribute strings; the writer trusts
 *     the caller-provided `Document` structure verbatim and does not reupload
 *     binary data.
 *
 * The **read** half is no longer duplicated: `readDocsRoot` delegates the
 * tree walk to `docsTreeToDocument` in `@wafflebase/docs`
 * (`model/crdt-tree.ts`), which the revision-history preview also calls with
 * a parsed snapshot. What remains here is the writer plus `readPageSetup`,
 * which has to walk a Yorkie proxy property by property.
 *
 * If/when the writer's duplication becomes painful too, extract a
 * `writeDocsRoot()` helper into `@wafflebase/docs` that takes a Yorkie `Tree`
 * constructor + a mutable root, and have both the frontend store and this
 * module call it.
 */
import {
  type ElementNode,
  Tree,
  type TreeNode,
} from '@yorkie-js/sdk';
import {
  blockListsOf,
  docsTreeToDocument,
  type DocsTreeNode,
  MAX_TABLE_NESTING_DEPTH,
  normalizeHangulFaces,
  normalizeRowHeight,
  parseCellLayout,
  serializeRowFlags,
  serializeCropAttrs,
  serializeFootnoteFormat,
  serializeFloatAttrs,
  serializeBlockStyleAttrs,
  serializeMarkerAttrs,
  serializeMarginFromEdgeAttrs,
  regionTreeIndex,
  regionsOf,
} from '@wafflebase/docs';
import type {
  DocsBlock,
  DocsDocument,
  DocsInline,
  DocsPageSetup,
  DocsTableCell,
  DocsTableRow,
} from './yorkie.types';

/**
 * The Yorkie root shape used by word-processor documents. Mirrors
 * `frontend/src/types/docs-document.ts#YorkieDocsRoot`.
 */
export interface DocsYorkieRoot extends Record<string, unknown> {
  content?: Tree;
  pageSetup?: DocsPageSetup;
  /** Named-style overrides registry serialized as JSON (see frontend root). */
  stylesJson?: string;
  /** The footnotes, `notes > footnote{id} > block*`, and their format as JSON. */
  notes?: Tree;
  notesFormat?: string;
}

// ---------------------------------------------------------------------------
// Attribute serializers
// ---------------------------------------------------------------------------

function setIfDefined(
  attrs: Record<string, string>,
  key: string,
  value: string | number | boolean | undefined,
): void {
  if (value !== undefined) {
    attrs[key] = String(value);
  }
}

function serializeInlineStyle(
  style: DocsInline['style'],
): Record<string, string> {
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
  setIfDefined(
    attrs,
    'hangulFaces',
    normalizeHangulFaces(style.hangulFaces),
  );
  setIfDefined(attrs, 'caps', style.caps);
  if (style.fontFamily !== undefined) attrs.fontFamily = style.fontFamily;
  // Backend persists docs colors as raw hex strings. Theme-bound
  // StoredColor objects (slides) live on the slide-element layer and
  // never reach here; ignore the object form so the Yorkie attribute
  // payload stays a flat Record<string,string>.
  if (typeof style.color === 'string') attrs.color = style.color;
  if (typeof style.backgroundColor === 'string')
    attrs.backgroundColor = style.backgroundColor;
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

// Block-level style is encoded by the shared codec in `@wafflebase/docs`
// (`model/crdt-attrs.ts`) rather than a copy here: the editor's
// `YorkieDocStore` writes the same Tree attributes, and a divergence between
// the two encodings would make one writer's output unreadable by the other's
// reader. See that module for the partial-on-the-wire contract (absent fields
// are omitted, non-finite numbers and unknown alignments are dropped).
const serializeBlockStyle = serializeBlockStyleAttrs;

function serializeCellStyle(cell: DocsTableCell): Record<string, string> {
  const attrs: Record<string, string> = {};
  if (cell.colSpan !== undefined && cell.colSpan !== 1)
    attrs.colSpan = String(cell.colSpan);
  if (cell.rowSpan !== undefined && cell.rowSpan !== 1)
    attrs.rowSpan = String(cell.rowSpan);
  const s = cell.style;
  if (s.backgroundColor) attrs.backgroundColor = s.backgroundColor;
  if (s.verticalAlign) attrs.verticalAlign = s.verticalAlign;
  if (s.padding !== undefined) attrs.padding = String(s.padding);
  if (s.paddingY !== undefined) attrs.paddingY = String(s.paddingY);
  if (s.borderTop)
    attrs.borderTop = `${s.borderTop.width},${s.borderTop.style},${s.borderTop.color}`;
  if (s.borderBottom)
    attrs.borderBottom = `${s.borderBottom.width},${s.borderBottom.style},${s.borderBottom.color}`;
  if (s.borderLeft)
    attrs.borderLeft = `${s.borderLeft.width},${s.borderLeft.style},${s.borderLeft.color}`;
  if (s.borderRight)
    attrs.borderRight = `${s.borderRight.width},${s.borderRight.style},${s.borderRight.color}`;
  if (s.borderDiagonalDown)
    attrs.borderDiagonalDown = `${s.borderDiagonalDown.width},${s.borderDiagonalDown.style},${s.borderDiagonalDown.color}`;
  if (s.borderDiagonalUp)
    attrs.borderDiagonalUp = `${s.borderDiagonalUp.width},${s.borderDiagonalUp.style},${s.borderDiagonalUp.color}`;
  return attrs;
}

// ---------------------------------------------------------------------------
// Document → ElementNode
// ---------------------------------------------------------------------------

function buildInlineNode(inline: DocsInline): ElementNode {
  const children: TreeNode[] =
    inline.text.length > 0 ? [{ type: 'text', value: inline.text }] : [];
  return {
    type: 'inline',
    attributes: serializeInlineStyle(inline.style),
    children,
  };
}

/**
 * One `DocsBlock` as a tree node.
 *
 * `depth` counts the tables already entered, the same counter the frontend
 * writer (`buildBlockNode` in `yorkie-doc-store.ts`) and both readers keep. It
 * is required rather than defaulted so no call site here can restart it by
 * omission: past `MAX_TABLE_NESTING_DEPTH` a table is written with no rows,
 * because that is all any reader will ever materialize from it, and a deeper
 * chain would be a document nobody can open to repair. `writeDocsRoot`
 * additionally *refuses* a document that reaches the cap — see there.
 */
export function buildBlockNode(block: DocsBlock, depth: number): ElementNode {
  if (block.type === 'table' && block.tableData) {
    const tableAttrs: Record<string, string> = {
      id: block.id,
      type: 'table',
      cols: block.tableData.columnWidths.join(','),
      ...serializeBlockStyle(block.style),
    };
    if (block.tableData.rowHeights && block.tableData.rowHeights.length > 0) {
      tableAttrs.rowHeights = block.tableData.rowHeights
        .map((h) => h ?? '')
        .join(',');
    }
    if (block.tableData.keepTogether) tableAttrs.keepTogether = 'true';
    const anchorHeight = normalizeRowHeight(block.tableData.anchorHeight);
    if (anchorHeight !== undefined) {
      tableAttrs.anchorHeight = String(anchorHeight);
    }
    const cellLayout = parseCellLayout(block.tableData.cellLayout);
    if (cellLayout) tableAttrs.cellLayout = cellLayout;
    return {
      type: 'block',
      attributes: tableAttrs,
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
  if (block.headingLevel !== undefined)
    attrs.headingLevel = String(block.headingLevel);
  if (block.listKind !== undefined) attrs.listKind = block.listKind;
  if (block.listLevel !== undefined) attrs.listLevel = String(block.listLevel);
  Object.assign(attrs, serializeMarkerAttrs(block.marker));
  return {
    type: 'block',
    attributes: attrs,
    children: block.inlines.map(buildInlineNode),
  };
}

function buildCellNode(cell: DocsTableCell, depth: number): ElementNode {
  return {
    type: 'cell',
    attributes: serializeCellStyle(cell),
    // Wrapped rather than passed as the callback: `map` supplies the array
    // index as the second argument, which would read as the nesting depth.
    children: cell.blocks.map((b) => buildBlockNode(b, depth)),
  };
}

function buildRowNode(row: DocsTableRow, depth: number): ElementNode {
  return {
    type: 'row',
    attributes: serializeRowFlags(row),
    children: row.cells.map((c) => buildCellNode(c, depth)),
  };
}

/**
 * Whether any table in `blocks` sits at or past `MAX_TABLE_NESTING_DEPTH` —
 * the depth at which every reader of this tree stops descending and reports
 * the table as one with no rows.
 *
 * The same read cap seen from the write side that the frontend store applies
 * (`hasTableAtNestingCap` in `yorkie-doc-store.ts`). `readDocsRoot` returns
 * the *truncated* model, so any path that reads and then rewrites the whole
 * tree from that model — `DocumentCopyService`, the CLI's `--replace` import —
 * would replace rows a peer wrote with nothing, turning a read-time truncation
 * into a replicated deletion.
 */
export function hasDocsTableAtNestingCap(
  blocks: DocsBlock[],
  depth = 0,
): boolean {
  for (const block of blocks) {
    if (block.type !== 'table' || !block.tableData) continue;
    if (depth >= MAX_TABLE_NESTING_DEPTH) return true;
    for (const row of block.tableData.rows) {
      for (const cell of row.cells) {
        if (hasDocsTableAtNestingCap(cell.blocks, depth + 1)) return true;
      }
    }
  }
  return false;
}

/**
 * The same check over a whole `DocsDocument`: headers, footers and footnotes
 * included.
 */
export function documentHasTableAtNestingCap(document: DocsDocument): boolean {
  return blockListsOf(document).some((blocks) =>
    hasDocsTableAtNestingCap(blocks),
  );
}

// `marginFromEdge` follows the same partial-on-the-wire contract as block
// style, and is encoded by the same shared codec for the same reason.
const serializeMarginFromEdge = serializeMarginFromEdgeAttrs;

function buildTreeChildren(document: DocsDocument): ElementNode[] {
  const children: ElementNode[] = document.blocks.map((b) =>
    buildBlockNode(b, 0),
  );
  // In tree order, so each index is final when its region goes in.
  for (const [key, region] of regionsOf(document)) {
    children.splice(regionTreeIndex(document, key), 0, {
      type: key,
      attributes: serializeMarginFromEdge(region.marginFromEdge),
      children: region.blocks.map((b) => buildBlockNode(b, 0)),
    });
  }
  return children;
}

// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Read the Yorkie root for a docs document and return the canonical
 * `Document` JSON shape. Returns `{ blocks: [] }` if `content` is missing
 * (an as-yet-unwritten document).
 */
export function readDocsRoot(root: DocsYorkieRoot): DocsDocument {
  const tree = root.content;
  if (!tree || typeof tree.getRootTreeNode !== 'function') {
    return { blocks: [] };
  }
  // The walk itself lives in `@wafflebase/docs` (`model/crdt-tree.ts`), so
  // that the revision-history preview — which runs the same walk over a
  // parsed snapshot in the browser — cannot drift from this reader. A live
  // proxy node already matches `DocsTreeNode`: the SDK hands back
  // `attributes` with its values JSON-decoded. A *snapshot* node does not;
  // see that module's header.
  const doc = docsTreeToDocument(tree.getRootTreeNode() as DocsTreeNode, {
    stylesJson: root.stylesJson,
    notes:
      typeof root.notes?.getRootTreeNode === 'function'
        ? (root.notes.getRootTreeNode() as DocsTreeNode)
        : undefined,
    notesFormat: root.notesFormat,
  });
  if (root.pageSetup) {
    doc.pageSetup = readPageSetup(root.pageSetup);
  }
  return doc;
}

/**
 * Read `PageSetup` from a Yorkie root proxy by accessing properties directly.
 *
 * Yorkie object proxies double-encode when serialized via JSON.stringify or
 * spread (`{...proxy}`), so we cannot use `{ ...root.pageSetup.paperSize }` —
 * the resulting object retains proxy wrappers and round-trips back as
 * malformed data when written to a live (attached) document. Mirrors the
 * frontend's `readPageSetup` helper in
 * `packages/frontend/src/app/docs/yorkie-doc-store.ts`.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Yorkie proxy is untyped
export function readPageSetup(proxy: any): DocsPageSetup {
  const ps = proxy.paperSize;
  const m = proxy.margins;
  return {
    paperSize: {
      name: ps?.name,
      width: Number(ps?.width),
      height: Number(ps?.height),
    },
    orientation: proxy.orientation ?? 'portrait',
    margins: {
      top: Number(m?.top),
      bottom: Number(m?.bottom),
      left: Number(m?.left),
      right: Number(m?.right),
    },
  };
}

/** Whether there was a tree to put `children` in, in place of its own. */
function replaceTreeChildren(
  tree: Tree | undefined,
  children: ElementNode[],
): boolean {
  if (!tree || typeof tree.getRootTreeNode !== 'function') return false;
  const treeRoot = tree.getRootTreeNode() as ElementNode;
  const childCount = (treeRoot.children ?? []).length;
  if (childCount > 0) tree.editByPath([0], [childCount]);
  if (children.length > 0) tree.editBulkByPath([0], [0], children);
  return true;
}

/**
 * Replace the entire `content` Tree on the Yorkie root with the given
 * `Document`. Caller must invoke this inside a `doc.update(root => …)` block.
 *
 * **Destructive contract:** this is a wipe-and-rewrite, not a merge. All
 * existing tree children are removed before the new content is inserted.
 * Concurrent collaborator edits made between the read and the write may be
 * lost — there is no OT/CRDT-aware diffing here, only a structural replace.
 * The CLI import flow opts into this explicitly via `safety: destructive`;
 * other callers should treat this as a last-write-wins primitive.
 *
 * If `content` is missing it is created via `new Tree(...)`. Otherwise all
 * existing children are removed via `editByPath` and replaced via
 * `editBulkByPath`. Mirrors `writeFullDocument` in
 * `packages/frontend/src/app/docs/yorkie-doc-store.ts` — see file header for
 * additional limitations.
 *
 * Refuses a document that reached the read cap, the same refusal
 * `writeFullDocument` carries. Callers hand over a model that either came out
 * of `readDocsRoot` — which truncates a table nested at
 * `MAX_TABLE_NESTING_DEPTH` to no rows — or out of a request body, and this is
 * a wipe-and-rewrite: writing that model back would push the truncation into
 * the CRDT, where it is no longer a reader declining to descend but a
 * *deletion* of rows a peer wrote, replicated to everyone. Nothing legitimate
 * reaches 32 levels of nested tables (Word stops authors at about 20), so the
 * write is refused instead.
 */
export function writeDocsRoot(
  root: DocsYorkieRoot,
  document: DocsDocument,
): void {
  if (documentHasTableAtNestingCap(document)) {
    throw new Error(
      'refusing to rewrite the document: a table is nested at or past ' +
        `${MAX_TABLE_NESTING_DEPTH} levels, where the reader stops ` +
        'descending, so the write would delete rows it never read',
    );
  }
  const children = buildTreeChildren(document);
  if (!replaceTreeChildren(root.content, children)) {
    root.content = new Tree({ type: 'doc', children });
  }

  // Beside `content`, with the same destructive-replace contract.
  const notes: ElementNode[] = (document.footnotes?.notes ?? []).map(
    ({ id, blocks }) => ({
      type: 'footnote',
      attributes: { id },
      children: blocks.map((b) => buildBlockNode(b, 0)),
    }),
  );
  if (!replaceTreeChildren(root.notes, notes) && notes.length > 0) {
    root.notes = new Tree({ type: 'notes', children: notes });
  }
  const notesFormat = serializeFootnoteFormat(document.footnotes);
  if (notesFormat) root.notesFormat = notesFormat;
  else if (root.notesFormat !== undefined) delete root.notesFormat;

  if (document.pageSetup) {
    root.pageSetup = {
      paperSize: { ...document.pageSetup.paperSize },
      orientation: document.pageSetup.orientation,
      margins: { ...document.pageSetup.margins },
    };
  } else if (root.pageSetup !== undefined) {
    // Destructive replace contract: an incoming Document that omits
    // pageSetup must clear any stale value on the root, otherwise the
    // CLI's `--replace` flow leaks page setup from a prior write.
    // The Yorkie root proxy does not implement the `in` operator the way
    // a plain object does (`'pageSetup' in root` returns false even when
    // the key is set), so we check the value directly. header/footer
    // live as Tree children and are already wiped by the
    // editByPath/editBulkByPath replacement above, so they don't need an
    // explicit clear here.
    delete root.pageSetup;
  }

  // Named-style registry — same destructive-replace contract as pageSetup.
  if (document.styles && Object.keys(document.styles).length > 0) {
    root.stylesJson = JSON.stringify(document.styles);
  } else if (root.stylesJson !== undefined) {
    delete root.stylesJson;
  }
}
