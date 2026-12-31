import { annotationsFor, runTool, TOOLS } from './tools';
import type { V1Client } from './v1-client';

describe('docs_export_pdf', () => {
  const def = TOOLS.find((t) => t.name === 'docs_export_pdf')!;

  it('hands the link and what is missing to the agent', async () => {
    const answer = {
      url: 'https://api.example.com/exports/pdf/t',
      expiresAt: '2026-12-31T00:15:00.000Z',
      pages: 1,
      expectedPages: 1,
      missingRequired: [],
      personOnly: ['signature'],
      problems: [],
    };
    const post = jest.fn().mockResolvedValue(answer);
    const result = await runTool(
      def,
      { document_id: 'd 1' },
      { v1: { post } as unknown as V1Client },
    );
    expect(post).toHaveBeenCalledWith('documents/d%201/exports/pdf');
    expect(result.structuredContent).toEqual(answer);
    expect(result.content[0]).toMatchObject({
      text: expect.stringContaining(answer.url) as string,
    });
  });

  it('is a write that replaces nothing', () => {
    expect(annotationsFor(def)).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
    });
  });
});
