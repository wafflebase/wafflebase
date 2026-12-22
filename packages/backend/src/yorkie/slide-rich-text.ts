import {
  DEFAULT_BLOCK_STYLE,
  generateBlockId,
  parseMarkdownToBlocks,
} from '@wafflebase/docs';
import type {
  Block,
  BlockStyle,
  Inline,
  InlineStyle,
  StoredColor,
} from '@wafflebase/docs';

/** The typography every produced block starts from: its run and paragraph style. */
export type SlideTextBase = { inline: InlineStyle; block: BlockStyle };

/**
 * Markdown → slide text blocks, for agents writing slide text through the API
 * (`slides_build`, `slides_set_text`/`slides_add_element`/`slides_add_table`
 * with `format: 'markdown'`).
 *
 * One dialect: the text is parsed by the docs importer
 * (`parseMarkdownToBlocks`, the reader behind `docs_insert_markdown`), so the
 * syntax — CommonMark lists and emphasis, `[text]{color=#hex bg=#hex}`, links,
 * `{align=…}` — means the same thing in a slide as in a doc. This only fits
 * the result to a slide text box:
 *
 * - **Base style.** Every run starts from `base.inline` and every block from
 *   `base.block` (the element's own typography: a placeholder's master font,
 *   size and colour); what the Markdown set explicitly (bold, italic,
 *   strikethrough, colour, highlight, link, code font, alignment, quote
 *   indent) goes on top. Colours become `{ kind: 'srgb' }`, as slides store
 *   them.
 * - **Lines.** The importer runs with `breaks`, so a single newline is not
 *   folded into a space; in a paragraph each line becomes its own paragraph
 *   (blank lines only separate, as before). In a list item the line break
 *   stays inside the item. This is the one difference from
 *   `docs_insert_markdown`, where CommonMark folds a newline to a space.
 * - **Headings** (`#`…`######`, `{.title}`, `{.subtitle}`) become bold
 *   paragraphs: a slide's hierarchy comes from its placeholders, not heading
 *   levels.
 * - **Boxes** the docs importer builds as one-cell tables (callouts, code
 *   blocks) are unwrapped: their paragraphs are kept (a callout's bold label
 *   line, code in monospace), the box fill and border are not. A GFM table
 *   becomes one paragraph per row, cells joined by ` | ` — use a table
 *   element (`slides_add_table`) for a real table.
 * - **Dropped**: horizontal rules and page breaks, which carry no text.
 * - **Images** stay linked alt text (no `images` option is passed).
 */
export function slideMarkdownToBlocks(
  markdown: string,
  base: SlideTextBase,
): Block[] {
  const out: Block[] = [];
  for (const block of flatten(
    parseMarkdownToBlocks(markdown, { breaks: true }),
  )) {
    out.push(...toSlideBlocks(block, base));
  }
  if (out.length === 0) out.push(styled(paragraph([]), base));
  return out;
}

/** Unwrap tables and drop textless blocks, in reading order. */
function flatten(blocks: Block[]): Block[] {
  const out: Block[] = [];
  for (const block of blocks) {
    if (block.type === 'horizontal-rule' || block.type === 'page-break') {
      continue;
    }
    if (block.type !== 'table') {
      out.push(block);
      continue;
    }
    for (const row of block.tableData?.rows ?? []) {
      if (row.cells.length === 1) {
        out.push(...flatten(row.cells[0].blocks));
        continue;
      }
      const inlines: Inline[] = [];
      row.cells.forEach((cell, i) => {
        if (i > 0) inlines.push({ text: ' | ', style: {} });
        inlines.push(...(cell.blocks[0]?.inlines ?? []));
      });
      out.push(paragraph(inlines));
    }
  }
  return out;
}

/** One importer block as slide blocks: headings flattened, lines split. */
function toSlideBlocks(block: Block, base: SlideTextBase): Block[] {
  if (
    block.type === 'heading' ||
    block.type === 'title' ||
    block.type === 'subtitle'
  ) {
    const bold = block.inlines.map((i) => ({
      text: i.text,
      style: { ...i.style, bold: true },
    }));
    return [styled({ ...paragraph(bold), style: block.style }, base)];
  }
  if (block.type !== 'paragraph') return [styled(block, base)];
  return splitLines(block.inlines).map((inlines, i) =>
    styled(
      { ...block, id: i === 0 ? block.id : generateBlockId(), inlines },
      base,
    ),
  );
}

/** Runs split at each in-run `\n`: one run list per line. */
function splitLines(inlines: Inline[]): Inline[][] {
  const lines: Inline[][] = [[]];
  for (const inline of inlines) {
    inline.text.split('\n').forEach((text, i) => {
      if (i > 0) lines.push([]);
      if (text) lines[lines.length - 1].push({ text, style: inline.style });
    });
  }
  return lines;
}

function paragraph(inlines: Inline[]): Block {
  return {
    id: generateBlockId(),
    type: 'paragraph',
    inlines,
    style: { ...DEFAULT_BLOCK_STYLE },
  };
}

/** `block` with `base` under its explicit run and paragraph styles. */
function styled(block: Block, base: SlideTextBase): Block {
  const inlines = block.inlines.map((i) => ({
    text: i.text,
    style: { ...base.inline, ...srgbColors(i.style) },
  }));
  return {
    ...block,
    inlines:
      inlines.length > 0 ? inlines : [{ text: '', style: { ...base.inline } }],
    style: {
      ...DEFAULT_BLOCK_STYLE,
      ...base.block,
      ...explicitBlockStyle(block.style),
    },
  };
}

/** The block-style fields the importer set away from its defaults. */
function explicitBlockStyle(style: BlockStyle): Partial<BlockStyle> {
  const out: Record<string, unknown> = {};
  const defaults = DEFAULT_BLOCK_STYLE as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(style)) {
    if (value !== undefined && value !== defaults[key]) out[key] = value;
  }
  return out as Partial<BlockStyle>;
}

/** The importer's `#RRGGBB` strings as the `srgb` colours slides store. */
function srgbColors(style: InlineStyle): InlineStyle {
  const out = { ...style };
  if (typeof out.color === 'string') out.color = srgb(out.color);
  if (typeof out.backgroundColor === 'string') {
    out.backgroundColor = srgb(out.backgroundColor);
  }
  return out;
}

function srgb(value: string): StoredColor {
  return { kind: 'srgb', value };
}
