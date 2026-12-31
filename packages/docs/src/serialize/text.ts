import type {
  Block,
  Document,
  HeaderFooter,
  Inline,
  TableCell,
} from '../model/types.js';
import { footnoteLabels, shownFootnotes, withReferencesApart } from '../model/footnotes.js';
import { regionSide, regionsOf } from '../model/page-regions.js';

/**
 * Options for the plaintext serializer.
 *
 * - `includeHeaderFooter` — emit the document header before, and footer
 *   after, the body. Defaults to `false` because headers/footers are a
 *   page-level decoration that doesn't survive a single linear stream.
 */
export interface TextOptions {
  includeHeaderFooter?: boolean;
}

/**
 * Serialize a `Document` to a plaintext stream.
 *
 * Rules:
 * - One block per line; blocks are joined with `\n`.
 * - All inline formatting is dropped.
 * - List items emit just their text (no `-` / `1.` markers — the caller
 *   gets a flat sequence and can renumber if it cares).
 * - Tables become tab-separated rows with `\n` between rows. Merges and
 *   nested tables are flattened (cell text only).
 * - `horizontal-rule` becomes a literal `----` line.
 * - `page-break` becomes a form-feed character on its own line; some
 *   downstream tools (`less`, paginators) treat it specially.
 * - A footnote's number stands where it is referred to, and the notes follow
 *   the body, a number before each.
 * - Image inlines render as `[image]`; page-number markers become `#`.
 */
export function serializeText(doc: Document, opts: TextOptions = {}): string {
  const includeHF = opts.includeHeaderFooter === true;
  const segments: string[] = [];

  if (includeHF) {
    for (const [key, region] of regionsOf(doc)) {
      if (regionSide(key) === 'header') segments.push(serializeHeaderFooter(region));
    }
  }

  const labels = footnoteLabels(doc);
  segments.push(serializeBlocks(withReferencesApart(doc.blocks), labels));
  for (const { id, blocks } of shownFootnotes(doc)) {
    segments.push(`${labels.get(id)} ${serializeBlocks(blocks)}`);
  }

  if (includeHF) {
    for (const [key, region] of regionsOf(doc)) {
      if (regionSide(key) === 'footer') segments.push(serializeHeaderFooter(region));
    }
  }

  return segments.filter((s) => s.length > 0).join('\n');
}

function serializeHeaderFooter(region: HeaderFooter): string {
  return serializeBlocks(region.blocks);
}

type Labels = ReadonlyMap<string, string>;
const NO_LABELS: Labels = new Map();

function serializeBlocks(blocks: Block[], labels = NO_LABELS): string {
  return blocks.map((block) => blockToText(block, labels)).join('\n');
}

function blockToText(block: Block, labels: Labels): string {
  switch (block.type) {
    case 'horizontal-rule':
      return '----';
    case 'page-break':
      return '\f';
    case 'table':
      return tableToText(block, labels);
    default:
      return inlinesToText(block.inlines, labels);
  }
}

function tableToText(block: Block, labels: Labels): string {
  if (!block.tableData) return '';
  return block.tableData.rows
    .map((row) => row.cells.map((cell) => cellToText(cell, labels)).join('\t'))
    .join('\n');
}

function cellToText(cell: TableCell, labels: Labels): string {
  // Cell content can itself contain multiple blocks (incl. nested
  // tables). Flatten them with a single space — newlines inside a cell
  // would shred the row's tab alignment. blockToText for a nested
  // `table` returns rows joined with `\n`, so we have to collapse any
  // line breaks (CR or LF) the joined string still contains, not just
  // the ones blockToText emits at top level.
  return cell.blocks.map((block) => blockToText(block, labels)).join(' ').replace(/[\r\n]+/g, ' ');
}

function inlinesToText(inlines: Inline[], labels: Labels): string {
  let out = '';
  for (const inline of inlines) {
    if (inline.style.image) {
      out += '[image]';
      continue;
    }
    if (inline.style.pageNumber) {
      out += '#';
      continue;
    }
    if (inline.style.footnote) {
      out += labels.get(inline.style.footnote) ?? '';
      continue;
    }
    // Strip stray ORC (U+FFFC) characters that aren't carrying
    // image/pageNumber styling — keeping them in plaintext just
    // produces tofu in terminals.
    out += inline.text.replace(/\uFFFC/g, '');
  }
  return out;
}
