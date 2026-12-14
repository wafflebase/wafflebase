/**
 * Markdown → `Block[]` importer.
 *
 * The inverse of `serialize/markdown.ts`, used by the REST/MCP "insert
 * markdown" route to turn an agent's Markdown into blocks that can be spliced
 * into a live document without touching its other blocks. It runs in Node
 * with no DOM (the backend imports it through `node.ts`), so it parses with
 * `markdown-it` — the same parser the notes editor renders with — and walks
 * the token stream rather than rendered HTML.
 *
 * Mapping (the model has no blockquote, code or task-list block types, so
 * those degrade rather than vanish):
 *
 * | Markdown                 | Block                                          |
 * |--------------------------|------------------------------------------------|
 * | `#`…`######`             | `heading` (levels 1–6)                         |
 * | paragraph                | `paragraph`                                    |
 * | `-` / `*` / `1.` lists   | `list-item` with `listKind` / `listLevel`      |
 * | `- [ ] x` task item      | `list-item` keeping the literal `[ ] ` prefix  |
 * | `> quote`                | `paragraph`s indented by `LIST_INDENT_PX`/level |
 * | fenced / indented code   | one monospace `paragraph` per source line      |
 * | `---`                    | `horizontal-rule`                              |
 * | `<!-- pagebreak -->`     | `page-break` (what the serializer emits)       |
 * | GFM table                | `table` (one paragraph per cell)               |
 * | `**b**` `*i*` `~~s~~`    | `bold` / `italic` / `strikethrough`            |
 * | `[t](url)`               | `href` (markdown-it already refuses           |
 * |                          | `javascript:`/`vbscript:`/`file:`/`data:`)     |
 * | `` `code` ``             | `fontFamily: 'Courier New'`                    |
 * | `![alt](src)`            | the alt text, linked to `src` when http(s) —   |
 * |                          | an image inline needs dimensions we lack       |
 *
 * Raw HTML is not interpreted (`html: false`): it arrives as literal text.
 * A soft line break folds to a space, as it renders; a hard break becomes the
 * model's in-run `\n` soft break.
 */
import * as markdownItModule from 'markdown-it';
import {
  DEFAULT_BLOCK_STYLE,
  DEFAULT_CELL_STYLE,
  LIST_INDENT_PX,
  generateBlockId,
  type Block,
  type HeadingLevel,
  type Inline,
  type InlineStyle,
  type TableCell,
  type TableRow,
} from '../model/types.js';
import { normalizeListLevel } from '../model/list-level.js';
import { MAX_TABLE_COLUMNS } from '../model/numeric-attrs.js';

export interface MarkdownImportOptions {
  /**
   * Block id factory. Defaults to `generateBlockId`; a server inserting into
   * a shared document may pass a collision-resistant one.
   */
  generateId?: () => string;
}

/** Monospace face used for inline code and code blocks. */
export const MARKDOWN_CODE_FONT = 'Courier New';

const PAGE_BREAK_MARKER = '<!-- pagebreak -->';

/**
 * The slice of markdown-it this file uses. Declared locally because the
 * package's typings differ by consumer: the backend compiles this file as
 * CommonJS (its tsconfig maps `@wafflebase/docs` to source), where
 * `@types/markdown-it` resolves to an `export =` shape with no `default`.
 */
interface Token {
  type: string;
  tag: string;
  content: string;
  children: Token[] | null;
  attrGet(name: string): string | null;
}
interface MarkdownParser {
  parse(src: string, env: object): Token[];
}
type MarkdownParserCtor = new (
  preset: 'default',
  options: { html: boolean; linkify: boolean; breaks: boolean },
) => MarkdownParser;

// `markdown-it` is CommonJS (`module.exports = MarkdownIt`) under `require` and
// an ES default export under `import`. Jest compiles this file as CommonJS
// without `esModuleInterop`, where a default import reads a `.default` that
// is not there, so take whichever shape arrived.
const markdownIt = markdownItModule as unknown as MarkdownParserCtor & {
  default?: MarkdownParserCtor;
};
const MarkdownItCtor: MarkdownParserCtor = markdownIt.default ?? markdownIt;

// Built on first use, not at import: `node.ts` is loaded by every backend
// process and CLI command, most of which never parse Markdown.
let parser: MarkdownParser | undefined;
function getParser(): MarkdownParser {
  parser ??= new MarkdownItCtor('default', {
    html: false,
    linkify: false,
    breaks: false,
  });
  return parser;
}

/**
 * Parse Markdown into fresh blocks with unique ids. Returns `[]` for input
 * with no content.
 */
export function parseMarkdownToBlocks(
  markdown: string,
  opts: MarkdownImportOptions = {},
): Block[] {
  const newId = opts.generateId ?? generateBlockId;
  const tokens = getParser().parse(markdown, {});
  return new BlockBuilder(newId).run(tokens);
}

interface ListFrame {
  kind: 'ordered' | 'unordered';
}

interface ItemFrame {
  /** The list-item block this item's first paragraph became. */
  block?: Block;
  level: number;
  kind: 'ordered' | 'unordered';
}

class BlockBuilder {
  private blocks: Block[] = [];
  private lists: ListFrame[] = [];
  private items: ItemFrame[] = [];
  private quoteDepth = 0;
  private headingLevel: HeadingLevel | undefined;
  private table: TableRow[] | null = null;

  constructor(private readonly newId: () => string) {}

  run(tokens: Token[]): Block[] {
    for (const t of tokens) {
      this.visit(t);
    }
    return this.blocks;
  }

  private visit(t: Token): void {
    switch (t.type) {
      case 'bullet_list_open':
        this.lists.push({ kind: 'unordered' });
        return;
      case 'ordered_list_open':
        this.lists.push({ kind: 'ordered' });
        return;
      case 'bullet_list_close':
      case 'ordered_list_close':
        this.lists.pop();
        return;
      case 'list_item_open': {
        const list = this.lists[this.lists.length - 1];
        this.items.push({
          level: normalizeListLevel(this.lists.length - 1),
          kind: list?.kind ?? 'unordered',
        });
        return;
      }
      case 'list_item_close': {
        const item = this.items.pop();
        // An empty item (`- ` alone) still renders a marker.
        if (item && !item.block) {
          this.blocks.push(this.listItem(item, []));
        }
        return;
      }
      case 'blockquote_open':
        this.quoteDepth++;
        return;
      case 'blockquote_close':
        this.quoteDepth--;
        return;
      case 'heading_open':
        this.headingLevel = clampHeading(Number(t.tag.slice(1)));
        return;
      case 'heading_close':
        this.headingLevel = undefined;
        return;
      case 'table_open':
        this.table = [];
        return;
      case 'tr_open':
        this.table?.push({ cells: [] });
        return;
      case 'th_open':
      case 'td_open': {
        const row = this.table?.[this.table.length - 1];
        row?.cells.push(this.cell([]));
        return;
      }
      case 'table_close':
        if (this.table) this.flushTable(this.table);
        this.table = null;
        return;
      case 'inline':
        this.inline(t);
        return;
      case 'fence':
      case 'code_block':
        this.code(t.content);
        return;
      case 'hr':
        this.blocks.push(this.block('horizontal-rule', []));
        return;
      case 'html_block':
        // Unreachable with `html: false`; kept as text for safety.
        this.paragraph([{ text: t.content.trim(), style: {} }]);
        return;
      default:
        return;
    }
  }

  private inline(t: Token): void {
    const inlines = convertInlines(t.children ?? []);
    if (this.table) {
      const row = this.table[this.table.length - 1];
      const cell = row?.cells[row.cells.length - 1];
      if (cell) cell.blocks[0].inlines = withPlaceholder(inlines);
      return;
    }
    if (t.content.trim() === PAGE_BREAK_MARKER) {
      this.blocks.push(this.block('page-break', []));
      return;
    }
    const item = this.items[this.items.length - 1];
    if (item) {
      if (!item.block) {
        item.block = this.listItem(item, inlines);
        this.blocks.push(item.block);
      } else if (this.blocks[this.blocks.length - 1] === item.block) {
        // A second paragraph of the same item continues it on a new line
        // rather than inventing another marker.
        item.block.inlines = mergeInlines([
          ...item.block.inlines,
          { text: '\n', style: {} },
          ...inlines,
        ]);
      } else {
        // The item's text resumes after a nested list: indent it under the
        // item instead of reordering text.
        this.paragraph(inlines);
      }
      return;
    }
    if (this.headingLevel !== undefined) {
      const b = this.block('heading', inlines);
      b.headingLevel = this.headingLevel;
      this.blocks.push(b);
      return;
    }
    this.paragraph(inlines);
  }

  private code(content: string): void {
    const lines = content.replace(/\n$/, '').split('\n');
    for (const line of lines) {
      this.paragraph([
        { text: line, style: { fontFamily: MARKDOWN_CODE_FONT } },
      ]);
    }
  }

  /** A paragraph indented by the enclosing blockquotes / list items. */
  private paragraph(inlines: Inline[]): void {
    const b = this.block('paragraph', inlines);
    const depth =
      this.quoteDepth +
      (this.items.length > 0 ? this.items[this.items.length - 1].level + 1 : 0);
    if (depth > 0) b.style.marginLeft = LIST_INDENT_PX * depth;
    this.blocks.push(b);
  }

  private listItem(item: ItemFrame, inlines: Inline[]): Block {
    const b = this.block('list-item', inlines);
    b.listKind = item.kind;
    b.listLevel = item.level;
    if (this.quoteDepth > 0)
      b.style.marginLeft = LIST_INDENT_PX * this.quoteDepth;
    return b;
  }

  private block(type: Block['type'], inlines: Inline[]): Block {
    const textless =
      type === 'horizontal-rule' || type === 'page-break' || type === 'table';
    return {
      id: this.newId(),
      type,
      inlines: textless ? [] : withPlaceholder(inlines),
      style: { ...DEFAULT_BLOCK_STYLE },
    };
  }

  private cell(inlines: Inline[]): TableCell {
    return {
      blocks: [this.block('paragraph', inlines)],
      style: { ...DEFAULT_CELL_STYLE },
    };
  }

  private flushTable(rows: TableRow[]): void {
    if (rows.length === 0) return;
    const cols = Math.min(
      MAX_TABLE_COLUMNS,
      Math.max(1, ...rows.map((r) => r.cells.length)),
    );
    for (const row of rows) {
      row.cells.length = Math.min(row.cells.length, cols);
      while (row.cells.length < cols) row.cells.push(this.cell([]));
    }
    const table = this.block('table', []);
    table.tableData = {
      rows,
      columnWidths: Array.from({ length: cols }, () => 1 / cols),
    };
    this.blocks.push(table);
  }
}

function clampHeading(level: number): HeadingLevel {
  if (!Number.isFinite(level) || level < 1) return 1;
  return Math.min(6, Math.floor(level)) as HeadingLevel;
}

/**
 * markdown-it inline tokens → style runs. Nesting is tracked with counters so
 * `***x***` and overlapping spans resolve the way they render.
 */
function convertInlines(children: Token[]): Inline[] {
  const out: Inline[] = [];
  let bold = 0;
  let italic = 0;
  let strike = 0;
  const hrefs: (string | null)[] = [];

  const current = (): InlineStyle => {
    const style: InlineStyle = {};
    if (bold > 0) style.bold = true;
    if (italic > 0) style.italic = true;
    if (strike > 0) style.strikethrough = true;
    const href = hrefs[hrefs.length - 1];
    if (href) style.href = href;
    return style;
  };

  for (const c of children) {
    switch (c.type) {
      case 'text':
        out.push({ text: c.content, style: current() });
        break;
      case 'softbreak':
        out.push({ text: ' ', style: current() });
        break;
      case 'hardbreak':
        out.push({ text: '\n', style: current() });
        break;
      case 'strong_open':
        bold++;
        break;
      case 'strong_close':
        bold--;
        break;
      case 'em_open':
        italic++;
        break;
      case 'em_close':
        italic--;
        break;
      case 's_open':
        strike++;
        break;
      case 's_close':
        strike--;
        break;
      case 'link_open':
        hrefs.push(c.attrGet('href'));
        break;
      case 'link_close':
        hrefs.pop();
        break;
      case 'code_inline':
        out.push({
          text: c.content,
          style: { ...current(), fontFamily: MARKDOWN_CODE_FONT },
        });
        break;
      case 'image': {
        const src = c.attrGet('src') ?? '';
        const alt = c.content || src;
        const style = current();
        if (/^https?:\/\//i.test(src)) style.href = src;
        out.push({ text: alt, style });
        break;
      }
      case 'html_inline':
        out.push({ text: c.content, style: current() });
        break;
      default:
        if (c.content) out.push({ text: c.content, style: current() });
    }
  }
  return mergeInlines(out);
}

function sameStyle(a: InlineStyle, b: InlineStyle): boolean {
  const ka = Object.keys(a) as (keyof InlineStyle)[];
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => a[k] === b[k]);
}

/** Merge adjacent same-style runs and drop empty ones. */
function mergeInlines(inlines: Inline[]): Inline[] {
  const out: Inline[] = [];
  for (const inline of inlines) {
    if (inline.text.length === 0) continue;
    const prev = out[out.length - 1];
    if (prev && sameStyle(prev.style, inline.style)) {
      prev.text += inline.text;
    } else {
      out.push({ text: inline.text, style: { ...inline.style } });
    }
  }
  return out;
}

function withPlaceholder(inlines: Inline[]): Inline[] {
  return inlines.length > 0 ? inlines : [{ text: '', style: {} }];
}
