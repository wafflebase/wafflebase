import { z } from 'zod';
import type { ToolDef } from './tools';
import { json, truncate } from './render';
import { seg, type V1Client } from './v1-client';

/**
 * Board drawing tools (docs/design/remote-mcp.md § MCP tools): list what is
 * on a board with ids, add sections, text, shapes and glued connectors, and
 * fix mistakes by moving, restyling or deleting elements. Each is a thin
 * adapter over the `/api/v1/.../board/*` routes (`api/v1/board.controller.ts`),
 * which build every element with the canvas's own factories.
 */

function tool<S extends z.ZodObject>(def: ToolDef<S>): ToolDef {
  return def as unknown as ToolDef;
}

const documentId = z.string().min(1).describe('Board document id');
const coord = z.number().describe('Board px; x grows right, y grows down');
const size = z.number().positive().max(100_000);
const hexColor = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/)
  .describe('#RRGGBB');

/** Placement-language shared by the add tools. */
const PLACEMENT =
  'Coordinates are board pixels for the top-left corner (x right, y down); ' +
  'omit them to place in free space beside the existing content.';

/** Mirrors `AGENT_SHAPE_KINDS` in `@wafflebase/board`. */
const SHAPE_KINDS = [
  'rect',
  'roundRect',
  'ellipse',
  'diamond',
  'triangle',
  'hexagon',
  'parallelogram',
  'can',
  'cloud',
  'chevron',
  'rightArrow',
] as const;

/** Mirrors `ARROWHEAD_KINDS` in `@wafflebase/board`. */
const ARROWHEADS = [
  'triangle',
  'triangle-open',
  'diamond',
  'diamond-open',
  'circle',
  'circle-open',
  'square',
  'square-open',
] as const;

const STICKY_COLOR_NAMES = 'yellow, green, blue, pink, orange, purple';
const SECTION_COLOR_NAMES = 'gray, yellow, green, blue, pink, purple';

function boardPath(id: string, rest: string): string {
  return `documents/${seg(id)}/board${rest}`;
}

interface Frame {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface ElementSummary {
  id: string;
  kind: string;
  text?: string;
  color?: string;
  frame: Frame;
  section?: string;
  title?: string;
  locked?: true;
  hidden?: true;
  from?: string;
  to?: string;
}

const r = (n: number) => Math.round(n);

function oneLine(text: string, max = 80): string {
  const flat = text.replace(/\s*\n\s*/g, ' / ');
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** `id kind x,y wxh "text" …` — one line per element, back to front. */
export function formatBoardElements(elements: ElementSummary[]): string {
  if (elements.length === 0) return 'The board is empty.';
  const lines = elements.map((el) => {
    const parts = [el.id, el.kind];
    if (el.kind === 'connector') {
      parts.push(`${el.from ?? '(free)'} -> ${el.to ?? '(free)'}`);
    } else {
      const f = el.frame;
      parts.push(`${r(f.x)},${r(f.y)} ${r(f.w)}x${r(f.h)}`);
    }
    if (el.title !== undefined) parts.push(`"${oneLine(el.title)}"`);
    else if (el.text !== undefined) parts.push(`"${oneLine(el.text)}"`);
    if (el.color) parts.push(el.color);
    if (el.section) parts.push(`in ${el.section}`);
    if (el.locked) parts.push('locked');
    if (el.hidden) parts.push('hidden');
    return parts.join('  ');
  });
  return (
    `${elements.length} elements (id  kind  x,y wxh  "text"  color  section), ` +
    `back to front:\n${lines.join('\n')}`
  );
}

async function each<T, R>(
  items: T[],
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  // Sequential: each placement sees the elements the previous one added.
  const out: R[] = [];
  for (const item of items) out.push(await fn(item));
  return out;
}

function result(value: unknown) {
  const structured =
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : { result: value };
  return { text: json(value), structured };
}

async function addSection(
  v1: V1Client,
  documentId: string,
  s: {
    title: string;
    element_ids?: string[];
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    color?: string;
    layout?: 'wrap' | 'grid';
    columns?: number;
  },
) {
  const hasFrame =
    s.x !== undefined &&
    s.y !== undefined &&
    s.width !== undefined &&
    s.height !== undefined;
  const at =
    !hasFrame && s.x !== undefined && s.y !== undefined
      ? { x: s.x, y: s.y }
      : undefined;
  return v1.post(boardPath(documentId, '/sections'), {
    title: s.title,
    ...(s.element_ids?.length ? { elementIds: s.element_ids } : {}),
    ...(hasFrame && !s.element_ids?.length
      ? { frame: { x: s.x, y: s.y, w: s.width, h: s.height } }
      : {}),
    ...(at ? { at } : {}),
    ...(s.color ? { color: s.color } : {}),
    ...(s.layout ? { layout: s.layout } : {}),
    ...(s.columns ? { columns: s.columns } : {}),
  });
}

export const BOARD_TOOLS: ToolDef[] = [
  tool({
    name: 'board_list_elements',
    title: 'List board elements',
    class: 'read',
    description:
      'List every element on a board, one line each: id, kind (sticky, ' +
      'shape, text, section, connector, image…), position and size in ' +
      'board pixels, text, colour and enclosing section. Call it before ' +
      'editing a board so you can reference elements by id in ' +
      'board_add_connectors, board_update_elements, board_delete_elements ' +
      'or as near. Example: { document_id: "b1" }.',
    inputSchema: z.object({ document_id: documentId }),
    async handler({ document_id }, { v1 }) {
      const res = await v1.get<{ elements?: ElementSummary[] }>(
        boardPath(document_id, '/elements'),
      );
      const elements = res?.elements ?? [];
      return {
        text: truncate(
          formatBoardElements(elements),
          'Use read_document for the full JSON.',
        ),
        structured: { elements },
      };
    },
  }),

  tool({
    name: 'board_add_sections',
    title: 'Add board sections',
    class: 'write',
    description:
      'Add titled sections: the frames, lanes or columns that group a ' +
      'board. Give element_ids to wrap existing elements where they are ' +
      '(layout "grid" first arranges them in a tidy grid), or x, y, width, ' +
      `height for an empty frame to fill later. ${PLACEMENT} Colours: ` +
      `${SECTION_COLOR_NAMES}. Elements inside a section move with it. ` +
      'Example: { sections: [{ title: "Now", x: 0, y: 0, width: 600, ' +
      'height: 900, color: "green" }] }.',
    inputSchema: z.object({
      document_id: documentId,
      sections: z
        .array(
          z.object({
            title: z.string().min(1).max(500),
            element_ids: z
              .array(z.string().min(1))
              .max(500)
              .optional()
              .describe('Elements to wrap'),
            x: coord.optional(),
            y: coord.optional(),
            width: size.optional(),
            height: size.optional(),
            color: z.string().optional().describe(SECTION_COLOR_NAMES),
            layout: z
              .enum(['wrap', 'grid'])
              .optional()
              .describe('With element_ids: wrap in place (default) or grid'),
            columns: z.number().int().min(1).max(100).optional(),
          }),
        )
        .min(1)
        .max(50),
    }),
    async handler({ document_id, sections }, { v1 }) {
      const added = await each(sections, (s) => addSection(v1, document_id, s));
      return result({ sections: added });
    },
  }),

  tool({
    name: 'board_add_text',
    title: 'Add board text',
    class: 'write',
    description:
      'Add free text to a board: headings, titles, captions, a summary. ' +
      'Use font_size 32–64 with bold for headings, 18 for body. Place at ' +
      'x, y, or beside the element id given as near (side right, left, ' +
      `below, above). ${PLACEMENT} Example: { texts: [{ text: "Q3 ` +
      'roadmap", x: 0, y: -120, font_size: 48, bold: true }] }.',
    inputSchema: z.object({
      document_id: documentId,
      texts: z
        .array(
          z.object({
            text: z.string().min(1).max(10_000),
            x: coord.optional(),
            y: coord.optional(),
            width: size.optional().describe('Box width, default 400'),
            font_size: z.number().min(6).max(200).optional(),
            bold: z.boolean().optional(),
            color: hexColor.optional(),
            near: z.string().optional().describe('Element id to sit beside'),
            side: z.enum(['right', 'left', 'below', 'above']).optional(),
          }),
        )
        .min(1)
        .max(50),
    }),
    async handler({ document_id, texts }, { v1 }) {
      const added = await each(texts, (t) =>
        v1.post(boardPath(document_id, '/text'), {
          text: t.text,
          ...(t.x !== undefined && t.y !== undefined ? { x: t.x, y: t.y } : {}),
          ...(t.width ? { w: t.width } : {}),
          ...(t.font_size ? { fontSize: t.font_size } : {}),
          ...(t.bold !== undefined ? { bold: t.bold } : {}),
          ...(t.color ? { color: t.color } : {}),
          ...(t.near ? { near: t.near } : {}),
          ...(t.side ? { side: t.side } : {}),
        }),
      );
      return result({ texts: added });
    },
  }),

  tool({
    name: 'board_add_shapes',
    title: 'Add board shapes',
    class: 'write',
    description:
      'Add diagram shapes with text: process boxes (rect, roundRect), ' +
      'decisions (diamond), start/end (ellipse), data stores (can), and ' +
      'more. Then link them with board_add_connectors. Default size ' +
      `240x120. ${PLACEMENT} Fill colour: ${STICKY_COLOR_NAMES} or ` +
      '#RRGGBB (default white with a dark border). Example: { shapes: ' +
      '[{ kind: "roundRect", text: "Sign up", x: 0, y: 0 }, { kind: ' +
      '"diamond", text: "Verified?", x: 360, y: 0, color: "yellow" }] }.',
    inputSchema: z.object({
      document_id: documentId,
      shapes: z
        .array(
          z.object({
            kind: z.enum(SHAPE_KINDS).optional().describe('Default rect'),
            text: z.string().max(10_000).optional(),
            x: coord.optional(),
            y: coord.optional(),
            width: size.optional(),
            height: size.optional(),
            color: z.string().optional().describe('Fill: name or #RRGGBB'),
            text_color: hexColor.optional(),
            border_color: hexColor.optional(),
            font_size: z.number().min(6).max(200).optional(),
            bold: z.boolean().optional(),
          }),
        )
        .min(1)
        .max(500),
      near: z
        .string()
        .optional()
        .describe('Element id to place unpositioned shapes beside'),
      columns: z.number().int().min(1).max(100).optional(),
    }),
    async handler({ document_id, shapes, near, columns }, { v1 }) {
      return result(
        await v1.post(boardPath(document_id, '/shapes'), {
          shapes: shapes.map((s) => ({
            kind: s.kind ?? 'rect',
            ...(s.text !== undefined ? { text: s.text } : {}),
            ...(s.x !== undefined && s.y !== undefined
              ? { x: s.x, y: s.y }
              : {}),
            ...(s.width ? { w: s.width } : {}),
            ...(s.height ? { h: s.height } : {}),
            ...(s.color ? { color: s.color } : {}),
            ...(s.text_color ? { textColor: s.text_color } : {}),
            ...(s.border_color ? { borderColor: s.border_color } : {}),
            ...(s.font_size ? { fontSize: s.font_size } : {}),
            ...(s.bold !== undefined ? { bold: s.bold } : {}),
          })),
          ...(near ? { near } : {}),
          ...(columns ? { columns } : {}),
        }),
      );
    },
  }),

  tool({
    name: 'board_add_connectors',
    title: 'Add board connectors',
    class: 'write',
    description:
      'Draw arrows between board elements (stickies, shapes, text, ' +
      'sections) to show flow or relationships, instead of writing "→" in ' +
      'text. Ends attach to the facing sides and follow the elements when ' +
      'they move. Optional label sits on the line. arrows: end (default), ' +
      'both, none; routing: straight (default), elbow, curved. Ids come from ' +
      'board_list_elements or the add tools. Example: { connectors: [{ ' +
      'from: "a1", to: "b2", label: "yes" }] }.',
    inputSchema: z.object({
      document_id: documentId,
      connectors: z
        .array(
          z.object({
            from: z.string().min(1).describe('Source element id'),
            to: z.string().min(1).describe('Target element id'),
            label: z.string().max(10_000).optional(),
            arrows: z.enum(['end', 'both', 'none']).optional(),
            arrowhead: z.enum(ARROWHEADS).optional(),
            routing: z.enum(['straight', 'elbow', 'curved']).optional(),
            color: hexColor.optional(),
            dashed: z.boolean().optional(),
          }),
        )
        .min(1)
        .max(500),
    }),
    async handler({ document_id, connectors }, { v1 }) {
      return result(
        await v1.post(boardPath(document_id, '/connectors'), {
          connectors: connectors.map((c) => ({
            from: c.from,
            to: c.to,
            ...(c.label ? { label: c.label } : {}),
            ...(c.arrows ? { arrows: c.arrows } : {}),
            ...(c.arrowhead ? { arrowhead: c.arrowhead } : {}),
            ...(c.routing ? { routing: c.routing } : {}),
            ...(c.color ? { color: c.color } : {}),
            ...(c.dashed ? { dashed: true } : {}),
          })),
        }),
      );
    },
  }),

  tool({
    name: 'board_update_elements',
    title: 'Update board elements',
    class: 'write',
    overwrites: true,
    description:
      'Fix or rearrange board elements by id: move (x and y, top-left), ' +
      'resize (width / height), replace text (a sticky, shape or text box; ' +
      'a section title; a connector label, "" removes it) or recolour (a ' +
      `sticky or shape fill: ${STICKY_COLOR_NAMES} or #RRGGBB; a section: ` +
      `${SECTION_COLOR_NAMES}; text or connector: #RRGGBB). A moved section ` +
      'carries its contents; connectors follow. All-or-nothing. Example: ' +
      '{ updates: [{ id: "a1", x: 400, y: 0, text: "Launch", color: "green" }] }.',
    inputSchema: z.object({
      document_id: documentId,
      updates: z
        .array(
          z.object({
            id: z.string().min(1),
            x: coord.optional(),
            y: coord.optional(),
            width: size.optional(),
            height: size.optional(),
            text: z.string().max(10_000).optional(),
            color: z.string().optional(),
          }),
        )
        .min(1)
        .max(500),
    }),
    async handler({ document_id, updates }, { v1 }) {
      for (const u of updates) {
        if ((u.x === undefined) !== (u.y === undefined)) {
          throw new Error(`Update for ${u.id}: give both x and y, or neither.`);
        }
      }
      return result(
        await v1.patch(
          boardPath(document_id, '/elements'),
          updates.map((u) => ({
            id: u.id,
            ...(u.x !== undefined ? { x: u.x, y: u.y } : {}),
            ...(u.width ? { w: u.width } : {}),
            ...(u.height ? { h: u.height } : {}),
            ...(u.text !== undefined ? { text: u.text } : {}),
            ...(u.color ? { color: u.color } : {}),
          })),
        ),
      );
    },
  }),

  tool({
    name: 'board_delete_elements',
    title: 'Delete board elements',
    class: 'sensitive',
    description:
      'Delete board elements by id, e.g. a misplaced sticky or a wrong ' +
      'connector. Deleting a section keeps its contents; a connector ' +
      'attached to a deleted element stays with that end left loose (delete ' +
      'it too if unwanted). Locked sections cannot be deleted. Call ' +
      'snapshot_document first for a large cleanup. Example: { document_id: ' +
      '"b1", ids: ["a1", "c3"] }.',
    inputSchema: z.object({
      document_id: documentId,
      ids: z
        .array(
          z
            .string()
            .min(1)
            .regex(/^[^,]+$/),
        )
        .min(1)
        .max(500),
    }),
    async handler({ document_id, ids }, { v1 }) {
      return result(
        await v1.delete(boardPath(document_id, '/elements'), {
          ids: ids.join(','),
        }),
      );
    },
  }),
];
