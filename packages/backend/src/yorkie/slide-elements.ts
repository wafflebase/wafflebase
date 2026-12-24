import { DEFAULT_BLOCK_STYLE, generateBlockId } from '@wafflebase/docs';
import type { Block, BlockType, InlineStyle } from '@wafflebase/docs';
import {
  buildTableElement,
  makeDefaultSlidesTextBlock,
} from '@wafflebase/slides';
import type {
  Element,
  ElementInit,
  ShapeKind,
  Slide,
  TableSpec,
} from '@wafflebase/slides';
import { slideMarkdownToBlocks } from './slide-rich-text';
import { unwrapJson } from './yorkie-json';

/**
 * Element-level reads and text writes on one slide, for
 * `GET/PATCH …/slides/:slideId/elements` (docs/design/remote-mcp.md).
 *
 * The only whole-deck write the API had was `PUT …/content`, a destructive
 * replace; changing the words in one title meant rewriting every slide. These
 * helpers let an agent read what a slide holds and replace the text of a
 * single element, written the way the editor's `YorkieSlidesStore` commits a
 * text edit (`withTextElement` / `withShapeText`): one per-field assignment of
 * that element's `blocks`, so every other element, and every other field of
 * the same element, is left to whatever a collaborator wrote.
 */

/** One element as the API reports it. */
export type SlideElementSummary = {
  id: string;
  /** The element's `type`: `text`, `shape`, `image`, `table`, … */
  kind: Element['type'];
  /** Plain text, one line per paragraph; only on text-bearing elements. */
  text?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** The layout slot a placeholder fills (`title`, `body`, …). */
  placeholder?: string;
  /**
   * The group a nested element belongs to. Its frame is in that group's
   * local coordinates, as stored.
   */
  parentId?: string;
};

/** Element kinds whose text `PATCH` may replace. */
export type TextTargetKind = 'text' | 'shape';

/** The longest text one `PATCH` may write. */
export const MAX_ELEMENT_TEXT_LENGTH = 100_000;

/** Block types that hold a line of text; the others become paragraphs. */
const TEXT_BLOCK_TYPES: ReadonlySet<BlockType> = new Set<BlockType>([
  'paragraph',
  'title',
  'subtitle',
  'heading',
  'list-item',
]);

/**
 * Every element of `slide`, depth-first: a group, then its children, each
 * child carrying the group's id.
 */
export function listSlideElements(slide: Slide): SlideElementSummary[] {
  const out: SlideElementSummary[] = [];
  const walk = (elements: Element[] | undefined, parentId?: string) => {
    for (const el of elements ?? []) {
      out.push(summarizeElement(el, parentId));
      if (el.type === 'group') walk(el.data?.children, el.id);
    }
  };
  walk(slide.elements);
  return out;
}

export function summarizeElement(
  el: Element,
  parentId?: string,
): SlideElementSummary {
  const frame = el.frame ?? { x: 0, y: 0, w: 0, h: 0 };
  const blocks = elementBlocks(el);
  return {
    id: el.id,
    kind: el.type,
    ...(blocks !== undefined && { text: blocksToPlainText(blocks) }),
    x: frame.x,
    y: frame.y,
    width: frame.w,
    height: frame.h,
    ...(el.placeholderRef?.type && { placeholder: el.placeholderRef.type }),
    ...(parentId !== undefined && { parentId }),
  };
}

/**
 * The text body an element carries, or `undefined` for one that cannot hold
 * text. A shape always can — its body is created on first edit — so a shape
 * with none reads as empty text rather than as text-less.
 */
function elementBlocks(el: Element): Block[] | undefined {
  if (el.type === 'text') return el.data?.blocks ?? [];
  if (el.type === 'shape') return el.data?.text?.blocks ?? [];
  return undefined;
}

export function blocksToPlainText(blocks: Block[]): string {
  return blocks
    .map((b) => (b.inlines ?? []).map((i) => i.text ?? '').join(''))
    .join('\n');
}

/** Find an element anywhere on the slide, groups included. */
export function findSlideElement(
  slide: Slide,
  elementId: string,
): { element: Element; parentId?: string } | undefined {
  const walk = (
    elements: Element[] | undefined,
    parentId?: string,
  ): { element: Element; parentId?: string } | undefined => {
    for (const el of elements ?? []) {
      if (el.id === elementId) return { element: el, parentId };
      if (el.type === 'group') {
        const hit = walk(el.data?.children, el.id);
        if (hit) return hit;
      }
    }
    return undefined;
  };
  return walk(slide.elements);
}

export function textTargetKind(el: Element): TextTargetKind | undefined {
  return el.type === 'text' || el.type === 'shape' ? el.type : undefined;
}

/**
 * `text` as blocks styled like the element's current first run: every line
 * becomes a paragraph carrying the first block's paragraph style and type and
 * the first inline's character style. A placeholder seeded from its master
 * (`seedPlaceholderBlocks`) keeps its typography this way even while empty.
 *
 * A link, page-number field or inline image is content, not styling, so it is
 * dropped from the template rather than smeared over every new line.
 */
export function textToBlocks(text: string, current: Block[]): Block[] {
  const { template, inlineStyle } = firstRunTemplate(current);
  return text.split(/\r\n|\r|\n/).map((line) => ({
    ...structuredClone(template),
    id: generateBlockId(),
    inlines: [{ text: line, style: structuredClone(inlineStyle) }],
  }));
}

/** How a text write reads its `text`. */
export type TextFormat = 'plain' | 'markdown';

/**
 * `text` as blocks in `format`: plain is {@link textToBlocks}; Markdown (the
 * docs dialect, fitted to a text box by {@link slideMarkdownToBlocks}) starts
 * every block from the same first-run typography, so a placeholder keeps its
 * font and size and the Markdown only adds structure and emphasis.
 */
export function formatTextToBlocks(
  text: string,
  current: Block[],
  format: TextFormat = 'plain',
): Block[] {
  if (format === 'plain') return textToBlocks(text, current);
  const { template, inlineStyle } = firstRunTemplate(current);
  return slideMarkdownToBlocks(text, {
    inline: inlineStyle,
    block: template.style,
  }).map((block) => {
    if (block.type === 'list-item') return block;
    // A plain line takes the element's own block type (a title stays a
    // title) — but never a bullet: in Markdown, only `- ` makes one.
    if (template.type === 'list-item') return block;
    return {
      ...block,
      type: template.type,
      ...(template.headingLevel !== undefined && {
        headingLevel: template.headingLevel,
      }),
    };
  });
}

/**
 * The paragraph template and run style of `current`'s first run: the first
 * block's paragraph style and type and the first inline's character style.
 */
function firstRunTemplate(current: Block[]): {
  template: Omit<Block, 'id' | 'inlines'>;
  inlineStyle: InlineStyle;
} {
  const first = current.find((b) => b.inlines?.length) ?? current[0];
  const inlineStyle: InlineStyle = { ...(first?.inlines?.[0]?.style ?? {}) };
  delete inlineStyle.href;
  delete inlineStyle.pageNumber;
  delete inlineStyle.field;
  delete inlineStyle.image;

  const template: Omit<Block, 'id' | 'inlines'> = first
    ? {
        ...first,
        style: { ...DEFAULT_BLOCK_STYLE, ...(first.style ?? {}) },
      }
    : { type: 'paragraph', style: { ...DEFAULT_BLOCK_STYLE } };
  const shaped = template as Partial<Block>;
  delete shaped.id;
  delete shaped.inlines;
  delete shaped.tableData;
  if (!TEXT_BLOCK_TYPES.has(template.type)) {
    template.type = 'paragraph';
    delete shaped.headingLevel;
    delete shaped.listKind;
    delete shaped.listLevel;
  }
  return { template, inlineStyle };
}

/** The array/object slice of a Yorkie proxy the writer walks. */
type ProxyElement = {
  id?: unknown;
  type?: unknown;
  data?: Record<string, unknown>;
};

/**
 * Write `blocks` as the text of one element on the live root. Must run inside
 * `doc.update`.
 *
 * Mirrors `YorkieSlidesStore.withTextElement` / `withShapeText`: assign the
 * `blocks` field alone (a text element's `data.blocks`, a shape's
 * `data.text.blocks`), never the whole `data` or `text` object. Replacing a
 * nested Yorkie object is last-write-wins over every field under it, so a
 * peer's concurrent autofit or fill change on the same element would be lost.
 *
 * Returns whether the element was found. The caller validated the ids
 * against the same root a moment earlier, so `false` only means the element
 * vanished in between.
 */
export function writeElementBlocks(
  slides: Iterable<ProxyElement & { elements?: Iterable<ProxyElement> }>,
  slideId: string,
  elementId: string,
  blocks: Block[],
): boolean {
  let slide: { elements?: Iterable<ProxyElement> } | undefined;
  for (const s of slides) {
    if (s.id === slideId) {
      slide = s;
      break;
    }
  }
  if (!slide) return false;
  const el = findProxyElement(slide.elements, elementId);
  if (!el) return false;
  if (el.type === 'text') {
    if (el.data) el.data.blocks = blocks;
    else el.data = { blocks };
    return true;
  }
  if (el.type === 'shape') {
    if (!el.data) {
      el.data = { text: { blocks } };
      return true;
    }
    // Presence read through `unwrapJson`, not `in`: the proxy does not honor
    // `in` for a field an earlier change added (see `withShapeText`).
    const text = el.data.text as Record<string, unknown> | undefined;
    if (unwrapJson(text) !== undefined && text) text.blocks = blocks;
    else el.data.text = { blocks };
    return true;
  }
  return false;
}

function findProxyElement(
  elements: Iterable<ProxyElement> | undefined,
  elementId: string,
): ProxyElement | undefined {
  for (const el of elements ?? []) {
    if (el.id === elementId) return el;
    if (el.type === 'group') {
      const children = el.data?.children as Iterable<ProxyElement> | undefined;
      const hit = findProxyElement(children, elementId);
      if (hit) return hit;
    }
  }
  return undefined;
}

// --- adding elements ---------------------------------------------------------

/**
 * The shapes `POST …/elements` can add: the common basic shapes and block
 * arrows a generated deck reaches for. The engine knows ~180 presets; the
 * rest stay reachable through `PUT …/content`.
 */
export const ADDABLE_SHAPE_KINDS = [
  'rect',
  'roundRect',
  'ellipse',
  'triangle',
  'diamond',
  'pentagon',
  'hexagon',
  'chevron',
  'rightArrow',
  'leftArrow',
  'upArrow',
  'downArrow',
  'star5',
  'cloud',
  'heart',
] as const satisfies readonly ShapeKind[];

export type AddableShapeKind = (typeof ADDABLE_SHAPE_KINDS)[number];

/** How a new element's text looks and is read. Colors are `#RRGGBB`. */
export type NewTextStyle = {
  fontSize?: number;
  bold?: boolean;
  italic?: boolean;
  color?: string;
  align?: 'left' | 'center' | 'right';
  /** Line height as a multiple of the font size (1.0–3.0). */
  lineHeight?: number;
  /** How `text` is read; default plain. */
  format?: TextFormat;
};

export type NewFrame = { x: number; y: number; w: number; h: number };

/** A validated `POST …/elements` request. */
export type NewElementSpec =
  | ({ type: 'text'; frame: NewFrame; text: string } & NewTextStyle)
  | ({
      type: 'shape';
      frame: NewFrame;
      shape: AddableShapeKind;
      text?: string;
      fill?: string;
    } & NewTextStyle)
  | { type: 'image'; frame: NewFrame; src: string; alt?: string }
  | { type: 'table'; table: TableSpec; format?: TextFormat };

/**
 * The element `spec` describes, styled the way the editor's insert tools
 * style a fresh one (`buildInsertElement`): a text box that grows with its
 * text, seeded from the slide default run (theme text color, 18 pt); a shape
 * filled with the theme's first accent and outlined in its text color. Theme
 * roles rather than fixed colors, so the element follows a theme change.
 */
export function buildElementInit(spec: NewElementSpec): ElementInit {
  if (spec.type === 'table') {
    return spec.format === 'markdown'
      ? buildTableElement(spec.table, slideMarkdownToBlocks)
      : buildTableElement(spec.table);
  }
  const frame = { ...spec.frame, rotation: 0 };
  switch (spec.type) {
    case 'text':
      return {
        type: 'text',
        frame,
        data: { autofit: 'grow', blocks: styledBlocks(spec.text, spec) },
      };
    case 'shape':
      return {
        type: 'shape',
        frame,
        data: {
          kind: spec.shape,
          fill: spec.fill
            ? { kind: 'srgb', value: spec.fill }
            : { kind: 'role', role: 'accent1' },
          stroke: { color: { kind: 'role', role: 'text' }, width: 1 },
          ...(spec.text
            ? { text: { blocks: styledBlocks(spec.text, spec) } }
            : {}),
        },
      };
    case 'image':
      return {
        type: 'image',
        frame,
        data: { src: spec.src, ...(spec.alt ? { alt: spec.alt } : {}) },
      };
  }
}

function styledBlocks(text: string, style: NewTextStyle): Block[] {
  const seed = makeDefaultSlidesTextBlock();
  const run = seed.inlines[0].style as Record<string, unknown>;
  if (style.fontSize !== undefined) run.fontSize = style.fontSize;
  if (style.bold) run.bold = true;
  if (style.italic) run.italic = true;
  if (style.color) run.color = { kind: 'srgb', value: style.color };
  if (style.align) seed.style = { ...seed.style, alignment: style.align };
  if (style.lineHeight !== undefined) {
    seed.style = { ...seed.style, lineHeight: style.lineHeight };
  }
  return formatTextToBlocks(text, [seed], style.format);
}

/**
 * Append `element` to the top level of one slide on the live root. Must run
 * inside `doc.update`. One `push` onto that slide's `elements`, as
 * `YorkieSlidesStore.addElement` does, so a concurrent edit to any other
 * element of the slide survives. Returns whether the slide was found.
 */
export function pushSlideElement(
  slides: Iterable<{ id?: unknown; elements?: { push(el: unknown): unknown } }>,
  slideId: string,
  element: Element,
): boolean {
  for (const s of slides) {
    if (s.id !== slideId) continue;
    if (s.elements) s.elements.push(element);
    else (s as { elements?: unknown }).elements = [element];
    return true;
  }
  return false;
}

// --- speaker notes -----------------------------------------------------------

/**
 * `text` as speaker-note blocks: one paragraph per line, styled like the
 * slide's current first note run when it has one. Empty text clears them.
 */
export function textToNotes(text: string, current: Block[]): Block[] {
  if (text === '') return [];
  return textToBlocks(text, current);
}

/**
 * Write one slide's speaker notes on the live root. Must run inside
 * `doc.update`. Assigns that slide's `notes` field alone — the write
 * `YorkieSlidesStore.withNotes` makes. Returns whether the slide was found.
 */
export function writeSlideNotes(
  slides: Iterable<{ id?: unknown; notes?: unknown }>,
  slideId: string,
  notes: Block[],
): boolean {
  for (const s of slides) {
    if (s.id !== slideId) continue;
    s.notes = notes;
    return true;
  }
  return false;
}
