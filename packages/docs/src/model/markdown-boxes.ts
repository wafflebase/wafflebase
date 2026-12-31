/**
 * The boxed constructs the Markdown importer builds — fenced code, GitHub
 * alerts (`> [!NOTE]`) and plain blockquotes — and how the Markdown
 * serializer recognizes them again.
 *
 * The model has no code, callout or quote block types (see the mapping table
 * in `import/markdown-importer.ts`): code and callouts are one-cell tables, a
 * quote is an italic grey indented paragraph. Rather than a new persisted
 * field — which the CRDT tree, the collaborative store, clipboard and every
 * exporter would each have to carry and keep in sync with edits — the boxes
 * are recognized by the styling the importer gives them. That styling is
 * already persisted wherever a cell style or run colour is, so the signal
 * survives the Yorkie round trip, copy/paste and DOCX export for free, and a
 * box a user restyles by hand simply stops being one.
 */
import type { Block, Inline, TableCell } from './types.js';
import { LIST_INDENT_PX } from './types.js';

/** Monospace face used for inline code and code blocks. */
export const MARKDOWN_CODE_FONT = 'Courier New';

/** Code box background (GitHub's code block grey). */
export const CODE_BACKGROUND = '#F6F8FA';

/** Plain-blockquote text colour (a mid grey that reads as quoted). */
export const QUOTE_COLOR = '#5F6368';

/** GitHub's alert kinds, with GitHub's own accent and tint colours. */
export const CALLOUTS = {
  NOTE: { label: 'Note', accent: '#0969DA', tint: '#DDF4FF' },
  TIP: { label: 'Tip', accent: '#1A7F37', tint: '#DAFBE1' },
  IMPORTANT: { label: 'Important', accent: '#8250DF', tint: '#FBEFFF' },
  WARNING: { label: 'Warning', accent: '#9A6700', tint: '#FFF8C5' },
  CAUTION: { label: 'Caution', accent: '#CF222E', tint: '#FFEBE9' },
} as const;
export type CalloutKind = keyof typeof CALLOUTS;

export type MarkdownBox =
  | { kind: 'code'; lines: Block[] }
  | { kind: 'callout'; callout: CalloutKind; body: Block[] };

function sameColor(a: unknown, b: string): boolean {
  return typeof a === 'string' && a.toUpperCase() === b.toUpperCase();
}

/** The single cell of a 1×1 table, or undefined. */
function onlyCell(block: Block): TableCell | undefined {
  if (block.type !== 'table') return undefined;
  const rows = block.tableData?.rows;
  if (!rows || rows.length !== 1 || rows[0].cells.length !== 1) {
    return undefined;
  }
  return rows[0].cells[0];
}

function isCodeRun(inline: Inline): boolean {
  return (
    inline.text.length === 0 ||
    (inline.style.fontFamily === MARKDOWN_CODE_FONT &&
      !inline.style.image &&
      !inline.style.pageNumber &&
      !inline.style.footnote)
  );
}

function plainText(block: Block): string {
  return block.inlines.map((i) => i.text).join('');
}

/**
 * The code box or callout `block` was imported as, or undefined for any
 * other block (including a table a user built that merely looks similar but
 * differs in a signature property).
 *
 * - code: a 1×1 table on the code background whose blocks are all
 *   paragraphs of monospace runs (one per source line);
 * - callout: a 1×1 table whose background and left rule are one alert
 *   kind's tint and accent. Its leading label paragraph ("Note"), when still
 *   present, is not part of the body.
 */
export function markdownBoxOf(block: Block): MarkdownBox | undefined {
  const cell = onlyCell(block);
  if (!cell || cell.blocks.length === 0) return undefined;
  const bg = cell.style.backgroundColor;

  if (sameColor(bg, CODE_BACKGROUND)) {
    const code = cell.blocks.every(
      (b) => b.type === 'paragraph' && b.inlines.every(isCodeRun),
    );
    return code ? { kind: 'code', lines: cell.blocks } : undefined;
  }

  const rule = cell.style.borderLeft;
  if (!rule || rule.style !== 'solid') return undefined;
  for (const kind of Object.keys(CALLOUTS) as CalloutKind[]) {
    const { label, accent, tint } = CALLOUTS[kind];
    if (!sameColor(bg, tint) || !sameColor(rule.color, accent)) continue;
    const [first, ...rest] = cell.blocks;
    const hasLabel = first.type === 'paragraph' && plainText(first) === label;
    return { kind: 'callout', callout: kind, body: hasLabel ? rest : cell.blocks };
  }
  return undefined;
}

/**
 * How many blockquotes deep a paragraph the importer made from `> text` is,
 * or 0 when it is not one: a paragraph indented by a whole number of
 * `LIST_INDENT_PX` steps whose visible runs are all italic in the quote grey.
 */
export function quoteDepthOf(block: Block): number {
  if (block.type !== 'paragraph') return 0;
  const margin = block.style.marginLeft;
  if (typeof margin !== 'number' || margin <= 0) return 0;
  const depth = margin / LIST_INDENT_PX;
  if (!Number.isInteger(depth)) return 0;
  const visible = block.inlines.filter((i) => i.text.length > 0);
  if (visible.length === 0) return 0;
  // Every run italic, and the quote grey on at least one: an author's
  // `[x]{color=…}` inside the quote replaces the grey on its own run only.
  const italic = visible.every(
    (i) => i.style.image !== undefined || i.style.italic === true,
  );
  const grey = visible.some((i) => sameColor(i.style.color, QUOTE_COLOR));
  return italic && grey ? depth : 0;
}
