import {
  serializeMarkdown,
  serializeText,
  type Block,
  type Document,
} from '@wafflebase/docs';
import {
  flattenElements,
  type Element,
  type Slide,
  type SlidesDocument,
  type TextBody,
} from '@wafflebase/slides';

/**
 * Text a tool hands back to the model is capped: a whole workbook or a long
 * document would blow the client's context window, and the model can always
 * narrow the read (tab, range, slide) and ask again.
 */
export const MAX_OUTPUT_CHARS = 60_000;

export function truncate(
  text: string,
  hint: string,
  max = MAX_OUTPUT_CHARS,
): string {
  if (text.length <= max) return text;
  return (
    text.slice(0, max) +
    `\n\n[truncated: showing ${max} of ${text.length} characters. ${hint}]`
  );
}

/** A docs document as Markdown (lossy: layout and styling are dropped). */
export function docsToMarkdown(doc: Document | undefined): string {
  if (!doc || !Array.isArray(doc.blocks)) return '';
  return serializeMarkdown(doc);
}

/**
 * A deck as a text outline: one `## Slide N` section per slide with its id,
 * then the text of every text box, shape label and table cell in element
 * order. Mirrors the CLI's `slides content --format md`, plus the ids the
 * slide tools take.
 */
export function deckToOutline(
  deck: SlidesDocument | undefined,
  only?: (slide: Slide, index: number) => boolean,
): string {
  const slides = Array.isArray(deck?.slides) ? deck.slides : [];
  const sections: string[] = [];
  slides.forEach((slide, i) => {
    if (only && !only(slide, i)) return;
    const parts = [`## Slide ${i + 1} (id: ${slide.id})`];
    const body = serializeMarkdown({ blocks: slideBlocks(slide) });
    if (body.trim()) parts.push(body);
    const notes = Array.isArray(slide.notes) ? slide.notes : [];
    if (notes.length > 0) {
      const text = serializeText({ blocks: notes }).trim();
      if (text) parts.push(`### Speaker notes\n\n${text}`);
    }
    sections.push(parts.join('\n\n'));
  });
  return sections.join('\n\n');
}

function slideBlocks(slide: Slide): Block[] {
  const blocks: Block[] = [];
  const elements = Array.isArray(slide.elements) ? slide.elements : [];
  for (const el of flattenElements(elements)) {
    for (const body of textBodies(el)) {
      blocks.push(...(body.blocks ?? []));
    }
  }
  return blocks;
}

/** Stored decks may hold an element without `data`; skip it, never throw. */
function textBodies(el: Element): TextBody[] {
  switch (el.type) {
    case 'text':
      return el.data ? [el.data] : [];
    case 'shape':
      return el.data?.text ? [el.data.text] : [];
    case 'table':
      return (el.data?.rows ?? []).flatMap((row) =>
        row.cells.map((cell) => cell.body),
      );
    default:
      return [];
  }
}

export function json(value: unknown): string {
  return JSON.stringify(value, null, 2);
}
