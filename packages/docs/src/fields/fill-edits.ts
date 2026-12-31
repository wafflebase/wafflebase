import type { Block, Document, Inline, InlineStyle } from '../model/types.js';
import { besideStyle, getBlockText } from '../model/types.js';
import type { FillEdit, FillSpan } from '../model/fields.js';
import { normalizeInlines } from '../store/block-helpers.js';

/**
 * A copy of `doc` with the edits made; what they do not touch is shared with
 * it. Throws when a paragraph is not there once, or no longer reads as it did
 * when the edits were planned.
 */
export function applyFillEdits(doc: Document, edits: FillEdit[]): Document {
  if (edits.length === 0) return doc;
  const open = new Map(edits.map((edit) => [edit.block, edit]));
  const done = new Set<string>();

  const edited = (blocks: Block[], shaded: boolean): Block[] => {
    let changed = false;
    const next = blocks.map((block) => {
      const copy = editBlock(block, shaded);
      changed ||= copy !== block;
      return copy;
    });
    return changed ? next : blocks;
  };

  const editBlock = (block: Block, shaded: boolean): Block => {
    if (block.tableData) {
      let changed = false;
      const rows = block.tableData.rows.map((row) => {
        let rowChanged = false;
        const cells = row.cells.map((cell) => {
          const inner = edited(cell.blocks, !!cell.style?.backgroundColor);
          if (inner === cell.blocks) return cell;
          rowChanged = true;
          return { ...cell, blocks: inner };
        });
        changed ||= rowChanged;
        return rowChanged ? { ...row, cells } : row;
      });
      return changed ? { ...block, tableData: { ...block.tableData, rows } } : block;
    }
    const edit = open.get(block.id);
    if (!edit) return block;
    if (done.has(block.id) || getBlockText(block) !== edit.expected) {
      throw new Error(`Paragraph ${block.id} changed after the fill was planned`);
    }
    done.add(block.id);
    const style = edit.keepWords ? { ...block.style, keepWords: true } : block.style;
    return { ...block, style, inlines: editInlines(block.inlines, edit.spans, shaded) };
  };

  const blocks = edited(doc.blocks, false);
  for (const id of open.keys()) if (!done.has(id)) throw new Error(`Paragraph ${id} is gone`);
  return { ...doc, blocks };
}

function editInlines(inlines: Inline[], spans: FillSpan[], shaded: boolean): Inline[] {
  const length = inlines.reduce((sum, inline) => sum + inline.text.length, 0);
  const out: Inline[] = [];
  let pos = 0;
  for (const span of spans) {
    if (span.start < pos || span.end < span.start || span.end > length) throw new Error('Fill spans overlap');
    out.push(...slice(inlines, pos, span.start));
    const replaced = slice(inlines, span.start, span.end);
    if (span.text !== '' && replaced.map((inline) => inline.text).join('') === span.text) {
      // Same words, new look: each run keeps the rest of its own style.
      out.push(...replaced.map(({ text, style }) => ({ text, style: restyle(style, span) })));
    } else {
      const style = { ...styleAt(inlines, replaced, span.start) };
      // It would show as a patch on the cell's own shading.
      if (shaded) delete style.backgroundColor;
      out.push({ text: span.text, style: restyle(style, span) });
    }
    pos = span.end;
  }
  out.push(...slice(inlines, pos, length));
  return normalizeInlines(out);
}

/** The first replaced character's style, or that of the character before. */
function styleAt(inlines: Inline[], replaced: Inline[], start: number): InlineStyle {
  const before = replaced[0] ?? slice(inlines, start - 1, start)[0] ?? inlines[0];
  return besideStyle(before?.style ?? {});
}

function restyle(style: InlineStyle, { fontSize, charScale, strikethrough }: FillSpan): InlineStyle {
  const next = { ...style };
  if (fontSize !== undefined) next.fontSize = fontSize;
  if (charScale === 1) delete next.charScale;
  else if (charScale !== undefined) next.charScale = charScale;
  if (strikethrough === true) next.strikethrough = true;
  if (strikethrough === false) {
    delete next.strikethrough;
    delete next.strikeStyle;
  }
  return next;
}

/** The runs of `[from, to)`, cut at both ends. */
function slice(inlines: Inline[], from: number, to: number): Inline[] {
  const out: Inline[] = [];
  let pos = 0;
  for (const { text, style } of inlines) {
    const start = Math.max(from, pos);
    const end = Math.min(to, pos + text.length);
    if (start < end) out.push({ text: text.slice(start - pos, end - pos), style });
    pos += text.length;
  }
  return out;
}
