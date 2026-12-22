import { z } from 'zod';
import type { Document as DocsDocument } from '@wafflebase/docs';
import type { ToolDef, ToolImage } from './tools';
import { json, truncate } from './render';
import { seg } from './v1-client';
import {
  DOCS_LINT_RULES,
  lintDocs,
  type DocsLintFinding,
  type DocsLintRule,
} from './lint/docs-lint';

/**
 * See-the-result tools (docs/design/mcp-preview.md): `render_preview`
 * returns a picture of a slide, board area or docs page rendered on the
 * server; `docs_lint` reports structural writing problems in a doc. Both
 * are read-only adapters over `/api/v1` read routes.
 */

function tool<S extends z.ZodObject>(def: ToolDef<S>): ToolDef {
  return def as unknown as ToolDef;
}

const documentId = z.string().min(1).describe('Document id');

function docPath(id: string, rest = ''): string {
  return `documents/${seg(id)}${rest}`;
}

/** What `GET .../preview` answers (api/v1/preview.controller.ts). */
interface PreviewResponse {
  format?: 'png' | 'svg';
  mimeType?: string;
  data?: string;
  svg?: string;
  width?: number;
  height?: number;
  label?: string;
  target?: Record<string, unknown>;
  notes?: string[];
  renderedAt?: string;
  documentUpdatedAt?: string;
}

/** SVG handed back as text when the server cannot rasterize. */
const MAX_SVG_CHARS = 40_000;

export const PREVIEW_TOOLS: ToolDef[] = [
  tool({
    name: 'render_preview',
    title: 'Render preview image',
    class: 'read',
    description:
      'See what a slide, board or docs page looks like: returns a PNG ' +
      'rendered from the current content (approximate text metrics). Use it ' +
      'after building or editing to check overlap, density, hierarchy and ' +
      'empty areas, then fix and render again. Slides: slide = 1-based ' +
      'number or id (default 1). Docs: page = 1-based (default 1). Boards: ' +
      'the whole board, or region {x, y, width, height} in board units to ' +
      'zoom in. width = output pixels (default 1280 slides, 1600 boards, ' +
      '1020 docs). Example: {document_id, slide: "3"}.',
    inputSchema: z.object({
      document_id: documentId,
      slide: z
        .string()
        .optional()
        .describe('Slides only: 1-based slide number or slide id'),
      page: z.number().int().min(1).optional().describe('Docs only: page'),
      region: z
        .object({
          x: z.number(),
          y: z.number(),
          width: z.number().positive(),
          height: z.number().positive(),
        })
        .optional()
        .describe('Boards only: area to show, in board units'),
      width: z
        .number()
        .int()
        .min(160)
        .max(2400)
        .optional()
        .describe('Output width in pixels'),
    }),
    async handler({ document_id, slide, page, region, width }, { v1 }) {
      const res =
        (await v1.get<PreviewResponse>(docPath(document_id, '/preview'), {
          format: 'png',
          slide,
          page,
          width,
          region: region
            ? [region.x, region.y, region.width, region.height].join(',')
            : undefined,
        })) ?? {};
      const freshness =
        `rendered ${res.renderedAt ?? 'now'} from the live document` +
        (res.documentUpdatedAt ? `, last edited ${res.documentUpdatedAt}` : '');
      const head =
        `Rendered ${res.label ?? 'preview'} of ${document_id} at ` +
        `${res.width ?? '?'}×${res.height ?? '?'} px (${freshness}).`;
      const notes = (res.notes ?? []).map((note) => `- ${note}`).join('\n');
      const structured = {
        label: res.label,
        target: res.target,
        width: res.width,
        height: res.height,
        format: res.format,
        notes: res.notes ?? [],
        documentUpdatedAt: res.documentUpdatedAt,
      };
      const images: ToolImage[] =
        res.format === 'png' && res.data
          ? [{ data: res.data, mimeType: 'image/png' }]
          : [];
      let text = notes ? `${head}\n${notes}` : head;
      if (images.length === 0 && res.svg) {
        text = truncate(
          `${text}\n\nSVG (no PNG rasterizer on this server):\n${res.svg}`,
          'Render a smaller region or a single slide.',
          MAX_SVG_CHARS,
        );
      }
      return { text, structured, images };
    },
  }),

  tool({
    name: 'docs_lint',
    title: 'Lint document writing',
    class: 'read',
    description:
      'Check a docs document for structural writing problems, each tied to ' +
      'a block id: sections with no lead sentence, bullet walls (more than ' +
      '7 items in a row), table cells over ~40 words, paragraphs over ~5 ' +
      'sentences or ~120 words, generic headings ("Overview", "개요"), ' +
      'appended change notes ("v0.2 갱신:", "Update:"), empty sections, ' +
      'headings deeper than H4. English and Korean. Advice, not errors: ' +
      'fix with the docs editing tools, then lint again. Example: ' +
      '{document_id, rules: ["bullet-wall"]}.',
    inputSchema: z.object({
      document_id: documentId,
      rules: z
        .array(z.enum(DOCS_LINT_RULES as [DocsLintRule, ...DocsLintRule[]]))
        .optional()
        .describe('Only these rules (default all)'),
    }),
    async handler({ document_id, rules }, { v1 }) {
      const meta = await v1.get<{ type?: string }>(docPath(document_id));
      if (meta?.type && meta.type !== 'doc') {
        throw new Error(
          `docs_lint reads doc documents; ${document_id} is a "${meta.type}" document` +
            (meta.type === 'slides' ? ' (use slides_lint)' : ''),
        );
      }
      const content = await v1.get<DocsDocument>(
        docPath(document_id, '/content'),
      );
      const blocks = Array.isArray(content?.blocks) ? content.blocks : [];
      const { findings, limited } = lintDocs(blocks, rules ? { rules } : {});
      const counts: Record<string, number> = {};
      for (const f of findings) counts[f.rule] = (counts[f.rule] ?? 0) + 1;
      const structured = {
        findings,
        counts,
        blockCount: blocks.length,
        ...(limited ? { limited } : {}),
      };
      const note = limited
        ? ` Linted only the first ${limited.lintedBlocks} block(s): the ` +
          `document exceeds the per-call ${limited.reason === 'blocks' ? 'block' : 'text'} limit.`
        : '';
      if (findings.length === 0) {
        return {
          text: `No findings in ${blocks.length} block(s).${note}`,
          structured,
        };
      }
      return {
        text: truncate(
          `${findings.length} finding(s) in ${blocks.length} block(s): ` +
            `${json(counts).replace(/\s+/g, ' ')}${note}\n\n` +
            findings.map(formatFinding).join('\n'),
          'Narrow with rules.',
        ),
        structured,
      };
    },
  }),
];

function formatFinding(f: DocsLintFinding): string {
  const cell = f.cell ? ` cell r${f.cell.row + 1}c${f.cell.col + 1}` : '';
  return (
    `- [${f.severity}] ${f.rule}: block ${f.blockId} (#${f.blockIndex + 1})` +
    `${cell}: ${f.message}${f.excerpt ? ` "${f.excerpt}"` : ''}`
  );
}
