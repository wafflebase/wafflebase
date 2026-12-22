import { z } from 'zod';
import { BUILT_IN_THEMES } from '@wafflebase/slides';
import type { ToolDef } from './tools';
import { json, truncate } from './render';
import { seg } from './v1-client';

/**
 * Deck-building tools (docs/design/remote-mcp.md § MCP tools): discover a
 * deck's layouts and coordinate system, place text boxes, shapes and images,
 * write speaker notes, duplicate and reorder slides, and check the result
 * with slide lint. Each is a thin adapter over one `/api/v1` slides route.
 */

function tool<S extends z.ZodObject>(def: ToolDef<S>): ToolDef {
  return def as unknown as ToolDef;
}

const documentId = z.string().min(1).describe('Document id');
const slideId = z.string().min(1).describe('Slide id');

function docPath(id: string, rest = ''): string {
  return `documents/${seg(id)}${rest}`;
}

/** Mirrors `ADDABLE_SHAPE_KINDS` in `yorkie/slide-elements.ts`. */
const SHAPES = [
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
] as const;

const LINT_RULES = [
  'overflow',
  'out-of-bounds',
  'overlap',
  'contrast',
  'min-font',
  'edge-margin',
  'token-wrap',
  'empty-region',
  'inset-inconsistent',
  'vertical-budget',
  'fake-table',
] as const;

const hexColor = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/)
  .describe('#RRGGBB');

const THEME_IDS = BUILT_IN_THEMES.map((t) => t.id) as [string, ...string[]];

const COLOR_SLOTS = [
  'text',
  'background',
  'textSecondary',
  'backgroundAlt',
  'accent1',
  'accent2',
  'accent3',
  'accent4',
  'accent5',
  'accent6',
  'hyperlink',
  'visitedHyperlink',
] as const;

const imageIdField = z
  .string()
  .optional()
  .describe('Image id returned by upload_image');

/**
 * What slide Markdown offers, in every slides tool description that names
 * it. It is the docs_insert_markdown dialect (one parser,
 * `slideMarkdownToBlocks`); guide topic `markdown` lists the differences.
 */
const SLIDE_MARKDOWN =
  '"- " bullets (nest by indenting to the parent\'s text), "1. " ' +
  'numbering, **bold**, *italic*, [text]{color=#hex bg=#hex}, links; ' +
  'each line is a paragraph, headings become bold lines';

function formatField(fallback: 'plain' | 'markdown') {
  return z
    .enum(['plain', 'markdown'])
    .optional()
    .describe(
      `How text is read; default ${fallback}. markdown is the ` +
        `docs_insert_markdown dialect: ${SLIDE_MARKDOWN}.`,
    );
}

const frameFields = {
  x: z.number(),
  y: z.number(),
  width: z.number().positive(),
  height: z.number().positive(),
};

const textFields = {
  text: z
    .string()
    .optional()
    .describe(
      'Text (required for text; optional shape label). Newlines start paragraphs.',
    ),
  format: formatField('plain'),
  font_size: z.number().min(1).max(400).optional().describe('Points'),
  bold: z.boolean().optional(),
  italic: z.boolean().optional(),
  color: hexColor.optional().describe('Text color, #RRGGBB'),
  align: z.enum(['left', 'center', 'right']).optional(),
  line_height: z
    .number()
    .min(1)
    .max(3)
    .optional()
    .describe('Line spacing, a multiple of the font size'),
};

const tableFields = {
  x: z.number(),
  y: z.number(),
  width: z.number().positive().describe('Total width in slide units'),
  height: z
    .number()
    .positive()
    .optional()
    .describe('Minimum total height; rows grow to fit their text'),
  rows: z
    .array(z.array(z.string()).min(1).max(20))
    .min(1)
    .max(50)
    .describe('Cell text, row by row; short rows are padded'),
  header: z
    .boolean()
    .optional()
    .describe('Style the first row as a header; default true'),
  column_widths: z
    .array(z.number().positive())
    .optional()
    .describe('Relative column widths, e.g. [2, 1, 1]; default equal'),
  font_size: z
    .number()
    .min(1)
    .max(400)
    .optional()
    .describe('Points; default 18'),
  header_fill: hexColor
    .optional()
    .describe('Header fill; default theme accent'),
  header_color: hexColor.optional().describe('Header text color'),
  cell_fills: z
    .array(
      z.object({
        row: z.number().int().min(1).describe('1-based; the header is row 1'),
        col: z.number().int().min(1),
        fill: hexColor,
      }),
    )
    .optional(),
  format: formatField('plain'),
};

/** One extra element of slides_build: a slides_add_element or a table. */
const buildElement = z.object({
  type: z.enum(['text', 'shape', 'image', 'table']),
  x: z.number(),
  y: z.number(),
  width: z.number().positive(),
  height: z
    .number()
    .positive()
    .optional()
    .describe('Required except for tables'),
  ...textFields,
  shape: z.enum(SHAPES).optional(),
  fill: hexColor.optional(),
  image_id: imageIdField,
  src: z.string().url().optional(),
  alt: z.string().max(1000).optional(),
  rows: tableFields.rows.optional(),
  header: tableFields.header,
  column_widths: tableFields.column_widths,
  header_fill: tableFields.header_fill,
  header_color: tableFields.header_color,
  cell_fills: tableFields.cell_fills,
});

function pick(
  pairs: Array<[string, unknown]>,
  into: Record<string, unknown> = {},
): Record<string, unknown> {
  for (const [key, value] of pairs) if (value !== undefined) into[key] = value;
  return into;
}

function imageRef(args: { image_id?: string; src?: string; alt?: string }) {
  return pick([
    ['imageId', args.image_id],
    ['src', args.src],
    ['alt', args.alt],
  ]);
}

/** snake_case element args → the v1 `POST …/elements` body. */
function elementBody(args: {
  type: string;
  x: number;
  y: number;
  width: number;
  height?: number;
  text?: string;
  format?: string;
  font_size?: number;
  bold?: boolean;
  italic?: boolean;
  color?: string;
  align?: string;
  line_height?: number;
  shape?: string;
  fill?: string;
  image_id?: string;
  src?: string;
  alt?: string;
}): Record<string, unknown> {
  return pick([
    ['type', args.type],
    ['x', args.x],
    ['y', args.y],
    ['width', args.width],
    ['height', args.height],
    ['text', args.text],
    ['format', args.format],
    ['fontSize', args.font_size],
    ['bold', args.bold],
    ['italic', args.italic],
    ['color', args.color],
    ['align', args.align],
    ['lineHeight', args.line_height],
    ['shape', args.shape],
    ['fill', args.fill],
    ['imageId', args.image_id],
    ['src', args.src],
    ['alt', args.alt],
  ]);
}

/** snake_case table args → the v1 `POST …/elements` table body. */
function tableBody(args: {
  x: number;
  y: number;
  width: number;
  height?: number;
  rows?: string[][];
  header?: boolean;
  column_widths?: number[];
  font_size?: number;
  header_fill?: string;
  header_color?: string;
  cell_fills?: Array<{ row: number; col: number; fill: string }>;
  format?: string;
}): Record<string, unknown> {
  return pick([
    ['type', 'table'],
    ['x', args.x],
    ['y', args.y],
    ['width', args.width],
    ['height', args.height],
    ['rows', args.rows],
    ['header', args.header],
    ['columnWidths', args.column_widths],
    ['fontSize', args.font_size],
    ['headerFill', args.header_fill],
    ['headerColor', args.header_color],
    ['cellFills', args.cell_fills],
    ['format', args.format],
  ]);
}

export const SLIDES_TOOLS: ToolDef[] = [
  tool({
    name: 'slides_list_layouts',
    title: 'List slide layouts',
    class: 'read',
    description:
      "List a deck's slide layouts with their ids, names and placeholder " +
      'types (title, body, …), plus the slide size (slideWidth, ' +
      'slideHeight) that element positions are measured in.',
    inputSchema: z.object({ document_id: documentId }),
    async handler({ document_id }, { v1 }) {
      const result = await v1.get<Record<string, unknown>>(
        docPath(document_id, '/layouts'),
      );
      return { text: json(result), structured: { ...result } };
    },
  }),

  tool({
    name: 'slides_add_element',
    title: 'Add slide element',
    class: 'write',
    description:
      'Add a text box, shape or image on top of a slide. x, y, width and ' +
      'height are in slide units: the slide is 1920 wide and 1080 tall ' +
      'for 16:9 (a deck may differ; its layouts report the size). For an ' +
      'image, upload with upload_image first (returns imageId) and pass ' +
      'image_id, or give an https src. With format "markdown" text may use ' +
      `${SLIDE_MARKDOWN}. Prefer slides_build for whole ` +
      'slides and slides_add_table for tables. Returns the element id.',
    inputSchema: z.object({
      document_id: documentId,
      slide_id: slideId,
      type: z.enum(['text', 'shape', 'image']),
      ...frameFields,
      ...textFields,
      shape: z.enum(SHAPES).optional().describe('Shape kind; default rect'),
      fill: hexColor.optional().describe('Shape fill, #RRGGBB'),
      image_id: imageIdField,
      src: z.string().url().optional().describe('https image URL'),
      alt: z.string().max(1000).optional().describe('Image description'),
    }),
    async handler(args, { v1 }) {
      return json(
        await v1.post(
          docPath(args.document_id, `/slides/${seg(args.slide_id)}/elements`),
          elementBody(args),
        ),
      );
    },
  }),

  tool({
    name: 'slides_add_table',
    title: 'Add slide table',
    class: 'write',
    description:
      'Add a real table to a slide — never fake one with aligned text ' +
      'boxes. rows is the cell text row by row; the first row is styled ' +
      'as a header (bold on an accent band) unless header is false. Height ' +
      'fits the text. Example: rows [["Plan","Price"],["Free","$0"]], ' +
      'x 160, y 300, width 1600, column_widths [2,1].',
    inputSchema: z.object({
      document_id: documentId,
      slide_id: slideId,
      ...tableFields,
    }),
    async handler(args, { v1 }) {
      return json(
        await v1.post(
          docPath(args.document_id, `/slides/${seg(args.slide_id)}/elements`),
          tableBody(args),
        ),
      );
    },
  }),

  tool({
    name: 'slides_build',
    overwrites: true,
    title: 'Build slide',
    class: 'write',
    description:
      'Create a whole slide in one call — or replace one (slide_id) — and ' +
      'get its lint findings back. Pick a layout by id or name ' +
      '(slides_list_layouts), fill its placeholders by role (title, ' +
      'subtitle, body, caption, big_number) and add extra elements ' +
      '(text, shape, image, table). Text is Markdown: ' +
      `${SLIDE_MARKDOWN}. Layout ` +
      'image-text takes image for its left half. Example: {layout: ' +
      '"title-body", title: "Why now", body: "- **Cost** fell 40%\\n- Demand ' +
      'doubled"}. Fix any findings before moving on.',
    inputSchema: z.object({
      document_id: documentId,
      slide_id: z
        .string()
        .min(1)
        .optional()
        .describe('Replace this slide instead of adding one'),
      index: z
        .number()
        .int()
        .min(1)
        .optional()
        .describe('1-based position for a new slide; default the end'),
      layout: z
        .string()
        .optional()
        .describe(
          'Layout id or name; default chosen from the texts given ' +
            '(title+body → title-body)',
        ),
      title: z.string().optional(),
      subtitle: z.string().optional(),
      body: z
        .union([z.string(), z.array(z.string()).min(1).max(4)])
        .optional()
        .describe('Body text; an array fills multi-column body slots in order'),
      caption: z.string().optional(),
      big_number: z
        .string()
        .optional()
        .describe('The figure for the big-number layout, e.g. "42%"'),
      format: formatField('markdown'),
      image: z
        .object({
          image_id: imageIdField,
          src: z.string().url().optional().describe('https image URL'),
          alt: z.string().max(1000).optional(),
        })
        .optional()
        .describe("Picture for the layout's image area (image-text)"),
      elements: z
        .array(buildElement)
        .max(50)
        .optional()
        .describe('Extra elements, each like slides_add_element/add_table'),
      notes: z.string().max(100_000).optional().describe('Speaker notes'),
      background: hexColor.optional().describe('Slide background, #RRGGBB'),
    }),
    async handler(args, { v1 }) {
      const body: Record<string, unknown> = {};
      const optional: Array<[string, unknown]> = [
        ['slideId', args.slide_id],
        ['index', args.index],
        ['layout', args.layout],
        ['title', args.title],
        ['subtitle', args.subtitle],
        ['body', args.body],
        ['caption', args.caption],
        ['bigNumber', args.big_number],
        ['format', args.format],
        ['notes', args.notes],
        ['background', args.background],
      ];
      for (const [key, value] of optional) {
        if (value !== undefined) body[key] = value;
      }
      if (args.image) body.image = imageRef(args.image);
      if (args.elements) {
        body.elements = args.elements.map((el) =>
          el.type === 'table' ? tableBody(el) : elementBody(el),
        );
      }
      const built = await v1.post<{ index?: number } & Record<string, unknown>>(
        docPath(args.document_id, '/slides/build'),
        body,
      );
      const lint = await v1.get<{ findings?: unknown[] }>(
        docPath(args.document_id, '/lint'),
        { slide: built?.index },
      );
      const findings = Array.isArray(lint?.findings) ? lint.findings : [];
      return truncate(
        json({ ...built, lint: { count: findings.length, findings } }),
        'Narrow with slides_lint.',
      );
    },
  }),

  tool({
    name: 'slides_set_background',
    overwrites: true,
    title: 'Set slide background',
    class: 'write',
    description:
      "Set one slide's background to a solid color, an image stretched " +
      'over the slide (image_id from upload_image, or an https src), or ' +
      'both (the color shows through transparent parts). Give neither to ' +
      "clear it back to the theme's background. Keep text readable on it.",
    inputSchema: z.object({
      document_id: documentId,
      slide_id: slideId,
      color: hexColor.optional().describe('Background color, #RRGGBB'),
      image_id: imageIdField,
      src: z.string().url().optional().describe('https image URL'),
    }),
    async handler({ document_id, slide_id, color, image_id, src }, { v1 }) {
      return json(
        await v1.request(
          'PUT',
          docPath(document_id, `/slides/${seg(slide_id)}/background`),
          {
            body: {
              ...(color ? { color } : {}),
              ...imageRef({ image_id, src }),
            },
          },
        ),
      );
    },
  }),

  tool({
    name: 'slides_set_theme',
    overwrites: true,
    title: 'Set deck theme',
    class: 'write',
    description:
      "Switch a deck's theme and/or override its color slots and fonts. " +
      'Elements bound to theme colors (new text, shapes, table headers) ' +
      'follow. Set it before building slides: placeholder fonts are fixed ' +
      'when a slide is created. Example: {theme_id: "swiss", colors: ' +
      '{accent1: "#A93F48"}, fonts: {heading: "Georgia"}}.',
    inputSchema: z.object({
      document_id: documentId,
      theme_id: z.enum(THEME_IDS).optional().describe('Built-in theme'),
      colors: z
        .partialRecord(z.enum(COLOR_SLOTS), hexColor)
        .optional()
        .describe(
          'Color slots: text, background, textSecondary, backgroundAlt, ' +
            'accent1–accent6, hyperlink',
        ),
      fonts: z
        .object({
          heading: z.string().max(100).optional(),
          body: z.string().max(100).optional(),
        })
        .optional()
        .describe('Font family names'),
    }),
    async handler({ document_id, theme_id, colors, fonts }, { v1 }) {
      return json(
        await v1.patch(docPath(document_id, '/theme'), {
          ...(theme_id ? { themeId: theme_id } : {}),
          ...(colors ? { colors } : {}),
          ...(fonts ? { fonts } : {}),
        }),
      );
    },
  }),

  tool({
    name: 'slides_set_notes',
    overwrites: true,
    title: 'Set speaker notes',
    class: 'write',
    description:
      "Replace one slide's speaker notes with the given text (one " +
      'paragraph per line). Empty text clears them.',
    inputSchema: z.object({
      document_id: documentId,
      slide_id: slideId,
      text: z.string().max(100_000),
    }),
    async handler({ document_id, slide_id, text }, { v1 }) {
      return json(
        await v1.request(
          'PUT',
          docPath(document_id, `/slides/${seg(slide_id)}/notes`),
          { body: { text } },
        ),
      );
    },
  }),

  tool({
    name: 'slides_duplicate_slide',
    title: 'Duplicate slide',
    class: 'write',
    description:
      'Copy a slide with all its elements and notes, placing the copy ' +
      'right after it. Returns the new slide id and position.',
    inputSchema: z.object({ document_id: documentId, slide_id: slideId }),
    async handler({ document_id, slide_id }, { v1 }) {
      return json(
        await v1.post(
          docPath(document_id, `/slides/${seg(slide_id)}/duplicate`),
        ),
      );
    },
  }),

  tool({
    name: 'slides_move_slide',
    title: 'Move slide',
    class: 'write',
    description:
      'Move a slide to a 1-based position; a position past the end moves ' +
      'it to the end.',
    inputSchema: z.object({
      document_id: documentId,
      slide_id: slideId,
      index: z.number().int().min(1).describe('1-based target position'),
    }),
    async handler({ document_id, slide_id, index }, { v1 }) {
      return json(
        await v1.post(docPath(document_id, `/slides/${seg(slide_id)}/move`), {
          index,
        }),
      );
    },
  }),

  tool({
    name: 'slides_lint',
    title: 'Lint slides',
    class: 'read',
    description:
      'Check a deck for likely visual problems without rendering it: text ' +
      'overflowing its box, elements off the slide or overlapping, low ' +
      'contrast, text too small (min-font: under 12pt), crowded edges, ' +
      'content taller than the safe area (vertical-budget), tables faked ' +
      'with aligned text boxes (fake-table). Findings are advisory and ' +
      'come from a font-free estimate. Optionally one slide (1-based) or ' +
      'a subset of rules.',
    inputSchema: z.object({
      document_id: documentId,
      slide: z.number().int().min(1).optional().describe('1-based slide'),
      rules: z.array(z.enum(LINT_RULES)).min(1).optional(),
    }),
    async handler({ document_id, slide, rules }, { v1 }) {
      const result = await v1.get<{ findings?: unknown[] }>(
        docPath(document_id, '/lint'),
        {
          slide,
          rules: rules ? rules.join(',') : undefined,
        },
      );
      const findings = Array.isArray(result?.findings) ? result.findings : [];
      return truncate(
        json({ count: findings.length, findings }),
        'Narrow with slide or rules.',
      );
    },
  }),
];
