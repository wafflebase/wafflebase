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
 * Mapping. The model has no blockquote, code, callout or task-list block
 * types and no paragraph shading or borders — only table cells carry a
 * background and borders — so boxed constructs become a one-cell table, which
 * renders as a box in the editor, PDF and DOCX alike and keeps every line
 * editable. A shaded-paragraph alternative would need a new block attribute
 * every reader and writer would have to learn.
 *
 * | Markdown                 | Block                                          |
 * |--------------------------|------------------------------------------------|
 * | `#`…`######`             | `heading` (levels 1–6)                         |
 * | `# x {.title}`           | `title` (`{.subtitle}` → `subtitle`)           |
 * | trailing ` {align=c}`    | `style.alignment` (left/center/right/justify)  |
 * | paragraph                | `paragraph`                                    |
 * | `-` / `*` / `1.` lists   | `list-item` with `listKind` / `listLevel`      |
 * | `- [ ] x` task item      | `list-item` keeping the literal `[ ] ` prefix  |
 * | `> quote`                | italic grey `paragraph`s indented by           |
 * |                          | `LIST_INDENT_PX` per level                     |
 * | `> [!NOTE]` … (GitHub    | one-cell `table`: tinted background, a 3px     |
 * | alert: NOTE, TIP,        | accent rule on the left, a bold accent label   |
 * | IMPORTANT, WARNING,      | paragraph ("Note"), then the body blocks       |
 * | CAUTION)                 |                                                |
 * | fenced / indented code   | one-cell grey `table`, one monospace           |
 * |                          | paragraph per source line                      |
 * | `---`                    | `horizontal-rule`                              |
 * | `<!-- pagebreak -->`     | `page-break` (what the serializer emits)       |
 * | GFM table                | `table` (one paragraph per cell)               |
 * | `**b**` `*i*` `~~s~~`    | `bold` / `italic` / `strikethrough`            |
 * | `[t](url)`               | `href` (markdown-it already refuses           |
 * |                          | `javascript:`/`vbscript:`/`file:`/`data:`)     |
 * | `[t]{color=#hex bg=#hex}`| `color` / `backgroundColor` on the span        |
 * | `` `code` ``             | `fontFamily: 'Courier New'`                    |
 * | `![alt](src "WxH")`      | an inline image when `images` is given and     |
 * |                          | accepts `src`; otherwise the alt text, linked  |
 * |                          | to `src` when http(s)                          |
 *
 * Attribute braces are only honoured when every attribute in them is known
 * and valid (hex colours, known alignments); anything else stays literal
 * text, so a typo never drops content.
 *
 * Raw HTML is not interpreted (`html: false`): it arrives as literal text.
 * A soft line break folds to a space, as it renders (unless `breaks` is set);
 * a hard break becomes the model's in-run `\n` soft break.
 */
import * as markdownItModule from 'markdown-it';
import {
  DEFAULT_BLOCK_STYLE,
  DEFAULT_CELL_STYLE,
  DEFAULT_PAGE_SETUP,
  LIST_INDENT_PX,
  generateBlockId,
  isStructuralInline,
  type Block,
  type BlockStyle,
  type BorderStyle,
  type CellStyle,
  type HeadingLevel,
  type ImageData,
  type Inline,
  type InlineStyle,
  type TableCell,
  type TableRow,
} from '../model/types.js';
import { normalizeListLevel } from '../model/list-level.js';
import {
  CALLOUTS,
  CODE_BACKGROUND,
  MARKDOWN_CODE_FONT,
  QUOTE_COLOR,
  type CalloutKind,
} from '../model/markdown-boxes.js';
import { MAX_TABLE_COLUMNS } from '../model/numeric-attrs.js';

/**
 * How `![alt](src)` becomes an inline image. Without it (the default) images
 * degrade to linked alt text: an image inline needs a src the editor can load
 * and display dimensions, and only the caller knows which sources are
 * acceptable and how large they are.
 */
export interface MarkdownImageOptions {
  /**
   * The `src` to store for an authored one, or `null` to refuse it (the image
   * then degrades to linked alt text and a warning is reported). Called with
   * the URL as markdown-it normalized it — the same strings
   * `collectMarkdownImageSources` returns.
   */
  resolveSrc(src: string): string | null;
  /** Intrinsic pixel size of an accepted `src`, when the caller knows it. */
  naturalSize?(src: string): { width: number; height: number } | undefined;
  /** Widest an image may be displayed, in px. Default: a Letter page's. */
  contentWidth?: number;
  /** Tallest an image may be displayed, in px. Default: a Letter page's. */
  contentHeight?: number;
}

export interface MarkdownImportOptions {
  /**
   * Block id factory. Defaults to `generateBlockId`; a server inserting into
   * a shared document may pass a collision-resistant one.
   */
  generateId?: () => string;
  /** Turn images into inline images. See `MarkdownImageOptions`. */
  images?: MarkdownImageOptions;
  /**
   * Told about content that was kept in a degraded form (an image that could
   * not be embedded, an image size that could not be read), so a tool caller
   * can say so instead of failing silently.
   */
  onWarning?: (message: string) => void;
  /**
   * Read a single newline inside a paragraph as a line break (the in-run
   * `\n`, as a hard break is) instead of folding it to a space, as GitHub
   * comments and markdown-it's `breaks` render it. Off by default, as in
   * CommonMark. Slide text turns it on, where a line is meant as a line.
   */
  breaks?: boolean;
}

// The styling below is also how `serializeMarkdown` recognizes a code box,
// callout or quote again (see `model/markdown-boxes.ts`), so it lives there.
export { MARKDOWN_CODE_FONT };

const PAGE_BREAK_MARKER = '<!-- pagebreak -->';

/** Object Replacement Character: the one character an image inline holds. */
const IMAGE_CHAR = '\uFFFC';

const DEFAULT_CONTENT_WIDTH =
  DEFAULT_PAGE_SETUP.paperSize.width -
  DEFAULT_PAGE_SETUP.margins.left -
  DEFAULT_PAGE_SETUP.margins.right;
const DEFAULT_CONTENT_HEIGHT =
  DEFAULT_PAGE_SETUP.paperSize.height -
  DEFAULT_PAGE_SETUP.margins.top -
  DEFAULT_PAGE_SETUP.margins.bottom;

/** Largest number accepted in an image's `"WxH"` size. */
const MAX_IMAGE_SIDE = 10_000;

const CODE_BORDER: BorderStyle = { width: 1, color: '#D0D7DE', style: 'solid' };
const NO_BORDER: BorderStyle = { width: 0, color: '#FFFFFF', style: 'none' };

/**
 * A GitHub alert marker alone on the blockquote's first line, as in the
 * token's source. GitHub renders `> [!NOTE] text` (text on the marker's line)
 * as a plain quote, and so does this importer.
 */
// Linear: anchored at `^` (no `m` flag, so one start position), a literal
// alternation, then a single `[ \t]*` whose only continuation (`\n` or end)
// is outside its class — a failed match backtracks over that run once.
const CALLOUT_MARKER_RE =
  /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(?:\n|$)/i;
/** The same marker in converted runs, where the line break is a space. */
// Linear: anchored, and the trailing `\s*` has nothing after it to fail on.
const CALLOUT_LABEL_RE = /^\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/i;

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
  return new BlockBuilder(newId, opts).run(tokens);
}

/**
 * The image sources `markdown` references, deduplicated, in the form
 * `MarkdownImageOptions.resolveSrc` / `naturalSize` will be called with. Lets
 * a caller look sizes up asynchronously before the (synchronous) parse.
 */
export function collectMarkdownImageSources(markdown: string): string[] {
  const out = new Set<string>();
  const walk = (tokens: Token[]): void => {
    for (const t of tokens) {
      if (t.type === 'image') {
        const src = t.attrGet('src');
        if (src) out.add(src);
      }
      if (t.children) walk(t.children);
    }
  };
  walk(getParser().parse(markdown, {}));
  return [...out];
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

/**
 * A callout being collected: its blocks go into one table cell. The outer
 * builder state is parked here and restored when the callout closes, so
 * indentation and list levels inside the box start from zero.
 */
interface CalloutFrame {
  kind: CalloutKind;
  outer: {
    blocks: Block[];
    lists: ListFrame[];
    items: ItemFrame[];
    quoteDepth: number;
  };
}

class BlockBuilder {
  private blocks: Block[] = [];
  private lists: ListFrame[] = [];
  private items: ItemFrame[] = [];
  /** Plain (non-callout) blockquotes open inside the current container. */
  private quoteDepth = 0;
  /** One entry per open blockquote: the callout it opened, or null. */
  private quotes: (CalloutFrame | null)[] = [];
  /** Set on the callout's first inline, whose `[!KIND]` marker is dropped. */
  private stripCalloutMarker = false;
  private headingLevel: HeadingLevel | undefined;
  private table: TableRow[] | null = null;

  constructor(
    private readonly newId: () => string,
    private readonly opts: MarkdownImportOptions,
  ) {}

  run(tokens: Token[]): Block[] {
    for (let i = 0; i < tokens.length; i++) {
      this.visit(tokens[i], tokens, i);
    }
    return this.blocks;
  }

  private visit(t: Token, tokens: Token[], i: number): void {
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
      case 'blockquote_open': {
        const kind = calloutKindAt(tokens, i);
        if (kind) {
          this.openCallout(kind);
        } else {
          this.quotes.push(null);
          this.quoteDepth++;
        }
        return;
      }
      case 'blockquote_close': {
        const callout = this.quotes.pop();
        if (callout) this.closeCallout(callout);
        else this.quoteDepth--;
        return;
      }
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

  private openCallout(kind: CalloutKind): void {
    const frame: CalloutFrame = {
      kind,
      outer: {
        blocks: this.blocks,
        lists: this.lists,
        items: this.items,
        quoteDepth: this.quoteDepth,
      },
    };
    this.quotes.push(frame);
    const { label, accent } = CALLOUTS[kind];
    this.blocks = [
      this.block('paragraph', [
        { text: label, style: { bold: true, color: accent } },
      ]),
    ];
    this.lists = [];
    this.items = [];
    this.quoteDepth = 0;
    this.stripCalloutMarker = true;
  }

  private closeCallout(frame: CalloutFrame): void {
    const body = this.blocks;
    this.blocks = frame.outer.blocks;
    this.lists = frame.outer.lists;
    this.items = frame.outer.items;
    this.quoteDepth = frame.outer.quoteDepth;
    this.stripCalloutMarker = false;
    const { accent, tint } = CALLOUTS[frame.kind];
    this.boxed(body, {
      backgroundColor: tint,
      borderLeft: { width: 3, color: accent, style: 'solid' },
      borderTop: NO_BORDER,
      borderRight: NO_BORDER,
      borderBottom: NO_BORDER,
      padding: 8,
    });
  }

  /** A one-cell table holding `blocks`, placed as the next block. */
  private boxed(blocks: Block[], style: CellStyle): void {
    const table = this.block('table', []);
    table.tableData = {
      rows: [
        { cells: [{ blocks, style: { ...DEFAULT_CELL_STYLE, ...style } }] },
      ],
      columnWidths: [1],
    };
    this.pushIndented(table);
  }

  private inline(t: Token): void {
    let inlines = convertInlines(t.children ?? [], this.opts);
    inlines = applySpanAttributes(inlines);
    if (this.stripCalloutMarker) {
      this.stripCalloutMarker = false;
      inlines = stripLeadingText(inlines, CALLOUT_LABEL_RE);
      // `> [!NOTE]` alone in its paragraph: nothing else to add.
      if (inlines.length === 0) return;
    }
    const item = this.items[this.items.length - 1];
    let attrs = takeBlockAttributes(inlines);
    // `{.title}` only makes sense on a top-level line; elsewhere (a list
    // item, a table cell, a quote) the braces stay as written.
    if (attrs?.kind && (this.table || item || this.quoteDepth > 0)) {
      attrs = undefined;
    }
    if (attrs) inlines = attrs.inlines;
    const align = attrs?.align;

    if (this.table) {
      const row = this.table[this.table.length - 1];
      const cell = row?.cells[row.cells.length - 1];
      if (cell) {
        cell.blocks[0].inlines = withPlaceholder(inlines);
        if (align) cell.blocks[0].style.alignment = align;
      }
      return;
    }
    if (t.content.trim() === PAGE_BREAK_MARKER) {
      this.blocks.push(this.block('page-break', []));
      return;
    }
    if (this.quoteDepth > 0) inlines = quoteStyled(inlines);
    if (item) {
      if (!item.block) {
        item.block = this.listItem(item, inlines);
        if (align) item.block.style.alignment = align;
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
        this.paragraph(inlines, align);
      }
      return;
    }
    if (attrs?.kind || this.headingLevel !== undefined) {
      const b = this.block(attrs?.kind ?? 'heading', inlines);
      if (!attrs?.kind) b.headingLevel = this.headingLevel;
      if (align) b.style.alignment = align;
      this.blocks.push(b);
      return;
    }
    this.paragraph(inlines, align);
  }

  /** A fenced or indented code block: a grey box, one paragraph per line. */
  private code(content: string): void {
    const lines = content.replace(/\n$/, '').split('\n');
    const codeStyle: Partial<BlockStyle> = {
      lineHeight: 1.3,
      marginBottom: 0,
      authoredLineHeight: true,
      authoredMarginBottom: true,
    };
    const blocks = lines.map((line) => {
      const b = this.block('paragraph', [
        { text: line, style: { fontFamily: MARKDOWN_CODE_FONT } },
      ]);
      Object.assign(b.style, codeStyle);
      return b;
    });
    this.boxed(blocks, {
      backgroundColor: CODE_BACKGROUND,
      borderTop: CODE_BORDER,
      borderRight: CODE_BORDER,
      borderBottom: CODE_BORDER,
      borderLeft: CODE_BORDER,
      padding: 8,
    });
  }

  /** Indentation from the enclosing blockquotes / list items. */
  private depth(): number {
    return (
      this.quoteDepth +
      (this.items.length > 0 ? this.items[this.items.length - 1].level + 1 : 0)
    );
  }

  private pushIndented(b: Block): void {
    const depth = this.depth();
    if (depth > 0) b.style.marginLeft = LIST_INDENT_PX * depth;
    this.blocks.push(b);
  }

  /** A paragraph indented by the enclosing blockquotes / list items. */
  private paragraph(inlines: Inline[], align?: BlockStyle['alignment']): void {
    const b = this.block('paragraph', inlines);
    if (align) b.style.alignment = align;
    this.pushIndented(b);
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
 * The alert kind when the blockquote opening at `tokens[i]` is a GitHub
 * alert: its first child is a paragraph starting with `[!KIND]` on a line of
 * its own.
 */
function calloutKindAt(tokens: Token[], i: number): CalloutKind | undefined {
  if (tokens[i + 1]?.type !== 'paragraph_open') return undefined;
  const inline = tokens[i + 2];
  if (inline?.type !== 'inline') return undefined;
  const m = CALLOUT_MARKER_RE.exec(inline.content);
  return m ? (m[1].toUpperCase() as CalloutKind) : undefined;
}

/**
 * markdown-it inline tokens → style runs. Nesting is tracked with counters so
 * `***x***` and overlapping spans resolve the way they render.
 */
function convertInlines(
  children: Token[],
  opts: MarkdownImportOptions,
): Inline[] {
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
        out.push({ text: opts.breaks ? '\n' : ' ', style: current() });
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
        const image = opts.images ? toImage(c, opts) : undefined;
        if (image) {
          out.push({ text: IMAGE_CHAR, style: { image } });
          break;
        }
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

/**
 * The inline image for an image token, or undefined to degrade it. Display
 * size: the title's `"WxH"` when given, else the natural size, else the
 * content width at 16:9 — in every case scaled down (never up) to fit the
 * content box, keeping the aspect ratio.
 */
function toImage(c: Token, opts: MarkdownImportOptions): ImageData | undefined {
  const images = opts.images!;
  const warn = opts.onWarning ?? (() => {});
  const authored = c.attrGet('src') ?? '';
  const src = authored ? images.resolveSrc(authored) : null;
  if (!src) {
    warn(
      `Image ${JSON.stringify(shorten(authored))} was inserted as a link: ` +
        'only https URLs and images uploaded to this workspace ' +
        '(upload_image) can be embedded.',
    );
    return undefined;
  }
  const maxW = images.contentWidth ?? DEFAULT_CONTENT_WIDTH;
  const maxH = images.contentHeight ?? DEFAULT_CONTENT_HEIGHT;
  const title = c.attrGet('title');
  const authoredSize = title ? parseImageSize(title) : undefined;
  const natural = images.naturalSize?.(authored);
  const size = authoredSize ??
    natural ?? { width: maxW, height: Math.round((maxW * 9) / 16) };
  const fitted = fitImage(size.width, size.height, maxW, maxH);
  if (!authoredSize && !natural) {
    const why = title
      ? `title ${JSON.stringify(shorten(title))} is not a "WIDTHxHEIGHT" size in px`
      : 'its size is unknown';
    warn(
      `Image ${JSON.stringify(shorten(authored))}: ${why}, so it was ` +
        `inserted at ${fitted.width}x${fitted.height}. Add a title like ` +
        '"640x360" to set its size.',
    );
  }
  const image: ImageData = { src, width: fitted.width, height: fitted.height };
  if (c.content) image.alt = c.content;
  if (natural) {
    image.originalWidth = natural.width;
    image.originalHeight = natural.height;
  }
  return image;
}

function shorten(s: string): string {
  return s.length > 120 ? `${s.slice(0, 117)}...` : s;
}

/** `"640x360"` (also `640X360`, `640×360`, spaces allowed) → size. */
function parseImageSize(
  title: string,
): { width: number; height: number } | undefined {
  // Linear: anchored at `^`, each `\s*` borders `\d` or `[x×]` (disjoint
  // classes, so a character can only be claimed one way) and the digit runs
  // are bounded at 5 — a failure backtracks over each run at most once.
  const m = /^\s*(\d{1,5})\s*[x×]\s*(\d{1,5})\s*$/i.exec(title);
  if (!m) return undefined;
  const width = Number(m[1]);
  const height = Number(m[2]);
  if (width < 1 || height < 1) return undefined;
  if (width > MAX_IMAGE_SIDE || height > MAX_IMAGE_SIDE) return undefined;
  return { width, height };
}

/** Scale down (never up) to fit `maxW` × `maxH`, keeping the aspect ratio. */
function fitImage(
  width: number,
  height: number,
  maxW: number,
  maxH: number,
): { width: number; height: number } {
  const scale = Math.min(1, maxW / width, maxH / height);
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

// ---------------------------------------------------------------------------
// Attribute braces
// ---------------------------------------------------------------------------

// Linear: anchored both ends, fixed length.
const HEX_COLOR_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

/**
 * Longest `{…}` attribute body considered, braces excluded. Real ones are a
 * few dozen characters (`color=#AABBCC bg=#AABBCC`, `.title align=center`);
 * the cap bounds the work per candidate whatever the input.
 */
const MAX_ATTR_BODY = 200;

/** `\s` as the attribute grammar means it, without a regex. */
function isSpace(ch: string | undefined): boolean {
  return ch !== undefined && /\s/.test(ch);
}

/** Split an attribute body on whitespace (`split(/\s+/)` is linear). */
function attrTokens(body: string): string[] {
  return body.split(/\s+/).filter(Boolean);
}

/** `#abc` / `#AABBCC` → `#AABBCC`; anything else → undefined. */
function normalizeHex(value: string): string | undefined {
  if (!HEX_COLOR_RE.test(value)) return undefined;
  const hex = value.slice(1).toUpperCase();
  return hex.length === 3
    ? `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`
    : `#${hex}`;
}

/**
 * `color=#hex bg=#hex` (either or both, each once) → the styles they set, or
 * undefined when anything in the braces is unknown or malformed.
 */
function parseSpanAttrs(body: string): Partial<InlineStyle> | undefined {
  if (body.length > MAX_ATTR_BODY) return undefined;
  const parts = attrTokens(body);
  if (parts.length === 0) return undefined;
  const style: Partial<InlineStyle> = {};
  for (const part of parts) {
    const eq = part.indexOf('=');
    const name = part.slice(0, eq);
    const hex = eq > 0 ? normalizeHex(part.slice(eq + 1)) : undefined;
    if ((name !== 'color' && name !== 'bg') || !hex) return undefined;
    const key = name === 'color' ? 'color' : 'backgroundColor';
    if (style[key] !== undefined) return undefined;
    style[key] = hex;
  }
  return style;
}

interface StyledChar {
  ch: string;
  style: InlineStyle;
}

/** Whether a run's text may hold attribute syntax (not code, not an image). */
function isPlainRun(inline: Inline): boolean {
  return (
    !isStructuralInline(inline) &&
    inline.style.fontFamily !== MARKDOWN_CODE_FONT
  );
}

/** A resolved colour span over `out` positions `[start, end)`. */
interface Span {
  start: number;
  end: number;
  style: Partial<InlineStyle>;
}

/**
 * Apply `[text]{color=#hex bg=#hex}` spans. markdown-it leaves an unresolved
 * `[text]` as literal brackets, so the spans are found in the converted runs:
 * a `]{…}` whose braces parse, paired with the nearest unmatched `[` before
 * it. The text between may cross bold/italic runs; code runs are opaque.
 *
 * Linear in the text, with no regex over it: one pass pairs brackets on a
 * stack and records each span as a range (its `[` is marked dropped rather
 * than spliced out, so positions stay put); a body scan stops at the first
 * `{`/`}`/newline or after `MAX_ATTR_BODY` characters, so no character is
 * scanned as a body twice. A second pass applies the ranges with a stack —
 * spans pair like brackets, so they nest — giving each character the
 * composed style of the spans around it, the innermost span winning, instead
 * of restyling a nested span's text once per enclosing span.
 */
function applySpanAttributes(inlines: Inline[]): Inline[] {
  if (!inlines.some((i) => isPlainRun(i) && i.text.includes(']{'))) {
    return inlines;
  }
  const chars: (StyledChar & { plain: boolean })[] = [];
  for (const inline of inlines) {
    const plain = isPlainRun(inline);
    if (isStructuralInline(inline)) {
      chars.push({ ch: inline.text, style: inline.style, plain: false });
      continue;
    }
    for (const ch of inline.text)
      chars.push({ ch, style: inline.style, plain });
  }

  const out: StyledChar[] = [];
  /** `out` positions dropped from the result: a span's `[`. */
  const dropped = new Set<number>();
  const spans: Span[] = [];
  /** Indexes into `out` of `[` not yet paired. */
  const opens: number[] = [];
  let i = 0;
  while (i < chars.length) {
    const c = chars[i];
    if (c.plain && c.ch === '[') {
      opens.push(out.length);
      out.push(c);
      i++;
      continue;
    }
    if (c.plain && c.ch === ']') {
      const open = opens.pop();
      if (
        open !== undefined &&
        chars[i + 1]?.plain &&
        chars[i + 1].ch === '{'
      ) {
        let j = i + 2;
        let body = '';
        while (
          j < chars.length &&
          body.length <= MAX_ATTR_BODY &&
          chars[j].plain &&
          !'{}\n'.includes(chars[j].ch)
        ) {
          body += chars[j].ch;
          j++;
        }
        const closed = chars[j]?.plain === true && chars[j].ch === '}';
        const style = closed ? parseSpanAttrs(body) : undefined;
        if (style) {
          // Drop the `[`, restyle what followed it, drop `]{…}`.
          dropped.add(open);
          spans.push({ start: open + 1, end: out.length, style });
          i = j + 1;
          continue;
        }
      }
    }
    out.push(c);
    i++;
  }
  if (spans.length === 0) {
    return mergeInlines(out.map(({ ch, style }) => ({ text: ch, style })));
  }

  // Outer spans first at a shared start, so the stack mirrors nesting.
  spans.sort((a, b) => a.start - b.start || b.end - a.end);
  const result: Inline[] = [];
  const active: { end: number; style: Partial<InlineStyle> }[] = [];
  let next = 0;
  for (let p = 0; p < out.length; p++) {
    while (active.length > 0 && active[active.length - 1].end <= p) {
      active.pop();
    }
    while (next < spans.length && spans[next].start === p) {
      const span = spans[next++];
      const outer = active[active.length - 1]?.style ?? {};
      active.push({ end: span.end, style: { ...outer, ...span.style } });
    }
    if (dropped.has(p)) continue;
    const { ch, style } = out[p];
    const span = active[active.length - 1];
    result.push({
      text: ch,
      style: span && !style.image ? { ...style, ...span.style } : style,
    });
  }
  return mergeInlines(result);
}

interface BlockAttributes {
  kind?: 'title' | 'subtitle';
  align?: BlockStyle['alignment'];
  /** The runs with the braces removed. */
  inlines: Inline[];
  /** The runs as written, for a block the attributes cannot apply to. */
  original: Inline[];
}

const ALIGNMENTS = ['left', 'center', 'right', 'justify'] as const;

/**
 * A trailing ` {.title}` / ` {.subtitle}` / ` {align=center}` (combinable)
 * on a block's text, removed from the runs. Undefined — braces left as
 * literal text — unless every attribute in them is known and valid.
 */
function takeBlockAttributes(inlines: Inline[]): BlockAttributes | undefined {
  const last = inlines[inlines.length - 1];
  if (!last || !isPlainRun(last)) return undefined;
  // Located by index scans rather than a regex such as
  // `/\s+\{([^{}\n]*)\}\s*$/`: unanchored at the start, that pattern is
  // retried from every whitespace run and is quadratic on a long line of
  // spaces. Here each step is a bounded backwards walk from the end:
  // trailing whitespace, a `}`, the nearest `{` within `MAX_ATTR_BODY`, then
  // the whitespace that must precede it — every character visited once.
  const text = last.text;
  let close = text.length;
  while (isSpace(text[close - 1])) close--;
  if (text[close - 1] !== '}') return undefined;
  close--;
  const open = text.lastIndexOf('{', close - 1);
  if (open < 0 || close - open - 1 > MAX_ATTR_BODY) return undefined;
  const body = text.slice(open + 1, close);
  if (body.includes('}') || body.includes('\n')) return undefined;
  let cut = open;
  while (isSpace(text[cut - 1])) cut--;
  if (cut === open) return undefined;

  const parts = attrTokens(body);
  if (parts.length === 0) return undefined;
  const attrs: Omit<BlockAttributes, 'inlines' | 'original'> = {};
  for (const part of parts) {
    if (part === '.title' || part === '.subtitle') {
      if (attrs.kind) return undefined;
      attrs.kind = part === '.title' ? 'title' : 'subtitle';
      continue;
    }
    const value = part.startsWith('align=') ? part.slice(6) : undefined;
    const align = ALIGNMENTS.find((v) => v === value);
    if (!align || attrs.align) return undefined;
    attrs.align = align;
  }
  const stripped = mergeInlines([
    ...inlines.slice(0, -1),
    { text: text.slice(0, cut), style: last.style },
  ]);
  return { ...attrs, inlines: stripped, original: inlines };
}

/** Drop a leading match of `re` from the runs' concatenated text. */
function stripLeadingText(inlines: Inline[], re: RegExp): Inline[] {
  const first = inlines[0];
  if (!first || !isPlainRun(first)) return inlines;
  const m = re.exec(first.text);
  if (!m) return inlines;
  const rest = first.text.slice(m[0].length).replace(/^ /, '');
  return mergeInlines([
    { text: rest, style: first.style },
    ...inlines.slice(1),
  ]);
}

/** Plain-blockquote look: italic, grey unless the author coloured it. */
function quoteStyled(inlines: Inline[]): Inline[] {
  return inlines.map((i) =>
    i.style.image
      ? i
      : {
          text: i.text,
          style: {
            ...i.style,
            italic: true,
            ...(i.style.color === undefined ? { color: QUOTE_COLOR } : {}),
          },
        },
  );
}

function sameStyle(a: InlineStyle, b: InlineStyle): boolean {
  const ka = Object.keys(a) as (keyof InlineStyle)[];
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => a[k] === b[k]);
}

/**
 * Merge adjacent same-style runs and drop empty ones. Images never merge:
 * each image inline describes exactly one picture.
 */
function mergeInlines(inlines: Inline[]): Inline[] {
  const out: Inline[] = [];
  for (const inline of inlines) {
    if (inline.text.length === 0) continue;
    const prev = out[out.length - 1];
    if (
      prev &&
      !isStructuralInline(prev) &&
      !isStructuralInline(inline) &&
      sameStyle(prev.style, inline.style)
    ) {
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
