import { LOCALES } from '@wafflebase/core/i18n';
import { z } from 'zod';
import type { DocumentMeta, ToolDef } from './tools';
import { json } from './render';
import { seg } from './v1-client';
import { withUrl } from './web-url';

/**
 * Starting points for authoring: duplicate a document or start one from a
 * template. Each returns the new document's id and, when `FRONTEND_URL` is
 * configured, its editor URL.
 */

function tool<S extends z.ZodObject>(def: ToolDef<S>): ToolDef {
  return def as unknown as ToolDef;
}

const TEMPLATE_TYPES = [
  'sheet',
  'doc',
  'slides',
  'note',
  'board',
  'form',
] as const;

const folderId = z
  .uuid()
  .optional()
  .describe('Folder id to create the document in; defaults to the root');

/** The new document's id, title, type, folder and editor URL. */
function created(doc: DocumentMeta) {
  return withUrl({
    id: doc.id,
    title: doc.title,
    type: doc.type,
    ...(doc.folderId ? { folderId: doc.folderId } : {}),
  });
}

interface TemplateCard {
  id: string;
  title?: string;
  documentType?: string;
  description?: string | null;
  category?: string | null;
  tags?: string[];
  locale?: string;
  fillable?: boolean;
  useCount?: number;
}

export const CREATE_TOOLS: ToolDef[] = [
  tool({
    name: 'copy_document',
    title: 'Copy document',
    class: 'write',
    description:
      'Duplicate a document into the same folder as "<title> (copy)". ' +
      "Returns the copy's id and web URL; the original is unchanged.",
    inputSchema: z.object({
      document_id: z.string().min(1).describe('Document id to copy'),
    }),
    async handler({ document_id }, { v1 }) {
      const doc = created(
        await v1.post<DocumentMeta>(`documents/${seg(document_id)}/copy`),
      );
      return { text: json(doc), structured: doc };
    },
  }),

  tool({
    name: 'list_templates',
    title: 'List templates',
    class: 'read',
    description:
      "List document templates: the workspace's own gallery by default, or " +
      'the public gallery. Returns id, title, type, description, category, ' +
      'tags, language and use count for each, plus nextCursor for the next ' +
      'page. fillable: true is an official form with fields to fill in ' +
      '(guide topic fields).',
    inputSchema: z.object({
      scope: z
        .enum(['workspace', 'public'])
        .optional()
        .default('workspace')
        .describe('"workspace" (this workspace\'s templates) or "public"'),
      type: z.enum(TEMPLATE_TYPES).optional().describe('Only this type'),
      locale: z
        .enum(LOCALES)
        .optional()
        .describe('Only this language; Korean forms are "ko"'),
      query: z
        .string()
        .min(1)
        .max(200)
        .optional()
        .describe('Text to look for in titles and descriptions'),
      limit: z.number().int().min(1).max(50).optional().default(24),
      cursor: z.uuid().optional().describe('nextCursor from a previous page'),
    }),
    async handler({ scope, type, locale, query, limit, cursor }, { v1 }) {
      const page = await v1.get<{
        items?: TemplateCard[];
        nextCursor?: string | null;
      }>('templates', { scope, type, locale, q: query, limit, cursor });
      const templates = (page?.items ?? []).map((t) => ({
        id: t.id,
        title: t.title,
        type: t.documentType,
        description: t.description ?? null,
        category: t.category ?? null,
        tags: t.tags ?? [],
        locale: t.locale ?? null,
        fillable: t.fillable === true,
        useCount: t.useCount ?? 0,
      }));
      const result = { templates, nextCursor: page?.nextCursor ?? null };
      return { text: json(result), structured: result };
    },
  }),

  tool({
    name: 'create_from_template',
    title: 'Create from template',
    class: 'write',
    description:
      'Create a new document in the workspace from a template (ids from ' +
      "list_templates). Returns the new document's id and web URL. Read " +
      'guide (topic for its type) before filling it in. When it is ' +
      'fillable, read guide topic fields and go on with docs_list_fields.',
    inputSchema: z.object({
      template_id: z.string().min(1).describe('Template id'),
      folder_id: folderId,
    }),
    async handler({ template_id, folder_id }, { v1 }) {
      const res = await v1.post<DocumentMeta & { fillable?: boolean }>(
        `templates/${seg(template_id)}/use`,
        folder_id ? { folderId: folder_id } : {},
      );
      const doc = { ...created(res), fillable: res.fillable === true };
      return { text: json(doc), structured: doc };
    },
  }),
];
