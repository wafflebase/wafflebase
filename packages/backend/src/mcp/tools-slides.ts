import { z } from 'zod';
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
] as const;

const hexColor = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/)
  .describe('#RRGGBB');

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
      'for 16:9 (a deck may differ; its layouts report the size). An image ' +
      'comes from a workspace image id or an https URL. New elements use ' +
      'theme colors unless color or fill is given. Returns the element id.',
    inputSchema: z.object({
      document_id: documentId,
      slide_id: slideId,
      type: z.enum(['text', 'shape', 'image']),
      x: z.number(),
      y: z.number(),
      width: z.number().positive(),
      height: z.number().positive(),
      text: z
        .string()
        .optional()
        .describe(
          'Text (required for text; optional shape label). Newlines start paragraphs.',
        ),
      font_size: z.number().min(1).max(400).optional().describe('Points'),
      bold: z.boolean().optional(),
      color: hexColor.optional().describe('Text color, #RRGGBB'),
      align: z.enum(['left', 'center', 'right']).optional(),
      shape: z.enum(SHAPES).optional().describe('Shape kind; default rect'),
      fill: hexColor.optional().describe('Shape fill, #RRGGBB'),
      image_id: z
        .string()
        .optional()
        .describe('Workspace image id (as returned by an image upload)'),
      src: z.string().url().optional().describe('https image URL'),
      alt: z.string().max(1000).optional().describe('Image description'),
    }),
    async handler(args, { v1 }) {
      const body: Record<string, unknown> = {
        type: args.type,
        x: args.x,
        y: args.y,
        width: args.width,
        height: args.height,
      };
      const optional: Array<[string, unknown]> = [
        ['text', args.text],
        ['fontSize', args.font_size],
        ['bold', args.bold],
        ['color', args.color],
        ['align', args.align],
        ['shape', args.shape],
        ['fill', args.fill],
        ['imageId', args.image_id],
        ['src', args.src],
        ['alt', args.alt],
      ];
      for (const [key, value] of optional) {
        if (value !== undefined) body[key] = value;
      }
      return json(
        await v1.post(
          docPath(args.document_id, `/slides/${seg(args.slide_id)}/elements`),
          body,
        ),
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
      'contrast, text too small, crowded edges. Findings are advisory and ' +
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
