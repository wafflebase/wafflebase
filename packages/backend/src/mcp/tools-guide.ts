import { z } from 'zod';
import type { ToolDef } from './tools';
import { GUIDE_TOPICS, GUIDES } from './guides';

/**
 * Just-in-time authoring guidance (docs/design/remote-mcp.md § Content
 * quality). The server instructions are sent on every connection, so they
 * stay short and point here; each topic is read once, when the model is
 * about to create that kind of content. Static text: no /api/v1 call.
 */

function tool<S extends z.ZodObject>(def: ToolDef<S>): ToolDef {
  return def as unknown as ToolDef;
}

export const GUIDE_TOOLS: ToolDef[] = [
  tool({
    name: 'guide',
    title: 'Read authoring guide',
    class: 'read',
    description:
      'Short, concrete guidance for making good Wafflebase content. Call it ' +
      'before creating or substantially rewriting a document, with the ' +
      'topic for its type: docs, slides, boards, sheets, diagrams (flows, ' +
      'architectures, timelines), editorial (writing and choosing tables, ' +
      'charts or diagrams), markdown (the extended syntax ' +
      'docs_insert_markdown accepts: images, callouts, colour), fields ' +
      '(filling in an official form for somebody). No topic ' +
      'lists them all. Example: { "topic": "slides" }.',
    inputSchema: z.object({
      topic: z
        .enum(GUIDE_TOPICS)
        .optional()
        .default('overview')
        .describe('Guide topic; "overview" (default) lists the topics'),
    }),
    handler({ topic }) {
      return Promise.resolve({ text: GUIDES[topic], structured: { topic } });
    },
  }),
];
