import { z } from 'zod';
import type { PdfExportResponse } from '../api/v1/docs-export.controller';
import type { ToolDef } from './tools';
import { json } from './render';
import { seg } from './v1-client';

/**
 * Handing a finished document to the person
 * (docs/design/docs/docs-fillable-forms.md §3).
 */

function tool<S extends z.ZodObject>(def: ToolDef<S>): ToolDef {
  return def as unknown as ToolDef;
}

export const EXPORT_TOOLS: ToolDef[] = [
  tool({
    name: 'docs_export_pdf',
    title: 'Export document as PDF',
    class: 'write',
    description:
      'Make a PDF of a docs document and get a download link for the person. ' +
      'Give them the url as it is: it works without signing in, 5 times ' +
      'within 15 minutes, so do not open it yourself, and call again for a ' +
      'new one. The PDF shows the document as it is when the link is opened, ' +
      'later edits included. Tell the person what is not done: ' +
      'missingRequired (answers still blank), missingOneOf (groups that need ' +
      'one answer and have none), personOnly (what they must ' +
      'write or sign themselves), problems, and a page count that differs ' +
      'from expectedPages. Example: {document_id}.',
    inputSchema: z.object({
      document_id: z.string().min(1).describe('Document id (type doc)'),
    }),
    async handler({ document_id }, { v1 }) {
      const res = await v1.post<PdfExportResponse>(
        `documents/${seg(document_id)}/exports/pdf`,
      );
      return { text: json(res), structured: { ...res } };
    },
  }),
];
